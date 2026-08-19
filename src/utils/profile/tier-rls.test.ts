import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Local development values, identical on every local Supabase installation and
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

describe.skipIf(!stackIsUp)('profiles.tier privilege boundary', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()
    const email = `tier-${stamp}@example.test`

    let userId = ''
    let client: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id

        client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const signIn = await client.auth.signInWithPassword({ email, password: PASSWORD })
        expect(signIn.error).toBeNull()
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('defaults a new signup to the competitor tier', async () => {
        const { data, error } = await client.from('profiles').select('tier').single()
        expect(error).toBeNull()
        expect(data!.tier).toBe('competitor')
    })

    it('refuses to let a user promote themselves to full', async () => {
        const { error } = await client.from('profiles').update({ tier: 'full' }).eq('id', userId)
        expect(error).not.toBeNull()

        const { data } = await admin.from('profiles').select('tier').eq('id', userId).single()
        expect(data!.tier).toBe('competitor')
    })

    it('refuses a tier smuggled in through an insert', async () => {
        const { error } = await client.from('profiles').insert({ id: userId, tier: 'full' })
        expect(error).not.toBeNull()

        const { data } = await admin.from('profiles').select('tier').eq('id', userId).single()
        expect(data!.tier).toBe('competitor')
    })

    it('still lets a user update their own display name', async () => {
        const { error } = await client.from('profiles').update({ display_name: 'OTTO' }).eq('id', userId)
        expect(error).toBeNull()

        const { data } = await client.from('profiles').select('display_name').single()
        expect(data!.display_name).toBe('OTTO')
    })

    it('rejects a tier outside the allowed set, even from service_role', async () => {
        const { error } = await admin.from('profiles').update({ tier: 'admin' }).eq('id', userId)
        expect(error).not.toBeNull()
    })
})
