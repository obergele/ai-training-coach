import { cache } from 'react'
import { createClient } from '@/utils/supabase/server'
import type { UserTier } from './tier'

/**
 * The current user's tier, or 'competitor' when logged out, missing, or
 * unreadable — the safe default. Wrapped in React's cache() so the layout, a
 * page and a Server Action in the same request share one lookup.
 */
export const getMyTier = cache(async (): Promise<UserTier> => {
    const supabase = await createClient()

    const { data: { user }, error: authError } = await supabase.auth.getUser()
    if (authError) {
        console.error('Failed to load tier:', authError.message)
        return 'competitor'
    }
    if (!user) return 'competitor'

    const { data, error } = await supabase
        .from('profiles')
        .select('tier')
        .eq('id', user.id)
        .maybeSingle()

    if (error) {
        console.error('Failed to load tier:', error.message)
        return 'competitor'
    }

    return data?.tier === 'full' ? 'full' : 'competitor'
})
