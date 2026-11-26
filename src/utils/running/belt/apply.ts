import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { fitsNumeric } from '@/utils/garmin/mapping'
import { TREADMILL_SPORTS } from '@/utils/garmin/sports'
import { ACTIVITY_DAYS } from '@/utils/garmin/sync'
import { actualOf } from '@/utils/running/coach/reconcile'
import { loadLaps } from '@/utils/running/coach/review-load'
import { runSignals } from '@/utils/running/coach/signals'
import { loadPlan, loadRestingMedian } from '@/utils/running/plan/persist'
import { addDays } from '@/utils/running/plan/season'
import type { RunningWorkoutRow, WorkoutActual } from '@/utils/running/plan/types'
import { buildZones, effectiveHr } from '@/utils/running/plan/zones'
import { runDistanceKm } from './distance'
import { matchSteps, type MatchLap } from './match'
import { BELT_ERRORS, type BeltApplyResult, type BeltStep } from './types'

/**
 * Applying a belt entry to its run (treadmill belt speeds spec §6). Under the
 * caller's session. Writes only the belt columns and the entry; Garmin's own
 * columns are never written (D8). Every write names user_id. A database error
 * throws Error('<table> <step>: <code>'). Nothing is logged here.
 */

export type BeltApplyOptions = { today: string; timezone: string; now: () => Date }
export type BeltEntryRef = { id: string; running_workout_id: string; steps: BeltStep[]; garmin_activity_id: number | null }

type ApplyWorkout = Pick<RunningWorkoutRow, 'id' | 'kind' | 'status' | 'distance_km' | 'structure' | 'garmin_activity_id' | 'actual'>
type ApplyLap = MatchLap & { duration_seconds: number | null; distance_m: number | null }

const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
const kmhToMps = (kmh: number): number => Math.round((kmh / 3.6) * 1000) / 1000

/** The workout's scheduled date: its live planned session's day, or null. */
export async function scheduledDate(supabase: SupabaseClient, userId: string, workoutId: string): Promise<string | null> {
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('planned_date')
        .eq('user_id', userId)
        .eq('running_workout_id', workoutId)
        .eq('status', 'planned')
        .maybeSingle()
    if (error) throw new Error(`planned_sessions read: ${error.code}`)
    return (data?.planned_date as string | undefined) ?? null
}

/** §6.1: the synced treadmill runs that started on `date`, local time. */
async function treadmillRunsOn(supabase: SupabaseClient, userId: string, date: string, timezone: string): Promise<number[]> {
    const { data, error } = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id')
        .eq('user_id', userId)
        .in('sport', [...TREADMILL_SPORTS])
        .not('laps_synced_at', 'is', null)
        .gte('started_at', fromZonedTime(`${date}T00:00:00`, timezone).toISOString())
        .lt('started_at', fromZonedTime(`${addDays(date, 1)}T00:00:00`, timezone).toISOString())
    if (error) throw new Error(`garmin_activities read: ${error.code}`)
    return (data ?? []).map(r => Number(r.garmin_activity_id))
}

/** Of `ids`, those another of the user's workouts already holds: the date lookup must not claim them. */
async function heldByOthers(supabase: SupabaseClient, userId: string, workoutId: string, ids: number[]): Promise<Set<number>> {
    if (ids.length === 0) return new Set()
    const { data, error } = await supabase
        .from('running_workouts')
        .select('garmin_activity_id')
        .eq('user_id', userId)
        .neq('id', workoutId)
        .in('garmin_activity_id', ids)
    if (error) throw new Error(`running_workouts read: ${error.code}`)
    return new Set((data ?? []).map(r => Number(r.garmin_activity_id)))
}

/** updated_at means "last saved by the owner" (save.ts only), so an error leaves it alone. */
async function recordError(supabase: SupabaseClient, userId: string, entryId: string, message: string): Promise<BeltApplyResult> {
    const { error } = await supabase
        .from('treadmill_belt_entries')
        .update({ apply_error: message, applied_at: null, garmin_activity_id: null })
        .eq('user_id', userId)
        .eq('id', entryId)
    if (error) throw new Error(`treadmill_belt_entries error: ${error.code}`)
    return { status: 'error', error: message }
}

