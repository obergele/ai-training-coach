import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

/**
 * The ownership boundary, across every table this app has ever given a user
 * private data in. Two accounts existed for the first time this wave (see
 * AGENTS.md "Multi-user rules") — every ownership policy below was written
 * and has run for years without a second account ever testing it for real.
 * This suite is that test, against a real database.
 *
 * Table-driven on purpose: the four checks below (deny cross-user SELECT,
 * deny cross-user UPDATE, deny cross-user DELETE, allow the owner's own
 * read) are identical in shape for every owned table, and a missing or
 * over-tight policy shows up as one failing row in the matrix rather than a
 * bespoke test someone forgot to write for the tenth table.
 */

// Local development values, published by the CLI — never production credentials.
const API_URL = process.env.SUPABASE_LOCAL_URL ?? 'http://127.0.0.1:55321'
const ANON_KEY =
    process.env.SUPABASE_LOCAL_ANON_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_ROLE_KEY =
    process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const PASSWORD = 'password123!'

// Self-skip when the local stack is unreachable so `npm run test` stays green
// on a machine without Docker — exactly the guard competition-rls.test.ts uses.
const stackIsUp = await fetch(`${API_URL}/rest/v1/`, {
    headers: { apikey: ANON_KEY },
    signal: AbortSignal.timeout(2000),
})
    .then(() => true)
    .catch(() => false)

// The ten user-owned tables (feature request's eleventh, push_subscriptions,
// does not exist yet — feature 12 must add its own row here when it lands).
const OWNED_TABLES = [
    'sessions', 'activity_types', 'weekly_goals', 'weight_logs', 'gym_logs',
    'home_logs', 'planned_sessions', 'google_calendar_credentials',
    'planner_settings', 'profiles',
] as const
type OwnedTable = (typeof OWNED_TABLES)[number]

// profiles is keyed on `id UUID PRIMARY KEY REFERENCES auth.users(id)` — it
// has no `user_id` column, unlike every other table in OWNED_TABLES. That is
// why the fixture below cannot build a profiles row the same way it builds
// the other nine: there is no `user_id` to insert, and no INSERT to make —
// the row already exists (public.handle_new_user() creates it at signup),
// so profiles is looked up instead. Every table's primary key is still named
// `id`, so `.eq('id', aRowId[table])` addresses the row directly either way,
// and no per-table ownership-column lookup is needed for querying — only
// for building the fixture, which is where a bare `user_id` assumption would
// have errored on profiles. See the `profiles` branch in `beforeAll` below.

// Field(s) user B's UPDATE attempt tries to change on user A's row. Every
// value here is deliberately different from what the fixture inserts below.
const TOUCH: Record<OwnedTable, Record<string, unknown>> = {
    sessions: { duration_minutes: 999 },
    activity_types: { name: 'HACKED' },
    weekly_goals: { load_target: 99999 },
    weight_logs: { weight_kg: 999.9 },
    gym_logs: { notes: 'HACKED' },
    home_logs: { reps: 999 },
    planned_sessions: { planned_date: '2099-01-01' },
    google_calendar_credentials: { refresh_token: 'HACKED-TOKEN' },
    planner_settings: { session_duration_minutes: 999 },
    profiles: { display_name: 'HACKED' },
}

