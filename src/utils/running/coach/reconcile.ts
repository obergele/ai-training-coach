import { isTreadmillSport } from '@/utils/garmin/sports'
import type { LapRow } from '@/utils/garmin/types'
import { anchorFromResult } from '@/utils/running/plan/anchor'
import { PEAK_LONG_KM, TIME_TRIAL_M } from '@/utils/running/plan/constants'
import { addDays, addWeeks, daysBetween, nextMonday, weekStartOf } from '@/utils/running/plan/season'
import type { Fitness, RunningPlanRow, RunningWorkoutRow, WorkoutActual } from '@/utils/running/plan/types'
import { detrainingFactor, isDetrainingGap, roundVdot } from '@/utils/running/plan/vdot'

/**
 * The Running Coach's code steps (running plan spec §7.2), as pure functions
 * over rows the stage has already read: match, missed, results (re-anchor),
 * detraining. The maintenance extension runs after regeneration and lives in
 * `plan/maintenance.ts` (`extensionFrom`). Each step is listed in `applied`.
 */

export type ReconcileLap = Pick<LapRow, 'lap_index' | 'duration_seconds' | 'moving_seconds' | 'distance_m' | 'intensity_type' | 'wkt_step_index'>

export type ReconcileActivity = {
    garmin_activity_id: number
    /** The local date the run started on. */
    date: string
    sport: string | null
    distance_km: number | null
    duration_minutes: number | null
    avg_hr: number | null
    laps: ReconcileLap[]
}

/** A live planned session that carries a running workout (written from Wave 2c). */
export type ReconcileSession = { planned_date: string; running_workout_id: string }

export type ReconcileInput = {
    today: string
    plan: Pick<RunningPlanRow, 'kind' | 'distance' | 'race_date' | 'fitness'>
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly ReconcileSession[]
    /** Running activities with laps synced and not yet reviewed. */
    activities: readonly ReconcileActivity[]
    /** The local date of every running activity on record, for detraining gaps. */
    runDates: readonly string[]
}

export type AppliedStep =
    | { step: 'match'; garmin_activity_id: number; workout_id: string; via: 'session' | 'week' }
    | { step: 'unplanned'; garmin_activity_id: number }
    | { step: 'missed'; workout_id: string }
    | { step: 'reanchor'; garmin_activity_id: number; source: 'time_trial' | 'race'; vdot_from: number; vdot_to: number }
    | { step: 'reanchor_skipped'; garmin_activity_id: number; reason: string }
    | { step: 'detraining'; garmin_activity_id: number; gap_days: number; factor: number; vdot_from: number; vdot_to: number }
    | { step: 'maintenance'; reason: 'race_completed' | 'race_missed'; start_week: string }
    | { step: 'regenerate'; from_week: string }
    | { step: 'extend'; from_week: string }

export type Match = { workout_id: string; garmin_activity_id: number; actual: WorkoutActual }

export type ReconcileOutcome = {
    matches: Match[]
    missed: string[]
    fitness: Fitness
    fitnessChanged: boolean
    /** A race plan whose race is done or missed becomes a maintenance plan from this week. */
    transition: { start_week: string; peak_long_km: number } | null
    regenerateFrom: string | null
    applied: AppliedStep[]
    /** Every activity processed, to be stamped `reviewed_at`. */
    reviewed: number[]
}

export type Result = { distance_m: number; seconds: number }

const sum = (laps: readonly ReconcileLap[], key: 'duration_seconds' | 'moving_seconds' | 'distance_m') =>
    laps.reduce((total, lap) => total + (lap[key] ?? 0), 0)

/** The matched run as `running_workouts.actual` (Wave 3 adds the signal flags). */
export function actualOf(activity: ReconcileActivity): WorkoutActual {
    const distanceKm = activity.distance_km ?? (activity.laps.length > 0 ? Math.round(sum(activity.laps, 'distance_m') / 10) / 100 : null)
    const moving = activity.laps.length > 0 ? Math.round(sum(activity.laps, 'moving_seconds'))
        : activity.duration_minutes !== null ? activity.duration_minutes * 60 : null
    return {
        distance_km: distanceKm,
        moving_seconds: moving,
        pace_s_per_km: distanceKm && moving ? Math.round(moving / distanceKm) : null,
        avg_hr: activity.avg_hr,
        flags: [],
    }
}

/** Closest prescribed distance to the run's; ties go to the lower slot. */
function closest(candidates: readonly RunningWorkoutRow[], km: number): RunningWorkoutRow | undefined {
    return [...candidates].sort((a, b) => Math.abs(a.distance_km - km) - Math.abs(b.distance_km - km) || a.slot - b.slot)[0]
}

/**
 * 1. Match: the session-linked workout on the run's date, else the unmatched
 * planned workout of the same week with the closest distance, else unplanned.
 * Runs are taken oldest first, so an earlier run claims its workout first.
 */
