import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { encryptToken } from './token-crypto'
import { getGoogleAccess } from './access-token'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch

describe.skipIf(!stackIsUp)('getGoogleAccess', () => {
    const admin = makeAdminClient()
    const email = `google-access-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterEach(async () => {
        vi.unstubAllGlobals()
        await user.from('google_calendar_credentials').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('is not_connected with no credential row', async () => {
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'not_connected' })
    })

    it('returns the cached access token while it is still valid', async () => {
        const { error } = await user.from('google_calendar_credentials').insert({
            user_id: userId,
            refresh_token: encryptToken('refresh-x'),
            access_token: encryptToken('access-x'),
            access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        })
        expect(error).toBeNull()
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'ok', accessToken: 'access-x' })
    })

    it('is expired when Google refuses the refresh', async () => {
        await user.from('google_calendar_credentials').insert({ user_id: userId, refresh_token: encryptToken('revoked') })
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
            if (url.startsWith('https://oauth2.googleapis.com/')) {
                return Promise.resolve(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }))
            }
            return realFetch(input, init)
        })
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'expired' })
    })

    it('is error, naming only the step and the error class, when the refresh throws', async () => {
        await user.from('google_calendar_credentials').insert({ user_id: userId, refresh_token: encryptToken('refresh-y') })
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
            if (url.startsWith('https://oauth2.googleapis.com/')) {
                // An HTML error page from a proxy: refreshAccessToken's response.json() throws.
                return Promise.resolve(new Response('<html>Bad Gateway</html>', { status: 502 }))
            }
            return realFetch(input, init)
        })
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'error', message: 'google token refresh: SyntaxError' })
    })
})
