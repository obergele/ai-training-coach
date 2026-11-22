import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { SupabaseTokenStore } from './token-store'
import { planWatchSync, watchWindowEnd, WATCH_ROW_COLUMNS, type WatchRow } from './watch-plan'
import { toGarminWorkout, type GarminWorkout, type PayloadWorkout } from './workout-payload'

/**
 * Makes the owner's Garmin account match the plan's runs (running plan spec
 * §10; Wave 4 plan decisions W2–W8). Like syncPlanToCalendar it has no memory
 * of what changed the rows: every decision comes from row state
 * (planWatchSync), so running it again is always safe.
 *
 * Three passes, in order: removals, recreates, creates. A workout leaves
 * Garmin schedule entry first (W2). A Garmin error stops the run and reports
 * the counts so far; a payload that cannot be built skips its session (W8).
 * Calls are sequential: GarminClient refreshes on a 401 inside each request,
 * with no lock. Tokens are saved after the writes on every path that had a
 * client (§10.5).
 *
 * Nothing here logs a payload or a token: a step, a status, a workout's id.
 */

export type WatchSyncCounts = { created: number; recreated: number; removed: number; skipped: number }
export type WatchSyncResult =
    | { status: 'off' }
    | { status: 'disconnected' }
    | ({ status: 'synced' } & WatchSyncCounts)
    | ({ status: 'error'; message: string } & WatchSyncCounts)

export type WatchSyncOptions = {
    today: string
    /** The morning sync's client, already refreshed. Without one, the stored tokens are loaded. */
    client?: GarminClient | null
    /** Epoch ms: no row starts after it. */
    deadline?: number
    now?: () => Date
}

type Bookkeeping = Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id' | 'garmin_synced_at'>
/** send() found its session deleted mid-run. */
const SKIPPED = Symbol('skipped')
/** A send's stamp matched no row: the session was deleted mid-run. */
const GONE = Symbol('gone')
const CLEARED: Bookkeeping = { garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null }

/** A connectapi 404 means the workout or the entry is gone already; a 404 from the token refresh says nothing about it. */
const isGone = (err: unknown) => err instanceof Error && err.message.startsWith('connectapi ') && errorStatus(err) === '404'

