import { describe, it, expect, vi } from 'vitest'
import { generatePlan, type GeneratePlan } from './generate'
import { checkPlanInvariants } from './invariants'
import type { Fitness, PlanWorkout, WorkoutDraft } from './types'

// Every check runs the real invariants; a test can count the checks, or make one of them fail (U7).
vi.mock('./invariants', async importOriginal => {
    const actual = await importOriginal<typeof import('./invariants')>()
    return { ...actual, checkPlanInvariants: vi.fn(actual.checkPlanInvariants) }
})
const actual = await vi.importActual<typeof import('./invariants')>('./invariants')

const HR = { max: 190, rest: 50, lthr: 172 }
const fitness = (vdot: number, date: string): Fitness => ({
    vdot, source: 'manual', distance_m: 5000, seconds: 1350, date, confidence: 'high', last_raise_on: null, last_reanchor_on: null,
})
const slot = (drafts: readonly WorkoutDraft[], week: string, n: number) => drafts.find(d => d.week_start === week && d.slot === n)
const asRows = (drafts: readonly WorkoutDraft[], status: (d: WorkoutDraft) => PlanWorkout['status']): PlanWorkout[] =>
    drafts.map(d => ({ ...d, status: status(d) }))

describe('generatePlan: the after-race window (Wave 5 V2)', () => {
    // A half on 2027-04-11; maintenance starts on the after-race week, 2027-04-19, capped from a 17 km peak.
    const AFTER: GeneratePlan = {
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2027-04-19', fitness: fitness(45, '2027-04-11'),
        adjustments: { after_race: { peak_long_km: 17, week: '2027-04-19' } },
    }
    // The race plan's 16 km long run is still inside the 30-day window; the race itself is left out (§6.7).
    const volume = { recent_weekly_km: 30, longest_30d_km: 16 }
    const transition = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-04-19', volume, existing: [] })
    const longs = (drafts: readonly WorkoutDraft[]) => drafts.filter(d => d.slot === 2).map(d => d.distance_km)
    /** The transition's rows: every week before `fromWeek` run, the rest still planned. */
    const ranUntil = (fromWeek: string) => asRows(transition.drafts, d => (d.week_start < fromWeek ? 'completed' : 'planned'))

    it('is what the transition generates: 11.5, 12.5 and 13.5 km, then a 10 km cutback', () => {
        expect(longs(transition.drafts)).toEqual([11.5, 12.5, 13.5, 10])
    })

    it.each([
        ['2027-04-26', [12.5, 13.5, 10]],
        ['2027-05-03', [13.5, 10]],
        ['2027-05-10', [10]],
    ] as const)('regenerated from %s, keeps the long runs the transition gave', (fromWeek, want) => {
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek, volume, existing: ranUntil(fromWeek) })
        expect(longs(again.drafts)).toEqual(want)
    })

    it("seeds the second block from the plan's own progression when the horizon adds it during the first", () => {
        // The stage extends during the first block's last week (§6.9's horizon): a pace block holding 13.5 km.
        const extended = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-17', volume, existing: ranUntil('2027-05-10') })
        expect(extended.weeks[0].phase).toBe('maintenance_pace')
        expect(longs(extended.drafts)).toEqual([13.5, 13.5, 13.5, 10])
    })

    it('still lets actual runs pull the reference down: it takes the lesser of the two', () => {
        // Guard, green before the change too: min(12.5, 10) = 10, and a distance block adds 1 km.
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume: { ...volume, longest_30d_km: 10 }, existing: ranUntil('2027-05-03') })
        expect(slot(again.drafts, '2027-05-03', 2)!.distance_km).toBe(11)
    })

    it('re-anchors on the 30-day longest run again once the window has passed', () => {
        const extended = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-17', volume, existing: ranUntil('2027-05-10') })
        const rows = [...ranUntil('2027-05-17'), ...asRows(extended.drafts, d => (d.week_start < '2027-05-24' ? 'completed' : 'planned'))]
        // Five weeks after the after-race week, every pre-race run is out of the window, so 16 km is a post-race run.
        const later = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-24', volume, existing: rows })
        expect(slot(later.drafts, '2027-05-24', 2)!.distance_km).toBe(16)
    })

    it('takes no lead-in for a plan that starts after its after-race week, rather than recursing (final review)', () => {
        // No code path stores this today. A lead-in from 2027-04-19 would be clamped to 2027-04-26, inside the window again.
        const later: GeneratePlan = { ...AFTER, start_week: '2027-04-26' }
        let plan: ReturnType<typeof generatePlan> | undefined
        expect(() => {
            plan = generatePlan({ plan: later, hr: HR, fromWeek: '2027-04-26', volume: { recent_weekly_km: 25, longest_30d_km: 12 }, existing: [] })
        }).not.toThrow()
        // The references come from the 30-day longest run, 12 km: a distance block adds 1 km a week, then cuts back.
        expect(longs(plan!.drafts)).toEqual([13, 14, 15, 11])
    })

    it('takes a completed long run as it was run, not as the lead-in drafts it (U9)', () => {
        // The 2027-04-26 long run was drafted at 12.5 km and run at 11: the next week grows from 11 by a distance block's 1 km.
        const rows = ranUntil('2027-05-03').map(r => (r.week_start === '2027-04-26' && r.slot === 2 ? { ...r, distance_km: 11 } : r))
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume, existing: rows })
        expect(longs(again.drafts)).toEqual([12, 9])
    })

    it('checks only the plan it returns, never the lead-in, whose drafts are never written (U7)', () => {
        vi.mocked(checkPlanInvariants).mockClear()
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume, existing: ranUntil('2027-05-03') })
        expect(checkPlanInvariants).toHaveBeenCalledTimes(1)
        expect(vi.mocked(checkPlanInvariants).mock.calls[0][1].fromWeek).toBe('2027-05-03')
        expect(longs(again.drafts)).toEqual([13.5, 10])
    })

    it('does not throw for a violation that only the lead-in would have, so the review is never blamed for one (U7)', () => {
        vi.mocked(checkPlanInvariants).mockImplementation((whole, ctx) =>
            (ctx.fromWeek === '2027-04-19' ? ['the lead-in only'] : actual.checkPlanInvariants(whole, ctx)))
        try {
            expect(() => generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume, existing: ranUntil('2027-05-03') })).not.toThrow()
        } finally {
            vi.mocked(checkPlanInvariants).mockImplementation(actual.checkPlanInvariants)
        }
    })
})
