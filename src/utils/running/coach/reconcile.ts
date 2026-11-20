import { isTreadmillSport } from '@/utils/garmin/sports'
import type { LapRow } from '@/utils/garmin/types'
import { anchorFromResult } from '@/utils/running/plan/anchor'
import {
    EARLY_RUN_MIN_COMPLETION, MISSED_GRACE_DAYS, PEAK_LONG_KM, RACE_DISTANCE_M, RACE_DISTANCE_TOLERANCE,
    TIME_TRIAL_DISTANCE_TOLERANCE, TIME_TRIAL_M, TIME_TRIAL_MIN_VDOT_FRACTION,
} from '@/utils/running/plan/constants'
import { addDays, addWeeks, daysBetween, nextMonday, weekStartOf } from '@/utils/running/plan/season'
import type { Fitness, RaceDistance, RunningPlanRow, RunningWorkoutRow, WorkoutActual } from '@/utils/running/plan/types'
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
    plan: Pick<RunningPlanRow, 'kind' | 'distance' | 'race_date' | 'start_week' | 'fitness'>
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly ReconcileSession[]
    /** Running activities with laps synced and not yet reviewed. */
    activities: readonly ReconcileActivity[]
    /** The local date of every running activity on record, for detraining gaps. */
    runDates: readonly string[]
    /** The local date of every running activity whose laps have not synced yet: its week is never marked missed (final review F2). */
    pendingDates: readonly string[]
}

/** How a run found its workout: a planned session's link, the week fallback, or a row that already carried the run (a retry). */
export type MatchVia = 'session' | 'week' | 'existing'

export type AppliedStep =
    | { step: 'match'; garmin_activity_id: number; workout_id: string; via: MatchVia }
    | { step: 'unplanned'; garmin_activity_id: number }
    | { step: 'held'; garmin_activity_id: number; reason: 'race_day' }
    | { step: 'missed'; workout_id: string }
    | { step: 'reanchor'; garmin_activity_id: number; source: 'time_trial' | 'race'; vdot_from: number; vdot_to: number }
    | { step: 'reanchor_skipped'; garmin_activity_id: number; reason: 'no 5 km of laps' | 'no result' | 'newer anchor' | 'implausibly slow' | 'already anchored' }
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
 * The caller's `eligible` lets a run take a workout whose session is dated after it only when the run covers it (Wave 2c C11, C18).
 * In the week fallback an eligible race or time trial comes before a closer
 * distance: `eligible` has already proven the run reads as one (final review
 * F1). Runs are taken oldest first, so an earlier run claims its workout first.
 */
