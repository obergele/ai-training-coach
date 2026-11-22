import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Takes rows out of the plan (spec §5.2, deviation D12; running plan Wave 4 W3).
 *
 * Every row is marked 'cancelled' first. A row with a calendar event or a watch
 * workout has to survive until each reconcile has removed its own copy; a row
 * with neither has nothing left to clean up. So the cancel is followed by the
 * sweep (sweepRetiredRows), which deletes every cancelled row of the user that
 * holds neither copy at that moment: these rows, and any an earlier failure left
 * behind (running plan Wave 6 U4).
 *
 * It decides on each row as it is when the statements run, not on what the
 * caller read (running plan Wave 5, final review). A caller's read can be minutes
 * old (the Morning Coach reads before its Claude call), and the watch switch may
 * have sent the session since; a delete decided on that read would leave its
 * workout on Garmin with no row to find it. Against a send still in flight: if
 * its stamp lands before the sweep, the row survives as cancelled and the next
 * reconcile removes the workout; if the sweep lands first, the stamp matches no
 * row and the send withdraws its own workout (Wave 5 V3).
 *
 * The cancel filters on user_id as well as id (AGENTS.md multi-user rule 3).
 * Errors carry a step and a code, never a row.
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

    return sweepRetiredRows(supabase, userId)
}

/**
 * Deletes the user's cancelled rows that hold neither a calendar event nor a
 * watch workout: nothing is left to clean up for them (running plan spec
 * §10.2; Wave 6 U4). One statement, so it decides on each row as it is when it
 * runs, never on an earlier read, and a row that has gained a copy meanwhile
 * stays. No other code deletes a cancelled row: retirePlanRows ends with this,
 * and so do both reconciles once they have removed their copies. A row an
 * earlier failure stranded goes at the next sweep.
 */
export async function sweepRetiredRows(supabase: SupabaseClient, userId: string): Promise<{ error?: string }> {
    const { error } = await supabase
        .from('planned_sessions')
        .delete()
        .eq('user_id', userId)
        .eq('status', 'cancelled')
        .is('garmin_workout_id', null)
        .is('google_event_id', null)
    return error ? { error: `planned_sessions delete: ${error.code}` } : {}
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
