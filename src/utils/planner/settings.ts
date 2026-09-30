import type { SupabaseClient } from '@supabase/supabase-js'

/** The profile's timezone; 'UTC' for a user who never saved one. A cron call has no browser cookie to ask. */
export async function getPlannerTimezone(supabase: SupabaseClient, userId: string): Promise<string> {
    const { data, error } = await supabase
        .from('planner_settings')
        .select('timezone')
        .eq('user_id', userId)
        .maybeSingle()
    if (error) {
        console.error('Failed to load planner timezone:', error.code)
        return 'UTC'
    }
    return typeof data?.timezone === 'string' && data.timezone.length > 0 ? data.timezone : 'UTC'
}

/**
 * The strict read for the Morning Coach: a database error is reported, not
 * papered over with 'UTC', because a guessed timezone plans the wrong day.
 * A missing row or an empty value is still the documented 'UTC' default.
 */
export async function readPlannerTimezone(
    supabase: SupabaseClient,
    userId: string,
): Promise<{ ok: true; timezone: string } | { ok: false; error: string }> {
    const { data, error } = await supabase
        .from('planner_settings')
        .select('timezone')
        .eq('user_id', userId)
        .maybeSingle()
    if (error) return { ok: false, error: `planner_settings read: ${error.code}` }
    return { ok: true, timezone: typeof data?.timezone === 'string' && data.timezone.length > 0 ? data.timezone : 'UTC' }
}
