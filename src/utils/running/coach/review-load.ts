import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import type { MetricsInput } from '@/utils/planner/agent/types'
import { isCorrected } from '@/utils/running/belt/distance'
import { REFERENCE_DAYS } from '@/utils/running/plan/constants'
import { loadGenerationInputs, loadLastTimePaces, loadWorkouts } from '@/utils/running/plan/persist'
import { addDays } from '@/utils/running/plan/season'
import type { RunningPlanRow, RunningWorkoutRow, VolumeInputs } from '@/utils/running/plan/types'
import type { LastTimePaces } from '@/utils/running/plan/zones'
import type { HistoryRun } from './history'
import type { ShapeKind, SignalLap } from './shape'

/**
 * The review's reads (running plan spec §7.1, §7.3, §7.4; Wave 3). Under the
 * caller's session. A failed read throws Error('<table> <step>: <code>'), and
 * the stage records failed_retryable. Nothing here logs.
 */

export const SIGNAL_LAP_COLUMNS = 'garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, avg_speed_mps, avg_hr, max_hr, avg_cadence, elevation_gain_m, intensity_type, wkt_step_index, belt_speed_mps, belt_distance_m'
/** Laps are read for this many activities at a time: a long auto-lapped run has 25-45 laps, so ten stay well under PostgREST's 1,000-row cap. */
const LAP_CHUNK = 10
/** §7.4: seven days of the Morning Coach's readiness rows. */
const READINESS_DAYS = 7
const READINESS_COLUMNS = 'date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status, sleep_score, sleep_minutes, body_battery_wake, stress_avg, training_readiness, training_status, acute_load, load_ratio, vo2max, steps'

/** A planned session that carries a running workout: R11 reads whether the coach softened it. */
export type ReviewSession = { planned_date: string; running_workout_id: string; intensity: string; notes: string | null; duration_minutes: number | null }

export type ReviewData = {
    workouts: RunningWorkoutRow[]
    sessions: ReviewSession[]
    history: HistoryRun[]
    readiness: MetricsInput[]
    volume: VolumeInputs
    restingMedian: number | null
    lastTime: LastTimePaces
}

const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))

/** NUMERIC comes back from PostgREST as a number here, but never trust it to (as persist.ts): coerce. */
export function toSignalLap(row: Record<string, unknown>): SignalLap {
    return {
        lap_index: Number(row.lap_index),
        duration_seconds: num(row.duration_seconds),
        moving_seconds: num(row.moving_seconds),
        // Treadmill belt speeds §7.1: the belt's distance and speed when the owner entered them.
        distance_m: num(row.belt_distance_m) ?? num(row.distance_m),
        avg_speed_mps: num(row.belt_speed_mps) ?? num(row.avg_speed_mps),
        avg_hr: num(row.avg_hr),
        max_hr: num(row.max_hr),
        avg_cadence: num(row.avg_cadence),
        elevation_gain_m: num(row.elevation_gain_m),
        intensity_type: (row.intensity_type as string | null) ?? null,
        wkt_step_index: num(row.wkt_step_index),
    }
}

/** The laps of these activities, grouped by activity, in lap order. */
export async function loadLaps(supabase: SupabaseClient, userId: string, ids: readonly number[]): Promise<Map<number, SignalLap[]>> {
    const out = new Map<number, SignalLap[]>()
    for (let i = 0; i < ids.length; i += LAP_CHUNK) {
        const { data, error } = await supabase
            .from('garmin_activity_laps')
            .select(SIGNAL_LAP_COLUMNS)
            .eq('user_id', userId)
            .in('garmin_activity_id', ids.slice(i, i + LAP_CHUNK))
            .order('garmin_activity_id')
            .order('lap_index')
        if (error) throw new Error(`garmin_activity_laps read: ${error.code}`)
        for (const row of (data ?? []) as Record<string, unknown>[]) {
            const id = Number(row.garmin_activity_id)
            out.set(id, [...(out.get(id) ?? []), toSignalLap(row)])
        }
    }
    return out
}

/** §7.1 (R3): the plan's missed workouts that no review has covered. Read first: a quiet morning reads nothing else. */
export async function loadUnreviewedMissedIds(supabase: SupabaseClient, userId: string, planId: string): Promise<string[]> {
    const { data, error } = await supabase
        .from('running_workouts')
        .select('id')
        .eq('user_id', userId)
        .eq('plan_id', planId)
        .eq('status', 'missed')
        .is('reviewed_at', null)
    if (error) throw new Error(`running_workouts missed: ${error.code}`)
    return (data ?? []).map(r => r.id as string)
}

export async function loadReviewData(
    supabase: SupabaseClient,
    userId: string,
    args: { plan: Pick<RunningPlanRow, 'id'>; today: string; timezone: string; exclude: readonly number[] },
): Promise<ReviewData> {
    const workouts = await loadWorkouts(supabase, userId, args.plan.id)

    const sessions = await supabase
        .from('planned_sessions')
        .select('planned_date, running_workout_id, intensity, notes, duration_minutes')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .not('running_workout_id', 'is', null)
    if (sessions.error) throw new Error(`planned_sessions read: ${sessions.error.code}`)

    // R9: the last 84 days of runs, with their laps, for the reference. A day early, for the timezone.
    const since = addDays(args.today, -REFERENCE_DAYS)
    const runs = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id, started_at, sport, belt_distance_km')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .not('laps_synced_at', 'is', null)
        .gte('started_at', `${addDays(since, -1)}T00:00:00Z`)
    if (runs.error) throw new Error(`garmin_activities history: ${runs.error.code}`)
    const excluded = new Set(args.exclude)
    const past = (runs.data ?? [])
        .map(r => ({ id: Number(r.garmin_activity_id), date: formatInTimeZone(r.started_at as string, args.timezone, 'yyyy-MM-dd'), sport: (r.sport as string | null) ?? null, corrected: isCorrected(r) }))
        .filter(r => !excluded.has(r.id) && r.date >= since)
    const laps = await loadLaps(supabase, userId, past.map(r => r.id))
    const kindOf = new Map<number, ShapeKind>()
    for (const w of workouts) {
        if (w.status === 'completed' && w.garmin_activity_id !== null && (w.kind === 'tempo' || w.kind === 'intervals')) kindOf.set(w.garmin_activity_id, w.kind)
    }
    const history: HistoryRun[] = past.map(r => ({ garmin_activity_id: r.id, date: r.date, sport: r.sport, laps: laps.get(r.id) ?? [], kind: kindOf.get(r.id) ?? null, corrected: r.corrected }))

    const readiness = await supabase
        .from('garmin_daily_metrics')
        .select(READINESS_COLUMNS)
        .eq('user_id', userId)
        .gte('date', addDays(args.today, -(READINESS_DAYS - 1)))
        .lte('date', args.today)
        .order('date')
    if (readiness.error) throw new Error(`garmin_daily_metrics readiness: ${readiness.error.code}`)

    const { volume, restingMedian } = await loadGenerationInputs(supabase, userId, args.today, args.timezone)
    const lastTime = await loadLastTimePaces(supabase, userId)
    return {
        workouts,
        sessions: (sessions.data ?? []) as ReviewSession[],
        history,
        readiness: (readiness.data ?? []) as MetricsInput[],
        volume,
        restingMedian,
        lastTime,
    }
}
