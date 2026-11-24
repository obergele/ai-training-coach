import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { clientFromStored, saveIfRefreshed } from './token-persist'
import { SupabaseTokenStore } from './token-store'
import { planWatchSync, holdsWorkout, watchWindowEnd, WATCH_ROW_COLUMNS, type WatchRow } from './watch-plan'
import { findScheduleEntry, removeFromGarmin, withdraw } from './watch-garmin'
import { checkCalendar, unknownEntries, type CalendarSnapshot } from './watch-calendar'
import { LOST, watchStamps } from './watch-stamps'
import { sweepRetiredRows } from '@/utils/planner/plan-rows'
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
 * with no lock. Tokens a refresh rotated are saved after the writes, on every
 * path that had a client (§10.5; Wave 7 T5).
 * Nothing locks two reconciles apart (the switch, a morning run, a Re-plan), so every write of a
 * row's Garmin ids is compare-and-set on the workout and the schedule entry (Wave 5 V3, final review), and a send that loses its row or fails to stamp it takes back off Garmin what
 * it put there (Wave 5 V3, V4).
 * A run that has deleted a workout clears the row's ids while the row still holds what it read, and
 * otherwise marks the row stale, so the next run puts it right (Wave 6 U3, Wave 7 T6); a recreate's
 * first stamp compares on the schedule entry too (U2). The Garmin deletes are in watch-garmin.ts and
 * the row writes in watch-stamps.ts.
 * On the morning run (`check`), and whenever a row about to leave Garmin holds a workout without an entry id,
 * Garmin's calendar is read once (Wave 8 S6, watch-calendar.ts). Entries a row never learned go before its
 * workout (S7); on the check, a session whose entry has gone is sent again (S8) and planner entries no row
 * holds are removed (S9). A failed check never stops the passes: it is reported at the end.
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
    /** S6: the morning run's check of Garmin's calendar: drift (S8) and orphan entries (S9). */
    check?: boolean
    now?: () => Date
}

/** send() lost its row: the session was deleted mid-run, or another run stamped it first (V3). */
const SKIPPED = Symbol('skipped')

