import { describe, it, expect } from 'vitest'
import { checkPlanInvariants, type InvariantContext } from './invariants'
import type { Phase, PlanWorkout, Slot, Structure, WorkoutKind } from './types'

/**
 * A hand-built half plan, all outdoors: four peak weeks from 1 March 2027,
 * taper week −1, race week (race on Sunday 11 April) and a recovery week.
 * Distances are chosen to sit inside every limit; each test breaks one.
 */
const byKm = (km: number): Structure => ({ segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: km * 1000 }] }] })
const byMinutes = (minutes: number): Structure => ({ segments: [{ label: 'Main', steps: [{ kind: 'steady', seconds: minutes * 60 }] }] })

function row(week_start: string, slot: Slot, phase: Phase, kind: WorkoutKind, distance_km: number, structure = byKm(distance_km)): PlanWorkout {
    return {
        week_start, slot, phase, kind, distance_km, structure, environment: 'outdoor', intensity: 'easy',
        est_minutes: Math.round(distance_km * 6), title: kind, notes: '', status: 'planned',
    }
}

const PLAN: PlanWorkout[] = [
    row('2027-03-01', 1, 'peak', 'race_pace', 7), row('2027-03-01', 2, 'peak', 'long', 8.5), row('2027-03-01', 3, 'peak', 'easy_strides', 5),
    row('2027-03-08', 1, 'peak', 'tempo', 8), row('2027-03-08', 2, 'peak', 'long_finish', 9), row('2027-03-08', 3, 'peak', 'easy_strides', 5),
    row('2027-03-15', 1, 'peak', 'race_pace', 8), row('2027-03-15', 2, 'peak', 'long', 9.5), row('2027-03-15', 3, 'peak', 'easy_strides', 6),
    row('2027-03-22', 1, 'peak', 'tempo', 8), row('2027-03-22', 2, 'peak', 'long_finish', 10), row('2027-03-22', 3, 'peak', 'easy_strides', 6),
    row('2027-03-29', 1, 'taper', 'race_pace', 7), row('2027-03-29', 2, 'taper', 'long', 5.5), row('2027-03-29', 3, 'taper', 'easy_strides', 4),
    row('2027-04-05', 1, 'taper', 'race', 21.1),
    row('2027-04-05', 2, 'taper', 'easy_strides', 5, byMinutes(30)), row('2027-04-05', 3, 'taper', 'easy', 5, byMinutes(30)),
    row('2027-04-12', 1, 'recovery', 'recovery', 5, byMinutes(30)), row('2027-04-12', 2, 'recovery', 'recovery', 6.7, byMinutes(40)),
    row('2027-04-12', 3, 'recovery', 'recovery', 5, byMinutes(30)),
]

const ctx: InvariantContext = {
    plan: { kind: 'race', distance: 'half', race_date: '2027-04-11', start_week: '2027-03-01' },
    fromWeek: '2027-03-01',
    volume: { recent_weekly_km: 20.5, longest_30d_km: 8 },
    treadmillCapKm: 14.14,
    previous: [],
    previousRace: null,
}

/** The plan with one row changed. */
function edit(week: string, slot: number, change: Partial<PlanWorkout>): PlanWorkout[] {
    return PLAN.map(r => (r.week_start === week && r.slot === slot ? { ...r, ...change } : r))
}

