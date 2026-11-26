import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format, parseISO } from 'date-fns'
import { fromZonedTime } from 'date-fns-tz'
import { getGoogleAccess, type GoogleAccess } from '@/utils/google/access-token'
import { fetchNaiveBusyIntervals } from '@/utils/google/naive-time'
import { parseTrainingProfile } from '@/utils/planner/profile'
import type { BusyInterval } from '@/utils/planner/schedule'
import { runDistanceKm } from '@/utils/running/belt/distance'
import { HRV_BASELINE_NIGHTS } from './hrv'
import { windowDates } from './window'
import { loadRunningInput } from './running-inputs'
import { PLAN_ROW_COLUMNS, type BriefInputs, type GymLogInput, type PlanRow, type PlannerClock } from './types'

/**
 * Every row the brief is built from (spec §6.2), read under the caller's
 * own session: the bearer client on a cron call, the cookie client on
 * Re-plan. RLS scopes each read to the user; the explicit user_id filters
 * say so at the call site.
 *
 * Numeric columns go through num(): PostgREST's JSON for NUMERIC is a
 * number today, and the brief's golden shape should not depend on that.
 */

export type PlannerContext = {
    inputs: BriefInputs
    google: GoogleAccess['status']
    warnings: string[]
    /** Planned sessions before today that hold a run still planned (running plan Wave 2c, plan decision C3). */
    earlierRunRows: PlanRow[]
}
export type LoadResult = { ok: true; context: PlannerContext } | { ok: false; error: string }
export type LoadDeps = {
    getGoogleAccess: typeof getGoogleAccess
    fetchNaiveBusyIntervals: typeof fetchNaiveBusyIntervals
    /** Defaults to the real read; a test swaps it. */
    loadRunningInput?: typeof loadRunningInput
}

const DEFAULT_DEPS: LoadDeps = { getGoogleAccess, fetchNaiveBusyIntervals }
const HISTORY_DAYS = 14

function num(value: unknown): number | null {
    return value === null || value === undefined ? null : Number(value)
}

