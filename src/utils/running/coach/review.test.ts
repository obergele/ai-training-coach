import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import { PLANNER_MODEL, type CallResult } from '@/utils/planner/agent/call'
import type { ReviewRun } from './apply-reconcile'
import type { ReviewOutput } from './ops-schema'
import { PLAN_CHANGED_WARNING } from './apply-ops'
import { REVIEW_ATTEMPT_MS } from './call'
import { COACH_RESERVE_MS, PLAN_CHANGED_SUMMARY, REVIEW_FAILED_SUMMARY, REVIEW_SLICE_MS, REVIEW_WRITE_RESERVE_MS, runReview, type ReviewDeps } from './review'
import type { ReviewData } from './review-load'
import { PLAN, VOLUME, op, withQuality } from './__fixtures__/review-context'

const DB = {} as SupabaseClient
const NOW = new Date('2026-03-18T07:00:00Z')
const ROOMY = NOW.getTime() + 260_000
const LAPS = mapLaps('u', 1, splits3x10, '2026-03-16T08:00:00Z')
const RUN: ReviewRun = { garmin_activity_id: 1, date: '2026-03-16', sport: 'running', distance_km: 8.7, laps: LAPS, workout_id: '2026-03-16:1' }
const OUTPUT: ReviewOutput = { assessment: 'A steady 3×10.', operations: [op({ op: 'cutback_next_week' })], rationale: 'Rest after a hard block.' }
const USAGE = { model: PLANNER_MODEL, inputTokens: 900, outputTokens: 200 }

function data(over: Partial<ReviewData> = {}): ReviewData {
    return { workouts: withQuality([[], [], []]), sessions: [], history: [], readiness: [], volume: VOLUME, restingMedian: null, lastTime: {}, ...over }
}

function deps(over: Partial<ReviewDeps> = {}, answer: CallResult<ReviewOutput> = { kind: 'ok', value: OUTPUT, firstViolations: [], ...USAGE }): ReviewDeps {
    return {
        loadMissed: vi.fn<ReviewDeps['loadMissed']>().mockResolvedValue([]),
        load: vi.fn<ReviewDeps['load']>().mockResolvedValue(data()),
        call: vi.fn<ReviewDeps['call']>().mockResolvedValue(answer),
        writeSignals: vi.fn<ReviewDeps['writeSignals']>().mockResolvedValue(),
        apply: vi.fn<ReviewDeps['apply']>().mockImplementation(async (_s, _u, _c, ops) => ({ applied: ops.applied, warning: null })),
        stamp: vi.fn<ReviewDeps['stamp']>().mockResolvedValue(),
        ...over,
    }
}

const review = (d: ReviewDeps, over: Partial<Parameters<typeof runReview>[2]> = {}) =>
    runReview(DB, 'u', { plan: PLAN, runs: [RUN], today: '2026-03-18', timezone: 'Europe/Helsinki', deadline: ROOMY, now: () => NOW, ...over }, d)

