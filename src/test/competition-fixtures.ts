import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { expect } from 'vitest'

/**
 * Shared fixture for every test suite that exercises the real Arena RPCs
 * against the local Supabase stack. Two suites need it: `competition-rpc
 * .test.ts`, which proves the migration's own behaviour, and
 * `contract.test.ts`, which proves Track B's composition functions read the
 * real payload the migration returns. Both need the exact same three users,
 * one competition and one week of sessions, so it is built once here instead
 * of twice.
 *
 * Not itself a test file — vitest's `include` glob only picks up
 * `*.test.{ts,tsx}`, so this module never runs on its own.
 */

// Local development values, published by the CLI — never production credentials.
export const API_URL = process.env.SUPABASE_LOCAL_URL ?? 'http://127.0.0.1:55321'
export const ANON_KEY =
    process.env.SUPABASE_LOCAL_ANON_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
export const SERVICE_ROLE_KEY =
    process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

export const PASSWORD = 'password123!'

// ISO week 24 of 2026 runs Monday 2026-06-08 to Sunday 2026-06-14. Fixed dates
// in the past, so the week is always complete no matter when the suite runs.
export const MONDAY = '2026-06-08'
export const TUESDAY = '2026-06-09'
export const SUNDAY = '2026-06-14'
export const ISO_YEAR = 2026
export const ISO_WEEK = 24

// started_on begins ISO week 2 of 2026. 2026-01-01 falls in ISO week 1 of the
// same ISO year and is unambiguously before started_on — a genuine
// pre-competition date, not merely a week with no data in it.
export const STARTED_ON = '2026-01-05'
export const PRE_COMPETITION_DATE = '2026-01-01'
export const PRE_ISO_YEAR = 2026
export const PRE_ISO_WEEK = 1

/** True when the local Supabase stack answers within 2s. */
export async function checkStackIsUp(): Promise<boolean> {
    return fetch(`${API_URL}/rest/v1/`, {
        headers: { apikey: ANON_KEY },
        signal: AbortSignal.timeout(2000),
    })
        .then(() => true)
        .catch(() => false)
}

/**
 * `describe.skipIf(!stackIsUp)` lets a suite skip green when Docker is down —
 * fine on a laptop, not fine in CI. Call this before that `describe` so a
 * dead stack fails the run loudly in CI instead of letting the suite vanish
 * silently behind a passing build. Local behaviour is unchanged; this only
 * tightens CI.
 */
export function guardCIStackDown(stackIsUp: boolean, reason: string): void {
    if (process.env.CI && !stackIsUp) {
        throw new Error(`Supabase local stack is unreachable in CI. ${reason}`)
    }
}

export function makeAdminClient(): SupabaseClient {
    return createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
}

export async function signIn(email: string): Promise<SupabaseClient> {
    const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
    const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
    expect(error).toBeNull()
    return client
}

export async function addActivityType(
    admin: SupabaseClient,
    userId: string,
    name: string,
    category: string,
    scoresPoints = true,
): Promise<string> {
    const { data, error } = await admin
        .from('activity_types')
        .insert({ user_id: userId, name, has_distance: false, category, scores_points: scoresPoints })
        .select('id')
        .single()
    expect(error).toBeNull()
    return data!.id
}

/** Per-session values a test wants to pin. Anything omitted gets the default. */
export type SessionOverrides = {
    time?: string
    duration_minutes?: number | null
    distance_km?: number | null
    aerobic_te?: number | null
    anaerobic_te?: number | null
    load?: number | null
}

export async function addSession(
    admin: SupabaseClient,
    userId: string,
    activityTypeId: string,
    date: string,
    overrides: SessionOverrides = {},
): Promise<void> {
    const { error } = await admin.from('sessions').insert({
        user_id: userId,
        activity_type_id: activityTypeId,
        date,
        time: '07:30',
        duration_minutes: 45,
        // Session detail (Wave 8) reads these across the user boundary. They
        // were absent before, which meant every detail assertion would have
        // compared null to null and passed having proved nothing.
        distance_km: 8.2,
        aerobic_te: 3.4,
        anaerobic_te: 0.8,
        load: 100,
        ...overrides,
    })
    expect(error).toBeNull()
}

