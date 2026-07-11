/**
 * Google OAuth 2.0 (authorization-code, offline access) for the Weekly
 * Planner's Calendar integration. Server-only: uses `GOOGLE_CLIENT_SECRET`.
 */

const AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token'

const SCOPES = [
    'https://www.googleapis.com/auth/calendar.events',
    'https://www.googleapis.com/auth/calendar.readonly',
]

export type TokenResult =
    | { accessToken: string; refreshToken: string; expiresAt: number }
    | { error: string }

export type RefreshResult = { accessToken: string; expiresAt: number } | { error: string }

/** Builds the URL the user is redirected to in order to grant calendar access. */
export function buildGoogleAuthUrl(redirectUri: string, state: string): string {
    const params = new URLSearchParams({
        client_id: process.env.GOOGLE_CLIENT_ID ?? '',
        redirect_uri: redirectUri,
        response_type: 'code',
        access_type: 'offline',
        // Forces Google to reissue a refresh token even if the user
        // previously connected, so reconnecting after a revoke still works.
        prompt: 'consent',
        scope: SCOPES.join(' '),
        state,
    })
    return `${AUTH_ENDPOINT}?${params.toString()}`
}

/** Exchanges an OAuth authorization code for an access + refresh token pair. */
export async function exchangeCodeForTokens(code: string, redirectUri: string): Promise<TokenResult> {
    const response = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            code,
            client_id: process.env.GOOGLE_CLIENT_ID ?? '',
            client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
            redirect_uri: redirectUri,
            grant_type: 'authorization_code',
        }),
    })

    const data = await response.json()

    if (!response.ok || !data.access_token || !data.refresh_token) {
        return { error: data.error_description ?? data.error ?? 'Failed to connect to Google Calendar.' }
    }

    return {
        accessToken: data.access_token,
        refreshToken: data.refresh_token,
        expiresAt: Date.now() + data.expires_in * 1000,
    }
}

/** Exchanges a stored refresh token for a fresh access token. */
export async function refreshAccessToken(refreshToken: string): Promise<RefreshResult> {
    const response = await fetch(TOKEN_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            refresh_token: refreshToken,
            client_id: process.env.GOOGLE_CLIENT_ID ?? '',
            client_secret: process.env.GOOGLE_CLIENT_SECRET ?? '',
            grant_type: 'refresh_token',
        }),
    })

    const data = await response.json()

    if (!response.ok || !data.access_token) {
        return { error: data.error_description ?? data.error ?? 'Failed to refresh Google Calendar access.' }
    }

    return {
        accessToken: data.access_token,
        expiresAt: Date.now() + data.expires_in * 1000,
    }
}
