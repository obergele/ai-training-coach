import { describe, it, expect } from 'vitest'
import { generatePlan, PlanInvariantError, structureContext, type GenerateInput, type GeneratePlan } from './generate'
import type { Fitness, PlanWorkout, WorkoutDraft } from './types'
import { floorHalf } from './volume'

const HR = { max: 190, rest: 50, lthr: 172 }
const fitness = (vdot: number, date: string): Fitness => ({
    vdot, source: 'manual', distance_m: 5000, seconds: 1350, date, confidence: 'high', last_raise_on: null, last_reanchor_on: null,
})

/** Week totals in km, two decimals, in week order. */
function totals(drafts: readonly WorkoutDraft[]): Record<string, number> {
    const out: Record<string, number> = {}
    for (const d of drafts) out[d.week_start] = Math.round(((out[d.week_start] ?? 0) + d.distance_km) * 100) / 100
    return out
}
const slot = (drafts: readonly WorkoutDraft[], week: string, n: number) => drafts.find(d => d.week_start === week && d.slot === n)
const asRows = (drafts: readonly WorkoutDraft[], status: (d: WorkoutDraft) => PlanWorkout['status']): PlanWorkout[] =>
    drafts.map(d => ({ ...d, status: status(d) }))

// A half marathon on Sunday 11 April 2027, started Monday 23 November 2026 at VDOT 45.
const HALF: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-23', fitness: fitness(45, '2026-11-10') }
const half = generatePlan({ plan: HALF, hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [] })

describe('generatePlan: a half-marathon plan across winter', () => {
    it('lays out base, build, peak, taper and a recovery week', () => {
        expect(half.weeks.map(w => w.phase)).toEqual([
            'base', 'base', 'base', 'base', 'base', 'base', 'base', 'base',
            'build', 'build', 'build', 'build', 'build', 'build',
            'peak', 'peak', 'peak', 'peak', 'taper', 'taper', 'recovery',
        ])
    })

    it('gives winter weeks two treadmill runs and summer weeks three outdoor runs', () => {
        expect(half.drafts.filter(d => d.week_start === '2026-11-30').map(d => [d.slot, d.environment])).toEqual([[1, 'treadmill'], [2, 'treadmill']])
        expect(half.drafts.filter(d => d.week_start === '2027-03-01').map(d => [d.slot, d.environment])).toEqual([[1, 'outdoor'], [2, 'outdoor'], [3, 'outdoor']])
    })

    it('ramps each week within its caps', () => {
        expect(Object.values(totals(half.drafts))).toEqual([
            23.41, 19.77, 21.6, 16.77, 23.39, 22.69, 24.89, 18.27,
            24.89, 23.19, 24.89, 18.27, 24.89, 23.19,
            28.53, 31, 34.04, 37, 25.53, 31.36, 17.1,
        ])
    })

    it('grows the long run by at most min(+1 km, ×1.10), holding it to 90 minutes on the treadmill', () => {
        // VDOT 45: E slow is 382 s/km, so the treadmill cap is 14.14 km.
        expect(half.treadmillCapKm).toBeCloseTo(14.14, 2)
        expect(half.weeks.map(w => slot(half.drafts, w.week_start, 2)!.distance_km)).toEqual([
            11, 12, 12, 9, 12.5, 13.5, 14, 10.5, 14, 14, 14, 10.5, 14, 14,
            14, 15, 16, 17, 11.5, 5.13, 6.84,
        ])
    })

    it('cuts back every fourth week: the long run to 75% and the quality run one step back', () => {
        expect(slot(half.drafts, '2026-12-14', 2)!.distance_km).toBe(9) // 75% of 12
        expect(slot(half.drafts, '2026-12-14', 1)!.title).toBe('3×4 min')
        expect(slot(half.drafts, '2027-02-08', 1)!.title).toBe('3×4 min')
    })

    it('alternates long and long-finish runs in peak', () => {
        expect(['2027-03-01', '2027-03-08', '2027-03-15', '2027-03-22'].map(w => slot(half.drafts, w, 2)!.title)).toEqual([
            'Long run 14 km', 'Long run 15 km, last 3 km at goal pace', 'Long run 16 km', 'Long run 17 km, last 5 km at goal pace',
        ])
    })

    it('tapers to 70% and then 50% of the peak week', () => {
        const t = totals(half.drafts)
        expect(t['2027-03-29']).toBeLessThanOrEqual(0.7 * t['2027-03-22'])
        const raceWeekOthers = half.drafts.filter(d => d.week_start === '2027-04-05' && d.kind !== 'race').reduce((s, d) => s + d.distance_km, 0)
        expect(raceWeekOthers).toBeLessThanOrEqual(0.5 * t['2027-03-22'])
    })

    it('puts the race, outdoors, in slot 1 of race week, with easy strides and an easy run around it', () => {
        expect(half.drafts.filter(d => d.week_start === '2027-04-05').map(d => [d.slot, d.kind, d.environment, d.intensity, d.title])).toEqual([
            [1, 'race', 'outdoor', 'hard', 'Race: half marathon'],
            [2, 'easy_strides', 'outdoor', 'easy', 'Easy 30 min + strides'],
            [3, 'easy', 'outdoor', 'easy', 'Easy 30 min'],
        ])
    })

    it('ends with a recovery week of easy runs only', () => {
        expect(half.drafts.filter(d => d.week_start === '2027-04-12').map(d => [d.kind, d.est_minutes])).toEqual([
            ['recovery', 30], ['recovery', 40], ['recovery', 30],
        ])
    })
})

