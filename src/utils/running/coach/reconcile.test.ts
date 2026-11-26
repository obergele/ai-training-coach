import { describe, it, expect } from 'vitest'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import { mapLaps } from '@/utils/garmin/mapping'
import type { Fitness, Phase, RunningWorkoutRow, Slot, WorkoutKind } from '@/utils/running/plan/types'
import {
    actualOf, gapBefore, matchActivities, missedWorkouts, raceResult, raceRowOf, reconcile, timeTrialResult,
    type ReconcileActivity, type ReconcileInput, type ReconcileLap,
} from './reconcile'

function workout(id: string, week_start: string, slot: Slot, kind: WorkoutKind, distance_km: number, phase: Phase = 'base'): RunningWorkoutRow {
    return {
        id, user_id: 'u', plan_id: 'p', week_start, slot, phase, environment: 'outdoor', kind, intensity: 'easy',
        distance_km, est_minutes: 60, structure: { segments: [] }, title: kind, notes: '', status: 'planned',
        garmin_activity_id: null, actual: null, source: 'generator',
    }
}

function run(id: number, date: string, km: number, extra: Partial<ReconcileActivity> = {}): ReconcileActivity {
    return { garmin_activity_id: id, date, sport: 'running', distance_km: km, duration_minutes: Math.round(km * 6), avg_hr: 150, laps: [], ...extra }
}

const lap = (lap_index: number, distance_m: number, duration_seconds: number, intensity_type: string | null = null, wkt_step_index: number | null = null): ReconcileLap =>
    ({ lap_index, distance_m, duration_seconds, moving_seconds: duration_seconds, intensity_type, wkt_step_index })

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-10-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

/** Every row in these tests is from this Monday on: the plan's own weeks (B5). */
const START = '2026-10-05'
const any = () => true

/** Every number anywhere in `value`, to prove none is NaN or infinite. */
const numbersIn = (value: unknown): number[] =>
    typeof value === 'number' ? [value] : value !== null && typeof value === 'object' ? Object.values(value).flatMap(numbersIn) : []

// Last week (16 Nov) and this week (23 Nov); today is Thursday 26 November 2026.
const WORKOUTS = [
    workout('w1', '2026-11-16', 1, 'tempo', 9.9), workout('w2', '2026-11-16', 2, 'long', 12), workout('w3', '2026-11-16', 3, 'easy_strides', 6),
    workout('w4', '2026-11-23', 1, 'intervals', 9.7), workout('w5', '2026-11-23', 2, 'long', 13), workout('w6', '2026-11-23', 3, 'easy_strides', 6.5),
]

describe('matchActivities', () => {
    it('pairs runs with the closest planned workout of their week, oldest run first', () => {
        const { matches, unplanned } = matchActivities([run(2, '2026-11-22', 12.3), run(1, '2026-11-17', 10.1)], WORKOUTS, [], any)
        expect(matches.map(m => [m.garmin_activity_id, m.workout_id, m.via])).toEqual([[1, 'w1', 'week'], [2, 'w2', 'week']])
        expect(unplanned).toEqual([])
    })

    it('takes the workout behind a planned session on the run\'s date first', () => {
        const { matches } = matchActivities([run(3, '2026-11-24', 6.4)], WORKOUTS, [{ planned_date: '2026-11-24', running_workout_id: 'w4' }], any)
        expect(matches.map(m => [m.workout_id, m.via])).toEqual([['w4', 'session']])
    })

    it('breaks a distance tie toward the lower slot', () => {
        const { matches } = matchActivities([run(4, '2026-11-25', 9.75)], [workout('a', '2026-11-23', 3, 'easy_strides', 9.8), workout('b', '2026-11-23', 1, 'tempo', 9.7)], [], any)
        expect(matches[0].workout_id).toBe('b')
    })

    it('leaves a run with no planned workout in its week unplanned, and never reuses a workout', () => {
        const { matches, unplanned } = matchActivities([run(5, '2026-11-09', 5), run(6, '2026-11-24', 13), run(7, '2026-11-24', 13.1)], [workout('w5', '2026-11-23', 2, 'long', 13)], [], any)
        expect(matches.map(m => m.garmin_activity_id)).toEqual([6])
        expect(unplanned).toEqual([5, 7])
    })

    it('records the matched run as actual', () => {
        const laps = mapLaps('u', 9, splitsOutdoor, '2026-11-24T08:00:00Z')
        expect(actualOf(run(9, '2026-11-24', 13.38, { laps }))).toEqual({
            distance_km: 13.38, moving_seconds: 5843, pace_s_per_km: 437, avg_hr: 150, flags: [],
        })
        expect(actualOf(run(9, '2026-11-24', 8, { duration_minutes: 48 }))).toEqual({
            distance_km: 8, moving_seconds: 2880, pace_s_per_km: 360, avg_hr: 150, flags: [],
        })
    })
})

