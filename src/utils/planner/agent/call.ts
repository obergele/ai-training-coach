import Anthropic from '@anthropic-ai/sdk'
import { PLAN_JSON_SCHEMA } from './plan-schema'
import { SYSTEM_PROMPT, briefMessage, retryMessage } from './prompt'
import { clampAgentPlan } from './validate'
import { agentPlanSchema, type AgentPlan, type Brief, type CoachResult, type CoachUsage, type ValidationResult } from './types'

/**
 * One structured Claude call, code holds the pen (spec §2 decision 7).
 *
 * structuredTransport is the only function in the app that talks to the SDK;
 * everything else sees a transport type, which is what the tests fake.
 * The review (running plan spec §7.8) uses the same transport through
 * structuredTransport, with its own prompt, schema and effort (Wave 3 R30).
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

/** What one structured call sends besides the brief: Wave 3 R30's spec. */
export type StructuredSpec<T> = {
    system: string
    schema: Record<string, unknown>
    /** The reply's JSON as a T, or null when it is not one. */
    parse: (json: unknown) => T | null
    effort: 'low' | 'medium' | 'high'
}
export type StructuredReply<T> = {
    parsed: T | null
    stopReason: string | null
    model: string
    inputTokens: number
    outputTokens: number
}
export type StructuredTransport<T> = (request: CoachRequest, options: { timeoutMs: number }) => Promise<StructuredReply<T>>

export type CoachReply = StructuredReply<AgentPlan>
export type CoachTransport = StructuredTransport<AgentPlan>

/** The reply's last text block, parsed; null for a refusal or anything unreadable. */
function readReply<T>(response: Anthropic.Beta.BetaMessage, parse: (json: unknown) => T | null): T | null {
    if (response.stop_reason === 'refusal') return null
    const text = response.content.findLast(block => block.type === 'text')?.text
    if (text === undefined) return null
    try {
        return parse(JSON.parse(text))
    } catch {
        return null
    }
}

/**
 * The structured-output call, as a plain request field with a hand-written
 * schema (see plan-schema.ts: the SDK's zod helper turned the intensity enum
 * into description text). It uses messages.create and reads the reply itself,
 * not beta.messages.parse, which THROWS when the reply is not valid JSON or
 * fails the schema (a reply cut off at max_tokens, say): an unreadable reply
 * comes back as parsed: null with its real stop reason and gets the corrective
 * retry, and only a genuine API failure throws.
 */
export function structuredTransport<T>(spec: StructuredSpec<T>, client?: Anthropic): StructuredTransport<T> {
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
                system: spec.system,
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
                // Opus 5.5 defaults to medium: each caller says what it wants.
                output_config: { effort: spec.effort, format: { type: 'json_schema' as const, schema: spec.schema } },
            },
            { timeout: timeoutMs },
        )
        const usage = response.usage
        return {
            parsed: readReply(response, spec.parse),
            stopReason: response.stop_reason,
            model: response.model,
            inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
        }
    }
}

/** The Morning Coach's transport: its prompt, its plan schema, effort high (spec §6). */
export function anthropicTransport(client?: Anthropic): CoachTransport {
    return structuredTransport<AgentPlan>({
        system: SYSTEM_PROMPT,
        schema: PLAN_JSON_SCHEMA,
        parse: json => {
            const result = agentPlanSchema.safeParse(json)
            return result.success ? result.data : null
        },
        effort: 'high',
    }, client)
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

export type CallResult<T> =
    | ({ kind: 'ok'; value: T; firstViolations: string[] } & CoachUsage)
    | ({ kind: 'invalid'; violations: string[] } & CoachUsage)
    | ({ kind: 'transient'; error: string } & CoachUsage)
    | ({ kind: 'error'; error: string } & CoachUsage)

/**
 * Two deadline-bounded attempts, the second with the first's violations
 * (deviation D3). Each attempt's timeout is the smaller of attemptTimeoutMs
 * and the time left; under minAttemptMs left there is no attempt, and the
 * result is transient.
 */
export async function callWithRetry<T>(args: {
    transport: StructuredTransport<T>
    brief: string
    validate: (value: T) => ValidationResult
    retryMessage: (rejected: T | null, violations: string[]) => string
    clamp: (value: T) => T
    /** What a reply is read as, for the unreadable-reply violation: "a plan", "a review". */
    readAs: string
    deadline: number
    attemptTimeoutMs: number
    minAttemptMs: number
    now?: () => number
}): Promise<CallResult<T>> {
    const now = args.now ?? Date.now
    let usage: CoachUsage = { model: PLANNER_MODEL, inputTokens: 0, outputTokens: 0 }
    let followUp: string | null = null
    let firstViolations: string[] = []

    for (let attempt = 1; attempt <= 2; attempt++) {
        const timeoutMs = Math.min(args.attemptTimeoutMs, args.deadline - now())
        if (timeoutMs < args.minAttemptMs) {
            return { kind: 'transient', error: 'deadline: no time left for a Claude attempt', ...usage }
        }

        let reply: StructuredReply<T>
        try {
            reply = await args.transport({ brief: args.brief, followUp }, { timeoutMs })
        } catch (error) {
            return { kind: classify(error), error: describe(error), ...usage }
        }
        usage = {
            model: reply.model,
            inputTokens: usage.inputTokens + reply.inputTokens,
            outputTokens: usage.outputTokens + reply.outputTokens,
        }

        let violations: string[]
        let rejected: T | null = null
        if (reply.stopReason === 'refusal') {
            violations = ['The response was declined.']
        } else if (reply.parsed === null) {
            violations = [`The response could not be read as ${args.readAs} (stop reason: ${reply.stopReason ?? 'unknown'}).`]
        } else {
            const value = args.clamp(reply.parsed)
            const verdict = args.validate(value)
            if (verdict.ok) return { kind: 'ok', value, firstViolations, ...usage }
            violations = verdict.violations
            rejected = value
        }

        if (attempt === 2) return { kind: 'invalid', violations, ...usage }
        firstViolations = violations
        followUp = args.retryMessage(rejected, violations)
    }

    // Unreachable: the loop returns on every path of attempt 2.
    return { kind: 'error', error: 'coach loop fell through', ...usage }
}

export async function planWithCoach(args: {
    transport: CoachTransport
    brief: Brief
    validate: (plan: AgentPlan) => ValidationResult
    deadline: number
    now?: () => number
}): Promise<CoachResult> {
    const result = await callWithRetry<AgentPlan>({
        transport: args.transport,
        brief: briefMessage(args.brief),
        validate: args.validate,
        retryMessage,
        clamp: clampAgentPlan,
        readAs: 'a plan',
        deadline: args.deadline,
        attemptTimeoutMs: ATTEMPT_TIMEOUT_MS,
        minAttemptMs: MIN_ATTEMPT_MS,
        now: args.now,
    })
    if (result.kind !== 'ok') return result
    const { value, ...rest } = result
    return { ...rest, plan: value }
}
