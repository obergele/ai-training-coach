import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Takes rows out of the plan (spec §5.2, deviation D12).
 *
 * A row with a calendar event is marked 'cancelled': it has to survive
 * until syncPlanToCalendar deletes the event, then the row. A row without
 * an event has nothing left to clean up and is deleted now - otherwise,
 * for a user with no Google connection, cancelled rows would accumulate
 * forever, since the reconcile never runs for them.
 *
 * Both statements filter on user_id as well as id (AGENTS.md multi-user
 * rule 3). Errors carry a step and a code, never a row.
 */
export async function retirePlanRows(
    supabase: SupabaseClient,
    userId: string,
    rows: { id: string; google_event_id: string | null }[],
): Promise<{ error?: string }> {
    const withEvent = rows.filter(row => row.google_event_id !== null).map(row => row.id)
    const withoutEvent = rows.filter(row => row.google_event_id === null).map(row => row.id)

    if (withEvent.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .update({ status: 'cancelled' })
            .in('id', withEvent)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions cancel: ${error.code}` }
    }

    if (withoutEvent.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .delete()
            .in('id', withoutEvent)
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
        .select('id, google_event_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', today)
    if (error) return { error: `planned_sessions read: ${error.code}` }

    return retirePlanRows(supabase, userId, data ?? [])
}
