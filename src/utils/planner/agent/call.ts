import Anthropic from '@anthropic-ai/sdk'
import { PLAN_JSON_SCHEMA } from './plan-schema'
import { SYSTEM_PROMPT, briefMessage, retryMessage } from './prompt'
import { clampAgentPlan } from './validate'
import { agentPlanSchema, type AgentPlan, type Brief, type CoachResult, type CoachUsage, type ValidationResult } from './types'

/**
 * One structured Claude call, code holds the pen (spec §2 decision 7).
 *
 * anthropicTransport is the only function in the app that talks to the SDK;
 * everything else sees CoachTransport, which is what the tests fake.
 *
 * Timing (deviation D3): the SDK retries nothing (maxRetries 0) and every
 * attempt's timeout is the smaller of ATTEMPT_TIMEOUT_MS and the time left
 * before the run's deadline. A transient failure becomes failed_retryable
 * and the next clock slot, 30 minutes later, is the retry - so a function
 * can never be killed mid-run by its own retries and strand its lock.
 *
 * Nothing here logs. An error becomes "anthropic <status>" or a class name,
 * never a message: a message could quote the request.
 */

export const PLANNER_MODEL = 'claude-opus-5-5'
export const PLANNER_MAX_TOKENS = 16000
export const ATTEMPT_TIMEOUT_MS = 110_000
export const MIN_ATTEMPT_MS = 30_000

export type CoachRequest = { brief: string; followUp: string | null }
export type CoachReply = {
    parsed: AgentPlan | null
    stopReason: string | null
    model: string
    inputTokens: number
    outputTokens: number
}
export type CoachTransport = (request: CoachRequest, options: { timeoutMs: number }) => Promise<CoachReply>

/**
 * The structured-output format, as a plain request field, with the schema
 * written out by hand in plan-schema.ts (the SDK's zod helper turned the
 * intensity enum into description text). The transport uses messages.create
 * and reads the reply itself, not beta.messages.parse, which THROWS when the
 * reply is not valid JSON or fails the schema (a reply cut off at
 * max_tokens, say): an unreadable reply comes back as parsed: null with its
 * real stop reason and gets the corrective retry, and only a genuine API
 * failure throws.
 */
const PLAN_FORMAT = { type: 'json_schema' as const, schema: PLAN_JSON_SCHEMA }

/** The reply's last text block as a plan, or null when it is not one. */
function readPlan(response: Anthropic.Beta.BetaMessage): AgentPlan | null {
    if (response.stop_reason === 'refusal') return null
    const text = response.content.findLast(block => block.type === 'text')?.text
    if (text === undefined) return null
    try {
        const result = agentPlanSchema.safeParse(JSON.parse(text))
        return result.success ? result.data : null
    } catch {
        return null
    }
}

export function anthropicTransport(client?: Anthropic): CoachTransport {
    let anthropic = client
    return async (request, { timeoutMs }) => {
        // Lazy: a missing ANTHROPIC_API_KEY fails this run with kind 'error',
        // not the route's module import.
        anthropic ??= new Anthropic({ maxRetries: 0 })
        const response = await anthropic.beta.messages.create(
            {
                model: PLANNER_MODEL,
                max_tokens: PLANNER_MAX_TOKENS,
                // Deviation D2: a classifier false positive re-runs server-side
                // on the recommended fallback model instead of costing the day.
                // structured-outputs is the beta beta.messages.parse used to add.
                betas: ['server-side-fallback-2026-07-01', 'structured-outputs-2025-12-15'],
                fallbacks: 'default',
                system: SYSTEM_PROMPT,
                messages: [
                    {
                        role: 'user',
                        content: [
                            // The brief is cached, so the retry turn reads it back cheaply.
                            { type: 'text', text: request.brief, cache_control: { type: 'ephemeral' } },
                            ...(request.followUp === null ? [] : [{ type: 'text' as const, text: request.followUp }]),
                        ],
                    },
                ],
                // Opus 5.5 defaults to medium; the spec asks for high.
                output_config: { effort: 'high', format: PLAN_FORMAT },
            },
            { timeout: timeoutMs },
        )
        const usage = response.usage
        return {
            parsed: readPlan(response),
            stopReason: response.stop_reason,
            model: response.model,
            inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
        }
    }
}

function classify(error: unknown): 'transient' | 'error' {
    // APIConnectionError (timeouts included) extends APIError with no status.
    if (error instanceof Anthropic.APIError) {
        const status = error.status
        if (status === undefined || status === 408 || status === 409 || status === 429 || status >= 500) return 'transient'
    }
    return 'error'
}

function describe(error: unknown): string {
    if (error instanceof Anthropic.APIConnectionTimeoutError) return 'anthropic timeout'
    if (error instanceof Anthropic.APIError) return `anthropic ${error.status ?? 'connection'}`
    return error instanceof Error ? error.name : 'unknown error'
}

export async function planWithCoach(args: {
    transport: CoachTransport
    brief: Brief
    validate: (plan: AgentPlan) => ValidationResult
    deadline: number
    now?: () => number
}): Promise<CoachResult> {
    const now = args.now ?? Date.now
    const brief = briefMessage(args.brief)
    let usage: CoachUsage = { model: PLANNER_MODEL, inputTokens: 0, outputTokens: 0 }
    let followUp: string | null = null
    let firstViolations: string[] = []

    for (let attempt = 1; attempt <= 2; attempt++) {
        const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, args.deadline - now())
        if (timeoutMs < MIN_ATTEMPT_MS) {
            return { kind: 'transient', error: 'deadline: no time left for a Claude attempt', ...usage }
        }

        let reply: CoachReply
        try {
            reply = await args.transport({ brief, followUp }, { timeoutMs })
        } catch (error) {
            return { kind: classify(error), error: describe(error), ...usage }
        }
        usage = {
            model: reply.model,
            inputTokens: usage.inputTokens + reply.inputTokens,
            outputTokens: usage.outputTokens + reply.outputTokens,
        }

        let violations: string[]
        let rejected: AgentPlan | null = null
        if (reply.stopReason === 'refusal') {
            violations = ['The response was declined.']
        } else if (reply.parsed === null) {
            violations = [`The response could not be read as a plan (stop reason: ${reply.stopReason ?? 'unknown'}).`]
        } else {
            const plan = clampAgentPlan(reply.parsed)
            const verdict = args.validate(plan)
            if (verdict.ok) return { kind: 'ok', plan, firstViolations, ...usage }
            violations = verdict.violations
            rejected = plan
        }

        if (attempt === 2) return { kind: 'invalid', violations, ...usage }
        firstViolations = violations
        followUp = retryMessage(rejected, violations)
    }

    // Unreachable: the loop returns on every path of attempt 2.
    return { kind: 'error', error: 'coach loop fell through', ...usage }
}