export function matchActivities(
    activities: readonly ReconcileActivity[],
    workouts: readonly RunningWorkoutRow[],
    sessions: readonly ReconcileSession[],
): { matches: (Match & { via: 'session' | 'week' })[]; unplanned: number[] } {
    const open = new Map(workouts.filter(w => w.status === 'planned').map(w => [w.id, w]))
    const matches: (Match & { via: 'session' | 'week' })[] = []
    const unplanned: number[] = []
    for (const activity of sortRuns(activities)) {
        const km = activity.distance_km ?? 0
        const linked = sessions
            .filter(s => s.planned_date === activity.date)
            .map(s => open.get(s.running_workout_id))
            .filter((w): w is RunningWorkoutRow => w !== undefined)
        let pick = closest(linked, km)
        let via: 'session' | 'week' = 'session'
        if (!pick) {
            pick = closest([...open.values()].filter(w => w.week_start === weekStartOf(activity.date)), km)
            via = 'week'
        }
        if (!pick) {
            unplanned.push(activity.garmin_activity_id)
            continue
        }
        open.delete(pick.id)
        matches.push({ workout_id: pick.id, garmin_activity_id: activity.garmin_activity_id, actual: actualOf(activity), via })
    }
    return { matches, unplanned }
}

/** 2. Missed: a planned workout whose week ended before today and that nothing matched. Never moved. */
export function missedWorkouts(workouts: readonly RunningWorkoutRow[], matched: ReadonlySet<string>, today: string): string[] {
    return workouts
        .filter(w => w.status === 'planned' && !matched.has(w.id) && addDays(w.week_start, 7) <= today)
        .map(w => w.id)
}

/** The structured work step's laps: ACTIVE or INTERVAL laps that carry a step index (the final stop lap has none). */
function workStepLaps(laps: readonly ReconcileLap[]): ReconcileLap[] {
    return laps.filter(l => l.wkt_step_index !== null && (l.intensity_type === 'ACTIVE' || l.intensity_type === 'INTERVAL'))
}

/**
 * 3. A time trial's result. Outdoors: the structured work step when there is
 * one, else the fastest run of consecutive laps covering 5 km. On the
 * treadmill the belt is the authority: the lap (or work step) closest to 5 km,
 * scored as exactly 5,000 m.
 */
export function timeTrialResult(laps: readonly ReconcileLap[], treadmill: boolean): Result | null {
    const sorted = [...laps].sort((a, b) => a.lap_index - b.lap_index)
    const step = workStepLaps(sorted)
    if (treadmill) {
        const candidates = step.length > 0 ? [step] : sorted.map(l => [l])
        const best = candidates
            .filter(c => sum(c, 'distance_m') > 0)
            .sort((a, b) => Math.abs(sum(a, 'distance_m') - TIME_TRIAL_M) - Math.abs(sum(b, 'distance_m') - TIME_TRIAL_M))[0]
        return best ? { distance_m: TIME_TRIAL_M, seconds: Math.round(sum(best, 'duration_seconds')) } : null
    }
    if (step.length > 0) return { distance_m: Math.round(sum(step, 'distance_m')), seconds: Math.round(sum(step, 'duration_seconds')) }
    let best: Result | null = null
    for (let i = 0; i < sorted.length; i++) {
        let metres = 0
        let seconds = 0
        for (let j = i; j < sorted.length; j++) {
            metres += sorted[j].distance_m ?? 0
            seconds += sorted[j].duration_seconds ?? 0
            if (metres >= TIME_TRIAL_M) {
                if (!best || seconds / metres < best.seconds / best.distance_m) best = { distance_m: Math.round(metres), seconds: Math.round(seconds) }
                break
            }
        }
    }
    return best
}

/** 3. A race's result: the whole activity. */
export function raceResult(activity: ReconcileActivity): Result | null {
    if (activity.laps.length > 0) return { distance_m: Math.round(sum(activity.laps, 'distance_m')), seconds: Math.round(sum(activity.laps, 'duration_seconds')) }
    if (activity.distance_km !== null && activity.duration_minutes !== null) return { distance_m: activity.distance_km * 1000, seconds: activity.duration_minutes * 60 }
    return null
}

/**
 * 4. The days without running before `date`, counted from the later of the
 * previous run, the anchor's date and the last detraining. Null when that
 * start is not before `date`.
 */
export function gapBefore(date: string, runDates: readonly string[], fitness: Fitness): number | null {
    const previous = runDates.filter(d => d < date).sort().at(-1) ?? null
    const start = [previous, fitness.date, fitness.last_detrain_on ?? null].filter((d): d is string => d !== null).sort().at(-1)
    if (!start || start >= date) return null
    return daysBetween(start, date)
}