describe.skipIf(!stackIsUp)('ownership boundary across every user-owned table', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()

    let userAId = ''
    let userBId = ''
    let userA: SupabaseClient
    let userB: SupabaseClient
    let bActivityTypeId = ''
    let competitionId = ''

    // One row id per table, owned by user A, plus the row exactly as the
    // database returned it right after insert — the "original" a failed
    // UPDATE from user B must prove it never touched.
    const aRowId = {} as Record<OwnedTable, string>
    const original = {} as Record<OwnedTable, Record<string, unknown>>

    // Populated instead of thrown when a table's fixture insert fails (e.g.
    // a missing DML grant), so one broken table cannot take the other nine
    // down with it and every failure is attributed to the table that caused
    // it, not to whichever table happened to run first.
    const setupError: Partial<Record<OwnedTable, string>> = {}

    function requireFixture(table: OwnedTable): void {
        if (setupError[table]) {
            throw new Error(`fixture setup failed for "${table}": ${setupError[table]}`)
        }
    }

    async function signIn(email: string): Promise<SupabaseClient> {
        const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
        expect(error).toBeNull()
        return client
    }

    /** Inserts one row for user A via the service role and records the
     * outcome in aRowId/original on success or setupError on failure —
     * never throws, so the rest of the fixture still gets a chance to build. */
    async function insertOwnedRow(table: OwnedTable, payload: Record<string, unknown>): Promise<void> {
        const { data, error } = await admin.from(table).insert(payload).select('*').single()
        if (error || !data) {
            setupError[table] = error?.message ?? 'insert returned no row'
            return
        }
        aRowId[table] = data.id
        original[table] = data
    }

    beforeAll(async () => {
        const emailA = `own-a-${stamp}@example.test`
        const emailB = `own-b-${stamp}@example.test`

        const a = await admin.auth.admin.createUser({ email: emailA, password: PASSWORD, email_confirm: true })
        expect(a.error).toBeNull()
        userAId = a.data.user!.id

        const b = await admin.auth.admin.createUser({ email: emailB, password: PASSWORD, email_confirm: true })
        expect(b.error).toBeNull()
        userBId = b.data.user!.id

        // activity_types first: sessions and planned_sessions reference it.
        await insertOwnedRow('activity_types', {
            user_id: userAId,
            name: `Ownership Type ${stamp}`,
            has_distance: false,
        })
        const aActivityTypeId = aRowId.activity_types

        // gym_logs and home_logs reference the shared lookup tables. Read via
        // admin so a missing SELECT grant on the lookup table itself shows up
        // as its own setupError rather than crashing the whole beforeAll.
        const gymExercise = await admin.from('gym_exercises').select('id').limit(1).single()
        const gymExerciseId = gymExercise.data?.id
        if (gymExercise.error) setupError.gym_logs = `gym_exercises lookup failed: ${gymExercise.error.message}`

        const homeExercise = await admin.from('home_exercises').select('id').limit(1).single()
        const homeExerciseId = homeExercise.data?.id
        if (homeExercise.error) setupError.home_logs = `home_exercises lookup failed: ${homeExercise.error.message}`

        await insertOwnedRow('sessions', {
            user_id: userAId,
            activity_type_id: aActivityTypeId,
            date: '2026-01-10',
            time: '07:00',
            duration_minutes: 30,
            load: 50,
        })
        await insertOwnedRow('weekly_goals', {
            user_id: userAId,
            year: 2020,
            week: 1,
            duration_target_minutes: 100,
            load_target: 500,
        })
        await insertOwnedRow('weight_logs', {
            user_id: userAId,
            date: '2026-01-10',
            weight_kg: 70.5,
        })
        if (!setupError.gym_logs) {
            await insertOwnedRow('gym_logs', {
                user_id: userAId,
                exercise_id: gymExerciseId,
                sets: 3,
                reps: 10,
                weight_kg: 20,
            })
        }
        if (!setupError.home_logs) {
            await insertOwnedRow('home_logs', {
                user_id: userAId,
                exercise_id: homeExerciseId,
                sets: 2,
                reps: 8,
            })
        }
        await insertOwnedRow('planned_sessions', {
            user_id: userAId,
            activity_type_id: aActivityTypeId,
            planned_date: '2026-01-12',
        })
        await insertOwnedRow('google_calendar_credentials', {
            user_id: userAId,
            refresh_token: `refresh-${stamp}`,
        })
        await insertOwnedRow('planner_settings', {
            user_id: userAId,
        })

        // profiles: no manual insert. public.handle_new_user() already
        // created the row when the auth user above was created.
        const profile = await admin.from('profiles').select('*').eq('id', userAId).single()
        if (profile.error || !profile.data) {
            setupError.profiles = profile.error?.message ?? 'profile row not found after signup'
        } else {
            aRowId.profiles = userAId
            original.profiles = profile.data
        }

        // User B's own activity type — needed by the
        // sessions_own_activity_type trigger tests below (Task C2), to prove
        // a session pointing at the caller's OWN activity type still works.
        const bActivityType = await admin
            .from('activity_types')
            .insert({ user_id: userBId, name: `Ownership Type B ${stamp}`, has_distance: false })
            .select('id')
            .single()
        expect(bActivityType.error).toBeNull()
        bActivityTypeId = bActivityType.data!.id

        // A bare competition row — needed only as a valid UUID argument for
        // the is_competition_member() REVOKE test below (Task C2). No
        // membership rows: the test only proves anon cannot call the
        // function at all, not anything about its membership logic, which
        // is competition-rls.test.ts's job.
        const competition = await admin
            .from('competitions')
            .insert({ name: `Ownership Test Arena ${stamp}` })
            .select('id')
            .single()
        expect(competition.error).toBeNull()
        competitionId = competition.data!.id

        userA = await signIn(emailA)
        userB = await signIn(emailB)
    })

    afterAll(async () => {
        if (competitionId) await admin.from('competitions').delete().eq('id', competitionId)
        for (const id of [userAId, userBId]) {
            if (id) await admin.auth.admin.deleteUser(id)
        }
    })

    describe.each(OWNED_TABLES)('%s', (table) => {
        it('fixture row was created (setup did not error)', () => {
            expect(setupError[table], setupError[table]).toBeUndefined()
        })

        it('user B cannot SELECT user A rows', async () => {
            requireFixture(table)
            const { data, error } = await userB.from(table).select('*').eq('id', aRowId[table])
            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('user B cannot UPDATE user A rows', async () => {
            requireFixture(table)
            const { data } = await userB.from(table).update(TOUCH[table]).eq('id', aRowId[table]).select()
            expect(data ?? []).toEqual([])

            // And prove it really did not change.
            const { data: after } = await admin.from(table).select('*').eq('id', aRowId[table]).single()
            expect(after).toMatchObject(original[table])
        })

        it('user B cannot DELETE user A rows', async () => {
            requireFixture(table)
            await userB.from(table).delete().eq('id', aRowId[table])
            const { data } = await admin.from(table).select('id').eq('id', aRowId[table])
            expect(data).toHaveLength(1)
        })

        // Not padding: an over-tight fix that also locks the owner out of
        // their own data is a failed implementation, and without this test
        // the suite above would pass equally well on a table nobody can
        // read at all — see the "fixture row was created" test, which is
        // exactly the case where that would otherwise go unnoticed.
        it('user A CAN read their own rows', async () => {
            requireFixture(table)
            const { data } = await userA.from(table).select('*').eq('id', aRowId[table])
            expect(data).toHaveLength(1)
        })
    })

    // Task C2: assertions for 20260820010000_privacy_hardening.sql's three
    // fixes. Kept in this same file (not a separate one) because they are
    // ownership-boundary tests like everything else here — they just target
    // a trigger and two REVOKEs instead of a table's RLS policies.

    it('rejects a session pointing at another user\'s activity type', async () => {
        requireFixture('activity_types')
        const { error } = await userB.from('sessions').insert({
            user_id: userBId,
            activity_type_id: aRowId.activity_types,
            date: '2026-08-20',
            time: '07:00',
            duration_minutes: 30,
            load: 50,
        })
        expect(error).not.toBeNull()
    })

    it('still accepts a session pointing at the user\'s own activity type', async () => {
        const { error } = await userB.from('sessions').insert({
            user_id: userBId,
            activity_type_id: bActivityTypeId,
            date: '2026-08-20',
            time: '07:00',
            duration_minutes: 30,
            load: 50,
        })
        expect(error).toBeNull()
    })

    it('anon cannot execute is_competition_member', async () => {
        const anonClient = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await anonClient.rpc('is_competition_member', { target: competitionId })
        expect(error).not.toBeNull()
    })

    it('anon cannot write to any owned table', async () => {
        const anonClient = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        for (const table of OWNED_TABLES) {
            requireFixture(table)
            const { error } = await anonClient.from(table).insert(original[table])
            expect(error, `${table}: expected anon insert to be rejected`).not.toBeNull()
        }
    })
})

describe.skipIf(!stackIsUp)('shared lookup tables are read-only to the API', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()

    let readerId = ''
    let reader: SupabaseClient

    // Valid, constraint-satisfying payloads per table, so a rejected insert
    // proves the ownership/grant boundary rather than a CHECK constraint on
    // exercise_type (gym_exercises and home_exercises use different allowed
    // values for that column).
    const INSERT_PAYLOAD = {
        gym_exercises: { name: `Hacked Exercise ${stamp}`, exercise_type: 'sets_reps_kg' },
        home_exercises: { name: `Hacked Exercise ${stamp}`, exercise_type: 'sets_reps' },
    } as const

    beforeAll(async () => {
        const email = `own-lookup-${stamp}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        readerId = created.data.user!.id

        reader = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await reader.auth.signInWithPassword({ email, password: PASSWORD })
        expect(error).toBeNull()
    })

    afterAll(async () => {
        if (readerId) await admin.auth.admin.deleteUser(readerId)
    })

    describe.each(['gym_exercises', 'home_exercises'] as const)('%s', (table) => {
        it('an authenticated user can read it', async () => {
            const { data, error } = await reader.from(table).select('*').limit(1)
            expect(error).toBeNull()
            expect(data!.length).toBeGreaterThan(0)
        })

        it('an authenticated user cannot INSERT', async () => {
            const { error } = await reader.from(table).insert(INSERT_PAYLOAD[table])
            expect(error).not.toBeNull()
        })

        it('an authenticated user cannot UPDATE', async () => {
            const existing = await admin.from(table).select('id').limit(1).single()
            expect(existing.error).toBeNull()

            const { data } = await reader
                .from(table)
                .update({ sort_order: 999 })
                .eq('id', existing.data!.id)
                .select()
            expect(data ?? []).toEqual([])
        })
    })
})