describe('generatePlan: a 10K plan from February', () => {
    const plan: GeneratePlan = { kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-06-13', start_week: '2027-02-01', fitness: fitness(45, '2027-01-25') }
    const tenK = generatePlan({ plan, hr: HR, fromWeek: '2027-02-01', volume: { recent_weekly_km: 24, longest_30d_km: 11 }, existing: [] })

    it('allows 20% growth in the week slot 3 is added back', () => {
        const t = totals(tenK.drafts)
        // 2027-02-22 is a cutback, so the base is 2027-02-15's 22.6 km.
        expect(t['2027-02-15']).toBe(22.6)
        expect(t['2027-03-01']).toBe(27)
        expect(t['2027-03-01']).toBeGreaterThan(1.1 * 22.6)
        expect(t['2027-03-01']).toBeLessThanOrEqual(1.2 * 22.6)
    })

    it('opens the outdoor season with a time trial, and repeats it once the anchor is 8 weeks old', () => {
        expect(tenK.drafts.filter(d => d.kind === 'time_trial').map(d => [d.week_start, d.phase, d.environment])).toEqual([
            ['2027-03-01', 'base', 'outdoor'], ['2027-05-03', 'build', 'outdoor'],
        ])
    })

    it('regenerates from a later week without touching completed workouts, re-anchoring on actual runs', () => {
        const existing = asRows(tenK.drafts, d => (d.week_start < '2027-03-15' || (d.week_start === '2027-03-15' && d.slot === 3) ? 'completed' : 'planned'))
        const again = generatePlan({ plan: { ...plan, fitness: fitness(46.5, '2027-03-02') }, hr: HR, fromWeek: '2027-03-15', volume: { recent_weekly_km: 27, longest_30d_km: 12 }, existing })
        expect(again.drafts.every(d => d.week_start >= '2027-03-15')).toBe(true)
        expect(again.drafts.filter(d => d.week_start === '2027-03-15').map(d => d.slot)).toEqual([1, 2])
        // The first regenerated week's long run grows from the longest run of the last 30 days, 12 km.
        expect(slot(again.drafts, '2027-03-15', 2)!.distance_km).toBe(13)
        // New paces: VDOT 46.5's 3×10 is longer than VDOT 45's.
        expect(slot(again.drafts, '2027-03-29', 1)!.distance_km).toBe(11.19)
    })
})

describe('generatePlan: a re-anchor keeps the time trials already placed', () => {
    it('regenerates after an anchor-age trial without skipping a ramp step', () => {
        // Anchored on 2026-02-10, the 2026-04-13 base week is 62 days on, so its quality run is a time trial.
        const plan: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2026-10-25', start_week: '2026-04-06', fitness: fitness(45, '2026-02-10') }
        const volume = { recent_weekly_km: 25, longest_30d_km: 12 }
        const full = generatePlan({ plan, hr: HR, fromWeek: '2026-04-06', volume, existing: [] })
        expect(slot(full.drafts, '2026-04-13', 1)!.kind).toBe('time_trial')
        // The trial's result, Wednesday 15 April, re-anchors; the plan regenerates from next Monday.
        const from = '2026-04-20'
        const again = generatePlan({
            plan: { ...plan, fitness: fitness(45, '2026-04-15') }, hr: HR, fromWeek: from, volume,
            existing: asRows(full.drafts, d => (d.week_start < from ? 'completed' : 'planned')),
        })
        const sessions = (drafts: readonly WorkoutDraft[]) => drafts.filter(d => d.slot === 1 && d.week_start >= from).map(d => `${d.week_start} ${d.title}`)
        // 2026-05-11 is the first full-size intervals turn after the trial took one: still 3×4, as in the full plan.
        expect(sessions(again.drafts).slice(0, 6)).toEqual([
            '2026-04-20 3×8 min', '2026-04-27 3×4 min', '2026-05-04 3×10 min', '2026-05-11 3×4 min', '2026-05-18 3×10 min', '2026-05-25 3×4 min',
        ])
        expect(sessions(again.drafts)).toEqual(sessions(full.drafts))
    })
})

describe('generatePlan: short plans', () => {
    const short = (distance: 'half' | '5k' | '10k', raceDate: string, goal: number) => generatePlan({
        plan: { kind: 'race', distance, goal_seconds: goal, race_date: raceDate, start_week: '2026-11-23', fitness: fitness(45, '2026-11-10') },
        hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 20, longest_30d_km: 9 }, existing: [],
    })

    it('makes a plan of three weeks or fewer all taper, with 3×1 km at goal pace before race week', () => {
        const plan = short('5k', '2026-12-13', 1400)
        expect(plan.weeks.map(w => w.phase)).toEqual(['taper', 'taper', 'taper', 'recovery'])
        expect(plan.drafts.filter(d => d.slot === 1).map(d => d.title)).toEqual(['3×1 km at goal pace', '3×1 km at goal pace', 'Race: 5K', 'Recovery run 30 min'])
    })

    it('keeps a winter race outdoors', () => {
        const plan = short('half', '2026-12-06', 6000)
        expect(slot(plan.drafts, '2026-11-30', 1)).toMatchObject({ kind: 'race', environment: 'outdoor' })
        expect(slot(plan.drafts, '2026-11-30', 2)).toMatchObject({ kind: 'easy_strides', environment: 'treadmill' })
    })

    it('shortens base first: a 7-week 10K plan is 2 build, 4 peak and race week', () => {
        expect(short('10k', '2027-01-10', 2900).weeks.map(w => w.phase)).toEqual(['build', 'build', 'peak', 'peak', 'peak', 'peak', 'taper', 'recovery'])
    })
})

