import type { SupabaseClient } from '@supabase/supabase-js'

/** A row on its way out of the plan, with whatever still points at it from outside. */
export type RetiringRow = { id: string; google_event_id: string | null; garmin_workout_id?: number | null }

/**
 * Takes rows out of the plan (spec §5.2, deviation D12; running plan Wave 4 W3).
 *
 * A row with a calendar event or a watch workout is marked 'cancelled': it has
 * to survive until each reconcile has removed its own copy, and the last one to
 * finish deletes the row (syncPlanToCalendar for the event, syncWorkoutsToGarmin
 * for the workout). A row with neither has nothing left to clean up and is
 * deleted now. Otherwise, for a user with no Google connection, cancelled rows
 * would accumulate forever, since no reconcile runs for them.
 *
 * Both statements filter on user_id as well as id (AGENTS.md multi-user
 * rule 3). Errors carry a step and a code, never a row.
 */
export async function retirePlanRows(
    supabase: SupabaseClient,
    userId: string,
    rows: RetiringRow[],
): Promise<{ error?: string }> {
    const held = (row: RetiringRow) => row.google_event_id !== null || (row.garmin_workout_id ?? null) !== null
    const withCopy = rows.filter(held).map(row => row.id)
    const withoutCopy = rows.filter(row => !held(row)).map(row => row.id)

    if (withCopy.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .update({ status: 'cancelled' })
            .in('id', withCopy)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions cancel: ${error.code}` }
    }

    if (withoutCopy.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .delete()
            .in('id', withoutCopy)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions delete: ${error.code}` }
    }

    return {}
}

/**
 * Retires the user's plan from `today` on: every planned row that is not a
 * commitment. Past rows stay (they are history) and commitments stay (the
 * profile owns them). The one definition of "the replaceable plan", shared
 * by the manual planner's save and clear.
 */
export async function retirePlanFrom(
    supabase: SupabaseClient,
    userId: string,
    today: string,
): Promise<{ error?: string }> {
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('id, google_event_id, garmin_workout_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', today)
    if (error) return { error: `planned_sessions read: ${error.code}` }

    return retirePlanRows(supabase, userId, data ?? [])
}
