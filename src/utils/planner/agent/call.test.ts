import { describe, it, expect, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { ATTEMPT_TIMEOUT_MS, PLANNER_MODEL, planWithCoach, type CoachReply, type CoachTransport } from './call'
import { buildBrief } from './brief'
import { agentPlan, baseInputs, proposed } from './__fixtures__/fixtures'
import type { AgentPlan, ValidationResult } from './types'

const brief = buildBrief(baseInputs())
const NOW = 1_000_000

function reply(parsed: AgentPlan | null, overrides: Partial<CoachReply> = {}): CoachReply {
    return { parsed, stopReason: 'end_turn', model: PLANNER_MODEL, inputTokens: 5000, outputTokens: 2000, ...overrides }
}

/**
 * The SDK's error constructors are not part of its documented surface, so
 * the tests build instances by prototype: instanceof and status are all
 * planWithCoach reads.
 */
function sdkError<T extends object>(ErrorClass: { prototype: T }, status?: number): T {
    return Object.assign(Object.create(ErrorClass.prototype) as T, { status, message: 'sdk error' })
}

const ok: (plan: AgentPlan) => ValidationResult = () => ({ ok: true })

function run(transport: CoachTransport, validate = ok, deadline = NOW + 250_000) {
    return planWithCoach({ transport, brief, validate, deadline, now: () => NOW })
}

describe('planWithCoach', () => {
    it('returns the first valid plan with its usage', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan()))
        const result = await run(transport)
        expect(result).toMatchObject({ kind: 'ok', firstViolations: [], model: PLANNER_MODEL, inputTokens: 5000, outputTokens: 2000 })
        expect(transport).toHaveBeenCalledTimes(1)
        expect(transport.mock.calls[0][0]).toEqual({ brief: JSON.stringify(brief), followUp: null })
    })

    it('bounds each attempt by the deadline and by the per-attempt cap', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan()))
        await run(transport, ok, NOW + 60_000)
        expect(transport.mock.calls[0][1]).toEqual({ timeoutMs: 60_000 })
        await run(transport, ok, NOW + 500_000)
        expect(transport.mock.calls[1][1]).toEqual({ timeoutMs: ATTEMPT_TIMEOUT_MS })
    })

    it('gives up as transient, without calling, when under 30 s remain', async () => {
        const transport = vi.fn<CoachTransport>()
        const result = await run(transport, ok, NOW + 29_000)
        expect(result).toMatchObject({ kind: 'transient' })
        expect(transport).not.toHaveBeenCalled()
    })

    it('retries once with the violations and the rejected plan, and sums usage', async () => {
        const bad = agentPlan([proposed({ date: '2026-10-13' })])
        const good = agentPlan()
        const transport = vi.fn<CoachTransport>()
            .mockResolvedValueOnce(reply(bad))
            .mockResolvedValueOnce(reply(good, { inputTokens: 1000, outputTokens: 1500 }))
        const validate = (plan: AgentPlan): ValidationResult =>
            plan.plan[0]?.date === '2026-10-13' ? { ok: false, violations: ['plan[0]: out of window.'] } : { ok: true }

        const result = await run(transport, validate)

        expect(result).toMatchObject({ kind: 'ok', firstViolations: ['plan[0]: out of window.'], inputTokens: 6000, outputTokens: 3500 })
        const followUp = transport.mock.calls[1][0].followUp!
        expect(followUp).toContain('- plan[0]: out of window.')
        expect(followUp).toContain('"date":"2026-10-13"')
        expect(transport.mock.calls[1][0].brief).toBe(JSON.stringify(brief))
    })

    it('fails final after two invalid attempts, reporting the second attempt’s violations', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan()))
        let call = 0
        const validate = (): ValidationResult => ({ ok: false, violations: [`attempt ${++call}`] })
        expect(await run(transport, validate)).toMatchObject({ kind: 'invalid', violations: ['attempt 2'] })
    })

    it('treats a refusal as a failed attempt and retries without a plan to quote', async () => {
        const transport = vi.fn<CoachTransport>()
            .mockResolvedValueOnce(reply(null, { stopReason: 'refusal' }))
            .mockResolvedValueOnce(reply(agentPlan()))
        const result = await run(transport)
        expect(result).toMatchObject({ kind: 'ok', firstViolations: ['The response was declined.'] })
        expect(transport.mock.calls[1][0].followUp).toContain('could not be used')
    })

    it('fails final when the plan is unreadable twice', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(null, { stopReason: 'max_tokens' }))
        const result = await run(transport)
        expect(result).toMatchObject({ kind: 'invalid' })
        if (result.kind === 'invalid') expect(result.violations[0]).toContain('max_tokens')
    })

    it('validates the clamped plan, not the raw one', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan([proposed({ title: 'x'.repeat(90) })])))
        const validate = vi.fn<(plan: AgentPlan) => ValidationResult>().mockReturnValue({ ok: true })
        const result = await run(transport, validate)
        expect(validate.mock.calls[0][0].plan[0].title).toHaveLength(60)
        if (result.kind === 'ok') expect(result.plan.plan[0].title).toHaveLength(60)
    })

    it('classifies rate limits, overload and connection failures as transient', async () => {
        for (const error of [
            sdkError(Anthropic.RateLimitError, 429),
            sdkError(Anthropic.InternalServerError, 529),
            sdkError(Anthropic.APIConnectionTimeoutError),
            sdkError(Anthropic.APIConnectionError),
        ]) {
            const result = await run(vi.fn<CoachTransport>().mockRejectedValue(error))
            expect(result.kind).toBe('transient')
        }
    })

    it('classifies a bad request, a bad key, or a non-SDK throw as an error', async () => {
        for (const error of [sdkError(Anthropic.BadRequestError, 400), sdkError(Anthropic.AuthenticationError, 401), new TypeError('boom')]) {
            const result = await run(vi.fn<CoachTransport>().mockRejectedValue(error))
            expect(result.kind).toBe('error')
        }
    })

    it('never puts an error message in the result, only a class and a status', async () => {
        const result = await run(vi.fn<CoachTransport>().mockRejectedValue(sdkError(Anthropic.RateLimitError, 429)))
        expect(result).toMatchObject({ kind: 'transient', error: 'anthropic 429' })
    })
})