describe('generatePlan: maintenance', () => {
    const maintenance = (startWeek: string, date: string): GeneratePlan => ({
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: startWeek, fitness: fitness(45, date),
    })

    it('generates four weeks: a distance block whose long run grows 1 km a week, then a cutback', () => {
        const plan = generatePlan({ plan: maintenance('2027-04-26', '2027-04-10'), hr: HR, fromWeek: '2027-04-26', volume: { recent_weekly_km: 25, longest_30d_km: 12 }, existing: [] })
        expect(plan.weeks.map(w => [w.week_start, w.phase, w.cutback])).toEqual([
            ['2027-04-26', 'maintenance_distance', false], ['2027-05-03', 'maintenance_distance', false],
            ['2027-05-10', 'maintenance_distance', false], ['2027-05-17', 'maintenance_distance', true],
        ])
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([13, 14, 15, 11])
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 3)!.distance_km)).toEqual([4, 4.5, 5, 4])
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 1)!.title)).toEqual(['2×10 min', '3×4 min', '2×10 min', '3×4 min'])
    })

    it('alternates distance and pace blocks as it is extended, with a time trial ending each pace block', () => {
        const plan = maintenance('2027-02-01', '2027-01-20')
        const first = generatePlan({ plan, hr: HR, fromWeek: '2027-02-01', volume: { recent_weekly_km: 20, longest_30d_km: 9 }, existing: [] })
        const second = generatePlan({ plan, hr: HR, fromWeek: '2027-03-01', volume: { recent_weekly_km: 24, longest_30d_km: 13 }, existing: asRows(first.drafts, () => 'completed') })
        const third = generatePlan({
            plan, hr: HR, fromWeek: '2027-03-29', volume: { recent_weekly_km: 27, longest_30d_km: 14 },
            existing: [...asRows(first.drafts, () => 'completed'), ...asRows(second.drafts, () => 'completed')],
        })
        expect([first, second, third].map(p => p.weeks[0].phase)).toEqual(['maintenance_distance', 'maintenance_pace', 'maintenance_distance'])
        expect(second.drafts.filter(d => d.slot === 1).map(d => d.title)).toEqual(['3×10 min', '4×4 min', '3×10 min', '5K time trial'])
        // A pace block holds the long run.
        expect(second.weeks.slice(0, 3).map(w => slot(second.drafts, w.week_start, 2)!.distance_km)).toEqual([13, 13, 13])
        // A winter time trial would run on the treadmill; this one falls in March, outdoors.
        expect(slot(second.drafts, '2027-03-22', 1)).toMatchObject({ kind: 'time_trial', environment: 'outdoor' })
        // Back to distance: the long run climbs to the 16 km ceiling and stops.
        expect(third.weeks.slice(0, 3).map(w => slot(third.drafts, w.week_start, 2)!.distance_km)).toEqual([15, 16, 16])
    })

    it('makes every block a pace block once the long run is at its ceiling', () => {
        const plan = generatePlan({ plan: maintenance('2027-06-07', '2027-06-01'), hr: HR, fromWeek: '2027-06-07', volume: { recent_weekly_km: 40, longest_30d_km: 16 }, existing: [] })
        expect(plan.weeks.every(w => w.phase === 'maintenance_pace')).toBe(true)
        expect(plan.weeks.slice(0, 3).map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([16, 16, 16])
    })

    it('starts after a race with a distance block at 70% of the peak long run', () => {
        const plan = generatePlan({
            plan: { ...maintenance('2027-04-19', '2027-04-11'), adjustments: { after_race: { peak_long_km: 17, week: '2027-04-19' } } },
            hr: HR, fromWeek: '2027-04-19', volume: { recent_weekly_km: 30, longest_30d_km: 21.1 }, existing: [],
        })
        expect(plan.weeks[0].phase).toBe('maintenance_distance')
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([11.5, 12.5, 13.5, 10])
    })

    it('keeps the after-race cap when that first week is generated again before it starts (W14)', () => {
        const after = { ...maintenance('2027-04-19', '2027-04-11'), adjustments: { after_race: { peak_long_km: 17, week: '2027-04-19' } } }
        const volume = { recent_weekly_km: 30, longest_30d_km: 21.1 }
        const first = generatePlan({ plan: after, hr: HR, fromWeek: '2027-04-19', volume, existing: [] })
        // An HR change or a Running-tab save regenerates from the same week: the rows exist, all planned.
        const again = generatePlan({ plan: after, hr: { ...HR, max: 188 }, fromWeek: '2027-04-19', volume, existing: asRows(first.drafts, () => 'planned') })
        expect(again.weeks[0].phase).toBe('maintenance_distance')
        expect(slot(again.drafts, '2027-04-19', 2)!.distance_km).toBe(11.5)
        // Without the stored cap the same regeneration starts from the 30-day longest run instead.
        const uncapped = generatePlan({ plan: maintenance('2027-04-19', '2027-04-11'), hr: HR, fromWeek: '2027-04-19', volume, existing: asRows(first.drafts, () => 'planned') })
        expect(slot(uncapped.drafts, '2027-04-19', 2)!.distance_km).toBeGreaterThan(11.5)
    })
})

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
})