describe('checkPlanInvariants', () => {
    it('passes a plan inside every limit', () => {
        expect(checkPlanInvariants(PLAN, ctx)).toEqual([])
    })

    it('1: each week has exactly its season\'s slots, and race week an outdoor race in slot 1', () => {
        const missing = PLAN.filter(r => !(r.week_start === '2027-04-12' && r.slot === 3))
        expect(checkPlanInvariants(missing, ctx)).toEqual(['1: week 2027-04-12 has slots 1,2; summer needs 1,2,3'])
        expect(checkPlanInvariants(edit('2027-04-05', 1, { environment: 'treadmill' }), ctx))
            .toEqual(['1: race week 2027-04-05 has no outdoor race in slot 1'])
    })

    it('2: each long run is within its reference, the peak and the treadmill cap', () => {
        // The first week's reference is the longest run of the last 30 days, 8 km: at most 8.8 km.
        expect(checkPlanInvariants(edit('2027-03-01', 2, { distance_km: 9 }), ctx)).toContain('2: week 2027-03-01 long run 9 km is over its limit 8.80 km')
        expect(checkPlanInvariants(edit('2027-03-15', 2, { environment: 'treadmill' }), { ...ctx, treadmillCapKm: 9 }))
            .toContain('2: week 2027-03-15 treadmill long run 9.5 km is over 90 minutes')
        expect(checkPlanInvariants(PLAN, { ...ctx, volume: { recent_weekly_km: 20.5, longest_30d_km: 18 } })).toEqual([])
    })

    it('2: a treadmill cutback long run is held to the 90-minute cap', () => {
        // Start the plan three weeks earlier so 2027-03-01 is the fourth week, and make it a build week: a cutback.
        const cutbackPlan = PLAN.map(r => (r.week_start === '2027-03-01'
            ? { ...r, phase: 'build' as const, ...(r.slot === 2 ? { environment: 'treadmill' as const, distance_km: 15, structure: byKm(15) } : {}) }
            : r))
        const cutbackCtx: InvariantContext = {
            ...ctx, plan: { ...ctx.plan, start_week: '2027-02-08' }, volume: { recent_weekly_km: 20.5, longest_30d_km: 8.5 },
        }
        expect(checkPlanInvariants(cutbackPlan, cutbackCtx)).toEqual(['2: week 2027-03-01 treadmill long run 15 km is over 90 minutes'])
    })

    it('2: a treadmill taper long run is held to the 90-minute cap', () => {
        expect(checkPlanInvariants(edit('2027-03-29', 2, { environment: 'treadmill' }), { ...ctx, treadmillCapKm: 5 }))
            .toEqual(['2: week 2027-03-29 treadmill long run 5.5 km is over 90 minutes'])
    })

    it('2: a taper long run is held to the race\'s peak long run', () => {
        const tenK = PLAN.map(r => {
            if (r.kind === 'race') return { ...r, distance_km: 10, structure: byKm(10) }
            if (r.week_start !== '2027-03-29') return r
            const km = r.slot === 2 ? 15 : 0.5
            return { ...r, distance_km: km, structure: byKm(km) }
        })
        const tenKCtx: InvariantContext = { ...ctx, plan: { ...ctx.plan, distance: '10k' } }
        expect(checkPlanInvariants(tenK, tenKCtx)).toEqual(['2: week 2027-03-29 long run 15 km is over its peak 14.00 km'])
    })

    it('3: the weekly ramp is at most 1.10', () => {
        // 2027-03-08 may total 1.1 × 20.5 = 22.55 km.
        expect(checkPlanInvariants(edit('2027-03-08', 3, { distance_km: 6 }), ctx)).toEqual(['3: week 2027-03-08 totals 23.00 km, over 1.1 × 20.50 km'])
    })

    it('3: a week at its minimum sizes is exempt from the ramp', () => {
        // 2027-03-22 may total 1.1 × 23.5 = 25.85 km. A 13 km quality run takes it to 26.5 km, but with
        // the easy run at 4 km and the long run no longer than last week's, the week cannot shrink further.
        const sizes: Record<Slot, number> = { 1: 13, 2: 9.5, 3: 4 }
        const minimal = PLAN.map(r => (r.week_start === '2027-03-22' ? { ...r, distance_km: sizes[r.slot] } : r))
        expect(checkPlanInvariants(minimal, ctx)).toEqual([])
        const notMinimal = minimal.map(r => (r.week_start === '2027-03-22' && r.slot === 3 ? { ...r, distance_km: 4.5 } : r))
        expect(checkPlanInvariants(notMinimal, ctx)).toEqual(['3: week 2027-03-22 totals 27.00 km, over 1.1 × 23.50 km'])
    })

    it('4: the race workout exists, in race week, unchanged', () => {
        expect(checkPlanInvariants(PLAN.filter(r => r.kind !== 'race'), ctx))
            .toEqual(['1: week 2027-04-05 has slots 2,3; summer needs 1,2,3', '1: race week 2027-04-05 has no outdoor race in slot 1', '4: the plan needs exactly one 21.1 km race in slot 1 of 2027-04-05'])
        const race = PLAN.find(r => r.kind === 'race')!
        expect(checkPlanInvariants(PLAN, { ...ctx, previousRace: { ...race, notes: 'Something else.' } })).toEqual(['4: the race workout changed'])
        expect(checkPlanInvariants(PLAN, { ...ctx, previousRace: race })).toEqual([])
    })

    it('5: a recovery week has no quality run', () => {
        expect(checkPlanInvariants(edit('2027-04-12', 1, { kind: 'tempo' }), ctx)).toEqual(['5: recovery week 2027-04-12 has a quality or long run'])
    })

    it('5: taper week −1 stays within 70%, and race week\'s other runs within 50%, of the peak week', () => {
        // The peak week, 2027-03-22, totals 24 km: 16.8 km for week −1 and 12 km for race week.
        expect(checkPlanInvariants(edit('2027-03-29', 3, { distance_km: 5 }), ctx)).toEqual(['5: taper week 2027-03-29 totals 17.50 km, over 70% of 24.00 km'])
        expect(checkPlanInvariants(edit('2027-04-05', 3, { distance_km: 7.5 }), ctx)).toEqual(['5: race week 2027-04-05\'s other runs total 12.50 km, over 50% of 24.00 km'])
    })

    it('6: no completed or missed workout has changed', () => {
        const done: PlanWorkout = { ...PLAN[0], status: 'completed', garmin_activity_id: 7, actual: { distance_km: 7.2, moving_seconds: 2400, pace_s_per_km: 333, avg_hr: 150, flags: [] } }
        const withDone = PLAN.map((r, i) => (i === 0 ? done : r))
        expect(checkPlanInvariants(withDone, { ...ctx, previous: [done] })).toEqual([])
        expect(checkPlanInvariants(PLAN, { ...ctx, previous: [done] })).toEqual(['6: the completed workout in 2027-03-01 slot 1 changed'])
    })

    it('starts the long-run and ramp checks at fromWeek', () => {
        const early = edit('2027-03-01', 2, { distance_km: 12 })
        expect(checkPlanInvariants(early, ctx)).not.toEqual([])
        expect(checkPlanInvariants(early, { ...ctx, fromWeek: '2027-03-08', volume: { recent_weekly_km: 24, longest_30d_km: 8.5 } })).toEqual([])
    })
})

