import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { execSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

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

// No API role holds DELETE on public.profiles — by design, the row dies with
// the auth user via ON DELETE CASCADE (see 20260819000000_profiles.sql), and
// neither `authenticated` nor `service_role` was ever granted DELETE. So the
// only way to reproduce "the profile row is gone but the owning account and
// session are still live" — the scenario the insert-time guard actually has
// to survive — is to remove the row out-of-band, the way an admin operator
// would: a direct superuser SQL connection to the local database, bypassing
// PostgREST and its grants entirely. `supabase db query --local` is the CLI's
// sanctioned way to do that against the local stack only.
function deleteProfileRowDirectly(id: string) {
    const dir = mkdtempSync(join(tmpdir(), 'tier-rls-'))
    const sqlFile = join(dir, 'delete.sql')
    try {
        writeFileSync(sqlFile, `DELETE FROM public.profiles WHERE id = '${id}';\n`)
        execSync(`npx supabase db query --local -f "${sqlFile}"`, { stdio: 'pipe' })
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
}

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

    it(
        'refuses a tier smuggled in through an insert',
        async () => {
            // Reproduce the actual threat: a deleted profile row being re-created
            // by its owner. A plain re-insert on top of the existing row would
            // collide on the primary key regardless of the column grant, and the
            // test would pass even if `tier` were writable — so the row has to be
            // genuinely gone first, via a path that doesn't go through the API's
            // own grants (see deleteProfileRowDirectly above).
            //
            // The delete shells out to the Supabase CLI (~2s unloaded, more
            // under the full suite's parallel load), so this test carries an
            // explicit timeout well above vitest's 5000ms default. The restore
            // runs in `finally` — an idempotent upsert — so no failure between
            // the delete and the restore can leave the row missing for the
            // tests that follow.
            try {
                deleteProfileRowDirectly(userId)

                const { error } = await client.from('profiles').insert({ id: userId, tier: 'full' })
                expect(error).not.toBeNull()

                const { data: escalated } = await admin
                    .from('profiles')
                    .select('id')
                    .eq('id', userId)
                    .eq('tier', 'full')
                expect(escalated).toEqual([])
            } finally {
                // Restore the fixture so later tests in this file still have a
                // row to act on, whether or not the assertions above passed.
                const { error: restoreError } = await admin
                    .from('profiles')
                    .upsert({ id: userId }, { onConflict: 'id' })
                expect(restoreError).toBeNull()
            }
        },
        30000
    )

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