export async function loadPlannerContext(
    supabase: SupabaseClient,
    userId: string,
    clock: PlannerClock,
    deps: LoadDeps = DEFAULT_DEPS,
): Promise<LoadResult> {
    const dates = windowDates(clock.today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    const today = parseISO(clock.today)
    const historyFrom = format(addDays(today, -(HISTORY_DAYS - 1)), 'yyyy-MM-dd')
    // Today and the HRV check's baseline nights before it (HRV-guided run moves spec §5).
    // buildBrief filters readiness back to its own 7 days.
    const metricsFrom = format(addDays(today, -HRV_BASELINE_NIGHTS), 'yyyy-MM-dd')
    const historyFromInstant = fromZonedTime(`${historyFrom}T00:00:00`, clock.timezone).toISOString()
    const yesterday = format(addDays(today, -1), 'yyyy-MM-dd')

    const [settings, metrics, activities, sessions, gym, weights, planRows, ownEvents, types, running] = await Promise.all([
        supabase
            .from('planner_settings')
            .select('timezone, coach_notes, weekly_targets, commitments, timeframe_start, timeframe_end')
            .eq('user_id', userId)
            .maybeSingle(),
        supabase
            .from('garmin_daily_metrics')
            .select('date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status, sleep_score, sleep_minutes, body_battery_wake, stress_avg, training_readiness, training_status, acute_load, load_ratio, vo2max, steps')
            .eq('user_id', userId)
            .gte('date', metricsFrom)
            .lte('date', clock.today),
        supabase
            .from('garmin_activities')
            .select('started_at, sport, duration_minutes, distance_km, belt_distance_km, avg_hr, aerobic_te, anaerobic_te, training_load')
            .eq('user_id', userId)
            .gte('started_at', historyFromInstant),
        supabase
            .from('sessions')
            .select('date, activity_type_id, duration_minutes, distance_km, aerobic_te, anaerobic_te, load')
            .eq('user_id', userId)
            .gte('date', historyFrom)
            .lte('date', clock.today),
        supabase
            .from('gym_logs')
            .select('completed_at, sets, reps, weight_kg, duration_seconds, gym_exercises(name, exercise_type)')
            .eq('user_id', userId)
            .gte('completed_at', historyFromInstant),
        supabase
            .from('weight_logs')
            .select('date, weight_kg, muscle_mass_kg, body_fat_mass_kg')
            .eq('user_id', userId)
            .order('date', { ascending: false })
            .limit(4),
        supabase
            .from('planned_sessions')
            .select(PLAN_ROW_COLUMNS)
            .eq('user_id', userId)
            .eq('status', 'planned')
            .gte('planned_date', first)
            .lte('planned_date', last),
        supabase
            .from('planned_sessions')
            .select('google_event_id')
            .eq('user_id', userId)
            .not('google_event_id', 'is', null)
            .gte('planned_date', yesterday),
        supabase.from('activity_types').select('id, name, category').eq('user_id', userId),
        // The running plan never fails the load (running plan spec §3.3): a failed read is a warning.
        (deps.loadRunningInput ?? loadRunningInput)(supabase, userId, clock),
    ])

    const reads = {
        planner_settings: settings,
        garmin_daily_metrics: metrics,
        garmin_activities: activities,
        sessions,
        gym_logs: gym,
        weight_logs: weights,
        planned_sessions: planRows,
        planned_sessions_events: ownEvents,
        activity_types: types,
    }
    for (const [table, result] of Object.entries(reads)) {
        if (result.error) return { ok: false, error: `${table} read: ${result.error.code}` }
    }

    const warnings: string[] = []
    const settingsRow = settings.data
    const { profile, warning } = parseTrainingProfile(
        settingsRow
            ? { timezone: settingsRow.timezone, coach_notes: settingsRow.coach_notes, weekly_targets: settingsRow.weekly_targets, commitments: settingsRow.commitments }
            : null,
    )
    if (warning) warnings.push(warning)
    if (running.warning) warnings.push(running.warning)

    const gymLogs: GymLogInput[] = (gym.data ?? []).flatMap(row => {
        const exercise = Array.isArray(row.gym_exercises) ? row.gym_exercises[0] : row.gym_exercises
        if (!exercise) return []
        return [{
            completed_at: row.completed_at,
            exercise_name: exercise.name,
            exercise_type: exercise.exercise_type,
            sets: row.sets,
            reps: row.reps,
            weight_kg: num(row.weight_kg),
            duration_seconds: row.duration_seconds,
        }]
    })

    const access = await deps.getGoogleAccess(supabase, userId)
    if (access.status === 'error') return { ok: false, error: access.message }
    let busy: BusyInterval[] = []
    if (access.status === 'ok') {
        try {
            busy = await deps.fetchNaiveBusyIntervals(access.accessToken, parseISO(first), addDays(parseISO(last), 1), clock.timezone)
        } catch {
            return { ok: false, error: 'calendar read failed' }
        }
    }
    if (access.status === 'expired') warnings.push('google access expired: planned without calendar busy blocks')

    return {
        ok: true,
        context: {
            google: access.status,
            warnings,
            earlierRunRows: running.earlierRunRows,
            inputs: {
                clock,
                profile,
                timeframe: {
                    start: String(settingsRow?.timeframe_start ?? '09:00:00').slice(0, 5),
                    end: String(settingsRow?.timeframe_end ?? '22:00:00').slice(0, 5),
                },
                metrics: (metrics.data ?? []).map(m => ({ ...m, load_ratio: num(m.load_ratio), vo2max: num(m.vo2max) })),
                garminActivities: (activities.data ?? []).map(({ belt_distance_km, ...a }) => ({
                    ...a,
                    // Treadmill belt speeds §7.2: the belt's distance when the owner entered it.
                    distance_km: runDistanceKm({ distance_km: a.distance_km, belt_distance_km }),
                    aerobic_te: num(a.aerobic_te),
                    anaerobic_te: num(a.anaerobic_te),
                })),
                sessions: (sessions.data ?? []).map(s => ({
                    ...s,
                    distance_km: num(s.distance_km),
                    aerobic_te: num(s.aerobic_te),
                    anaerobic_te: num(s.anaerobic_te),
                })),
                gymLogs,
                weights: (weights.data ?? []).map(w => ({
                    date: w.date,
                    weight_kg: Number(w.weight_kg),
                    muscle_mass_kg: num(w.muscle_mass_kg),
                    body_fat_mass_kg: num(w.body_fat_mass_kg),
                })),
                planRows: (planRows.data ?? []) as PlanRow[],
                busy,
                ownEventIds: (ownEvents.data ?? []).map(r => r.google_event_id as string),
                activityTypes: (types.data ?? []).map(t => ({ id: t.id, name: t.name, category: t.category })),
                running: running.running,
            },
        },
    }
}
