import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { DETRAINING_POINTS } from '@/utils/running/plan/constants'
import { extensionFrom } from '@/utils/running/plan/maintenance'
import { loadWorkouts, regeneratePlan } from '@/utils/running/plan/persist'
import { addDays, nextMonday } from '@/utils/running/plan/season'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import { reconcile, type AppliedStep, type ReconcileActivity, type ReconcileLap } from './reconcile'

/**
 * The reconcile against the database (running plan spec §7.2): reads what
 * `reconcile` needs, writes what it decided, regenerates once, extends a
 * maintenance plan, and stamps `reviewed_at`. Wave 2a has no review call, so
 * a run with something new is `done` here; Wave 3 puts the Claude call
 * between the code steps and the stamp.
 *
 * Every write runs under the caller's session and names user_id. A database
 * error throws `Error('<table> <step>: <code>')`; the stage records it.
 * Nothing is logged here.
 */

export type ApplyReconcileOptions = {
    plan: RunningPlanRow
    today: string
    timezone: string
    /** The stage fetched changed Garmin HR values; it stores them after this returns. Regenerate from next Monday even with nothing else new. */
    hrChanged: boolean
    now: () => Date
}

export type ApplyReconcileResult = {
    status: 'done' | 'nothing_to_review'
    applied: AppliedStep[]
    /** The Garmin activity ids processed, for `running_reviews.activities`. */
    activities: number[]
}

/** Older runs than this change no detraining factor: past 72 days it is flat. */
const RUN_HISTORY_DAYS = DETRAINING_POINTS[DETRAINING_POINTS.length - 1][0] + 8

