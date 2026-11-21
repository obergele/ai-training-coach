import { describe, it, expect, vi } from 'vitest'
import { PLANNER_MODEL, type StructuredReply, type StructuredTransport } from '@/utils/planner/agent/call'
import type { ValidationResult } from '@/utils/planner/agent/types'
import { REVIEW_ATTEMPT_MS, reviewWithCoach } from './call'
import type { ReviewBrief } from './brief'
import type { ReviewOutput } from './ops-schema'

const NOW = 1_000_000
const BRIEF = { today: { date: '2026-03-18' } } as unknown as ReviewBrief
const OUTPUT: ReviewOutput = { assessment: 'A good week.', operations: [], rationale: 'Nothing to change.' }
const reply = (parsed: ReviewOutput | null, over: Partial<StructuredReply<ReviewOutput>> = {}): StructuredReply<ReviewOutput> =>
    ({ parsed, stopReason: 'end_turn', model: PLANNER_MODEL, inputTokens: 800, outputTokens: 300, ...over })
const ok = (): ValidationResult => ({ ok: true })

describe('reviewWithCoach (§3.2, §7.7, §7.8; R17)', () => {
    it('makes one attempt of at most 45 s, inside the review slice', async () => {
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(OUTPUT))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: ok, deadline: NOW + 60_000, now: () => NOW })
        expect(result).toMatchObject({ kind: 'ok', value: OUTPUT, firstViolations: [], inputTokens: 800, outputTokens: 300 })
        expect(transport.mock.calls[0]).toEqual([{ brief: JSON.stringify(BRIEF), followUp: null }, { timeoutMs: REVIEW_ATTEMPT_MS }])
    })

    it('retries once, in what is left of the slice, when 30 s or more remain', async () => {
        let clock = NOW
        const transport = vi.fn<StructuredTransport<ReviewOutput>>()
            .mockImplementationOnce(async () => { clock += 20_000; return reply(OUTPUT) })
            .mockResolvedValueOnce(reply(OUTPUT))
        const validate = vi.fn<(o: ReviewOutput) => ValidationResult>()
            .mockReturnValueOnce({ ok: false, violations: ['hold_progression: weeks must be 1 or 2.'] })
            .mockReturnValueOnce({ ok: true })
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate, deadline: NOW + 60_000, now: () => clock })
        expect(result).toMatchObject({ kind: 'ok', firstViolations: ['hold_progression: weeks must be 1 or 2.'] })
        expect(transport.mock.calls[1][1]).toEqual({ timeoutMs: 40_000 })
        expect(transport.mock.calls[1][0].followUp).toContain('- hold_progression: weeks must be 1 or 2.')
    })

    it('ends transient, not invalid, when the retry no longer fits (R17)', async () => {
        let clock = NOW
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockImplementation(async () => { clock += 35_000; return reply(OUTPUT) })
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: () => ({ ok: false, violations: ['x'] }), deadline: NOW + 60_000, now: () => clock })
        expect(result).toMatchObject({ kind: 'transient' })
        expect(transport).toHaveBeenCalledTimes(1)
    })

    it('fails final after two invalid attempts', async () => {
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(OUTPUT))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: () => ({ ok: false, violations: ['x'] }), deadline: NOW + 200_000, now: () => NOW })
        expect(result).toMatchObject({ kind: 'invalid', violations: ['x'] })
    })

    it('names a review, not a plan, when a reply cannot be read', async () => {
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(null, { stopReason: 'max_tokens' }))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: ok, deadline: NOW + 200_000, now: () => NOW })
        expect(result).toMatchObject({ kind: 'invalid', violations: ['The response could not be read as a review (stop reason: max_tokens).'] })
        expect(transport.mock.calls[1][0].followUp).toContain('could not be read as a review')
    })

    it('clamps the text before validating it (R29)', async () => {
        const long = { ...OUTPUT, assessment: 'x'.repeat(500) }
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(long))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: ok, deadline: NOW + 60_000, now: () => NOW })
        expect(result.kind === 'ok' && result.value.assessment.length).toBe(400)
    })
})
