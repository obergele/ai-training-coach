import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { buildGoogleAuthUrl, exchangeCodeForTokens, refreshAccessToken } from '@/utils/google/oauth'

// Contract under test (not yet implemented):
// - `buildGoogleAuthUrl(redirectUri, state)` builds Google's OAuth 2.0
//   consent URL with `access_type=offline`, `prompt=consent` (so a refresh
//   token is issued even on reconnect), the calendar scopes, and the passed
//   `redirectUri`/`state`. Reads `GOOGLE_CLIENT_ID` from env.
// - `exchangeCodeForTokens(code, redirectUri)` POSTs to Google's token
//   endpoint using `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET` and returns
//   `{ accessToken, refreshToken, expiresAt }` on success or `{ error }`.
// - `refreshAccessToken(refreshToken)` POSTs a `grant_type=refresh_token`
//   request and returns `{ accessToken, expiresAt }` or `{ error }`.

const ORIGINAL_ENV = { ...process.env }

beforeEach(() => {
    process.env.GOOGLE_CLIENT_ID = 'test-client-id'
    process.env.GOOGLE_CLIENT_SECRET = 'test-client-secret'
    vi.stubGlobal('fetch', vi.fn())
})

afterEach(() => {
    process.env = { ...ORIGINAL_ENV }
    vi.unstubAllGlobals()
})

describe('buildGoogleAuthUrl', () => {
    it('includes the calendar scopes, offline access, and consent prompt', () => {
        const url = buildGoogleAuthUrl('https://app.example.com/api/google/callback', 'state-abc')
        const parsed = new URL(url)

        expect(parsed.origin + parsed.pathname).toBe('https://accounts.google.com/o/oauth2/v2/auth')
        expect(parsed.searchParams.get('client_id')).toBe('test-client-id')
        expect(parsed.searchParams.get('redirect_uri')).toBe('https://app.example.com/api/google/callback')
        expect(parsed.searchParams.get('response_type')).toBe('code')
        expect(parsed.searchParams.get('access_type')).toBe('offline')
        expect(parsed.searchParams.get('prompt')).toBe('consent')
        expect(parsed.searchParams.get('state')).toBe('state-abc')
        expect(parsed.searchParams.get('scope')).toContain('calendar')
    })
})

describe('exchangeCodeForTokens', () => {
    it('returns access/refresh tokens on a successful exchange', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: true,
            json: async () => ({
                access_token: 'access-123',
                refresh_token: 'refresh-456',
                expires_in: 3600,
            }),
        })

        const result = await exchangeCodeForTokens('auth-code', 'https://app.example.com/api/google/callback')

        expect(result).toMatchObject({ accessToken: 'access-123', refreshToken: 'refresh-456' })
        if ('expiresAt' in result) {
            expect(result.expiresAt).toBeGreaterThan(0)
        }
    })

    it('returns a structured error when Google rejects the code', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: false,
            status: 400,
            json: async () => ({ error: 'invalid_grant' }),
        })

        const result = await exchangeCodeForTokens('bad-code', 'https://app.example.com/api/google/callback')

        expect('error' in result).toBe(true)
    })
})

describe('refreshAccessToken', () => {
    it('returns a new access token on success', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: true,
            json: async () => ({ access_token: 'access-new', expires_in: 3600 }),
        })

        const result = await refreshAccessToken('refresh-456')

        expect(result).toMatchObject({ accessToken: 'access-new' })
    })

    it('returns a structured error when the refresh token is revoked', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: false,
            status: 400,
            json: async () => ({ error: 'invalid_grant' }),
        })

        const result = await refreshAccessToken('revoked-token')

        expect('error' in result).toBe(true)
    })
})