describe('an earlier goal\'s rows before the start week (Wave 2b B5)', () => {
    const done = (r: PlanWorkout): PlanWorkout => ({ ...r, status: 'completed' })
    // A finished 10K plan's race week in October 2026, long before this plan starts on 1 March 2027.
    const oldRaceWeek = [
        done(row('2026-10-05', 1, 'taper', 'race', 10)),
        done(row('2026-10-05', 2, 'taper', 'easy_strides', 4)),
        done(row('2026-10-05', 3, 'taper', 'easy', 4)),
    ]

    it('counts only this plan\'s race', () => {
        expect(checkPlanInvariants([...oldRaceWeek, ...PLAN], ctx)).toEqual([])
    })

    it('measures the taper against this plan\'s peak, never an earlier plan\'s', () => {
        // A three-week plan (all taper) has no peak of its own: the taper is measured against recent volume.
        const oldPeak = [
            done(row('2026-10-12', 1, 'peak', 'race_pace', 2)), done(row('2026-10-12', 2, 'peak', 'long', 2)), done(row('2026-10-12', 3, 'peak', 'easy', 2)),
        ]
        const short = PLAN.filter(r => r.week_start >= '2027-03-29')
        const shortCtx: InvariantContext = {
            ...ctx, plan: { ...ctx.plan, start_week: '2027-03-29' }, fromWeek: '2027-03-29',
            volume: { recent_weekly_km: 30, longest_30d_km: 8 },
        }
        expect(checkPlanInvariants(short, shortCtx)).toEqual([])
        expect(checkPlanInvariants([...oldPeak, ...short], shortCtx)).toEqual([])
    })
})

describe('checkPlanInvariants: a restarted cutback rhythm (Wave 3 R2)', () => {
    const M = (week: string, long: number, easy: number): PlanWorkout[] => [
        row(week, 1, 'maintenance_distance', 'tempo', 8),
        row(week, 2, 'maintenance_distance', 'long', long),
        row(week, 3, 'maintenance_distance', 'easy_strides', easy),
    ]
    // 8 March is a cutback only under a restart there; 22 March only under the start week's rhythm.
    const weeks = [...M('2027-03-01', 8.5, 4), ...M('2027-03-08', 6.5, 4), ...M('2027-03-15', 9, 5), ...M('2027-03-22', 9.5, 5)]
    const mctx: InvariantContext = {
        ...ctx,
        plan: { kind: 'maintenance', distance: null, race_date: null, start_week: '2027-03-01' },
        volume: { recent_weekly_km: 20.5, longest_30d_km: 8 },
    }

    it('chains through a week the start rhythm does not cut back', () => {
        expect(checkPlanInvariants(weeks, mctx)).toEqual([
            '2: week 2027-03-15 long run 9 km is over its limit 7.15 km',
            '3: week 2027-03-15 totals 22.00 km, over 1.1 × 18.50 km',
        ])
    })

    it('skips the restart week like any cutback', () => {
        expect(checkPlanInvariants(weeks, { ...mctx, plan: { ...mctx.plan, rhythm_from: '2027-03-08' } })).toEqual([])
    })
})

describe('checkPlanInvariants: the first week (Wave 3 R26)', () => {
    it('3: the first week totals at most the recent weekly volume, unless its easy run is at its 4 km floor', () => {
        const lower = { ...ctx, volume: { ...ctx.volume, recent_weekly_km: 19 } }
        expect(checkPlanInvariants(PLAN, lower)).toContain('3: week 2027-03-01 is the first week and totals 20.50 km, over the recent 19.00 km a week')
        const atFloor = edit('2027-03-01', 3, { distance_km: 4 })
        expect(checkPlanInvariants(atFloor, lower).filter(v => v.includes('first week'))).toEqual([])
    })
})
