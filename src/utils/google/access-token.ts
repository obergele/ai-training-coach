import type { SupabaseClient } from '@supabase/supabase-js'
import { parseISO } from 'date-fns'
import { refreshAccessToken } from './oauth'
import { decryptToken, encryptToken } from './token-crypto'

/**
 * Returns a valid Google access token for the user, refreshing it (and
 * caching the refreshed token) if the cached one is missing or expired.
 * Returns null when the refresh token itself has been revoked, or when the
 * stored credential can't be decrypted (corrupted row, rotated encryption
 * key) — callers should treat both as "disconnected" and ask the user to
 * reconnect. `refresh_token`/`access_token` are encrypted at rest; this is
 * the single place that decrypts them for use and re-encrypts before caching
 * a refreshed token.
 */
export async function getValidAccessToken(
    supabase: SupabaseClient,
    userId: string,
    credentials: { refresh_token: string; access_token: string | null; access_token_expires_at: string | null },
): Promise<string | null> {
    let refreshToken: string
    let cachedAccessToken: string | null = null
    try {
        refreshToken = decryptToken(credentials.refresh_token)
        if (credentials.access_token) cachedAccessToken = decryptToken(credentials.access_token)
    } catch (err) {
        console.error(
            'Failed to decrypt Google Calendar credentials:',
            err instanceof Error ? err.message : 'unknown error',
        )
        return null
    }

    const stillValid =
        cachedAccessToken &&
        credentials.access_token_expires_at &&
        parseISO(credentials.access_token_expires_at).getTime() > Date.now() + 60_000

    if (stillValid) return cachedAccessToken

    const refreshed = await refreshAccessToken(refreshToken)
    if ('error' in refreshed) return null

    await supabase
        .from('google_calendar_credentials')
        .update({
            access_token: encryptToken(refreshed.accessToken),
            access_token_expires_at: new Date(refreshed.expiresAt).toISOString(),
        })
        .eq('user_id', userId)

    return refreshed.accessToken
}

export type GoogleAccess =
    | { status: 'ok'; accessToken: string }
    | { status: 'not_connected' }
    | { status: 'expired' }
    | { status: 'error'; message: string }

/**
 * The user's Google access, in one call, for callers that hold any
 * authenticated client: a cookie session or the coach's bearer session.
 * 'expired' covers a revoked refresh token and an undecryptable row alike -
 * both mean "reconnect Google". Nothing here logs a token.
 */
export async function getGoogleAccess(supabase: SupabaseClient, userId: string): Promise<GoogleAccess> {
    const { data, error } = await supabase
        .from('google_calendar_credentials')
        .select('refresh_token, access_token, access_token_expires_at')
        .eq('user_id', userId)
        .maybeSingle()
    if (error) return { status: 'error', message: `google_calendar_credentials read: ${error.code}` }
    if (!data) return { status: 'not_connected' }
    try {
        const accessToken = await getValidAccessToken(supabase, userId, data)
        return accessToken ? { status: 'ok', accessToken } : { status: 'expired' }
    } catch (err) {
        return { status: 'error', message: `google token refresh: ${err instanceof Error ? err.name : 'unknown'}` }
    }
}