describe('generatePlan: a winter taper or cutback after a summer long run', () => {
    // VDOT 38: E slow is 436 s/km, so the treadmill cap is 5400 / 436 = 12.385 km, floored to 12.
    const volume = { recent_weekly_km: 35, longest_30d_km: 15 }

    it('holds a treadmill taper long run to 90 minutes', () => {
        // Race week 2026-12-07 and taper week −1 2026-11-30 are winter; the peak weeks are November's.
        const plan: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 7000, race_date: '2026-12-13', start_week: '2026-08-24', fitness: fitness(38, '2026-08-20') }
        const run = () => generatePlan({ plan, hr: HR, fromWeek: '2026-08-24', volume, existing: [] })
        expect(run).not.toThrow()
        const tapered = run()
        expect(tapered.treadmillCapKm).toBeCloseTo(12.385, 3)
        // The last peak week's long run is 18 km outdoors; 70% of it, 12.5 km, is over the treadmill cap.
        expect(slot(tapered.drafts, '2026-11-23', 2)).toMatchObject({ environment: 'outdoor', distance_km: 18 })
        expect(slot(tapered.drafts, '2026-11-30', 2)).toMatchObject({ phase: 'taper', environment: 'treadmill', distance_km: 12 })
        expect(slot(tapered.drafts, '2026-11-30', 2)!.distance_km).toBe(floorHalf(tapered.treadmillCapKm))
    })

    it('holds a treadmill cutback long run to 90 minutes', () => {
        // 2026-11-30 is the plan's twelfth week, a base cutback, and the first winter week.
        const plan: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 7000, race_date: '2027-04-11', start_week: '2026-09-14', fitness: fitness(38, '2026-09-10') }
        const run = () => generatePlan({ plan, hr: HR, fromWeek: '2026-09-14', volume, existing: [] })
        expect(run).not.toThrow()
        const cut = run()
        // 75% of the previous week's 18 km outdoor long run, 13.5 km, is over the treadmill cap.
        expect(slot(cut.drafts, '2026-11-23', 2)).toMatchObject({ environment: 'outdoor', distance_km: 18 })
        expect(cut.weeks.find(w => w.week_start === '2026-11-30')).toMatchObject({ phase: 'base', cutback: true, season: 'winter' })
        expect(slot(cut.drafts, '2026-11-30', 2)).toMatchObject({ environment: 'treadmill', distance_km: 12 })
        expect(slot(cut.drafts, '2026-11-30', 2)!.distance_km).toBe(floorHalf(cut.treadmillCapKm))
    })
})