export function matchActivities(
    activities: readonly ReconcileActivity[],
    workouts: readonly RunningWorkoutRow[],
    sessions: readonly ReconcileSession[],
    // Required (Wave 2b): with a default of "anything goes" a caller that forgot it sent any run to a race or trial row.
    eligible: (run: ReconcileActivity, workout: RunningWorkoutRow, via: 'session' | 'week') => boolean,
): { matches: (Match & { via: MatchVia })[]; unplanned: number[] } {
    const open = new Map(workouts.filter(w => w.status === 'planned').map(w => [w.id, w]))
    const matches: (Match & { via: MatchVia })[] = []
    const unplanned: number[] = []

    // A row that already carries one of these runs is that run's match (a retry): neither is free again.
    const byId = new Map(activities.map(a => [a.garmin_activity_id, a]))
    const claimed = new Set<number>()
    for (const w of workouts) {
        if (w.status === 'planned' || w.garmin_activity_id === null || w.garmin_activity_id === undefined) continue
        const activity = byId.get(w.garmin_activity_id)
        if (!activity || claimed.has(activity.garmin_activity_id)) continue
        claimed.add(activity.garmin_activity_id)
        matches.push({ workout_id: w.id, garmin_activity_id: activity.garmin_activity_id, actual: actualOf(activity), via: 'existing' })
    }

    for (const activity of sortRuns(activities.filter(a => !claimed.has(a.garmin_activity_id)))) {
        const km = activity.distance_km ?? 0
        const linked = sessions
            .filter(s => s.planned_date === activity.date)
            .map(s => open.get(s.running_workout_id))
            .filter((w): w is RunningWorkoutRow => w !== undefined && eligible(activity, w, 'session'))
        let pick = closest(linked, km)
        let via: 'session' | 'week' = 'session'
        if (!pick) {
            const week = [...open.values()].filter(w => w.week_start === weekStartOf(activity.date) && eligible(activity, w, 'week'))
            pick = closest(week.filter(w => w.kind === 'race' || w.kind === 'time_trial'), km) ?? closest(week, km)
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

/**
 * 2. Missed: a planned workout that nothing matched, once its week ended
 * MISSED_GRACE_DAYS ago, and never while a run of its week is still waiting
 * for its laps (`pendingDates`). Missed is irreversible for a race, so a
 * failed activities or lap fetch must not decide it (final review F2). Never moved.
 */
export function missedWorkouts(workouts: readonly RunningWorkoutRow[], matched: ReadonlySet<string>, today: string, pendingDates: readonly string[]): string[] {
    const pendingWeeks = new Set(pendingDates.map(weekStartOf))
    return workouts
        .filter(w => w.status === 'planned' && !matched.has(w.id) && addDays(w.week_start, 7 + MISSED_GRACE_DAYS) <= today && !pendingWeeks.has(w.week_start))
        .map(w => w.id)
}

/**
 * The structured work step's laps, as runs of consecutive laps: ACTIVE or
 * INTERVAL laps that carry the same step index. A rep boundary is a RECOVERY
 * lap (spike §8), so an interval or 3×10 session's reps are separate runs and
 * never add up to a trial (B4). The final stop lap carries no index.
 */
function workStepRuns(sorted: readonly ReconcileLap[]): ReconcileLap[][] {
    const runs: ReconcileLap[][] = []
    let current: ReconcileLap[] = []
    for (const l of sorted) {
        const work = l.wkt_step_index !== null && (l.intensity_type === 'ACTIVE' || l.intensity_type === 'INTERVAL')
        if (work && current.length > 0 && current[current.length - 1].wkt_step_index === l.wkt_step_index) {
            current.push(l)
            continue
        }
        if (current.length > 0) runs.push(current)
        current = work ? [l] : []
    }
    if (current.length > 0) runs.push(current)
    return runs
}

/**
 * 3. A time trial's result. Outdoors: the longest contiguous run of the
 * structured work step when there is one, else the fastest run of consecutive
 * laps covering 5 km. On the treadmill the belt is the authority: the work-step
 * run (or, unstructured, the lap) closest to 5 km, scored as exactly 5,000 m. A
 * distance outside the tolerance (D11, Task 14 review) is no result: a
 * forgotten lap press must not score a 1 km lap as 5 km.
 */
export function timeTrialResult(laps: readonly ReconcileLap[], treadmill: boolean): Result | null {
    const sorted = [...laps].sort((a, b) => a.lap_index - b.lap_index)
    const steps = workStepRuns(sorted)
    if (treadmill) {
        const candidates = steps.length > 0 ? steps : sorted.map(l => [l])
        const best = candidates
            .filter(c => sum(c, 'distance_m') > 0)
            .sort((a, b) => Math.abs(sum(a, 'distance_m') - TIME_TRIAL_M) - Math.abs(sum(b, 'distance_m') - TIME_TRIAL_M))[0]
        if (!best || Math.abs(sum(best, 'distance_m') - TIME_TRIAL_M) > TIME_TRIAL_M * TIME_TRIAL_DISTANCE_TOLERANCE) return null
        return { distance_m: TIME_TRIAL_M, seconds: Math.round(sum(best, 'duration_seconds')) }
    }
    if (steps.length > 0) {
        const longest = [...steps].sort((a, b) => sum(b, 'distance_m') - sum(a, 'distance_m'))[0]
        const metres = sum(longest, 'distance_m')
        if (metres < TIME_TRIAL_M * (1 - TIME_TRIAL_DISTANCE_TOLERANCE)) return null
        return { distance_m: Math.round(metres), seconds: Math.round(sum(longest, 'duration_seconds')) }
    }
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

/**
 * 3. A race's result: the whole activity's elapsed time, scored at the race's
 * official distance, because races are measured courses and GPS reads 1–3%
 * long. No result without a positive time, or when the watch distance is more
 * than RACE_DISTANCE_TOLERANCE off the official one (final review F1).
 */
export function raceResult(activity: ReconcileActivity, distance: RaceDistance): Result | null {
    const official = RACE_DISTANCE_M[distance]
    const watch = activity.laps.length > 0
        ? { metres: sum(activity.laps, 'distance_m'), seconds: Math.round(sum(activity.laps, 'duration_seconds')) }
        : activity.distance_km !== null && activity.duration_minutes !== null
            ? { metres: activity.distance_km * 1000, seconds: activity.duration_minutes * 60 }
            : null
    // Written as !(x ok) so a NaN fails too.
    if (!watch || !(watch.seconds > 0) || !Number.isFinite(watch.seconds)) return null
    if (!(Math.abs(watch.metres - official) <= official * RACE_DISTANCE_TOLERANCE)) return null
    return { distance_m: official, seconds: watch.seconds }
}

/**
 * The race's distance. The plan's while it is a race plan; after the
 * transition (a retry replaying the race) the plan has none, so the official
 * distance nearest the race row's.
 */
function raceDistanceOf(plan: ReconcileInput['plan'], race: RunningWorkoutRow): RaceDistance {
    if (plan.distance) return plan.distance
    const off = (d: RaceDistance) => Math.abs(RACE_DISTANCE_M[d] - race.distance_km * 1000)
    return (Object.keys(RACE_DISTANCE_M) as RaceDistance[]).sort((a, b) => off(a) - off(b))[0]
}

/**
 * The race-day run that can be the race: the one closest to the official
 * distance, ties to the lower id, and only one within RACE_DISTANCE_TOLERANCE
 * of it. A run with no distance never is (B2). Null on any other day.
 */
function raceDayRun(runs: readonly ReconcileActivity[], plan: ReconcileInput['plan']): number | null {
    if (!plan.race_date || !plan.distance) return null
    const official = RACE_DISTANCE_M[plan.distance]
    const metres = (r: ReconcileActivity) => {
        const km = actualOf(r).distance_km
        return km === null ? null : km * 1000
    }
    const near = runs
        .filter(r => r.date === plan.race_date)
        .map(r => ({ r, m: metres(r) }))
        .filter((x): x is { r: ReconcileActivity; m: number } => x.m !== null && Math.abs(x.m - official) <= official * RACE_DISTANCE_TOLERANCE)
        .sort((a, b) => Math.abs(a.m - official) - Math.abs(b.m - official) || a.r.garmin_activity_id - b.r.garmin_activity_id)
    return near[0]?.r.garmin_activity_id ?? null
}

/** The plan's race: the race row in race week. A race of an earlier goal is history (B5). */
export function raceRowOf(workouts: readonly RunningWorkoutRow[], plan: ReconcileInput['plan']): RunningWorkoutRow | undefined {
    if (!plan.race_date) return undefined
    const raceWeek = weekStartOf(plan.race_date)
    return workouts.find(w => w.kind === 'race' && w.week_start === raceWeek)
}

/**
 * 4. The days from the latest of the previous run's date, the anchor's date
 * and the last detraining, to `date`: a run the day before counts 1. Null
 * when that start is not before `date`.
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

/** The VDOT a run reads as a time trial, or null when it has no readable trial. */
function trialVdot(activity: ReconcileActivity): number | null {
    const treadmill = isTreadmillSport(activity.sport)
    const result = timeTrialResult(activity.laps, treadmill)
    if (!result) return null
    return anchorFromResult({ source: 'time_trial', ...result, date: activity.date, environment: treadmill ? 'treadmill' : 'outdoor' }).vdot
}

function peakLongKm(workouts: readonly RunningWorkoutRow[], plan: ReconcileInput['plan']): number {
    // A retry sees the maintenance rows a crashed attempt wrote; they are not the race plan's peak.
    const longs = workouts.filter(w => w.week_start >= plan.start_week && w.slot === 2 && (w.kind === 'long' || w.kind === 'long_finish') && !w.phase.startsWith('maintenance'))
    const peak = longs.filter(w => w.phase === 'peak')
    const pool = peak.length > 0 ? peak : longs
    if (pool.length > 0) return Math.max(...pool.map(w => w.distance_km))
    return plan.distance ? PEAK_LONG_KM[plan.distance] : 0
}

export function reconcile(input: ReconcileInput): ReconcileOutcome {
    const applied: AppliedStep[] = []
    const byId = new Map(input.workouts.map(w => [w.id, w]))
    // A run a row already carries (a retry) is that row's match, never the race-day pick.
    const carried = new Set(input.workouts.filter(w => w.status !== 'planned').map(w => w.garmin_activity_id).filter((id): id is number => id !== null && id !== undefined))

    // B2: race-day runs wait until the day after the race, and until every race-day run has its laps,
    // so the race row sees all of them at once. A held run is neither matched nor stamped. A run a
    // row already carries (a retry) is resolved and never held.
    const raceDay = input.plan.kind === 'race' ? input.plan.race_date : null
    const holding = raceDay !== null && (input.today <= raceDay || input.pendingDates.includes(raceDay))
    const held = holding ? input.activities.filter(a => a.date === raceDay && !carried.has(a.garmin_activity_id)) : []
    const runs = sortRuns(input.activities.filter(a => !held.includes(a)))
    for (const a of sortRuns(held)) applied.push({ step: 'held', garmin_activity_id: a.garmin_activity_id, reason: 'race_day' })
    const byActivity = new Map(runs.map(a => [a.garmin_activity_id, a]))

    // 1. Match. The guards keep a run from taking a workout it cannot be: one promised to a later day's
    // session that the run does not cover (D14, revised by Wave 2c's C11 and C18), the race on any day but race day or by
    // any race-day run but the one closest to the race distance, or a trial it did not run like one.
    const linkDates = new Map<string, string[]>()
    for (const s of input.sessions) linkDates.set(s.running_workout_id, [...(linkDates.get(s.running_workout_id) ?? []), s.planned_date])
    const raceRun = raceDayRun(runs.filter(r => !carried.has(r.garmin_activity_id)), input.plan)
    const eligible = (run: ReconcileActivity, workout: RunningWorkoutRow, via: 'session' | 'week'): boolean => {
        // C11 and C18 (Wave 2c): a run done before its session's day is that workout done early, so it
        // takes it through the week fallback, but only when it covers EARLY_RUN_MIN_COMPLETION of the
        // prescribed distance: an extra short run never takes a later run's place. A link to an earlier
        // day never blocks: that session passed without its run, and a later run in its week may be it.
        const doneEarly = via === 'week' && (linkDates.get(workout.id) ?? []).some(d => d > run.date)
        if (doneEarly && (run.distance_km ?? 0) < EARLY_RUN_MIN_COMPLETION * workout.distance_km) return false
        if (workout.kind === 'race') return run.garmin_activity_id === raceRun
        if (workout.kind === 'time_trial' && via === 'week') {
            const vdot = trialVdot(run)
            return vdot !== null && Number.isFinite(vdot) && vdot >= TIME_TRIAL_MIN_VDOT_FRACTION * input.plan.fitness.vdot
        }
        return true
    }
    const { matches, unplanned } = matchActivities(runs, input.workouts, input.sessions, eligible)
    for (const m of matches) applied.push({ step: 'match', garmin_activity_id: m.garmin_activity_id, workout_id: m.workout_id, via: m.via })
    for (const id of unplanned) applied.push({ step: 'unplanned', garmin_activity_id: id })

    // 2. Missed.
    const missed = missedWorkouts(input.workouts, new Set(matches.map(m => m.workout_id)), input.today, input.pendingDates)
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
        const result = workout.kind === 'race' ? raceResult(activity, raceDistanceOf(input.plan, workout)) : timeTrialResult(activity.laps, treadmill)
        if (!result) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: workout.kind === 'race' ? 'no result' : 'no 5 km of laps' })
            continue
        }
        const anchor = anchorFromResult({ source: workout.kind, ...result, date: activity.date, environment: treadmill ? 'treadmill' : 'outdoor' })
        // A 0 s time scores an infinite VDOT, which every comparison below would wave through (final review F1).
        if (!Number.isFinite(anchor.vdot)) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: 'no result' })
            continue
        }
        // A retry replays a result a crashed attempt already stored: it is the anchor, so leave the fitness
        // alone (re-anchoring would undo a detraining written after it and regenerate over the after-race block).
        if (fitness.source === anchor.source && fitness.date === anchor.date && fitness.distance_m === anchor.distance_m && fitness.seconds === anchor.seconds) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: 'already anchored' })
            reanchored.add(activity.garmin_activity_id)
            continue
        }
        // §6.2: the most recent result wins, and a manual one wins a same-date tie (D6).
        if (activity.date < fitness.date || (activity.date === fitness.date && fitness.source === 'manual')) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: 'newer anchor' })
            continue
        }
        if (workout.kind === 'time_trial' && !(anchor.vdot >= TIME_TRIAL_MIN_VDOT_FRACTION * fitness.vdot)) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: 'implausibly slow' })
            continue
        }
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
        // Keyed on the race row's status, set this run or an earlier one, so a retry still transitions.
        const race = raceRowOf(input.workouts, input.plan)
        const completed = race && (race.status === 'completed' || matches.some(m => m.workout_id === race.id))
        const wasMissed = race && (race.status === 'missed' || missed.includes(race.id))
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
