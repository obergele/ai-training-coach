import type { SupabaseClient } from '@supabase/supabase-js'
import { syncWorkoutsToGarmin } from './workout-sync'

/**
 * A manual plan change (the weekly planner's save, Schedule with Google, Clear plan) has just retired
 * sessions that may be on the watch (running plan spec §10.4; Wave 6 U6, the owner's decision of
 * 2026-11-22). The watch follows at once, and quietly: the change already stands, nothing is shown, a
 * failure is logged by its step and status (or an error's name) only, and the next Morning Coach run
 * reconciles again. Never throws.
 */
export async function refreshWatchQuietly(supabase: SupabaseClient, userId: string, today: string): Promise<void> {
    try {
        const result = await syncWorkoutsToGarmin(supabase, userId, { today, client: null })
        if (result.status === 'error') console.error('Watch refresh failed:', result.message)
    } catch (err) {
        console.error('Watch refresh failed:', err instanceof Error ? err.name : 'unknown')
    }
}