export async function syncWorkoutsToGarmin(supabase: SupabaseClient, userId: string, opts: WatchSyncOptions): Promise<WatchSyncResult> {
    const now = opts.now ?? (() => new Date())
    const counts: WatchSyncCounts = { created: 0, recreated: 0, removed: 0, skipped: 0 }
    const fail = (message: string): WatchSyncResult => ({ status: 'error', message, ...counts })

    // 1. Is sending on? A user with no plan is off.
    const plan = await supabase.from('running_plans').select('send_to_watch').eq('user_id', userId).maybeSingle()
    if (plan.error) return fail(`running_plans read: ${plan.error.code}`)
    const sendToWatch = plan.data?.send_to_watch === true

    // 2. Every row holding a workout, and, while sending is on, the window's run sessions.
    const held = await supabase.from('planned_sessions').select(WATCH_ROW_COLUMNS).eq('user_id', userId).not('garmin_workout_id', 'is', null)
    if (held.error) return fail(`planned_sessions read: ${held.error.code}`)
    const rows = new Map(((held.data ?? []) as WatchRow[]).map(row => [row.id, row]))
    if (sendToWatch) {
        const live = await supabase
            .from('planned_sessions')
            .select(WATCH_ROW_COLUMNS)
            .eq('user_id', userId)
            .eq('status', 'planned')
            .not('running_workout_id', 'is', null)
            .gte('planned_date', opts.today)
            .lte('planned_date', watchWindowEnd(opts.today))
        if (live.error) return fail(`planned_sessions read: ${live.error.code}`)
        for (const row of (live.data ?? []) as WatchRow[]) rows.set(row.id, row)
    }
    const work = planWatchSync([...rows.values()], { today: opts.today, sendToWatch })
    const nothingToDo = work.create.length + work.recreate.length + work.remove.length === 0
    if (nothingToDo && !sendToWatch) return { status: 'off' }

    // The stored tokens, once: needed for any work, and by a switch that is on, so a missing connection shows.
    let stored: string | null = null
    if (!opts.client) {
        try {
            stored = await new SupabaseTokenStore(supabase, userId).load()
        } catch (err) {
            return fail(err instanceof Error ? err.message : 'token load failed')
        }
        if (!stored) return { status: 'disconnected' }
    }
    if (nothingToDo) return { status: 'synced', ...counts }

    // 3. The workouts the payloads are built from: the row's own structure, an eased one included.
    const needed = [...work.create, ...work.recreate].map(row => row.running_workout_id!)
    const workouts = new Map<string, PayloadWorkout>()
    if (needed.length > 0) {
        const { data, error } = await supabase
            .from('running_workouts')
            .select('id, kind, environment, structure, title, est_minutes')
            .eq('user_id', userId)
            .in('id', needed)
        if (error) return fail(`running_workouts read: ${error.code}`)
        for (const workout of (data ?? []) as PayloadWorkout[]) workouts.set(workout.id, workout)
    }

    // 4. The client: the caller's, else one from the stored tokens.
    let client = opts.client ?? null
    if (!client) {
        client = new GarminClient()
        client.loads(stored!)
    }
    const garmin = client

    const outOfTime = () => opts.deadline !== undefined && now().getTime() >= opts.deadline

    const stamp = async (id: string, fields: Bookkeeping): Promise<string | null> => {
        const { error } = await supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
        return error ? `planned_sessions stamp: ${error.code}` : null
    }

    /** W2: the schedule entry first, then the workout. A 404 on either is already gone. */
    const removeFromGarmin = async (row: WatchRow): Promise<string | null> => {
        if (row.garmin_schedule_id !== null) {
            try {
                await garmin.delete(`/workout-service/schedule/${row.garmin_schedule_id}`)
            } catch (err) {
                if (!isGone(err)) return `watch unschedule: ${errorStatus(err)}`
            }
        }
        try {
            await garmin.delete(`/workout-service/workout/${row.garmin_workout_id}`)
        } catch (err) {
            if (!isGone(err)) return `watch delete: ${errorStatus(err)}`
        }
        return null
    }

    /** W8: null when the session cannot be sent. It is skipped, and a recreate keeps its old workout. */
    const payloadOf = (row: WatchRow): GarminWorkout | null => {
        const workout = workouts.get(row.running_workout_id!)
        if (!workout) {
            console.error('Watch payload skipped:', `workout ${row.running_workout_id}: not found`)
            return null
        }
        try {
            return toGarminWorkout(workout, row)
        } catch (err) {
            console.error('Watch payload skipped:', err instanceof Error ? err.message : 'unknown')
            return null
        }
    }

    /**
     * A send's stamp, which also says whether the session is still there: the manual planner can
     * delete it mid-run. GONE when the update matched no row.
     */
    const stampSent = async (id: string, fields: Bookkeeping): Promise<string | typeof GONE | null> => {
        const { data, error } = await supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId).select('id')
        if (error) return `planned_sessions stamp: ${error.code}`
        return !data || data.length === 0 ? GONE : null
    }

    /**
     * Best effort, W2's order: take what this send just put on Garmin back off it, because its
     * session is gone and no later run could find it by row. Failures are ignored; the account's
     * own workout list still shows the workout.
     */
    const withdraw = async (workoutId: number, scheduleId: number | null): Promise<void> => {
        if (scheduleId !== null) {
            try {
                await garmin.delete(`/workout-service/schedule/${scheduleId}`)
            } catch {
                // Ignored, as above.
            }
        }
        try {
            await garmin.delete(`/workout-service/workout/${workoutId}`)
        } catch {
            // Ignored, as above.
        }
    }

    /**
     * W8: create, stamp the id, schedule, then stamp the entry and the version the workout matches.
     * If either stamp finds the session gone, the workout (and its entry, if scheduled) comes back
     * off Garmin and the session counts as skipped (roborev 364).
     */
    const send = async (row: WatchRow, payload: GarminWorkout): Promise<string | typeof SKIPPED | null> => {
        let workoutId: unknown
        try {
            workoutId = (await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', payload))?.workoutId
        } catch (err) {
            return `watch create: ${errorStatus(err)}`
        }
        if (typeof workoutId !== 'number') return 'watch create: no id'
        const first = await stampSent(row.id, { garmin_workout_id: workoutId, garmin_schedule_id: null, garmin_synced_at: null })
        if (first === GONE) {
            await withdraw(workoutId, null)
            return SKIPPED
        }
        if (first) return first
        let scheduleId: unknown
        try {
            scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            return `watch schedule: ${errorStatus(err)}`
        }
        if (typeof scheduleId !== 'number') return 'watch schedule: no id'
        const second = await stampSent(row.id, { garmin_workout_id: workoutId, garmin_schedule_id: scheduleId, garmin_synced_at: row.updated_at })
        if (second === GONE) {
            await withdraw(workoutId, scheduleId)
            return SKIPPED
        }
        return second
    }

    const passes = async (): Promise<WatchSyncResult> => {
        for (const row of work.remove) {
            if (outOfTime()) return fail('watch: out of time')
            const problem = await removeFromGarmin(row)
            if (problem) return fail(problem)
            // W3: a cancelled row goes once the calendar is done with it too.
            if (row.status === 'cancelled' && row.google_event_id === null) {
                const { error } = await supabase.from('planned_sessions').delete().eq('id', row.id).eq('user_id', userId)
                if (error) return fail(`planned_sessions delete: ${error.code}`)
            } else {
                const cleared = await stamp(row.id, CLEARED)
                if (cleared) return fail(cleared)
            }
            counts.removed += 1
        }
        for (const row of work.recreate) {
            if (outOfTime()) return fail('watch: out of time')
            const payload = payloadOf(row)
            if (!payload) {
                counts.skipped += 1
                continue
            }
            const removed = await removeFromGarmin(row)
            if (removed) return fail(removed)
            const sent = await send(row, payload)
            if (sent === SKIPPED) {
                counts.skipped += 1
                continue
            }
            if (sent) return fail(sent)
            counts.recreated += 1
        }
        for (const row of work.create) {
            if (outOfTime()) return fail('watch: out of time')
            const payload = payloadOf(row)
            if (!payload) {
                counts.skipped += 1
                continue
            }
            const sent = await send(row, payload)
            if (sent === SKIPPED) {
                counts.skipped += 1
                continue
            }
            if (sent) return fail(sent)
            counts.created += 1
        }
        return { status: 'synced', ...counts }
    }

    let outcome: WatchSyncResult
    try {
        outcome = await passes()
    } catch (err) {
        outcome = fail(`watch: ${err instanceof Error ? err.name : 'unknown'}`)
    }

    // §10.5: tokens after the writes, on every path that had a client. A refresh may have rotated them.
    try {
        await new SupabaseTokenStore(supabase, userId).save(garmin.dumps())
    } catch (err) {
        const message = err instanceof Error && err.message.startsWith('garmin_credentials') ? err.message : 'tokens: save failed'
        return outcome.status === 'error' ? { ...outcome, message: `${outcome.message}; ${message}` } : fail(message)
    }
    return outcome
}
