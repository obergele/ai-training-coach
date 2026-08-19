import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Local development values, published by the CLI — never production credentials.
const API_URL = process.env.SUPABASE_LOCAL_URL ?? 'http://127.0.0.1:55321'
const ANON_KEY =
    process.env.SUPABASE_LOCAL_ANON_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_ROLE_KEY =
    process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const PASSWORD = 'password123!'

// ISO week 24 of 2026 runs Monday 2026-06-08 to Sunday 2026-06-14. Fixed dates
// in the past, so the week is always complete no matter when the suite runs.
const MONDAY = '2026-06-08'
const TUESDAY = '2026-06-09'
const SUNDAY = '2026-06-14'
const ISO_YEAR = 2026
const ISO_WEEK = 24

// The competition's started_on is 2026-01-05, which begins ISO week 2 of
// 2026. 2026-01-01 falls in ISO week 1 of the same ISO year and is
// unambiguously before started_on — a genuine pre-competition date, not
// merely a week with no data in it.
const PRE_COMPETITION_DATE = '2026-01-01'
const PRE_ISO_YEAR = 2026
const PRE_ISO_WEEK = 1

const stackIsUp = await fetch(`${API_URL}/rest/v1/`, {
    headers: { apikey: ANON_KEY },
    signal: AbortSignal.timeout(2000),
})
    .then(() => true)
    .catch(() => false)

// describe.skipIf(!stackIsUp) below means this whole suite skips green when
// Docker is down — fine on a laptop, not fine in CI. This is the app's only
// cross-user read: letting its privacy-boundary suite vanish silently would
// hide the security boundary going untested behind a passing build, instead
// of failing loud the way a missing Supabase service should. Local behaviour
// is unchanged; this only tightens CI.
if (process.env.CI && !stackIsUp) {
    throw new Error(
        'Supabase local stack is unreachable in CI. competition-rpc.test.ts ' +
            'covers the only cross-user read in this app and must not be ' +
            'allowed to skip silently — fix the stack instead of ignoring this.',
    )
}

