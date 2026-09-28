import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { NextResponse } from 'next/server'
import { API_URL, PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { authenticateBearer, bearerTokenFrom, requireFullTier } from './bearer'

describe('bearerTokenFrom', () => {
    it('returns the token after "Bearer "', () => {
        const request = new Request('http://x', { headers: { authorization: 'Bearer abc.def.ghi' } })
        expect(bearerTokenFrom(request)).toBe('abc.def.ghi')
    })

    it('returns null without a header, with another scheme, or with an empty token', () => {
        expect(bearerTokenFrom(new Request('http://x'))).toBeNull()
        expect(bearerTokenFrom(new Request('http://x', { headers: { authorization: 'Basic abc' } }))).toBeNull()
        expect(bearerTokenFrom(new Request('http://x', { headers: { authorization: 'Bearer   ' } }))).toBeNull()
    })
})

describe('authenticateBearer without a token', () => {
    it('answers 401 before touching the network', async () => {
        const result = await authenticateBearer(new Request('http://x'))
        expect(result).toBeInstanceOf(NextResponse)
        expect((result as NextResponse).status).toBe(401)
    })
})

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('authenticateBearer against the local stack', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `bearer-${stamp}@example.test`
    let userId = ''
    let accessToken = ''

    beforeAll(async () => {
        process.env.NEXT_PUBLIC_SUPABASE_URL = API_URL
        process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY =
            process.env.SUPABASE_LOCAL_ANON_KEY ??
            'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        const client = await signIn(email)
        const { data } = await client.auth.getSession()
        accessToken = data.session!.access_token
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('resolves the user from a valid token and runs queries as that user', async () => {
        const request = new Request('http://x', { headers: { authorization: `Bearer ${accessToken}` } })
        const result = await authenticateBearer(request)
        expect(result).not.toBeInstanceOf(NextResponse)
        const { supabase, user } = result as Exclude<typeof result, NextResponse>
        expect(user.id).toBe(userId)
        // RLS on profiles: the bearer client sees exactly its own row.
        const { data } = await supabase.from('profiles').select('id')
        expect(data).toEqual([{ id: userId }])
    })

    it('answers 401 for a garbage token', async () => {
        const request = new Request('http://x', { headers: { authorization: 'Bearer not-a-jwt' } })
        const result = await authenticateBearer(request)
        expect(result).toBeInstanceOf(NextResponse)
        expect((result as NextResponse).status).toBe(401)
    })

    it('requireFullTier is false for a fresh (competitor) account', async () => {
        const request = new Request('http://x', { headers: { authorization: `Bearer ${accessToken}` } })
        const { supabase } = (await authenticateBearer(request)) as Exclude<
            Awaited<ReturnType<typeof authenticateBearer>>, NextResponse
        >
        expect(await requireFullTier(supabase, userId)).toBe(false)
    })
})
