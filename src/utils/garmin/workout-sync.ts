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
 * Nothing locks two reconciles apart (the switch, a morning run, a Re-plan), so every write of a
 * row's Garmin ids is compare-and-set on garmin_workout_id (a removal's on garmin_schedule_id too,
 * Wave 5 final review), and a send that loses its row or fails to stamp it takes back off Garmin what
 * it put there (Wave 5 V3, V4).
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
/** send() lost its row: the session was deleted mid-run, or another run stamped it first (V3). */
const SKIPPED = Symbol('skipped')
/** A send's stamp matched no row: the session was deleted mid-run, or another run stamped it first (V3). */
const LOST = Symbol('lost')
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

    /**
     * V3: a removal clears the row only while it still holds the workout this run removed, and (Wave 5,
     * final review) the schedule entry it read. Otherwise another run's second stamp, {W, S}, landing while
     * this run removed {W, null}, would be cleared with it, and S orphaned on Garmin. Compared on both, the
     * write matches no row; the row stays {W, S}, and the next removal takes S off (W answers 404, which
     * counts as gone). The cancelled-row delete in passes() compares the same way.
     */
    const clearStamp = async (row: WatchRow): Promise<string | null> => {
        const base = supabase.from('planned_sessions').update(CLEARED)
            .eq('id', row.id).eq('user_id', userId).eq('garmin_workout_id', row.garmin_workout_id!)
        const query = row.garmin_schedule_id === null ? base.is('garmin_schedule_id', null) : base.eq('garmin_schedule_id', row.garmin_schedule_id)
        const { error } = await query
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
     * V3: a send's stamp, written only while the row still holds `holding`: the workout id this run
     * read (null for a create), or the one it has just created. LOST when it matched no row: the
     * manual planner deleted the session mid-run, or another run stamped it first.
     */
    const stampSent = async (id: string, holding: number | null, fields: Bookkeeping): Promise<string | typeof LOST | null> => {
        const base = supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
        const query = holding === null ? base.is('garmin_workout_id', null) : base.eq('garmin_workout_id', holding)
        const { data, error } = await query.select('id')
        if (error) return `planned_sessions stamp: ${error.code}`
        return !data || data.length === 0 ? LOST : null
    }

    /**
     * Best effort, W2's order: take what this send just put on Garmin back off it, because no row will
     * ever find it. Its session is gone, another run owns the row (V3), or the stamp failed (V4).
     * Failures are ignored; the account's own workout list still shows the workout.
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
     * Each stamp is compare-and-set (V3). If one loses its row or fails (V4), the workout, and its
     * entry once scheduled, come back off Garmin: a lost row counts as skipped, a failure is reported.
     */
    const send = async (row: WatchRow, payload: GarminWorkout): Promise<string | typeof SKIPPED | null> => {
        let workoutId: unknown
        try {
            workoutId = (await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', payload))?.workoutId
        } catch (err) {
            return `watch create: ${errorStatus(err)}`
        }
        if (typeof workoutId !== 'number') return 'watch create: no id'
        // A recreate's row still holds the old id here: removeFromGarmin only deleted it on Garmin.
        const first = await stampSent(row.id, row.garmin_workout_id, { garmin_workout_id: workoutId, garmin_schedule_id: null, garmin_synced_at: null })
        if (first !== null) {
            await withdraw(workoutId, null)
            return first === LOST ? SKIPPED : first
        }
        let scheduleId: unknown
        try {
            scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            // V5: the entry's state is unknown; the row keeps the workout, and the next run recreates it.
            return `watch schedule: ${errorStatus(err)}`
        }
        if (typeof scheduleId !== 'number') return 'watch schedule: no id'
        const second = await stampSent(row.id, workoutId, { garmin_workout_id: workoutId, garmin_schedule_id: scheduleId, garmin_synced_at: row.updated_at })
        if (second !== null) {
            // Only this run knows the entry, so it goes now, before the workout (W2).
            await withdraw(workoutId, scheduleId)
            return second === LOST ? SKIPPED : second
        }
        return null
    }

    const passes = async (): Promise<WatchSyncResult> => {
        for (const row of work.remove) {
            if (outOfTime()) return fail('watch: out of time')
            const problem = await removeFromGarmin(row)
            if (problem) return fail(problem)
            // W3: a cancelled row goes once the calendar is done with it too. V3: either write only while
            // the row still holds the workout just removed and (Wave 5, final review) the schedule entry
            // read with it; one another run has stamped since stays tracked, and a later run removes it.
            if (row.status === 'cancelled' && row.google_event_id === null) {
                const base = supabase.from('planned_sessions').delete()
                    .eq('id', row.id).eq('user_id', userId).eq('garmin_workout_id', row.garmin_workout_id!)
                const query = row.garmin_schedule_id === null ? base.is('garmin_schedule_id', null) : base.eq('garmin_schedule_id', row.garmin_schedule_id)
                const { error } = await query
                if (error) return fail(`planned_sessions delete: ${error.code}`)
            } else {
                const cleared = await clearStamp(row)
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