describe('missedWorkouts', () => {
    it('marks a planned workout missed once its week has ended and the grace days have passed, and never one of this week', () => {
        expect(missedWorkouts(WORKOUTS, new Set(['w1', 'w2']), '2026-11-26', [])).toEqual(['w3'])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-11-22', [])).toEqual([])
        // Final review F2: MISSED_GRACE_DAYS (2) after the week ends, so Wednesday, not Monday.
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-11-23', [])).toEqual([])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-11-24', [])).toEqual([])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-11-25', [])).toEqual(['w1', 'w2', 'w3'])
    })

    it('never marks missed a workout whose week holds a run still waiting for its laps', () => {
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-12-10', ['2026-11-18'])).toEqual(['w4', 'w5', 'w6'])
        // A Sunday run holds its own week, a Monday run the next one.
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-12-10', ['2026-11-22'])).toEqual(['w4', 'w5', 'w6'])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-12-10', ['2026-11-23'])).toEqual(['w1', 'w2', 'w3'])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-12-10', ['2026-11-30'])).toEqual(['w1', 'w2', 'w3', 'w4', 'w5', 'w6'])
    })
})

describe('results', () => {
    it('reads an outdoor structured time trial from its work step, leaving out the stop lap', () => {
        const laps = [
            lap(1, 2000, 700, 'WARMUP', 0),
            ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)),
            lap(7, 1500, 540, 'COOLDOWN', 2),
            lap(8, 4, 2, 'ACTIVE', null),
        ]
        expect(timeTrialResult(laps, false)).toEqual({ distance_m: 5000, seconds: 1350 })
    })

    it('never reads an interval or 3×10 session as a trial: reps split by recovery laps are not 5 km (B4)', () => {
        // The owner's 3×10: three reps of two auto-laps each (1.83, 1.71, 1.58 km), RECOVERY laps between.
        const threeByTen = mapLaps('u', 1, splits3x10, '2026-11-24T08:00:00Z')
        expect(timeTrialResult(threeByTen, false)).toBeNull()
        expect(timeTrialResult(threeByTen, true)).toBeNull()
        // 6 × 1 km at interval pace: 6 km of work laps in total, never more than 1 km in a row.
        const sixByOne = [lap(1, 2000, 700, 'WARMUP', 0)]
        for (let rep = 0; rep < 6; rep++) sixByOne.push(lap(2 + rep * 2, 1000, 230, 'INTERVAL', 1), lap(3 + rep * 2, 300, 120, 'RECOVERY', 2))
        expect(timeTrialResult(sixByOne, false)).toBeNull()
        expect(timeTrialResult(sixByOne, true)).toBeNull()
    })

    it('reads an auto-lapped outdoor time trial as the fastest 5 km of consecutive laps', () => {
        const laps = mapLaps('u', 1, splitsOutdoor, '2026-11-24T08:00:00Z')
        expect(timeTrialResult(laps, false)).toEqual({ distance_m: 5000, seconds: 1895 })
        const faster = [lap(1, 2000, 760), lap(2, 1000, 280), lap(3, 1000, 270), lap(4, 1000, 272), lap(5, 1000, 268), lap(6, 1000, 275), lap(7, 1500, 600)]
        expect(timeTrialResult(faster, false)).toEqual({ distance_m: 5000, seconds: 1365 })
    })

    it('scores the treadmill lap closest to 5 km as exactly 5,000 m', () => {
        const laps = [lap(1, 2000, 720), lap(2, 5040, 1260), lap(3, 1500, 560)]
        expect(timeTrialResult(laps, true)).toEqual({ distance_m: 5000, seconds: 1260 })
    })

    it('finds no result without 5 km of laps', () => {
        expect(timeTrialResult([lap(1, 3000, 900)], false)).toBeNull()
        expect(timeTrialResult([], true)).toBeNull()
    })

    it('accepts a treadmill lap within the tolerance of 5 km and scores it as 5,000 m', () => {
        expect(timeTrialResult([lap(1, 5300, 1300)], true)).toEqual({ distance_m: 5000, seconds: 1300 })
    })

    it('finds no treadmill result in a run auto-lapped at 1 km or a single 3 km lap', () => {
        const auto = [1, 2, 3, 4, 5, 6, 7, 8].map(i => lap(i, 1000, 330))
        expect(timeTrialResult(auto, true)).toBeNull()
        expect(timeTrialResult([lap(1, 3000, 900)], true)).toBeNull()
    })

    it('finds no result in an outdoor structured work step of 3 km', () => {
        const laps = [lap(1, 2000, 700, 'WARMUP', 0), lap(2, 3000, 800, 'ACTIVE', 1), lap(3, 1500, 540, 'COOLDOWN', 2)]
        expect(timeTrialResult(laps, false)).toBeNull()
    })

    it('accepts a treadmill trial 500 m either side of 5 km, and nothing further', () => {
        expect(timeTrialResult([lap(1, 4500, 1100)], true)).toEqual({ distance_m: 5000, seconds: 1100 })
        expect(timeTrialResult([lap(1, 5500, 1400)], true)).toEqual({ distance_m: 5000, seconds: 1400 })
        expect(timeTrialResult([lap(1, 4499, 1100)], true)).toBeNull()
        expect(timeTrialResult([lap(1, 5501, 1400)], true)).toBeNull()
    })

    it('accepts an outdoor structured work step of 4,500 m, and not one metre less', () => {
        const step = (metres: number) => [lap(1, 2000, 700, 'WARMUP', 0), lap(2, metres, 1250, 'ACTIVE', 1), lap(3, 1500, 540, 'COOLDOWN', 2)]
        expect(timeTrialResult(step(4500), false)).toEqual({ distance_m: 4500, seconds: 1250 })
        expect(timeTrialResult(step(4499), false)).toBeNull()
    })

    it('reads a race as the whole activity, scored at its official distance', () => {
        // Final review F1c: races are measured courses and GPS reads long, so the official distance, with the elapsed time.
        expect(raceResult(run(1, '2026-11-29', 21.1, { laps: [lap(1, 10000, 2900), lap(2, 11120, 3250)] }), 'half')).toEqual({ distance_m: 21097.5, seconds: 6150 })
        expect(raceResult(run(1, '2026-11-29', 10, { duration_minutes: 47 }), '10k')).toEqual({ distance_m: 10000, seconds: 2820 })
    })

    it('finds no race result without a time, or with a watch distance more than 10% off the official one', () => {
        const at = (metres: number, seconds = 2700) => run(1, '2026-11-29', metres / 1000, { laps: [lap(1, metres, seconds)] })
        expect(raceResult(at(9000), '10k')).toEqual({ distance_m: 10000, seconds: 2700 })
        expect(raceResult(at(11000), '10k')).toEqual({ distance_m: 10000, seconds: 2700 })
        expect(raceResult(at(8999), '10k')).toBeNull()
        expect(raceResult(at(11001), '10k')).toBeNull()
        expect(raceResult(at(10000, 0), '10k')).toBeNull()
        expect(raceResult(run(1, '2026-11-29', 10, { laps: [{ ...lap(1, 10000, 0), duration_seconds: null }] }), '10k')).toBeNull()
        expect(raceResult(run(1, '2026-11-29', 10, { duration_minutes: 0 }), '10k')).toBeNull()
    })
})