export type CompetitionFixture = {
    /** Unique per invocation. Exposed so a test that needs one more unique
     * email (e.g. a second competition) does not have to mint its own. */
    stamp: number
    memberAId: string
    memberBId: string
    outsiderId: string
    competitionId: string
    /** Player B's RUN activity type id, for the write-boundary test that
     * attempts (and must fail) to insert into player B's sessions. */
    bRunActivityTypeId: string
    /** Signed in as player A (Ada, slot p1). */
    memberA: SupabaseClient
    /** Signed in as a user who belongs to no competition. */
    outsider: SupabaseClient
}

/**
 * Creates player A (Ada), player B (Linus) and an outsider, a two-player
 * competition between A and B started on STARTED_ON, and one week of
 * sessions: player A's Monday holds two runs, 45 and 30 minutes, the Sunday
 * gym has no distance, plus a non-scoring "Sick" session on Tuesday and 1
 * genuine pre-competition run; player B gets 1 run on Tuesday. Signs in as
 * member A and as the outsider.
 */
export async function seedCompetitionFixture(admin: SupabaseClient): Promise<CompetitionFixture> {
    const stamp = Date.now()
    const emails = [
        `rpc-a-${stamp}@example.test`,
        `rpc-b-${stamp}@example.test`,
        `rpc-c-${stamp}@example.test`,
    ]
    const ids: string[] = []
    for (const email of emails) {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        ids.push(created.data.user!.id)
    }
    const [memberAId, memberBId, outsiderId] = ids

    for (const [id, name] of [[memberAId, 'Ada'], [memberBId, 'Linus']] as const) {
        const { error } = await admin.from('profiles').upsert({ id, display_name: name })
        expect(error).toBeNull()
    }

    const competition = await admin
        .from('competitions')
        .insert({ name: 'RPC Arena', started_on: STARTED_ON })
        .select('id')
        .single()
    expect(competition.error).toBeNull()
    const competitionId = competition.data!.id

    const members = await admin.from('competition_members').insert([
        { competition_id: competitionId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
        { competition_id: competitionId, user_id: memberBId, slot: 'p2', accent: 'lime' },
    ])
    expect(members.error).toBeNull()

    // Player A: 2 runs on Monday, 1 gym on Sunday, 1 non-scoring Sick session.
    const aRun = await addActivityType(admin, memberAId, `Run ${stamp}`, 'RUN')
    const aGym = await addActivityType(admin, memberAId, `Gym ${stamp}`, 'GYM')
    const aSick = await addActivityType(admin, memberAId, `Sick ${stamp}`, 'OTHER', false)
    await addSession(admin, memberAId, aRun, MONDAY)
    await addSession(admin, memberAId, aRun, MONDAY, { time: '18:40', duration_minutes: 30, distance_km: 5.1 })
    // A gym session records no distance. The day total must stay null rather
    // than becoming 0, and the detail sheet must omit the distance.
    await addSession(admin, memberAId, aGym, SUNDAY, { distance_km: null, duration_minutes: 60 })
    await addSession(admin, memberAId, aSick, TUESDAY)

    // A genuine pre-competition run, logged before started_on. If the
    // week/year RPCs did not floor on started_on, this would leak real
    // (if aggregate) pre-competition training history to the opponent.
    await addSession(admin, memberAId, aRun, PRE_COMPETITION_DATE)

    // Player B: 1 run on Tuesday.
    const bRun = await addActivityType(admin, memberBId, `Run ${stamp}`, 'RUN')
    await addSession(admin, memberBId, bRun, TUESDAY, {
        time: '06:45', duration_minutes: 38, distance_km: 6.4, aerobic_te: 2.9, anaerobic_te: 1.1, load: 130,
    })

    const memberA = await signIn(emails[0])
    const outsider = await signIn(emails[2])

    return {
        stamp,
        memberAId,
        memberBId,
        outsiderId,
        competitionId,
        bRunActivityTypeId: bRun,
        memberA,
        outsider,
    }
}

export async function teardownCompetitionFixture(
    admin: SupabaseClient,
    fixture: CompetitionFixture,
): Promise<void> {
    await admin.from('competitions').delete().eq('id', fixture.competitionId)
    for (const id of [fixture.memberAId, fixture.memberBId, fixture.outsiderId]) {
        if (id) await admin.auth.admin.deleteUser(id)
    }
}
