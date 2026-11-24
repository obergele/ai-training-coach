import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { WATCH_PRUNE_DAYS } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'
import { errorStatus } from './client'
import { readCalendarMonth, removeFromGarmin, type CalendarEntry } from './watch-garmin'
import { sweepOrphanWorkouts } from './watch-library'
import { holdsWorkout, watchWindowEnd, type HeldRow, type WatchRow, type WatchWork } from './watch-plan'
import { WORKOUT_NAME_PREFIX } from './workout-payload'

/**
 * The watch reconcile against Garmin's own calendar (running plan spec §10.2; Wave 8 S6-S9). One snapshot per run,
 * of every day a row can hold a workout for: from the prune boundary (14 days back; an older workout has been pruned)
 * to the window's last day. Nothing here logs a payload or a token: a step and a status at most.
 */

export type CalendarSnapshot = { entries: CalendarEntry[] } | { error: string }

/**
 * S6: the snapshot. 21 days are shorter than any month, so they touch at most two months, those of the first and the
 * last day. A month's answer covers its whole grid, so each entry is kept by its own date, and once by its id.
 */
export async function readSnapshot(garmin: GarminClient, today: string): Promise<CalendarSnapshot> {
    const from = addDays(today, -WATCH_PRUNE_DAYS)
    const to = watchWindowEnd(today)
    const byId = new Map<number, CalendarEntry>()
    for (const yearMonth of new Set([from.slice(0, 7), to.slice(0, 7)])) {
        const [year, month] = yearMonth.split('-').map(Number)
        let entries: CalendarEntry[]
        try {
            entries = await readCalendarMonth(garmin, year, month)
        } catch (err) {
            return { error: `watch calendar: ${errorStatus(err)}` }
        }
        for (const entry of entries) if (entry.date >= from && entry.date <= to) byId.set(entry.id, entry)
    }
    return { entries: [...byId.values()] }
}

/** S7: the entries the snapshot holds for the row's workout, when the row holds no entry id of its own. */
export function unknownEntries(snapshot: CalendarSnapshot | null, row: HeldRow): number[] {
    if (row.garmin_schedule_id !== null || snapshot === null || 'error' in snapshot) return []
    return snapshot.entries.filter(entry => entry.workoutId === row.garmin_workout_id).map(entry => entry.id)
}

/**
 * S8 (the owner's decision, 2026-11-24): the rows the reconcile would leave alone whose entry has left Garmin: planned
 * runs after today inside the window, synced, holding an entry the snapshot does not hold for their workout. Deleted by
 * hand, or by a run that could not record it; either way the session is sent again. The rows were read before the
 * snapshot, so a missing entry was gone when it was taken. Today is left out: a workout done today may leave the
 * calendar's workout items.
 */
export function driftedRows(
    rows: readonly WatchRow[],
    work: WatchWork,
    snapshot: { entries: readonly CalendarEntry[] },
    ctx: { today: string; sendToWatch: boolean },
): HeldRow[] {
    if (!ctx.sendToWatch) return []
    const queued = new Set([...work.create, ...work.recreate, ...work.remove].map(row => row.id))
    const windowEnd = watchWindowEnd(ctx.today)
    const listed = new Set(snapshot.entries.map(entry => `${entry.id}:${entry.workoutId}`))
    return rows.filter(holdsWorkout).filter(row =>
        !queued.has(row.id)
        && row.status === 'planned'
        && row.running_workout_id !== null
        && row.planned_date > ctx.today
        && row.planned_date <= windowEnd
        && row.garmin_schedule_id !== null
        && !listed.has(`${row.garmin_schedule_id}:${row.garmin_workout_id}`))
}

/**
 * S9: every planner entry ("ST · ") in the snapshot whose workout no row of the user holds goes: the entry, then its
 * workout, a 404 counting as gone. A workout is scheduled only once its first stamp has landed (W8), and a row never
 * returns to a workout it has left, so one no row holds after the snapshot was taken is left behind for good: no grace
 * period. That is why the rows are read here, after the snapshot. Stops at the first error.
 */
export async function sweepOrphanEntries(
    supabase: SupabaseClient,
    userId: string,
    garmin: GarminClient,
    entries: readonly CalendarEntry[],
): Promise<{ removed: number; error?: string }> {
    const ours = entries.filter(entry => entry.title.startsWith(WORKOUT_NAME_PREFIX))
    if (ours.length === 0) return { removed: 0 }
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('garmin_workout_id')
        .eq('user_id', userId)
        .in('garmin_workout_id', [...new Set(ours.map(entry => entry.workoutId))])
    if (error) return { removed: 0, error: `planned_sessions read: ${error.code}` }
    const held = new Set((data ?? []).map(row => row.garmin_workout_id as number))

    let removed = 0
    for (const entry of ours) {
        if (held.has(entry.workoutId)) continue
        const problem = await removeFromGarmin(garmin, { garmin_workout_id: entry.workoutId, garmin_schedule_id: entry.id })
        if (problem) return { removed, error: problem }
        removed += 1
    }
    return { removed }
}

export type CheckResult = { snapshot: CalendarSnapshot | null; drifted: HeldRow[]; removed: number; error: string | null }

/**
 * S6: the one read of Garmin's calendar, when the morning run asks for the check or a row about to leave Garmin holds a
 * workout without an entry id (S7). On the check, the sessions whose entry has gone are returned for a recreate (S8),
 * and the entries no row holds are removed (S9), and unscheduled planner workouts no row holds are removed (S10). A
 * failure is returned, never thrown, so the passes still run.
 */
export async function checkCalendar(ctx: {
    supabase: SupabaseClient
    userId: string
    garmin: GarminClient
    today: string
    rows: readonly WatchRow[]
    work: WatchWork
    sendToWatch: boolean
    check: boolean
    now: Date
}): Promise<CheckResult> {
    const none: CheckResult = { snapshot: null, drifted: [], removed: 0, error: null }
    const unscheduled = [...ctx.work.remove, ...ctx.work.recreate].some(row => row.garmin_schedule_id === null)
    if (!ctx.check && !unscheduled) return none
    const snapshot = await readSnapshot(ctx.garmin, ctx.today)
    if (!ctx.check) return { ...none, snapshot }
    if ('error' in snapshot) return { ...none, snapshot, error: snapshot.error }
    const drifted = driftedRows(ctx.rows, ctx.work, snapshot, { today: ctx.today, sendToWatch: ctx.sendToWatch })
    const orphans = await sweepOrphanEntries(ctx.supabase, ctx.userId, ctx.garmin, snapshot.entries)
    if (orphans.error) return { snapshot, drifted, removed: orphans.removed, error: orphans.error }
    // S10: after S9, so an orphan workout's entries have gone before it does.
    const library = await sweepOrphanWorkouts(ctx.supabase, ctx.userId, ctx.garmin, ctx.now)
    return { snapshot, drifted, removed: orphans.removed + library.removed, error: library.error ?? null }
}