describe('gapBefore', () => {
    it('counts from the later of the previous run, the anchor and the last detraining', () => {
        expect(gapBefore('2026-11-24', ['2026-10-01', '2026-11-12', '2026-11-24'], FITNESS)).toBe(12)
        expect(gapBefore('2026-11-24', ['2026-10-01'], FITNESS)).toBe(35)
        expect(gapBefore('2026-11-24', ['2026-10-01'], { ...FITNESS, last_detrain_on: '2026-11-20' })).toBe(4)
        expect(gapBefore('2026-10-15', [], FITNESS)).toBeNull()
    })
})

describe('reconcile', () => {
    const input = (over: Partial<ReconcileInput>): ReconcileInput => ({
        today: '2026-11-26',
        plan: { kind: 'race', distance: 'half', race_date: '2027-04-11', start_week: START, fitness: FITNESS },
        workouts: WORKOUTS,
        sessions: [],
        activities: [],
        runDates: [],
        pendingDates: [],
        ...over,
    })

    it('matches, marks missed and lists every step', () => {
        const out = reconcile(input({ activities: [run(1, '2026-11-17', 10.1), run(2, '2026-11-22', 12.3)], runDates: ['2026-11-15', '2026-11-17', '2026-11-22'] }))
        expect(out.applied).toEqual([
            { step: 'match', garmin_activity_id: 1, workout_id: 'w1', via: 'week' },
            { step: 'match', garmin_activity_id: 2, workout_id: 'w2', via: 'week' },
            { step: 'missed', workout_id: 'w3' },
        ])
        expect(out).toMatchObject({ missed: ['w3'], fitnessChanged: false, transition: null, regenerateFrom: null, reviewed: [1, 2] })
    })

    it('re-anchors on a completed time trial and regenerates from next Monday', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const laps = [lap(1, 2000, 700, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)), lap(7, 1500, 540, 'COOLDOWN', 2), lap(8, 3, 2, 'ACTIVE', null)]
        const out = reconcile(input({ workouts: [trial], activities: [run(8, '2026-11-25', 8.5, { laps })], runDates: ['2026-11-22', '2026-11-25'] }))
        expect(out.fitness).toEqual({
            vdot: 43.4, source: 'time_trial', distance_m: 5000, seconds: 1350, date: '2026-11-25', confidence: 'high',
            last_raise_on: null, last_reanchor_on: '2026-11-26', last_detrain_on: null,
        })
        expect(out.applied).toContainEqual({ step: 'reanchor', garmin_activity_id: 8, source: 'time_trial', vdot_from: 45, vdot_to: 43.4 })
        expect(out.regenerateFrom).toBe('2026-11-30')
    })

    it('skips a re-anchor it cannot read, and says so', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        // Ruling 3c: through the week fallback a run without a readable trial no longer takes the workout, so the session link carries it here.
        const out = reconcile(input({
            workouts: [trial], sessions: [{ planned_date: '2026-11-25', running_workout_id: 'tt' }],
            activities: [run(8, '2026-11-25', 3, { laps: [lap(1, 3000, 900)] })], runDates: ['2026-11-22', '2026-11-25'],
        }))
        expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'no 5 km of laps' })
        expect(out.fitnessChanged).toBe(false)
    })

    it('re-anchors a corrected treadmill time trial on its belt distance, and skips the same run uncorrected (treadmill belt speeds §7.3)', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const laps = [lap(1, 2000, 700, 'WARMUP', 0), lap(2, 5600, 1500, 'ACTIVE', 1), lap(3, 1500, 540, 'COOLDOWN', 2)]
        const go = (corrected: boolean) => reconcile(input({
            workouts: [trial], sessions: [{ planned_date: '2026-11-25', running_workout_id: 'tt' }],
            activities: [run(8, '2026-11-25', 9.1, { sport: 'treadmill_running', laps, ...(corrected ? { corrected: true } : {}) })], runDates: ['2026-11-22', '2026-11-25'],
        }))
        const done = go(true)
        expect(done.applied).toContainEqual(expect.objectContaining({ step: 'reanchor', garmin_activity_id: 8 }))
        expect(done.fitness).toMatchObject({ source: 'time_trial', distance_m: 5600, seconds: 1500 })
        expect(go(false).applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'no 5 km of laps' })
    })

    it('never detrains a run that re-anchors, even after a gap of 10 days or more (D6)', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const laps = [lap(1, 2000, 700, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)), lap(7, 1500, 540, 'COOLDOWN', 2), lap(8, 3, 2, 'ACTIVE', null)]
        // 13 days since the previous run, and the anchor is older still: a detraining gap.
        const out = reconcile(input({ workouts: [trial], activities: [run(8, '2026-11-25', 8.5, { laps })], runDates: ['2026-11-12', '2026-11-25'] }))
        expect(out.applied.filter(s => s.step === 'reanchor' || s.step === 'detraining')).toEqual([
            { step: 'reanchor', garmin_activity_id: 8, source: 'time_trial', vdot_from: 45, vdot_to: 43.4 },
        ])
        expect(out.fitness).toMatchObject({ vdot: 43.4, date: '2026-11-25', last_detrain_on: null })
    })

    it('lowers VDOT once for a gap of 10 days or more, on the first run after it', () => {
        const out = reconcile(input({
            activities: [run(3, '2026-11-24', 6.4), run(4, '2026-11-25', 6.5)],
            runDates: ['2026-10-01', '2026-11-12', '2026-11-24', '2026-11-25'],
        }))
        expect(out.applied.filter(s => s.step === 'detraining')).toEqual([
            { step: 'detraining', garmin_activity_id: 3, gap_days: 12, factor: expect.closeTo(0.979, 10), vdot_from: 45, vdot_to: 44.1 },
        ])
        expect(out.fitness).toMatchObject({ vdot: 44.1, last_detrain_on: '2026-11-24' })
        expect(out.regenerateFrom).toBe('2026-11-30')
    })

    it('turns a race plan into maintenance once the race is run, two weeks after race week', () => {
        const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
        const rows = [workout('p', '2026-11-09', 2, 'long', 17, 'peak'), workout('race', '2026-11-23', 1, 'race', 21.1, 'taper')]
        const raceRun = run(10, '2026-11-29', 21.1, { laps: [lap(1, 21100, 6000)] })
        const out = reconcile(input({ today: '2026-11-30', plan, workouts: rows, activities: [raceRun], runDates: ['2026-11-26', '2026-11-29'] }))
        expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 17 })
        expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
        expect(out.regenerateFrom).toBe('2026-12-07')
        expect(out.fitness).toMatchObject({ source: 'race', confidence: 'high', last_reanchor_on: '2026-11-30' })
    })

    it('turns a race plan into maintenance when the race is missed', () => {
        const plan = { kind: 'race' as const, distance: '10k' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
        // Final review F2: the Wednesday after race week, once MISSED_GRACE_DAYS have passed (was the Tuesday).
        const out = reconcile(input({ today: '2026-12-02', plan, workouts: [workout('race', '2026-11-23', 1, 'race', 10, 'taper')] }))
        expect(out.missed).toEqual(['race'])
        expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 14 })
        expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_missed', start_week: '2026-12-07' })
    })

    describe('which run takes a trial or the race, and which result re-anchors', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const trialLaps = [lap(1, 2000, 700, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)), lap(7, 1500, 540, 'COOLDOWN', 2)]
        const trialRun = (extra: Partial<ReconcileActivity> = {}) => run(8, '2026-11-25', 8.5, { laps: trialLaps, ...extra })
        const withFitness = (over: Partial<Fitness>) => ({ kind: 'race' as const, distance: 'half' as const, race_date: '2027-04-11', start_week: START, fitness: { ...FITNESS, ...over } })

        it('scores a treadmill re-anchor with medium confidence', () => {
            const laps = [lap(1, 2000, 700), lap(2, 5100, 1350), lap(3, 1500, 540)]
            const out = reconcile(input({ workouts: [trial], activities: [run(8, '2026-11-25', 8.6, { sport: 'treadmill_running', laps })], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.fitness).toMatchObject({ source: 'time_trial', distance_m: 5000, seconds: 1350, confidence: 'medium' })
        })

        it('keeps a same-date manual anchor and a manual anchor dated after the trial', () => {
            for (const date of ['2026-11-25', '2026-11-27']) {
                const out = reconcile(input({ plan: withFitness({ date, source: 'manual' }), workouts: [trial], activities: [trialRun()], runDates: ['2026-11-22', '2026-11-25'] }))
                expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'newer anchor' })
                expect(out.fitness.vdot).toBe(45)
                expect(out.fitnessChanged).toBe(false)
            }
        })

        it('replaces a same-date race predictor anchor with the trial', () => {
            const out = reconcile(input({ plan: withFitness({ date: '2026-11-25', source: 'race_predictor', confidence: 'low' }), workouts: [trial], activities: [trialRun()], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.fitness).toMatchObject({ vdot: 43.4, source: 'time_trial' })
        })

        it('does not let a race-week shakeout take the race, only the run on race day', () => {
            const rows = [workout('race', '2026-11-23', 1, 'race', 21.1, 'taper'), workout('w2', '2026-11-23', 2, 'easy', 10, 'taper'), workout('w3', '2026-11-23', 3, 'easy', 6, 'taper')]
            const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
            const before = [run(1, '2026-11-24', 10), run(2, '2026-11-25', 6), run(3, '2026-11-28', 3)]
            const shakeout = reconcile(input({ today: '2026-11-28', plan, workouts: rows, activities: before, runDates: ['2026-11-24', '2026-11-25', '2026-11-28'] }))
            expect(shakeout.matches.map(m => m.workout_id)).toEqual(['w2', 'w3'])
            expect(shakeout.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 3 })
            expect(shakeout.transition).toBeNull()
            const raceDay = reconcile(input({ today: '2026-11-30', plan, workouts: rows, activities: [...before, run(4, '2026-11-29', 21, { laps: [lap(1, 21000, 6000)] })], runDates: ['2026-11-28', '2026-11-29'] }))
            expect(raceDay.matches.find(m => m.garmin_activity_id === 4)?.workout_id).toBe('race')
        })

        it('lets a run done a day early take its later-scheduled workout when it covers it (owner decision C18)', () => {
            const out = reconcile(input({ today: '2026-11-27', activities: [run(3, '2026-11-25', 12.8)], sessions: [{ planned_date: '2026-11-26', running_workout_id: 'w5' }], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.matches.map(m => m.workout_id)).toEqual(['w5'])
            expect(out.applied).toContainEqual({ step: 'match', garmin_activity_id: 3, workout_id: 'w5', via: 'week' })
        })

        it('never lets an extra short run take a workout scheduled later in its week (C18)', () => {
            const later = [
                { planned_date: '2026-11-25', running_workout_id: 'w4' },
                { planned_date: '2026-11-28', running_workout_id: 'w5' },
                { planned_date: '2026-11-27', running_workout_id: 'w6' },
            ]
            const out = reconcile(input({ today: '2026-11-27', activities: [run(3, '2026-11-24', 4)], sessions: later, runDates: ['2026-11-22', '2026-11-24'] }))
            expect(out.matches).toEqual([])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 3 })
        })

        it('gives an early run short of 80% of its later workout another workout instead (C18)', () => {
            // 10 km is 77% of the 13 km long run scheduled tomorrow: the closest workout it may take is the 9.7 km one.
            const out = reconcile(input({ today: '2026-11-27', activities: [run(3, '2026-11-25', 10)], sessions: [{ planned_date: '2026-11-26', running_workout_id: 'w5' }], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.matches.map(m => m.workout_id)).toEqual(['w4'])
        })

        it('lets a later run take a workout whose session passed without it (Wave 2c plan decision C11)', () => {
            const out = reconcile(input({ today: '2026-11-27', activities: [run(3, '2026-11-26', 9.7)], sessions: [{ planned_date: '2026-11-24', running_workout_id: 'w4' }], runDates: ['2026-11-22', '2026-11-26'] }))
            expect(out.matches.map(m => m.workout_id)).toEqual(['w4'])
            expect(out.applied).toContainEqual({ step: 'match', garmin_activity_id: 3, workout_id: 'w4', via: 'week' })
        })

        it('does not give an easy run in a trial week the time trial through the fallback', () => {
            const laps = [1, 2, 3, 4, 5, 6, 7, 8].map(i => lap(i, 1000, 360))
            const out = reconcile(input({ workouts: [trial], activities: [run(8, '2026-11-25', 8, { laps })], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.matches).toEqual([])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 8 })
        })

        it('matches a linked easy run to the trial but skips its re-anchor as implausibly slow', () => {
            const laps = [1, 2, 3, 4, 5, 6].map(i => lap(i, 1000, 380, 'ACTIVE', 1))
            const out = reconcile(input({
                workouts: [trial], sessions: [{ planned_date: '2026-11-25', running_workout_id: 'tt' }],
                activities: [run(8, '2026-11-25', 6, { laps })], runDates: ['2026-11-22', '2026-11-25'],
            }))
            expect(out.matches.map(m => m.workout_id)).toEqual(['tt'])
            expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'implausibly slow' })
            expect(out.fitnessChanged).toBe(false)
        })

        it('re-anchors again, without detraining, when the trial row already carries the run', () => {
            const done: RunningWorkoutRow = { ...trial, status: 'completed', garmin_activity_id: 8 }
            const out = reconcile(input({ workouts: [done], activities: [trialRun()], runDates: ['2026-11-01', '2026-11-25'] }))
            expect(out.applied).toContainEqual({ step: 'match', garmin_activity_id: 8, workout_id: 'tt', via: 'existing' })
            expect(out.applied.filter(s => s.step === 'reanchor')).toHaveLength(1)
            expect(out.applied.filter(s => s.step === 'detraining')).toEqual([])
            expect(out.fitness).toMatchObject({ vdot: 43.4, last_detrain_on: null })
        })

        it('still turns the plan into maintenance when the race row is already completed or missed', () => {
            const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
            const completed: RunningWorkoutRow = { ...workout('race', '2026-11-23', 1, 'race', 21.1, 'taper'), status: 'completed', garmin_activity_id: 10 }
            const raceRun = run(10, '2026-11-29', 21.1, { laps: [lap(1, 21100, 6000)] })
            const done = reconcile(input({ today: '2026-11-29', plan, workouts: [completed], activities: [raceRun], runDates: ['2026-11-29'] }))
            expect(done.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
            const missedRow: RunningWorkoutRow = { ...workout('race', '2026-11-23', 1, 'race', 21.1, 'taper'), status: 'missed' }
            const gone = reconcile(input({ today: '2026-12-01', plan, workouts: [missedRow] }))
            expect(gone.transition).not.toBeNull()
            expect(gone.applied).toContainEqual({ step: 'maintenance', reason: 'race_missed', start_week: '2026-12-07' })
        })
    })

    describe('fix round 1 of task 15: a retry replays what a crashed attempt stored', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const trialLaps = [lap(1, 2000, 700, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)), lap(7, 1500, 540, 'COOLDOWN', 2)]
        const stored: Fitness = {
            vdot: 43.4, source: 'time_trial', distance_m: 5000, seconds: 1350, date: '2026-11-25', confidence: 'high',
            last_raise_on: null, last_reanchor_on: '2026-11-26', last_detrain_on: null,
        }
        const done: RunningWorkoutRow = { ...trial, status: 'completed', garmin_activity_id: 8 }

        it('treats a result equal to the stored anchor as already anchored: no fitness change, no regeneration, no detraining', () => {
            const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2027-04-11', start_week: START, fitness: stored }
            const out = reconcile(input({ plan, workouts: [done], activities: [run(8, '2026-11-25', 8.5, { laps: trialLaps })], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'already anchored' })
            expect(out.applied.filter(s => s.step === 'reanchor' || s.step === 'detraining')).toEqual([])
            expect(out).toMatchObject({ fitness: stored, fitnessChanged: false, regenerateFrom: null, reviewed: [8] })
        })

        it('keeps the detrained VDOT when a trial and a later detrained run are retried after the fitness was written', () => {
            // First attempt: trial on 25 Nov re-anchored to 43.4; the run on 10 Dec, 15 days later, detrained it to 42.5.
            const detrained: Fitness = { ...stored, vdot: 42.5, last_detrain_on: '2026-12-10', last_reanchor_on: '2026-12-11' }
            const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2027-04-11', start_week: START, fitness: detrained }
            const out = reconcile(input({
                today: '2026-12-11', plan, workouts: [done],
                activities: [run(8, '2026-11-25', 8.5, { laps: trialLaps }), run(9, '2026-12-10', 6)],
                runDates: ['2026-11-22', '2026-11-25', '2026-12-10'],
            }))
            expect(out.fitness).toEqual(detrained)
            expect(out.fitnessChanged).toBe(false)
            expect(out.regenerateFrom).toBeNull()
            expect(out.applied.filter(s => s.step === 'reanchor' || s.step === 'detraining')).toEqual([])
        })

        it('ignores maintenance rows when it finds the peak long run', () => {
            const plan = { kind: 'race' as const, distance: '10k' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
            const rows: RunningWorkoutRow[] = [
                { ...workout('race', '2026-11-23', 1, 'race', 10, 'taper'), status: 'completed', garmin_activity_id: 10 },
                workout('l1', '2026-11-09', 2, 'long', 11, 'build'),
                workout('m1', '2026-12-07', 2, 'long', 6.5, 'maintenance_distance'),
                workout('m2', '2026-12-14', 2, 'long', 20, 'maintenance_pace'),
            ]
            const out = reconcile(input({ today: '2026-12-02', plan, workouts: rows, activities: [run(10, '2026-11-29', 10, { laps: [lap(1, 10000, 2700)] })], runDates: ['2026-11-29'] }))
            expect(out.transition?.peak_long_km).toBe(11)
            const none = reconcile(input({ today: '2026-12-02', plan, workouts: [rows[0], rows[2], rows[3]] }))
            expect(none.transition?.peak_long_km).toBe(14)
        })
    })

    describe('race and time-trial guards (final review F1)', () => {
        const racePlan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
        const raceRow = workout('race', '2026-11-23', 1, 'race', 21.1, 'taper')
        const raceDay = (activities: ReconcileActivity[], over: Partial<ReconcileInput> = {}) =>
            reconcile(input({ today: '2026-11-30', plan: racePlan, workouts: [raceRow], activities, runDates: ['2026-11-26', '2026-11-29'], ...over }))

        it('gives the race to the race-day run closest to the race distance, not to a warm-up with a lower id', () => {
            const warmUp = run(20, '2026-11-29', 2.1, { laps: [lap(1, 2100, 780)] })
            const race = run(21, '2026-11-29', 21.2, { laps: [lap(1, 10600, 3000), lap(2, 10600, 3000)] })
            const out = raceDay([warmUp, race])
            expect(out.matches.map(m => [m.garmin_activity_id, m.workout_id])).toEqual([[21, 'race']])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 20 })
            expect(out.applied.filter(s => s.step === 'reanchor' || s.step === 'reanchor_skipped')).toEqual([
                { step: 'reanchor', garmin_activity_id: 21, source: 'race', vdot_from: 45, vdot_to: 45.1 },
            ])
            expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
        })

        it('gives a run that reads as a trial the trial slot over a closer easy distance', () => {
            const rows = [workout('tt', '2026-11-23', 1, 'time_trial', 8.5), workout('l', '2026-11-23', 2, 'long', 13), workout('e', '2026-11-23', 3, 'easy', 8)]
            const laps = [lap(1, 2000, 700, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)), lap(7, 1200, 430, 'COOLDOWN', 2)]
            const out = reconcile(input({ workouts: rows, activities: [run(8, '2026-11-25', 8.2, { laps })], runDates: ['2026-11-22', '2026-11-25'] }))
            expect(out.matches.map(m => m.workout_id)).toEqual(['tt'])
            expect(out.applied).toContainEqual({ step: 'reanchor', garmin_activity_id: 8, source: 'time_trial', vdot_from: 45, vdot_to: 43.4 })
        })

        it('takes no result from a race with no time, without a NaN anywhere, and still turns the plan', () => {
            const noTime = (l: ReconcileLap): ReconcileLap => ({ ...l, duration_seconds: null, moving_seconds: null })
            const cases = [
                run(10, '2026-11-29', 21.1, { laps: [lap(1, 10000, 0), lap(2, 11100, 0)] }),
                run(10, '2026-11-29', 21.1, { laps: [noTime(lap(1, 10000, 0)), noTime(lap(2, 11100, 0))] }),
            ]
            for (const race of cases) {
                const out = raceDay([race])
                expect(out.matches.map(m => m.workout_id)).toEqual(['race'])
                expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 10, reason: 'no result' })
                expect(out.applied.some(s => s.step === 'reanchor')).toBe(false)
                expect(out).toMatchObject({ fitness: FITNESS, fitnessChanged: false })
                expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 18 })
                expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
                expect(numbersIn(out).filter(n => !Number.isFinite(n))).toEqual([])
            }
        })

        it('never gives the race to a race-day run more than 10% off the race distance, or with no distance (B2)', () => {
            const short = run(10, '2026-11-29', 15, { laps: [lap(1, 15000, 4500)] })
            const blank = run(11, '2026-11-29', 0, { distance_km: null, laps: [] })
            const out = raceDay([short, blank])
            expect(out.matches).toEqual([])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 10 })
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 11 })
            expect(out.transition).toBeNull()
        })

        it('scores a race at its official distance with the elapsed time, not at the GPS distance', () => {
            // 21.5 km on the watch in 5,700 s: VDOT 49.0 at the GPS distance, 47.9 at 21,097.5 m.
            const out = raceDay([run(10, '2026-11-29', 21.5, { laps: [lap(1, 10700, 2850), lap(2, 10800, 2850)] })])
            expect(out.applied).toContainEqual({ step: 'reanchor', garmin_activity_id: 10, source: 'race', vdot_from: 45, vdot_to: 47.9 })
            expect(out.fitness).toMatchObject({ vdot: 47.9, source: 'race', distance_m: 21097.5, seconds: 5700, date: '2026-11-29' })
        })

        it('reads a replayed race as already anchored after the plan became maintenance and lost its distance', () => {
            const stored: Fitness = { ...FITNESS, vdot: 47.9, source: 'race', distance_m: 21097.5, seconds: 5700, date: '2026-11-29', last_reanchor_on: '2026-11-29' }
            const out = reconcile(input({
                today: '2026-11-29', plan: { kind: 'maintenance', distance: null, race_date: null, start_week: START, fitness: stored },
                workouts: [{ ...raceRow, status: 'completed', garmin_activity_id: 10 }],
                activities: [run(10, '2026-11-29', 21.5, { laps: [lap(1, 10700, 2850), lap(2, 10800, 2850)] })], runDates: ['2026-11-26', '2026-11-29'],
            }))
            expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 10, reason: 'already anchored' })
            expect(out).toMatchObject({ fitness: stored, fitnessChanged: false, transition: null, regenerateFrom: null })
        })

        it('takes no result from a trial with no time, through a session link or a row that already carries it, and never gives it the trial through the week', () => {
            const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
            const timeless = [lap(1, 2000, 0, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 0, 'ACTIVE', 1)), lap(7, 1500, 0, 'COOLDOWN', 2)]
            const trialRun = () => run(8, '2026-11-25', 8.5, { laps: timeless })
            const runDates = ['2026-11-22', '2026-11-25']
            const linked = reconcile(input({ workouts: [trial], sessions: [{ planned_date: '2026-11-25', running_workout_id: 'tt' }], activities: [trialRun()], runDates }))
            const carried = reconcile(input({ workouts: [{ ...trial, status: 'completed', garmin_activity_id: 8 }], activities: [trialRun()], runDates }))
            for (const out of [linked, carried]) {
                expect(out.matches.map(m => m.workout_id)).toEqual(['tt'])
                expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'no result' })
                expect(out).toMatchObject({ fitness: FITNESS, fitnessChanged: false, regenerateFrom: null })
                expect(numbersIn(out).filter(n => !Number.isFinite(n))).toEqual([])
            }
            const week = reconcile(input({ workouts: [trial], activities: [trialRun()], runDates }))
            expect(week.matches).toEqual([])
            expect(week.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 8 })
        })
    })

    describe('missed, never before the week\'s runs have arrived (final review F2)', () => {
        it('marks nothing missed in a week where a run is still waiting for its laps', () => {
            const out = reconcile(input({ pendingDates: ['2026-11-18'] }))
            expect(out).toMatchObject({ missed: [], applied: [], reviewed: [], regenerateFrom: null })
        })

        it('does not mark a Sunday race missed on Monday or Tuesday, and does on Wednesday when no run came', () => {
            const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
            const rows = [workout('race', '2026-11-23', 1, 'race', 21.1, 'taper')]
            for (const today of ['2026-11-30', '2026-12-01']) {
                expect(reconcile(input({ today, plan, workouts: rows }))).toMatchObject({ missed: [], transition: null, applied: [] })
            }
            const wednesday = reconcile(input({ today: '2026-12-02', plan, workouts: rows }))
            expect(wednesday.missed).toEqual(['race'])
            expect(wednesday.applied).toContainEqual({ step: 'maintenance', reason: 'race_missed', start_week: '2026-12-07' })
        })
    })

    describe('the race-day hold and this plan\'s own rows (Wave 2b B2, B5)', () => {
        const racePlan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
        const raceRow = workout('race', '2026-11-23', 1, 'race', 21.1, 'taper')
        const warmUp = run(20, '2026-11-29', 2.1, { laps: [lap(1, 2100, 780)] })
        const race = run(21, '2026-11-29', 21.2, { laps: [lap(1, 10600, 3000), lap(2, 10600, 3000)] })

        it('holds every race-day run on race day itself, unmatched and unstamped', () => {
            const out = reconcile(input({ today: '2026-11-29', plan: racePlan, workouts: [raceRow], activities: [warmUp], runDates: ['2026-11-29'] }))
            expect(out.matches).toEqual([])
            expect(out.reviewed).toEqual([])
            expect(out.applied).toEqual([{ step: 'held', garmin_activity_id: 20, reason: 'race_day' }])
            expect(out.transition).toBeNull()
        })

        it('gives the race to the race run the day after, even when the warm-up synced a morning earlier', () => {
            const out = reconcile(input({ today: '2026-11-30', plan: racePlan, workouts: [raceRow], activities: [warmUp, race], runDates: ['2026-11-29'] }))
            expect(out.matches.map(m => [m.garmin_activity_id, m.workout_id])).toEqual([[21, 'race']])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 20 })
            expect(out.reviewed).toEqual([20, 21])
        })

        it('keeps holding race-day runs after race day while one of them still waits for its laps', () => {
            const out = reconcile(input({ today: '2026-11-30', plan: racePlan, workouts: [raceRow], activities: [warmUp], pendingDates: ['2026-11-29'], runDates: ['2026-11-29'] }))
            expect(out.matches).toEqual([])
            expect(out.reviewed).toEqual([])
            expect(out.applied).toEqual([{ step: 'held', garmin_activity_id: 20, reason: 'race_day' }])
        })

        it('holds nothing on a maintenance plan', () => {
            const maintenance = { kind: 'maintenance' as const, distance: null, race_date: null, start_week: START, fitness: FITNESS }
            // A run three days earlier, so the 2.1 km run is not also a detraining gap.
            const out = reconcile(input({ today: '2026-11-29', plan: maintenance, workouts: [], activities: [warmUp], runDates: ['2026-11-26', '2026-11-29'] }))
            expect(out.reviewed).toEqual([20])
            expect(out.applied).toEqual([{ step: 'unplanned', garmin_activity_id: 20 }])
        })

        it('finds the race in race week, never an earlier plan\'s completed race', () => {
            const oldRace = { ...workout('old', '2026-06-01', 1, 'race', 10, 'taper'), status: 'completed' as const, garmin_activity_id: 5 }
            const plan = { ...racePlan, race_date: '2027-04-11' }
            const out = reconcile(input({ plan, workouts: [oldRace, ...WORKOUTS], activities: [run(1, '2026-11-17', 10.1)], runDates: ['2026-11-15', '2026-11-17'] }))
            expect(out.transition).toBeNull()
            expect(out.applied.some(s => s.step === 'maintenance')).toBe(false)
            expect(raceRowOf([oldRace, ...WORKOUTS], plan)).toBeUndefined()
            expect(raceRowOf([oldRace, raceRow], racePlan)?.id).toBe('race')
        })

        it('takes the after-race long run from this plan\'s peak, not an earlier plan\'s', () => {
            const oldPeak = { ...workout('old-long', '2026-06-01', 2, 'long', 18, 'peak'), status: 'completed' as const }
            const thisPeak = workout('peak-long', '2026-11-09', 2, 'long', 11, 'peak')
            const fiveK = { ...racePlan, distance: '5k' as const }
            const fiveKRace = workout('race', '2026-11-23', 1, 'race', 5, 'taper')
            const out = reconcile(input({
                today: '2026-11-30', plan: fiveK, workouts: [oldPeak, thisPeak, fiveKRace],
                activities: [run(21, '2026-11-29', 5.05, { laps: [lap(1, 5050, 1300)] })], runDates: ['2026-11-26', '2026-11-29'],
            }))
            expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 11 })
        })
    })

    it('has nothing to do without new runs or ended weeks', () => {
        const out = reconcile(input({ today: '2026-11-18', workouts: WORKOUTS.slice(0, 3) }))
        expect(out).toMatchObject({ applied: [], reviewed: [], missed: [], regenerateFrom: null })
    })
})

describe('treadmill belt speeds (§7.3)', () => {
    it('scores a corrected treadmill trial on its belt distance and time, like an outdoor one', () => {
        const laps = [lap(1, 2000, 720, 'WARMUP', 0), lap(2, 5600, 1350, 'ACTIVE', 1), lap(3, 1500, 560, 'COOLDOWN', 2)]
        expect(timeTrialResult(laps, true)).toBeNull()
        expect(timeTrialResult(laps, true, true)).toEqual({ distance_m: 5600, seconds: 1350 })
    })

    it("marks a corrected run's actual with belt, and leaves an uncorrected one as it was", () => {
        expect(actualOf(run(1, '2026-10-06', 8.1, { sport: 'treadmill_running', corrected: true }))).toMatchObject({ distance_km: 8.1, belt: true })
        expect(actualOf(run(1, '2026-10-06', 8.1))).not.toHaveProperty('belt')
    })
})