function sortRuns<T extends { date: string; garmin_activity_id: number }>(runs: readonly T[]): T[] {
    return [...runs].sort((a, b) => (a.date === b.date ? a.garmin_activity_id - b.garmin_activity_id : a.date < b.date ? -1 : 1))
}

function peakLongKm(workouts: readonly RunningWorkoutRow[], plan: ReconcileInput['plan']): number {
    const longs = workouts.filter(w => w.slot === 2 && (w.kind === 'long' || w.kind === 'long_finish'))
    const peak = longs.filter(w => w.phase === 'peak')
    const pool = peak.length > 0 ? peak : longs
    if (pool.length > 0) return Math.max(...pool.map(w => w.distance_km))
    return plan.distance ? PEAK_LONG_KM[plan.distance] : 0
}

export function reconcile(input: ReconcileInput): ReconcileOutcome {
    const applied: AppliedStep[] = []
    const byId = new Map(input.workouts.map(w => [w.id, w]))
    const runs = sortRuns(input.activities)
    const byActivity = new Map(runs.map(a => [a.garmin_activity_id, a]))

    // 1. Match.
    const { matches, unplanned } = matchActivities(runs, input.workouts, input.sessions)
    for (const m of matches) applied.push({ step: 'match', garmin_activity_id: m.garmin_activity_id, workout_id: m.workout_id, via: m.via })
    for (const id of unplanned) applied.push({ step: 'unplanned', garmin_activity_id: id })

    // 2. Missed.
    const missed = missedWorkouts(input.workouts, new Set(matches.map(m => m.workout_id)), input.today)
    for (const id of missed) applied.push({ step: 'missed', workout_id: id })

    // 3. Results: a completed time trial or race re-anchors VDOT; the latest wins.
    let fitness = input.plan.fitness
    let fitnessChanged = false
    const reanchored = new Set<number>()
    for (const m of matches) {
        const workout = byId.get(m.workout_id)!
        if (workout.kind !== 'time_trial' && workout.kind !== 'race') continue
        const activity = byActivity.get(m.garmin_activity_id)!
        const treadmill = isTreadmillSport(activity.sport)
        const result = workout.kind === 'race' ? raceResult(activity) : timeTrialResult(activity.laps, treadmill)
        if (!result) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: 'no 5 km of laps' })
            continue
        }
        const anchor = anchorFromResult({ source: workout.kind, ...result, date: activity.date, environment: treadmill ? 'treadmill' : 'outdoor' })
        applied.push({ step: 'reanchor', garmin_activity_id: activity.garmin_activity_id, source: workout.kind, vdot_from: fitness.vdot, vdot_to: anchor.vdot })
        fitness = { ...anchor, last_raise_on: fitness.last_raise_on, last_reanchor_on: input.today, last_detrain_on: fitness.last_detrain_on ?? null }
        fitnessChanged = true
        reanchored.add(activity.garmin_activity_id)
    }

    // 4. Detraining, once per gap, on the first run after it; a re-anchoring result already measures it.
    for (const activity of runs) {
        if (reanchored.has(activity.garmin_activity_id)) continue
        const gap = gapBefore(activity.date, input.runDates, fitness)
        if (gap === null || !isDetrainingGap(gap)) continue
        const factor = detrainingFactor(gap)
        const vdot = roundVdot(fitness.vdot * factor)
        applied.push({ step: 'detraining', garmin_activity_id: activity.garmin_activity_id, gap_days: gap, factor, vdot_from: fitness.vdot, vdot_to: vdot })
        fitness = { ...fitness, vdot, last_detrain_on: activity.date }
        fitnessChanged = true
    }

    // A race plan whose race is done or missed becomes a maintenance plan (plan decision D12).
    let transition: ReconcileOutcome['transition'] = null
    if (input.plan.kind === 'race' && input.plan.race_date) {
        const race = input.workouts.find(w => w.kind === 'race' && w.status === 'planned')
        const completed = race && matches.some(m => m.workout_id === race.id)
        const wasMissed = race && missed.includes(race.id)
        if (race && (completed || wasMissed)) {
            const startWeek = [nextMonday(input.today), addWeeks(weekStartOf(input.plan.race_date), 2)].sort().at(-1)!
            transition = { start_week: startWeek, peak_long_km: peakLongKm(input.workouts, input.plan) }
            applied.push({ step: 'maintenance', reason: completed ? 'race_completed' : 'race_missed', start_week: startWeek })
        }
    }

    const regenerateFrom = transition ? transition.start_week : fitnessChanged ? nextMonday(input.today) : null
    if (regenerateFrom) applied.push({ step: 'regenerate', from_week: regenerateFrom })

    return {
        matches: matches.map(({ workout_id, garmin_activity_id, actual }) => ({ workout_id, garmin_activity_id, actual })),
        missed,
        fitness,
        fitnessChanged,
        transition,
        regenerateFrom,
        applied,
        reviewed: runs.map(a => a.garmin_activity_id),
    }
}