/** §6.3: an entry that moved to another run takes its belt values off the old one. */
async function clearRun(supabase: SupabaseClient, userId: string, activityId: number): Promise<void> {
    const laps = await supabase.from('garmin_activity_laps').update({ belt_speed_mps: null }).eq('user_id', userId).eq('garmin_activity_id', activityId)
    if (laps.error) throw new Error(`garmin_activity_laps clear: ${laps.error.code}`)
    const activity = await supabase.from('garmin_activities').update({ belt_distance_km: null }).eq('user_id', userId).eq('garmin_activity_id', activityId)
    if (activity.error) throw new Error(`garmin_activities clear: ${activity.error.code}`)
}

/**
 * §6.4 (D7): a completed run's numbers follow its belt speeds, or Garmin's
 * again when `corrected` is false (§6.3, roborev review 426). Its flags, the
 * review and the fitness stay.
 */
async function recomputeActual(supabase: SupabaseClient, userId: string, workout: ApplyWorkout, activityId: number, opts: BeltApplyOptions, corrected: boolean): Promise<void> {
    const row = await supabase
        .from('garmin_activities')
        .select('started_at, sport, distance_km, belt_distance_km, duration_minutes, avg_hr')
        .eq('user_id', userId)
        .eq('garmin_activity_id', activityId)
        .single()
    if (row.error) throw new Error(`garmin_activities read: ${row.error.code}`)
    const laps = (await loadLaps(supabase, userId, [activityId])).get(activityId) ?? []
    const sport = (row.data.sport as string | null) ?? null
    const base = actualOf({
        garmin_activity_id: activityId,
        date: formatInTimeZone(row.data.started_at as string, opts.timezone, 'yyyy-MM-dd'),
        sport,
        distance_km: runDistanceKm(row.data),
        duration_minutes: num(row.data.duration_minutes),
        avg_hr: num(row.data.avg_hr),
        laps,
        corrected,
    })
    const current: WorkoutActual | null = workout.actual
    let next: WorkoutActual = {
        ...(current ?? base),
        distance_km: base.distance_km,
        moving_seconds: base.moving_seconds,
        pace_s_per_km: base.pace_s_per_km,
    }
    if (corrected) next.belt = true
    else delete next.belt
    if ((workout.kind === 'tempo' || workout.kind === 'intervals') && current?.softened !== true) {
        const plan = await loadPlan(supabase, userId)
        if (plan) {
            const zones = buildZones(plan.fitness.vdot, effectiveHr(plan.hr, await loadRestingMedian(supabase, userId, opts.today)))
            const signals = runSignals({
                laps, sport, distance_km: base.distance_km,
                workout: { kind: workout.kind, distance_km: Number(workout.distance_km), structure: workout.structure },
                softened: null, hr: zones.hr, paces: zones.paces, reference: null, corrected,
            })
            next = { ...next, pace_at_hr: signals.pace_at_hr, work_source: signals.work_source }
        }
    }
    const { error } = await supabase
        .from('running_workouts')
        .update({ actual: next, updated_at: opts.now().toISOString() })
        .eq('user_id', userId)
        .eq('id', workout.id)
        .eq('status', 'completed')
    if (error) throw new Error(`running_workouts belt: ${error.code}`)
}

