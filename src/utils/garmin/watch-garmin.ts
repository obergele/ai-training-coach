import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import type { WatchRow } from './watch-plan'

/**
 * The watch reconcile's calls that take things off the owner's Garmin account (running plan spec §10.2;
 * Wave 4 W2). Split out of workout-sync.ts by the Wave 7 plan (T8). Calls are sequential, and nothing here
 * logs a payload or a token: a step and a status at most.
 */

/** A connectapi 404 means the workout or the entry is gone already; a 404 from the token refresh says nothing about it. */
const isGone = (err: unknown) => err instanceof Error && err.message.startsWith('connectapi ') && errorStatus(err) === '404'

/** W2: the schedule entry first, then the workout. A 404 on either is already gone. Null, or the step and status that failed. */
export async function removeFromGarmin(
    garmin: GarminClient,
    row: Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id'>,
): Promise<string | null> {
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

/**
 * T7 (V5): the one schedule entry Garmin's calendar holds for `workoutId` on `date` (YYYY-MM-DD). A
 * schedule call that fails, or answers without an id, may still have made its entry, and the workout is
 * fresh, so any entry for it is the caller's. Null when the calendar holds none, more than one, or cannot
 * be read: the caller then reports the schedule call's own failure.
 */
export async function findScheduleEntry(garmin: GarminClient, workoutId: number, date: string): Promise<number | null> {
    const [year, month] = date.split('-').map(Number)
    let body: unknown
    try {
        body = await garmin.connectapi(`/calendar-service/year/${year}/month/${month - 1 + CALENDAR_MONTH_BASE}`)
    } catch {
        return null
    }
    const items = (body as { calendarItems?: unknown } | null)?.calendarItems
    if (!Array.isArray(items)) return null
    const ids = items
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .filter(item => item.itemType === 'workout' && item.workoutId === workoutId && item.date === date && typeof item.id === 'number')
        .map(item => item.id as number)
    return ids.length === 1 ? ids[0] : null
}