export async function syncWorkoutsToGarmin(supabase: SupabaseClient, userId: string, opts: WatchSyncOptions): Promise<WatchSyncResult> {
    const now = opts.now ?? (() => new Date())
    const counts: WatchSyncCounts = { created: 0, recreated: 0, removed: 0, skipped: 0 }
    // S6: a failed check is reported at the end, and before any later failure.
    let checkError: string | null = null
    const fail = (message: string): WatchSyncResult => ({ status: 'error', message: checkError ? `${checkError}; ${message}` : message, ...counts })
    const { stampSent, markStale, forget } = watchStamps(supabase, userId)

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
    if (nothingToDo && !opts.check) return { status: 'synced', ...counts }

    // 3. The workouts the payloads are built from: the row's own structure, an eased one included. Drifted rows (S8) load theirs later.
    const workouts = new Map<string, PayloadWorkout>()
    const loadWorkouts = async (list: readonly WatchRow[]): Promise<string | null> => {
        const needed = list.map(row => row.running_workout_id!).filter(id => !workouts.has(id))
        if (needed.length === 0) return null
        const { data, error } = await supabase
            .from('running_workouts')
            .select('id, kind, environment, structure, title, est_minutes')
            .eq('user_id', userId)
            .in('id', needed)
        if (error) return `running_workouts read: ${error.code}`
        for (const workout of (data ?? []) as PayloadWorkout[]) workouts.set(workout.id, workout)
        return null
    }
    const unread = await loadWorkouts([...work.create, ...work.recreate])
    if (unread) return fail(unread)

    // 4. The client: the caller's, else one from the stored tokens, which remembers them (T5).
    const garmin = opts.client ?? clientFromStored(stored!)

    const outOfTime = () => opts.deadline !== undefined && now().getTime() >= opts.deadline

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
     * W8: create, stamp the id, schedule, then stamp the entry and the version the workout matches. A schedule call that loses its answer is looked up on Garmin's calendar (T7).
     * Each stamp is compare-and-set (V3, U2). If one loses its row or fails (V4), the workout, and its
     * entry once scheduled, come back off Garmin: a lost row counts as skipped, a failure is reported.
     * A recreate whose first stamp fails forgets the workout it deleted (T6); a failed second stamp marks the row stale (U3).
     */
    const send = async (row: WatchRow, payload: GarminWorkout): Promise<string | typeof SKIPPED | null> => {
        let workoutId: unknown
        try {
            workoutId = (await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', payload))?.workoutId
        } catch (err) {
            return `watch create: ${errorStatus(err)}`
        }
        if (typeof workoutId !== 'number') return 'watch create: no id'
        // U2: a recreate's row still holds the old workout and entry here (removeFromGarmin only deleted them on
        // Garmin). The stamp compares on both, so a second stamp another run has landed since this run's read wins.
        const first = await stampSent(
            row.id,
            { workout: row.garmin_workout_id, schedule: row.garmin_schedule_id },
            { garmin_workout_id: workoutId, garmin_schedule_id: null, garmin_synced_at: null },
        )
        if (first !== null) {
            await withdraw(garmin, workoutId, null)
            // T6: a recreate has already deleted the row's old workout and entry. Forgetting them makes a second stamp
            // another run still has on its way, compared on that workout, lose; a row changed meanwhile is marked stale (U3).
            const forgotten = holdsWorkout(row) ? await forget(row) : null
            if (first === LOST) return forgotten ?? SKIPPED
            return forgotten ? `${first}; ${forgotten}` : first
        }
        let answered: unknown
        let scheduleProblem = 'watch schedule: no id'
        try {
            answered = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            scheduleProblem = `watch schedule: ${errorStatus(err)}`
        }
        let scheduleId: number
        if (typeof answered === 'number') {
            scheduleId = answered
        } else {
            // T7 (V5): the call may still have made its entry. Garmin's calendar is asked once, and an entry found is
            // this run's, stamped as if the call had answered. Otherwise the row keeps the workout, and the next run
            // recreates it.
            const found = await findScheduleEntry(garmin, workoutId, row.planned_date)
            if (found === null) return scheduleProblem
            scheduleId = found
        }
        const second = await stampSent(
            row.id,
            { workout: workoutId, schedule: null },
            { garmin_workout_id: workoutId, garmin_schedule_id: scheduleId, garmin_synced_at: row.updated_at },
        )
        if (second !== null) {
            // Only this run knows the entry, so it goes now, before the workout (W2).
            await withdraw(garmin, workoutId, scheduleId)
            // A lost second stamp: the row holds another workout now, or is gone. Nothing of this run's is on it.
            if (second === LOST) return SKIPPED
            // U3: the failed stamp may have committed with its answer lost: the row would say synced with both gone.
            const stale = await markStale(row.id, workoutId)
            return stale ? `${second}; ${stale}` : second
        }
        return null
    }

    const passes = async (): Promise<WatchSyncResult> => {
        // S6-S9: Garmin's calendar, once. Drifted sessions join the recreates; the orphans are already gone.
        let snapshot: CalendarSnapshot | null = null
        if (!outOfTime()) {
            const checked = await checkCalendar({ supabase, userId, garmin, today: opts.today, rows: [...rows.values()], work, sendToWatch, check: opts.check === true, now: now() })
            snapshot = checked.snapshot
            counts.removed += checked.removed
            checkError = checked.error
            // S8: a drifted session is a recreate, so its workout's structure is read now.
            const unread = await loadWorkouts(checked.drifted)
            if (unread) return fail(unread)
            work.recreate.push(...checked.drifted)
        }
        for (const row of work.remove) {
            if (outOfTime()) return fail('watch: out of time')
            const problem = await removeFromGarmin(garmin, row, unknownEntries(snapshot, row))
            if (problem) return fail(problem)
            // V3, T6: the ids are cleared only while the row still holds the workout just removed and the entry
            // read with it (Wave 5, final review). A row another run has stamped since stays tracked, marked stale
            // (U3), and a later run removes it.
            const forgotten = await forget(row)
            if (forgotten) return fail(forgotten)
            counts.removed += 1
        }
        // W3, U4: a cancelled row goes once neither reconcile holds a copy. The sweep decides on the rows as they
        // are now, so a row cancelled while its workout was being removed goes too.
        if (work.remove.length > 0) {
            const swept = await sweepRetiredRows(supabase, userId)
            if (swept.error) return fail(swept.error)
        }
        for (const row of work.recreate) {
            if (outOfTime()) return fail('watch: out of time')
            const payload = payloadOf(row)
            if (!payload) {
                counts.skipped += 1
                continue
            }
            const removed = await removeFromGarmin(garmin, row, unknownEntries(snapshot, row))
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
        return checkError ? { status: 'error', message: checkError, ...counts } : { status: 'synced', ...counts }
    }

    let outcome: WatchSyncResult
    try {
        outcome = await passes()
    } catch (err) {
        outcome = fail(`watch: ${err instanceof Error ? err.name : 'unknown'}`)
    }

    // §10.5, T5: tokens after the writes, on every path that had a client, when a refresh has rotated them.
    try {
        await saveIfRefreshed(new SupabaseTokenStore(supabase, userId), garmin)
    } catch (err) {
        const message = err instanceof Error && err.message.startsWith('garmin_credentials') ? err.message : 'tokens: save failed'
        return outcome.status === 'error' ? { ...outcome, message: `${outcome.message}; ${message}` } : fail(message)
    }
    return outcome
}
