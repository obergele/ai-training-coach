import type { SupabaseClient } from '@supabase/supabase-js'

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
 * It decides on each row as it is when the statements run, not on what the
 * caller read (running plan Wave 5, final review): every row is cancelled
 * first, then only the cancelled rows holding neither copy at that moment are
 * deleted. A caller's read can be minutes old (the Morning Coach reads before
 * its Claude call), and the watch switch may have sent the session since; a
 * delete decided on that read would leave its workout on Garmin with no row to
 * find it. Against a send still in flight: if its stamp lands before the
 * delete, the row survives as cancelled and the next reconcile removes the
 * workout; if the delete lands first, the stamp matches no row and the send
 * withdraws its own workout (Wave 5 V3).
 *
 * Both statements filter on user_id as well as id (AGENTS.md multi-user
 * rule 3). Errors carry a step and a code, never a row.
 */
export async function retirePlanRows(
    supabase: SupabaseClient,
    userId: string,
    ids: readonly string[],
): Promise<{ error?: string }> {
    if (ids.length === 0) return {}

    const cancelled = await supabase
        .from('planned_sessions')
        .update({ status: 'cancelled' })
        .in('id', ids)
        .eq('user_id', userId)
    if (cancelled.error) return { error: `planned_sessions cancel: ${cancelled.error.code}` }

    const deleted = await supabase
        .from('planned_sessions')
        .delete()
        .in('id', ids)
        .eq('user_id', userId)
        .eq('status', 'cancelled')
        .is('garmin_workout_id', null)
        .is('google_event_id', null)
    if (deleted.error) return { error: `planned_sessions delete: ${deleted.error.code}` }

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
        .select('id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', today)
    if (error) return { error: `planned_sessions read: ${error.code}` }

    return retirePlanRows(supabase, userId, (data ?? []).map(row => row.id as string))
}