describe.skipIf(!stackIsUp)('competition RPCs', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()

    let memberAId = ''
    let memberBId = ''
    let outsiderId = ''
    let competitionId = ''
    // Hoisted out of beforeAll so the write-boundary test in the privacy
    // boundary describe below can attempt to insert a session for player B
    // using a real activity_type_id of theirs.
    let bRunActivityTypeId = ''
    let memberA: SupabaseClient
    let outsider: SupabaseClient

    async function signIn(email: string): Promise<SupabaseClient> {
        const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
        expect(error).toBeNull()
        return client
    }

    async function addActivityType(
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

    async function addSession(userId: string, activityTypeId: string, date: string) {
        const { error } = await admin.from('sessions').insert({
            user_id: userId,
            activity_type_id: activityTypeId,
            date,
            time: '07:30',
            duration_minutes: 45,
            load: 100,
        })
        expect(error).toBeNull()
    }

    beforeAll(async () => {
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
        ;[memberAId, memberBId, outsiderId] = ids

        for (const [id, name] of [[memberAId, 'Ada'], [memberBId, 'Linus']] as const) {
            const { error } = await admin.from('profiles').upsert({ id, display_name: name })
            expect(error).toBeNull()
        }

        const competition = await admin
            .from('competitions')
            .insert({ name: 'RPC Arena', started_on: '2026-01-05' })
            .select('id')
            .single()
        expect(competition.error).toBeNull()
        competitionId = competition.data!.id

        const members = await admin.from('competition_members').insert([
            { competition_id: competitionId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
            { competition_id: competitionId, user_id: memberBId, slot: 'p2', accent: 'lime' },
        ])
        expect(members.error).toBeNull()

        // Player A: 2 runs on Monday, 1 gym on Sunday, 1 non-scoring Sick session.
        const aRun = await addActivityType(memberAId, `Run ${stamp}`, 'RUN')
        const aGym = await addActivityType(memberAId, `Gym ${stamp}`, 'GYM')
        const aSick = await addActivityType(memberAId, `Sick ${stamp}`, 'OTHER', false)
        await addSession(memberAId, aRun, MONDAY)
        await addSession(memberAId, aRun, MONDAY)
        await addSession(memberAId, aGym, SUNDAY)
        await addSession(memberAId, aSick, TUESDAY)

        // A genuine pre-competition run, logged before started_on. If the
        // week/year RPCs did not floor on started_on, this would leak real
        // (if aggregate) pre-competition training history to the opponent.
        await addSession(memberAId, aRun, PRE_COMPETITION_DATE)

        // Player B: 1 run on Tuesday.
        const bRun = await addActivityType(memberBId, `Run ${stamp}`, 'RUN')
        await addSession(memberBId, bRun, TUESDAY)
        bRunActivityTypeId = bRun

        memberA = await signIn(emails[0])
        outsider = await signIn(emails[2])
    })

    afterAll(async () => {
        await admin.from('competitions').delete().eq('id', competitionId)
        for (const id of [memberAId, memberBId, outsiderId]) {
            if (id) await admin.auth.admin.deleteUser(id)
        }
    })

    describe('get_my_competition', () => {
        it('returns both members with exactly one is_me', async () => {
            const { data, error } = await memberA.rpc('get_my_competition')

            expect(error).toBeNull()
            expect(data).toHaveLength(2)
            expect(data!.filter((row: { is_me: boolean }) => row.is_me)).toHaveLength(1)
            expect(data!.map((row: { slot: string }) => row.slot)).toEqual(['p1', 'p2'])
        })

        it('returns exactly the documented columns', async () => {
            const { data } = await memberA.rpc('get_my_competition')

            expect(Object.keys(data![0]).sort()).toEqual(
                ['accent', 'competition_id', 'display_name', 'is_me', 'slot', 'started_on', 'timezone'].sort(),
            )
        })

        it('shows the caller their opponent display name', async () => {
            const { data } = await memberA.rpc('get_my_competition')
            const names = data!.map((row: { display_name: string }) => row.display_name)

            expect(names).toContain('Ada')
            expect(names).toContain('Linus')
        })

        it('returns nothing to someone in no competition', async () => {
            const { data, error } = await outsider.rpc('get_my_competition')

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns exactly one competition when the caller belongs to two', async () => {
            // A second, newer competition with member A in it too. Fully
            // self-contained: a fresh user, a fresh competition, both torn
            // down in `finally` so no other test in this file observes it.
            // Without the ORDER BY/LIMIT guard this migration adds,
            // get_my_competition would return all 4 rows from both
            // competitions, ordered only by slot — silently breaking the
            // "exactly 0 or exactly 2 rows" contract Track B relies on.
            const created = await admin.auth.admin.createUser({
                email: `rpc-second-${stamp}@example.test`,
                password: PASSWORD,
                email_confirm: true,
            })
            expect(created.error).toBeNull()
            const secondPartnerId = created.data.user!.id

            const second = await admin
                .from('competitions')
                .insert({ name: 'Second Arena', started_on: '2026-02-01' })
                .select('id')
                .single()
            expect(second.error).toBeNull()
            const secondId = second.data!.id

            const secondMembers = await admin.from('competition_members').insert([
                { competition_id: secondId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
                { competition_id: secondId, user_id: secondPartnerId, slot: 'p2', accent: 'lime' },
            ])
            expect(secondMembers.error).toBeNull()

            try {
                const { data, error } = await memberA.rpc('get_my_competition')

                expect(error).toBeNull()
                expect(data).toHaveLength(2)
                expect(
                    data!.every((row: { competition_id: string }) => row.competition_id === secondId),
                ).toBe(true)
            } finally {
                await admin.from('competitions').delete().eq('id', secondId)
                await admin.auth.admin.deleteUser(secondPartnerId)
            }
        })
    })

    describe('get_competition_week', () => {
        async function week(client: SupabaseClient, isoYear = ISO_YEAR, isoWeek = ISO_WEEK) {
            return client.rpc('get_competition_week', {
                p_competition_id: competitionId,
                p_iso_year: isoYear,
                p_iso_week: isoWeek,
            })
        }

        it('returns exactly the documented columns', async () => {
            const { data, error } = await week(memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                ['category', 'day_index', 'slot', 'workout_count'].sort(),
            )
        })

        it('maps Monday to day_index 0 and Sunday to 6', async () => {
            const { data } = await week(memberA)
            const monday = data!.find(
                (r: { slot: string; category: string }) => r.slot === 'p1' && r.category === 'RUN',
            )
            const sunday = data!.find(
                (r: { slot: string; category: string }) => r.slot === 'p1' && r.category === 'GYM',
            )

            expect(monday.day_index).toBe(0)
            expect(monday.workout_count).toBe(2)
            expect(sunday.day_index).toBe(6)
            expect(sunday.workout_count).toBe(1)
        })

        it('lets a member see the opponent counts', async () => {
            const { data } = await week(memberA)
            const opponent = data!.filter((r: { slot: string }) => r.slot === 'p2')

            expect(opponent).toHaveLength(1)
            expect(opponent[0]).toMatchObject({ day_index: 1, category: 'RUN', workout_count: 1 })
        })

        it('excludes a session whose activity type does not score', async () => {
            const { data, error } = await week(memberA)

            expect(error).toBeNull()
            // The Sick session sits on Tuesday for p1 and must not appear.
            // Assert p2's Tuesday row is present first — otherwise an empty
            // payload (e.g. from a broken membership check) would satisfy the
            // "p1 has no Tuesday row" assertion below just as well.
            const p2Tuesday = data!.filter(
                (r: { slot: string; day_index: number }) => r.slot === 'p2' && r.day_index === 1,
            )
            expect(p2Tuesday).toHaveLength(1)

            const p1Tuesday = data!.filter(
                (r: { slot: string; day_index: number }) => r.slot === 'p1' && r.day_index === 1,
            )
            expect(p1Tuesday).toEqual([])
        })

        it('returns zero rows and no error to a non-member', async () => {
            const { data, error } = await week(outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a week nobody trained in', async () => {
            const { data, error } = await week(memberA, 2026, 25)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a week before the competition started', async () => {
            // Player A genuinely trained in PRE_ISO_WEEK (see the beforeAll
            // fixture) — this is not the "nobody trained" case above. Without
            // the s.date >= c.started_on floor, this would return that row.
            const { data, error } = await week(memberA, PRE_ISO_YEAR, PRE_ISO_WEEK)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a future week', async () => {
            const { data, error } = await week(memberA, 2099, 1)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })

    describe('get_competition_year', () => {
        async function year(client: SupabaseClient, isoYear = ISO_YEAR) {
            return client.rpc('get_competition_year', {
                p_competition_id: competitionId,
                p_iso_year: isoYear,
            })
        }

        it('returns exactly the documented columns', async () => {
            const { data, error } = await year(memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                ['gym_count', 'iso_week', 'points', 'run_count', 'slot'].sort(),
            )
        })

        it('aggregates points and category counts per slot per week', async () => {
            const { data } = await year(memberA)
            const p1 = data!.find(
                (r: { iso_week: number; slot: string }) => r.iso_week === ISO_WEEK && r.slot === 'p1',
            )
            const p2 = data!.find(
                (r: { iso_week: number; slot: string }) => r.iso_week === ISO_WEEK && r.slot === 'p2',
            )

            // p1: 2 runs + 1 gym = 3 points. The Sick session does not count.
            expect(p1).toMatchObject({ points: 3, run_count: 2, gym_count: 1 })
            expect(p2).toMatchObject({ points: 1, run_count: 1, gym_count: 0 })
        })

        it('omits weeks with no activity rather than returning zeros', async () => {
            const { data } = await year(memberA)

            // .every() on an empty array is vacuously true — assert there is
            // at least one row before trusting that every row matches.
            expect(data!.length).toBeGreaterThan(0)
            expect(data!.every((r: { iso_week: number }) => r.iso_week === ISO_WEEK)).toBe(true)
        })

        it('returns zero rows and no error to a non-member', async () => {
            const { data, error } = await year(outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a year with no activity', async () => {
            const { data, error } = await year(memberA, 2099)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })

    describe('privacy boundary', () => {
        // Every column the spec forbids crossing the boundary, plus the two
        // identifiers. A single sweep over all three payloads catches a column
        // added later by someone who did not read the spec.
        //
        // This sweep is a secondary net, not the primary proof: substring
        // matching only catches a leaked column that keeps its forbidden
        // name. A duration_minutes re-exposed under a different key — say,
        // `mins` — would sail through undetected. The three
        // Object.keys(data![0]).sort() assertions in the "returns exactly the
        // documented columns" tests above are what actually prove the column
        // contract; they fail on any addition or rename, named or not.
        //
        // 'time' is deliberately absent from this list even though sessions
        // carries a `time` column: it is a substring of the legitimate
        // `timezone` key that get_my_competition returns, so adding it here
        // would fail this sweep on correct output. Coverage for a leaked
        // `time` column comes from the exact Object.keys assertions instead —
        // do not "fix" this by adding it back.
        const FORBIDDEN = [
            'duration_minutes',
            'distance_km',
            'load',
            'aerobic_te',
            'anaerobic_te',
            'user_id',
            'session_id',
            'email',
        ]

        async function allPayloads(): Promise<string> {
            const mine = await memberA.rpc('get_my_competition')
            const week = await memberA.rpc('get_competition_week', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await memberA.rpc('get_competition_year', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
            })

            // A vacuous sweep is worse than no sweep: if every RPC errored,
            // each `data` would be null, the payload would stringify to
            // "[null,null,null]", and both tests that call this helper would
            // pass having proved nothing. Assert the calls actually
            // succeeded and returned the rows the fixture guarantees exist
            // before handing the payload to a substring search.
            expect(mine.error).toBeNull()
            expect(week.error).toBeNull()
            expect(year.error).toBeNull()
            expect(mine.data).toHaveLength(2)
            expect(week.data!.length).toBeGreaterThan(0)
            expect(year.data!.length).toBeGreaterThan(0)

            return JSON.stringify([mine.data, week.data, year.data])
        }

        it('leaks no forbidden column through any RPC', async () => {
            const payload = await allPayloads()

            for (const column of FORBIDDEN) {
                expect(payload).not.toContain(column)
            }
        })

        it('leaks no email address through any RPC', async () => {
            const payload = await allPayloads()

            expect(payload).not.toContain('@')
        })

        it('leaks no session id through any RPC', async () => {
            const { data: sessions } = await admin.from('sessions').select('id').eq('user_id', memberBId)
            const payload = await allPayloads()

            expect(sessions!.length).toBeGreaterThan(0)
            for (const session of sessions!) {
                expect(payload).not.toContain(session.id)
            }
        })

        it('does not let one player read the other raw sessions rows', async () => {
            const { data, error } = await memberA.from('sessions').select('*').eq('user_id', memberBId)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('does not let one player write the other raw sessions rows', async () => {
            // The RPC migration granted authenticated SELECT/INSERT/UPDATE/
            // DELETE on sessions so PostgREST would even attempt these
            // statements; only the ownership RLS policies (auth.uid() =
            // user_id) stand between that grant and cross-player writes.
            // This proves insert/update/delete are covered too, not just
            // the read the test above already checks.
            const insert = await memberA.from('sessions').insert({
                user_id: memberBId,
                activity_type_id: bRunActivityTypeId,
                date: MONDAY,
                time: '07:30',
                duration_minutes: 45,
                load: 100,
            })
            expect(insert.error).not.toBeNull()

            const update = await memberA
                .from('sessions')
                .update({ load: 999 })
                .eq('user_id', memberBId)
                .select()
            expect(update.error).toBeNull()
            expect(update.data).toEqual([])

            const remove = await memberA
                .from('sessions')
                .delete()
                .eq('user_id', memberBId)
                .select()
            expect(remove.error).toBeNull()
            expect(remove.data).toEqual([])

            // Confirm player B's row actually survived — a passing update/
            // delete-affects-nothing assertion above would look identical if
            // player B had no sessions at all.
            const { data: survivors } = await admin
                .from('sessions')
                .select('id')
                .eq('user_id', memberBId)
                .eq('activity_type_id', bRunActivityTypeId)
            expect(survivors!.length).toBeGreaterThan(0)
        })

        it('denies the anon role every RPC', async () => {
            const anon = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })

            const mine = await anon.rpc('get_my_competition')
            const week = await anon.rpc('get_competition_week', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await anon.rpc('get_competition_year', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
            })

            expect(mine.error).not.toBeNull()
            expect(week.error).not.toBeNull()
            expect(year.error).not.toBeNull()
        })
    })
})
