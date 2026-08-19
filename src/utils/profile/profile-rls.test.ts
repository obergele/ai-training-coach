import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Local development values. Identical on every local Supabase installation and
// published by the CLI — these are never production credentials.
const API_URL = process.env.SUPABASE_LOCAL_URL ?? 'http://127.0.0.1:55321'
const ANON_KEY =
    process.env.SUPABASE_LOCAL_ANON_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_ROLE_KEY =
    process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const PASSWORD = 'password123!'

// Self-skip when the local stack is unreachable so `npm run test` stays green
// on a machine without Docker.
const stackIsUp = await fetch(`${API_URL}/rest/v1/`, {
    headers: { apikey: ANON_KEY },
    signal: AbortSignal.timeout(2000),
})
    .then(() => true)
    .catch(() => false)

describe.skipIf(!stackIsUp)('profiles RLS boundary', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()
    const emailA = `rls-a-${stamp}@example.test`
    const emailB = `rls-b-${stamp}@example.test`

    let userAId = ''
    let userBId = ''
    let clientA: SupabaseClient

    beforeAll(async () => {
        const a = await admin.auth.admin.createUser({ email: emailA, password: PASSWORD, email_confirm: true })
        expect(a.error).toBeNull()
        userAId = a.data.user!.id

        const b = await admin.auth.admin.createUser({ email: emailB, password: PASSWORD, email_confirm: true })
        expect(b.error).toBeNull()
        userBId = b.data.user!.id

        clientA = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const signIn = await clientA.auth.signInWithPassword({ email: emailA, password: PASSWORD })
        expect(signIn.error).toBeNull()
    })

    afterAll(async () => {
        if (userAId) await admin.auth.admin.deleteUser(userAId)
        if (userBId) await admin.auth.admin.deleteUser(userBId)
    })

    it('creates a profile row automatically for every new signup', async () => {
        const { data, error } = await admin.from('profiles').select('id, display_name').in('id', [userAId, userBId])
        expect(error).toBeNull()
        expect(data).toHaveLength(2)
        for (const row of data!) expect(row.display_name).toBe('')
    })

    it('lets a user read only their own profile row', async () => {
        const { data, error } = await clientA.from('profiles').select('*')
        expect(error).toBeNull()
        expect(data).toHaveLength(1)
        expect(data![0].id).toBe(userAId)
    })

    it('makes another user\'s profile row invisible even when addressed directly', async () => {
        const { data, error } = await clientA.from('profiles').select('*').eq('id', userBId)
        expect(error).toBeNull()
        expect(data).toEqual([])
    })

    it('does not let a user update another user\'s display name', async () => {
        await clientA.from('profiles').update({ display_name: 'HACKED' }).eq('id', userBId)

        const { data } = await admin.from('profiles').select('display_name').eq('id', userBId).single()
        expect(data!.display_name).toBe('')
    })

    it('lets a user update their own display name', async () => {
        const { error } = await clientA.from('profiles').update({ display_name: 'OTTO' }).eq('id', userAId)
        expect(error).toBeNull()

        const { data } = await clientA.from('profiles').select('display_name').single()
        expect(data!.display_name).toBe('OTTO')
    })

    it('never exposes an email address through the profiles table', async () => {
        const { data } = await clientA.from('profiles').select('*')
        expect(JSON.stringify(data)).not.toContain('@')
    })

    it('denies the anon role any access to the profiles table', async () => {
        // The GRANT deliberately excludes anon, so PostgREST rejects this
        // with a permission-denied error before RLS is even evaluated —
        // confirmed against the live local stack, not assumed.
        const anonClient = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { data, error } = await anonClient.from('profiles').select('*')

        expect(data).toBeNull()
        expect(error).not.toBeNull()
        expect(error!.code).toBe('42501')
    })
})