export async function applyBeltEntry(supabase: SupabaseClient, userId: string, entry: BeltEntryRef, opts: BeltApplyOptions): Promise<BeltApplyResult> {
    const read = await supabase
        .from('running_workouts')
        .select('id, kind, status, distance_km, structure, garmin_activity_id, actual')
        .eq('user_id', userId)
        .eq('id', entry.running_workout_id)
        .maybeSingle()
    if (read.error) throw new Error(`running_workouts read: ${read.error.code}`)
    if (!read.data) return { status: 'saved' }
    const workout = read.data as ApplyWorkout

    /**
     * §6.3 (roborev review 426): "Couldn't match" leaves no correction behind. A run this entry
     * was applied to before loses its belt values, and a workout completed with it goes back to
     * Garmin's numbers, before the error is recorded.
     */
    const fail = async (message: string): Promise<BeltApplyResult> => {
        const previous = entry.garmin_activity_id
        if (previous !== null) {
            await clearRun(supabase, userId, previous)
            if (workout.status === 'completed' && Number(workout.garmin_activity_id) === previous) {
                await recomputeActual(supabase, userId, workout, previous, opts, false)
            }
        }
        return recordError(supabase, userId, entry.id, message)
    }

    // §6.1: the matched run, always, once there is one; else the one treadmill run on the scheduled day.
    let target = workout.garmin_activity_id === null ? null : Number(workout.garmin_activity_id)
    if (target === null) {
        const date = await scheduledDate(supabase, userId, workout.id)
        if (date === null || date < addDays(opts.today, -ACTIVITY_DAYS)) return { status: 'saved' }
        const onDay = await treadmillRunsOn(supabase, userId, date, opts.timezone)
        const held = await heldByOthers(supabase, userId, workout.id, onDay)
        const runs = onDay.filter(id => !held.has(id))
        if (runs.length === 0) return { status: 'saved' }
        if (runs.length > 1) return fail(BELT_ERRORS.twoRuns)
        target = runs[0]
    }

    // §6.2
    const lapRead = await supabase
        .from('garmin_activity_laps')
        .select('lap_index, duration_seconds, distance_m, intensity_type, wkt_step_index')
        .eq('user_id', userId)
        .eq('garmin_activity_id', target)
    if (lapRead.error) throw new Error(`garmin_activity_laps read: ${lapRead.error.code}`)
    const laps: ApplyLap[] = (lapRead.data ?? []).map(l => ({
        lap_index: Number(l.lap_index),
        duration_seconds: num(l.duration_seconds),
        distance_m: num(l.distance_m),
        intensity_type: (l.intensity_type as string | null) ?? null,
        wkt_step_index: num(l.wkt_step_index),
    }))
    const match = matchSteps(entry.steps, laps)
    if (!match.ok) return fail(match.error)

    // §6.3: the run's corrected total, each lap rounded as the generated column rounds it.
    let metres = 0
    for (const lap of laps) {
        const kmh = match.speeds.get(lap.lap_index) ?? null
        metres += kmh !== null && lap.duration_seconds !== null
            ? Math.round(kmhToMps(kmh) * lap.duration_seconds * 10) / 10
            : (lap.distance_m ?? 0)
    }
    const totalKm = fitsNumeric(Math.round(metres / 10) / 100, 6, 2)
    if (totalKm === null) return fail(BELT_ERRORS.tooLong)

    if (entry.garmin_activity_id !== null && entry.garmin_activity_id !== target) await clearRun(supabase, userId, entry.garmin_activity_id)
    for (const lap of laps) {
        const kmh = match.speeds.get(lap.lap_index) ?? null
        const { error } = await supabase
            .from('garmin_activity_laps')
            .update({ belt_speed_mps: kmh === null ? null : kmhToMps(kmh) })
            .eq('user_id', userId)
            .eq('garmin_activity_id', target)
            .eq('lap_index', lap.lap_index)
        if (error) throw new Error(`garmin_activity_laps belt: ${error.code}`)
    }
    const activity = await supabase.from('garmin_activities').update({ belt_distance_km: totalKm }).eq('user_id', userId).eq('garmin_activity_id', target)
    if (activity.error) throw new Error(`garmin_activities belt: ${activity.error.code}`)
    // §6.4
    if (workout.status === 'completed' && Number(workout.garmin_activity_id) === target) await recomputeActual(supabase, userId, workout, target, opts, true)
    // Stamped last (spec §8): nothing half-written is shown as Applied, and an unstamped entry is retried each morning.
    const stamp = opts.now().toISOString()
    const done = await supabase
        .from('treadmill_belt_entries')
        .update({ garmin_activity_id: target, applied_at: stamp, apply_error: null })
        .eq('user_id', userId)
        .eq('id', entry.id)
    if (done.error) throw new Error(`treadmill_belt_entries applied: ${done.error.code}`)
    return { status: 'applied', garmin_activity_id: target }
}
