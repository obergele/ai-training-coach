import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import type { WatchRow } from './watch-plan'

/**
 * The watch reconcile's calls that take things off the owner's Garmin account (running plan spec §10.2;
 * Wave 4 W2). Split out of workout-sync.ts by the Wave 7 plan (T8). Calls are sequential, and nothing here
 * logs a payload or a token: a step and a status at most.
 */

/** A connectapi 404 means the workout or the entry is gone already; a 404 from the token refresh says nothing about it. */
export const isGone = (err: unknown) => err instanceof Error && err.message.startsWith('connectapi ') && errorStatus(err) === '404'

/**
 * W2: the schedule entry first, then the workout. A 404 on either is already gone. Null, or the step and status that failed.
 * S7 (running plan Wave 8): a row holding no entry id may still have an entry on Garmin, made by a schedule call whose
 * answer and lookup were both lost, or by a process that died before its second stamp. `unknownEntries`, the entries
 * Garmin's calendar holds for the workout, then go first, so none is left behind on a deleted workout.
 */
export async function removeFromGarmin(
    garmin: GarminClient,
    row: Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id'>,
    unknownEntries: readonly number[] = [],
): Promise<string | null> {
    const entries = row.garmin_schedule_id !== null ? [row.garmin_schedule_id] : unknownEntries
    for (const entry of entries) {
        try {
            await garmin.delete(`/workout-service/schedule/${entry}`)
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

/**
 * Best effort, W2's order: take what a send just put on Garmin back off it, because no row will ever
 * find it. Its session is gone, another run owns the row (V3), or the stamp failed (V4). Failures are
 * ignored; the account's own workout list still shows the workout.
 */
export async function withdraw(garmin: GarminClient, workoutId: number, scheduleId: number | null): Promise<void> {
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

/** Garmin's calendar numbers a month from this (Task 0's spike note, running plan Wave 7). */
const CALENDAR_MONTH_BASE = 0

/** One workout entry on Garmin's calendar (Wave 7 spike §3): the entry's id, its workout, its day, the workout's name. */
export type CalendarEntry = { id: number; workoutId: number; date: string; title: string }

/**
 * The workout entries Garmin's calendar answers for `month` (1-12) of `year` (Wave 8 S6). The answer covers the month's
 * whole grid, so it can hold days of the months either side: callers filter on the date. Throws what the client throws,
 * and when the answer is not a calendar.
 */
export async function readCalendarMonth(garmin: GarminClient, year: number, month: number): Promise<CalendarEntry[]> {
    const body = await garmin.connectapi(`/calendar-service/year/${year}/month/${month - 1 + CALENDAR_MONTH_BASE}`)
    const items = (body as { calendarItems?: unknown } | null)?.calendarItems
    if (!Array.isArray(items)) throw new Error('watch calendar: not a calendar')
    return items
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .filter(item => item.itemType === 'workout' && typeof item.id === 'number' && typeof item.workoutId === 'number' && typeof item.date === 'string')
        .map(item => ({
            id: item.id as number,
            workoutId: item.workoutId as number,
            date: item.date as string,
            title: typeof item.title === 'string' ? item.title : '',
        }))
}

/**
 * T7 (V5): the one schedule entry Garmin's calendar holds for `workoutId` on `date` (YYYY-MM-DD). A
 * schedule call that fails, or answers without an id, may still have made its entry, and the workout is
 * fresh, so any entry for it is the caller's. Null when the calendar holds none, more than one, or cannot
 * be read: the caller then reports the schedule call's own failure.
 */
export async function findScheduleEntry(garmin: GarminClient, workoutId: number, date: string): Promise<number | null> {
    const [year, month] = date.split('-').map(Number)
    let entries: CalendarEntry[]
    try {
        entries = await readCalendarMonth(garmin, year, month)
    } catch {
        return null
    }
    const ids = entries.filter(entry => entry.workoutId === workoutId && entry.date === date).map(entry => entry.id)
    return ids.length === 1 ? ids[0] : null
}