describe('runReview (§7.1, §7.7, §11)', () => {
    it("passes a run's corrected flag to its signals, and gives an uncorrected treadmill run no reference (treadmill belt speeds §7.3)", async () => {
        const kind = data().workouts.find(w => w.id === RUN.workout_id)!.kind as 'tempo' | 'intervals'
        const past = (id: number, date: string) => ({ garmin_activity_id: id, date, sport: 'treadmill_running', laps: LAPS, kind, corrected: true })
        const history = [past(11, '2026-03-02'), past(12, '2026-03-09')]
        const run = (over: Partial<ReviewRun>): ReviewRun => ({ ...RUN, sport: 'treadmill_running', ...over })
        const signalsOf = async (over: Partial<ReviewRun>) => {
            const out = await review(deps({ load: vi.fn<ReviewDeps['load']>().mockResolvedValue(data({ history })) }), { runs: [run(over)] })
            return out.signals![0].signals
        }
        const corrected = await signalsOf({ corrected: true })
        expect(corrected.pace_reliable).toBe(true)
        expect(corrected.reference).not.toBeNull()
        const uncorrected = await signalsOf({})
        expect(uncorrected.pace_reliable).toBe(false)
        expect(uncorrected.reference).toBeNull()
    })

    it('has nothing to review with no run and no unreviewed missed workout, and reads nothing else', async () => {
        const d = deps()
        expect(await review(d, { runs: [] })).toMatchObject({ status: 'nothing_to_review', summary: null, applied: [] })
        expect(d.load).not.toHaveBeenCalled()
    })

    it('reviews: signals onto the workout first, then one call in the 60 s slice, the checked operations, the stamps', async () => {
        const d = deps()
        const out = await review(d)

        expect(out).toMatchObject({
            status: 'done', summary: 'A steady 3×10.', output: OUTPUT, violations: null, model: PLANNER_MODEL, input_tokens: 900, output_tokens: 200,
            applied: [{ step: 'op', op: 'cutback_next_week', week: '2026-03-23' }], warnings: [],
        })
        const [, , updates] = vi.mocked(d.writeSignals).mock.calls[0]
        expect(updates).toEqual([{ workout_id: '2026-03-16:1', actual: expect.objectContaining({ work_source: 'structure', pace_at_hr: 358, softened: false }) }])
        expect(vi.mocked(d.writeSignals).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.call).mock.invocationCallOrder[0])
        const [brief, , deadline] = vi.mocked(d.call).mock.calls[0]
        // W16: the writes after the call are kept inside the slice.
        expect(deadline).toBe(NOW.getTime() + REVIEW_SLICE_MS - REVIEW_WRITE_RESERVE_MS)
        expect(brief.reviewed.map(r => r.workout?.id)).toEqual(['2026-03-16:1'])
        expect(out.signals).toEqual([{ garmin_activity_id: 1, signals: expect.objectContaining({ reps: 3 }) }])
        expect(d.stamp).toHaveBeenCalledWith(DB, 'u', { activities: [1], missed: [] }, NOW.toISOString())
    })

    it('does not claim operations the R16 guard dropped: the summary says the plan changed (M7)', async () => {
        const d = deps({ apply: vi.fn<ReviewDeps['apply']>().mockResolvedValue({ applied: [], warning: PLAN_CHANGED_WARNING }) })
        const out = await review(d)
        expect(out).toMatchObject({ status: 'done', applied: [], warnings: [PLAN_CHANGED_WARNING], summary: `A steady 3×10. ${PLAN_CHANGED_SUMMARY}` })
        expect(PLAN_CHANGED_SUMMARY).toBe('The plan changed while the review ran, so its changes were not applied.')
        expect(d.stamp).toHaveBeenCalledTimes(1)
    })

    it('skips the call, and stamps nothing, when the slice and the Morning Coach\'s reserve do not fit (R17)', async () => {
        const d = deps()
        const out = await review(d, { deadline: NOW.getTime() + REVIEW_SLICE_MS + COACH_RESERVE_MS - 1 })
        expect(out).toMatchObject({ status: 'skipped_budget', summary: null })
        expect(out.brief).not.toBeNull()
        expect(d.call).not.toHaveBeenCalled()
        expect(d.stamp).not.toHaveBeenCalled()
        expect(d.writeSignals).toHaveBeenCalledTimes(1)
    })

    it('still leaves one full attempt inside the slice after the write reserve (W16)', () => {
        expect(REVIEW_SLICE_MS - REVIEW_WRITE_RESERVE_MS).toBeGreaterThanOrEqual(REVIEW_ATTEMPT_MS)
    })

    it('fails final after two invalid answers: nothing applied, everything stamped (§7.7)', async () => {
        const d = deps({}, { kind: 'invalid', violations: ['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'], ...USAGE })
        const out = await review(d)
        expect(out).toMatchObject({ status: 'failed_final', summary: REVIEW_FAILED_SUMMARY, applied: [], violations: ['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'] })
        expect(d.apply).not.toHaveBeenCalled()
        expect(d.stamp).toHaveBeenCalledTimes(1)
    })

    it('fails retryable on a transient error, stamping nothing so the next run reviews the same runs', async () => {
        const d = deps({}, { kind: 'transient', error: 'anthropic timeout', ...USAGE })
        expect(await review(d)).toMatchObject({ status: 'failed_retryable', error: 'anthropic timeout', summary: null })
        expect(d.stamp).not.toHaveBeenCalled()
    })

    it('reviews unreviewed missed workouts alone, and stamps them (R3)', async () => {
        const d = deps({ loadMissed: vi.fn<ReviewDeps['loadMissed']>().mockResolvedValue(['2026-03-16:3']) }, { kind: 'ok', value: { ...OUTPUT, operations: [] }, firstViolations: [], ...USAGE })
        const out = await review(d, { runs: [] })
        expect(out.status).toBe('done')
        expect(vi.mocked(d.call).mock.calls[0][0].missed.map(m => m.id)).toEqual(['2026-03-16:3'])
        expect(d.stamp).toHaveBeenCalledWith(DB, 'u', { activities: [], missed: ['2026-03-16:3'] }, NOW.toISOString())
    })

    it('judges a run whose session the Morning Coach softened as an easy run (R11)', async () => {
        const softened = { planned_date: '2026-03-16', running_workout_id: '2026-03-16:1', intensity: 'easy', notes: 'Softened by your coach from 2×10 min. 40 min easy.', duration_minutes: 40 }
        const d = deps({ load: vi.fn<ReviewDeps['load']>().mockResolvedValue(data({ sessions: [softened] })) })
        const out = await review(d)
        expect(out.signals![0].signals).toMatchObject({ softened: true, work_source: null, pace_at_hr: null })
        expect(vi.mocked(d.call).mock.calls[0][0].reviewed[0].softened).toBe(true)
    })

    it('carries at most six runs in the brief, the newest, and stamps them all (R18)', async () => {
        const runs = Array.from({ length: 8 }, (_, i) => ({ ...RUN, garmin_activity_id: 10 + i, date: `2026-03-${String(10 + i).padStart(2, '0')}`, workout_id: null }))
        const d = deps()
        await review(d, { runs })
        expect(vi.mocked(d.call).mock.calls[0][0].reviewed.map(r => r.date)).toEqual(['2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15', '2026-03-16', '2026-03-17'])
        expect(vi.mocked(d.stamp).mock.calls[0][2].activities).toEqual(runs.map(r => r.garmin_activity_id))
    })
})
