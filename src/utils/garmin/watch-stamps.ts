import type { SupabaseClient } from '@supabase/supabase-js'
import type { HeldRow, WatchRow } from './watch-plan'

/**
 * The watch reconcile's row writes (running plan spec §10.2). Nothing locks two reconciles apart (the
 * switch, a morning run, a Re-plan), so every write of a row's Garmin ids is compare-and-set (Wave 5 V3).
 * Split out of workout-sync.ts by the Wave 6 plan, which added the entry compare (U2) and the stale mark
 * (U3); the Wave 7 plan added forget (T6). A stamp resolves to null when it landed, LOST when it matched
 * no row, or an error string carrying a step and a code, never a row.
 */

export type Bookkeeping = Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id' | 'garmin_synced_at'>
/** What a write expects the row to hold (V3, U2): a workout and a schedule entry, either of them null. */
export type Held = { workout: number | null; schedule: number | null }

/** A write matched no row: the manual planner deleted the session mid-run, or another run stamped it first (V3). */
export const LOST = Symbol('lost')
const CLEARED: Bookkeeping = { garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null }

export function watchStamps(supabase: SupabaseClient, userId: string) {
    /** An update of the row `id`, filtered to land only while the row still holds `held`. */
    const whileHolding = (id: string, held: Held, fields: Bookkeeping) => {
        const update = supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
        const byWorkout = held.workout === null ? update.is('garmin_workout_id', null) : update.eq('garmin_workout_id', held.workout)
        return held.schedule === null ? byWorkout.is('garmin_schedule_id', null) : byWorkout.eq('garmin_schedule_id', held.schedule)
    }
    const outcome = async (query: ReturnType<typeof whileHolding>): Promise<string | typeof LOST | null> => {
        const { data, error } = await query.select('id')
        if (error) return `planned_sessions stamp: ${error.code}`
        return !data || data.length === 0 ? LOST : null
    }

    /**
     * U3: the caller has deleted `workoutId` from Garmin and could not record it on the row: its write
     * matched no row, failed, or may have committed with its answer lost. While the row still holds the
     * workout it is marked stale, so the next run recreates or removes it (the workout's delete then answers
     * 404, which counts as gone). Compared on the workout, so a row another run has re-stamped is left
     * alone. The updated_at trigger ignores garmin_synced_at (§10.6), so nothing else moves.
     */
    const markStale = async (id: string, workoutId: number): Promise<string | null> => {
        const { error } = await supabase.from('planned_sessions').update({ garmin_synced_at: null })
            .eq('id', id).eq('user_id', userId).eq('garmin_workout_id', workoutId)
        return error ? `planned_sessions stale: ${error.code}` : null
    }

    return {
        /**
         * A send's stamp, written only while the row still holds `held`: what this run read (nothing, for a
         * create; U2: a recreate's old workout and entry), or the workout it has just created **and a null entry** (the
         * second stamp compares on both).
         */
        stampSent: (id: string, held: Held, fields: Bookkeeping) => outcome(whileHolding(id, held, fields)),

        markStale,

        /**
         * T6: the caller has deleted `row`'s workout, and its entry if it held one, from Garmin. The row's ids
         * are cleared only while it still holds both as the caller read them (Wave 5, final review): otherwise
         * another run's second stamp, {W, S}, landing meanwhile, would be cleared with it, and S orphaned.
         * Once cleared, a second stamp still on its way, compared on {W, null}, matches no row and withdraws
         * its own entry. A row that has changed is marked stale instead (U3), so the next run puts it right.
         * Resolves to null, or to the errors met, joined; never LOST.
         */
        forget: async (row: HeldRow): Promise<string | null> => {
            const cleared = await outcome(whileHolding(row.id, { workout: row.garmin_workout_id, schedule: row.garmin_schedule_id }, CLEARED))
            if (cleared === null) return null
            const stale = await markStale(row.id, row.garmin_workout_id)
            if (cleared === LOST) return stale
            return stale ? `${cleared}; ${stale}` : cleared
        },
    }
}
