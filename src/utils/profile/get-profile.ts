import { createClient } from '@/utils/supabase/server'
import type { Profile } from './profile'

/**
 * The current user's profile, or null when logged out or the row is missing.
 * Callers pass the result to resolveDisplayName, which turns null into PLAYER.
 */
export async function getMyProfile(): Promise<Profile | null> {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return null

    const { data, error } = await supabase
        .from('profiles')
        .select('id, display_name, created_at')
        .eq('id', user.id)
        .maybeSingle()

    if (error) {
        console.error('Failed to load profile:', error.message)
        return null
    }

    return data
}
