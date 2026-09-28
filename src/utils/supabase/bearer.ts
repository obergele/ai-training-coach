import { createClient, type SupabaseClient, type User } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'

/**
 * Authentication for routes a scheduler calls: no cookie, one bearer token.
 *
 * The token is the user's own Supabase access token (the GitHub Actions clock
 * obtains it with a password grant; the local Garmin login script does the
 * same). The client built here sends it on every request, so PostgREST runs
 * every query as that user and RLS applies exactly as it does for a browser
 * session. No service-role key anywhere (AGENTS.md multi-user rule 7).
 *
 * Nothing here logs a token.
 */

export type BearerAuth = { supabase: SupabaseClient; user: User }

export function bearerTokenFrom(request: Request): string | null {
    const header = request.headers.get('authorization') ?? ''
    if (!header.startsWith('Bearer ')) return null
    const token = header.slice('Bearer '.length).trim()
    return token.length > 0 ? token : null
}

export function createBearerClient(accessToken: string): SupabaseClient {
    return createClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!,
        {
            global: { headers: { Authorization: `Bearer ${accessToken}` } },
            auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
        },
    )
}

/** The signed-in user behind a bearer token, or a 401 response to return as-is. */
export async function authenticateBearer(request: Request): Promise<BearerAuth | NextResponse> {
    const token = bearerTokenFrom(request)
    if (!token) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    const supabase = createBearerClient(token)
    const { data: { user }, error } = await supabase.auth.getUser(token)
    if (error || !user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })

    return { supabase, user }
}

/**
 * The tier check the middleware applies to cookie requests, for a route the
 * middleware never sees. Deny by default: a missing row is a competitor.
 */
export async function requireFullTier(supabase: SupabaseClient, userId: string): Promise<boolean> {
    const { data, error } = await supabase
        .from('profiles')
        .select('tier')
        .eq('id', userId)
        .maybeSingle()

    if (error) {
        console.error('Failed to load tier for bearer request:', error.code)
        return false
    }
    return data?.tier === 'full'
}