export async function applyReconcile(supabase: SupabaseClient, userId: string, opts: ApplyReconcileOptions): Promise<ApplyReconcileResult> {
    const stamp = opts.now().toISOString()
    const localDate = (iso: string) => formatInTimeZone(iso, opts.timezone, 'yyyy-MM-dd')
    let plan = opts.plan

    const workouts = await loadWorkouts(supabase, userId, plan.id)

    const pending = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id, started_at, sport, distance_km, duration_minutes, avg_hr')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .not('laps_synced_at', 'is', null)
        .is('reviewed_at', null)
        .order('started_at')
    if (pending.error) throw new Error(`garmin_activities read: ${pending.error.code}`)
    const ids = (pending.data ?? []).map(a => Number(a.garmin_activity_id))

    const lapsById = new Map<number, ReconcileLap[]>()
    if (ids.length > 0) {
        const laps = await supabase
            .from('garmin_activity_laps')
            .select('garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, intensity_type, wkt_step_index')
            .eq('user_id', userId)
            .in('garmin_activity_id', ids)
        if (laps.error) throw new Error(`garmin_activity_laps read: ${laps.error.code}`)
        for (const l of laps.data ?? []) {
            const id = Number(l.garmin_activity_id)
            lapsById.set(id, [...(lapsById.get(id) ?? []), {
                lap_index: l.lap_index as number,
                duration_seconds: l.duration_seconds === null ? null : Number(l.duration_seconds),
                moving_seconds: l.moving_seconds === null ? null : Number(l.moving_seconds),
                distance_m: l.distance_m === null ? null : Number(l.distance_m),
                intensity_type: l.intensity_type as string | null,
                wkt_step_index: l.wkt_step_index as number | null,
            }])
        }
    }

    const activities: ReconcileActivity[] = (pending.data ?? []).map(a => ({
        garmin_activity_id: Number(a.garmin_activity_id),
        date: localDate(a.started_at as string),
        sport: a.sport as string | null,
        distance_km: a.distance_km === null ? null : Number(a.distance_km),
        duration_minutes: a.duration_minutes as number | null,
        avg_hr: a.avg_hr as number | null,
        laps: lapsById.get(Number(a.garmin_activity_id)) ?? [],
    }))

    const oldest = activities[0]?.date ?? opts.today
    const history = await supabase
        .from('garmin_activities')
        .select('started_at')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .gte('started_at', `${addDays(oldest, -RUN_HISTORY_DAYS)}T00:00:00Z`)
    if (history.error) throw new Error(`garmin_activities history: ${history.error.code}`)

    const sessions = await supabase
        .from('planned_sessions')
        .select('planned_date, running_workout_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .not('running_workout_id', 'is', null)
    if (sessions.error) throw new Error(`planned_sessions read: ${sessions.error.code}`)

    // Runs still waiting for their laps: their weeks are not marked missed yet (final review F2). From the
    // oldest week a workout could be missed in, with a day to spare for the timezone.
    const windowStart = workouts.filter(w => w.status === 'planned').map(w => w.week_start).sort()[0] ?? plan.start_week
    const unsynced = await supabase
        .from('garmin_activities')
        .select('started_at')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .is('laps_synced_at', null)
        .gte('started_at', `${addDays(windowStart, -1)}T00:00:00Z`)
    if (unsynced.error) throw new Error(`garmin_activities unsynced: ${unsynced.error.code}`)

    const outcome = reconcile({
        today: opts.today,
        plan,
        workouts,
        sessions: (sessions.data ?? []).map(s => ({ planned_date: s.planned_date as string, running_workout_id: s.running_workout_id as string })),
        activities,
        runDates: (history.data ?? []).map(h => localDate(h.started_at as string)),
        pendingDates: (unsynced.data ?? []).map(a => localDate(a.started_at as string)),
    })
    const applied = [...outcome.applied]

    for (const m of outcome.matches) {
        const { error } = await supabase
            .from('running_workouts')
            .update({ status: 'completed', garmin_activity_id: m.garmin_activity_id, actual: m.actual, updated_at: stamp })
            .eq('user_id', userId)
            .eq('id', m.workout_id)
            .eq('status', 'planned')
        if (error) throw new Error(`running_workouts match: ${error.code}`)
    }
    if (outcome.missed.length > 0) {
        const { error } = await supabase
            .from('running_workouts')
            .update({ status: 'missed', updated_at: stamp })
            .eq('user_id', userId)
            .eq('status', 'planned')
            .in('id', outcome.missed)
        if (error) throw new Error(`running_workouts missed: ${error.code}`)
    }

    // The patched plan is computed in memory first; it is written after the regeneration.
    const patch = (outcome.fitnessChanged || outcome.transition)
        ? {
            fitness: outcome.fitness,
            updated_at: stamp,
            ...(outcome.transition
                ? { kind: 'maintenance' as const, distance: null, goal_seconds: null, race_date: null, start_week: outcome.transition.start_week, adjustments: {} }
                : {}),
        }
        : null
    if (patch) plan = { ...plan, ...patch }

    const regenerateFrom = outcome.regenerateFrom ?? (opts.hrChanged ? nextMonday(opts.today) : null)
    if (regenerateFrom) {
        if (!outcome.regenerateFrom) applied.push({ step: 'regenerate', from_week: regenerateFrom })
        await regeneratePlan(supabase, userId, plan, {
            fromWeek: regenerateFrom,
            today: opts.today,
            timezone: opts.timezone,
            afterRace: outcome.transition ? { peak_long_km: outcome.transition.peak_long_km } : null,
            now: opts.now,
        })
    }

    // Regeneration runs before the plan row is written: if the stage dies in between, the race row's status re-triggers the transition on the retry.
    if (patch) {
        const { error } = await supabase.from('running_plans').update(patch).eq('user_id', userId).eq('id', plan.id)
        if (error) throw new Error(`running_plans update: ${error.code}`)
    }

    // 5. Maintenance extension (§6.9): a block is added when fewer than two weeks remain.
    if (plan.kind === 'maintenance') {
        const extendFrom = extensionFrom(await loadWorkouts(supabase, userId, plan.id), opts.today)
        if (extendFrom) {
            await regeneratePlan(supabase, userId, plan, { fromWeek: extendFrom, today: opts.today, timezone: opts.timezone, now: opts.now })
            applied.push({ step: 'extend', from_week: extendFrom })
        }
    }

    if (outcome.reviewed.length > 0) {
        const { error } = await supabase
            .from('garmin_activities')
            .update({ reviewed_at: stamp })
            .eq('user_id', userId)
            .in('garmin_activity_id', outcome.reviewed)
        if (error) throw new Error(`garmin_activities reviewed: ${error.code}`)
    }

    const somethingNew = outcome.reviewed.length > 0 || outcome.missed.length > 0
    return { status: somethingNew ? 'done' : 'nothing_to_review', applied, activities: outcome.reviewed }
}