describe('generatePlan: invariants', () => {
    it('throws when the plan it would leave breaks an invariant', () => {
        // A completed slot 3 in a winter week cannot exist; keeping it breaks invariant 1.
        const bad: PlanWorkout = { ...slot(half.drafts, '2026-11-30', 1)!, slot: 3, status: 'completed' }
        const input: GenerateInput = { plan: HALF, hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [bad] }
        expect(() => generatePlan(input)).toThrow(PlanInvariantError)
        expect(() => generatePlan(input)).toThrow('1: week 2026-11-30 has slots 1,2,3; winter needs 1,2')
    })

    it('renders pace-only targets without HR', () => {
        const noHr = generatePlan({ plan: HALF, hr: { max: null, rest: null, lthr: null }, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [] })
        expect(slot(noHr.drafts, '2026-11-23', 1)!.notes).toBe('2 km easy (5:19–6:22/km). 3 × 6 min at 4:38–4:51/km, 2 min easy jog. 1.5 km easy.')
    })
})

describe('generatePlan: a restarted cutback rhythm (Wave 3 R2)', () => {
    // A maintenance plan from Monday 2 March 2026: four summer weeks, the first block a distance block.
    const MAINT: GeneratePlan = {
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-03-02', fitness: fitness(45, '2026-02-20'),
    }
    const volume = { recent_weekly_km: 24, longest_30d_km: 10 }

    it('makes the restart week a cutback and starts a new block the week after', () => {
        const usual = generatePlan({ plan: MAINT, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(usual.weeks.map(w => [w.phase, w.cutback])).toEqual([
            ['maintenance_distance', false], ['maintenance_distance', false], ['maintenance_distance', false], ['maintenance_distance', true],
        ])
        // Without the rhythm in the invariants this throws: the cutback's long run would reset the chain.
        const restarted = generatePlan({ plan: { ...MAINT, adjustments: { rhythm_from: '2026-03-09' } }, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(restarted.weeks.map(w => [w.phase, w.cutback])).toEqual([
            ['maintenance_distance', false], ['maintenance_distance', true], ['maintenance_pace', false], ['maintenance_pace', false],
        ])
        expect(slot(restarted.drafts, '2026-03-09', 2)!.distance_km).toBeLessThan(slot(restarted.drafts, '2026-03-02', 2)!.distance_km)
    })
})

describe('generatePlan: a held progression (Wave 3 R2)', () => {
    const MAINT: GeneratePlan = {
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-03-02', fitness: fitness(45, '2026-02-20'),
    }
    const volume = { recent_weekly_km: 24, longest_30d_km: 10 }
    const hold = { from_week: '2026-03-02', until_week: '2026-03-09', km: 22, long_km: 10 }

    it('keeps the long run at the held level and the weeks smaller while the hold lasts, then grows again', () => {
        const usual = generatePlan({ plan: MAINT, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        const held = generatePlan({ plan: { ...MAINT, adjustments: { hold } }, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(slot(usual.drafts, '2026-03-02', 2)!.distance_km).toBe(11)
        for (const week of ['2026-03-02', '2026-03-09']) {
            expect(slot(held.drafts, week, 2)!.distance_km).toBe(10)
            expect(totals(held.drafts)[week]).toBeLessThan(totals(usual.drafts)[week])
        }
        expect(slot(held.drafts, '2026-03-16', 2)!.distance_km).toBeGreaterThan(10)
    })

    it('sizes a cutback week inside a hold from the held week before it, so it stays under the hold', () => {
        const winter = { recent_weekly_km: 22, longest_30d_km: 10 }
        expect(half.weeks.find(w => w.week_start === '2026-12-14')!.cutback).toBe(true)
        // Held from the week of 30 November, as hold_progression would set it that week.
        const covering = {
            from_week: '2026-12-07', until_week: '2026-12-14',
            km: totals(half.drafts)['2026-11-30'], long_km: slot(half.drafts, '2026-11-30', 2)!.distance_km,
        }
        const held = generatePlan({ plan: { ...HALF, adjustments: { hold: covering } }, hr: HR, fromWeek: '2026-11-23', volume: winter, existing: [] })
        expect(held.weeks.find(w => w.week_start === '2026-12-14')!.cutback).toBe(true)
        expect(totals(held.drafts)['2026-12-14']).toBeLessThanOrEqual(covering.km)
        expect(slot(held.drafts, '2026-12-14', 2)!.distance_km).toBeLessThanOrEqual(covering.long_km)
    })

    it('ignores a hold that has ended', () => {
        const ended = { ...hold, from_week: '2026-02-16', until_week: '2026-02-23' }
        const usual = generatePlan({ plan: MAINT, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        const after = generatePlan({ plan: { ...MAINT, adjustments: { hold: ended } }, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(after.drafts).toEqual(usual.drafts)
    })
})

describe('structureContext', () => {
    it('renders with the plan\'s zones, its environment and, for a race plan, the goal pace', () => {
        const ctx = structureContext(HALF, HR, {}, 'treadmill')
        expect(ctx).toMatchObject({ environment: 'treadmill', vdot: 45, goalPace: 284 })
        expect(ctx.zones.hr.easy_cap).toBe(153)
        expect(structureContext({ ...HALF, kind: 'maintenance', distance: null, goal_seconds: null, race_date: null }, HR, {}, 'outdoor').goalPace).toBeNull()
    })
})

describe('generatePlan: a long finish always fits its run (Wave 4 W12)', () => {
    // A half marathon six weeks out from a small base: the peak's long runs are short.
    const SHORT: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 6600, race_date: '2027-05-09', start_week: '2027-03-29', fitness: fitness(42, '2027-03-20') }
    const plan = generatePlan({ plan: SHORT, hr: HR, fromWeek: '2027-03-29', volume: { recent_weekly_km: 14, longest_30d_km: 6 }, existing: [] })

    it('keeps every long finish to at most half its long run, and every step longer than 0 m', () => {
        const finishes = plan.drafts.filter(d => d.kind === 'long_finish')
        expect(finishes.length).toBeGreaterThan(0)
        for (const d of finishes) {
            const [steady, finish] = d.structure.segments[0].steps
            expect(finish.distance_m!).toBeLessThanOrEqual((steady.distance_m! + finish.distance_m!) / 2)
        }
        for (const d of plan.drafts) {
            for (const step of d.structure.segments.flatMap(s => s.steps)) {
                expect((step.distance_m ?? 0) > 0 || (step.seconds ?? 0) > 0).toBe(true)
            }
        }
    })
})
