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
