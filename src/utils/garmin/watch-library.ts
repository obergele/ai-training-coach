import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { isGone } from './watch-garmin'
import { WORKOUT_NAME_PREFIX } from './workout-payload'

/**
 * S10 (running plan Wave 8): planner workouts in Garmin's library that no row holds and no calendar day shows. A
 * process that died between a workout's create and its first stamp leaves one. The endpoint, its names and its order
 * are Task 0's (V4). Nothing here logs a payload or a token.
 */

/** Garmin's workout library, newest first (Task 0, V4). */
const LIBRARY_PATH = '/workout-service/workouts?start=0&limit=100' // V4: the path
type LibraryItem = { workoutId: number; workoutName: string; createdDate: string } // V4: the names

/**
 * V4: createdDate is UTC without a zone mark; one with a mark is read as it says. Its fraction is padded to the three
 * digits Date.parse is specified for ("2026-11-24T08:00:00.0" -> ".000").
 */
const createdAt = (value: string) => {
    const iso = value.replace(/\.(\d+)(?=$|Z|[+-]\d{2}:?\d{2}$)/, (_, digits: string) => `.${digits.padEnd(3, '0').slice(0, 3)}`)
    return Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
}

/**
 * Younger than this, a workout may be a send whose first stamp is still on its way. It must stay longer than any watch
 * entry point's run: `/api/planner/run` has maxDuration 300 s, and Re-plan, the switch and a manual save run inside
 * server actions. Raise one past about 600 s and this must grow with it.
 */
export const LIBRARY_GRACE_MINUTES = 10
/**
 * Older than this, it is left alone. Any entry of a workout this young is dated within its first six days, inside the
 * check's snapshot, so S9 has removed it already; and every morning's check looks, so none ages past this unseen.
 */
export const LIBRARY_LOOKBACK_DAYS = 7

const isItem = (value: unknown): value is LibraryItem => {
    const item = value as Partial<LibraryItem> | null
    return typeof item === 'object' && item !== null && typeof item.workoutId === 'number'
        && typeof item.workoutName === 'string' && typeof item.createdDate === 'string'
}

/** S10: deletes every planner workout in range that no row of the user holds. Stops at the first error. */
export async function sweepOrphanWorkouts(
    supabase: SupabaseClient,
    userId: string,
    garmin: GarminClient,
    now: Date,
): Promise<{ removed: number; error?: string }> {
    let body: unknown
    try {
        body = await garmin.connectapi(LIBRARY_PATH)
    } catch (err) {
        return { removed: 0, error: `watch library: ${errorStatus(err)}` }
    }
    if (!Array.isArray(body)) return { removed: 0, error: 'watch library: error' }
    const newest = now.getTime() - LIBRARY_GRACE_MINUTES * 60_000
    const oldest = now.getTime() - LIBRARY_LOOKBACK_DAYS * 86_400_000
    const candidates = body.filter(isItem).filter(item => {
        const at = createdAt(item.createdDate)
        return item.workoutName.startsWith(WORKOUT_NAME_PREFIX) && at >= oldest && at <= newest
    })
    if (candidates.length === 0) return { removed: 0 }

    const { data, error } = await supabase
        .from('planned_sessions')
        .select('garmin_workout_id')
        .eq('user_id', userId)
        .in('garmin_workout_id', candidates.map(item => item.workoutId))
    if (error) return { removed: 0, error: `planned_sessions read: ${error.code}` }
    const held = new Set((data ?? []).map(row => row.garmin_workout_id as number))

    let removed = 0
    for (const item of candidates) {
        if (held.has(item.workoutId)) continue
        try {
            await garmin.delete(`/workout-service/workout/${item.workoutId}`)
        } catch (err) {
            if (!isGone(err)) return { removed, error: `watch delete: ${errorStatus(err)}` }
        }
        removed += 1
    }
    return { removed }
}
