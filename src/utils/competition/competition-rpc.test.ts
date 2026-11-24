import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
    API_URL,
    ANON_KEY,
    ISO_YEAR,
    ISO_WEEK,
    MONDAY,
    PRE_ISO_YEAR,
    PRE_ISO_WEEK,
    PASSWORD,
    STARTED_ON,
    addActivityType,
    addSession,
    checkStackIsUp,
    guardCIStackDown,
    makeAdminClient,
    seedCompetitionFixture,
    teardownCompetitionFixture,
    type CompetitionFixture,
} from '@/test/competition-fixtures'

const stackIsUp = await checkStackIsUp()

// This whole suite skips green when Docker is down — fine on a laptop, not
// fine in CI. This is the app's only cross-user read; letting its
// privacy-boundary suite vanish silently would hide the security boundary
// going untested behind a passing build, instead of failing loud the way a
// missing Supabase service should.
guardCIStackDown(
    stackIsUp,
    'competition-rpc.test.ts covers the only cross-user read in this app and must not ' +
        'be allowed to skip silently — fix the stack instead of ignoring this.',
)

describe.skipIf(!stackIsUp)('competition RPCs', () => {
    const admin = makeAdminClient()
    let fixture: CompetitionFixture

    beforeAll(async () => {
        fixture = await seedCompetitionFixture(admin)
    })

    afterAll(async () => {
        await teardownCompetitionFixture(admin, fixture)
    })

    describe('get_my_competition', () => {
        it('returns both members with exactly one is_me', async () => {
            const { data, error } = await fixture.memberA.rpc('get_my_competition')

            expect(error).toBeNull()
            expect(data).toHaveLength(2)
            expect(data!.filter((row: { is_me: boolean }) => row.is_me)).toHaveLength(1)
            expect(data!.map((row: { slot: string }) => row.slot)).toEqual(['p1', 'p2'])
        })

        it('returns exactly the documented columns', async () => {
            const { data } = await fixture.memberA.rpc('get_my_competition')

            expect(Object.keys(data![0]).sort()).toEqual(
                ['accent', 'competition_id', 'display_name', 'is_me', 'slot', 'started_on', 'timezone'].sort(),
            )
        })

        it('shows the caller their opponent display name', async () => {
            const { data } = await fixture.memberA.rpc('get_my_competition')
            const names = data!.map((row: { display_name: string }) => row.display_name)

            expect(names).toContain('Ada')
            expect(names).toContain('Linus')
        })

        it('returns nothing to someone in no competition', async () => {
            const { data, error } = await fixture.outsider.rpc('get_my_competition')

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
                email: `rpc-second-${fixture.stamp}@example.test`,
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
                { competition_id: secondId, user_id: fixture.memberAId, slot: 'p1', accent: 'cyan' },
                { competition_id: secondId, user_id: secondPartnerId, slot: 'p2', accent: 'lime' },
            ])
            expect(secondMembers.error).toBeNull()

            try {
                const { data, error } = await fixture.memberA.rpc('get_my_competition')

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

        it('returns a clean pair, not a mixed p1/p1 pair, when two competitions tie on created_at', async () => {
            // competitions.created_at defaults to timezone('utc', now()), and
            // now() is transaction-stable: every statement in one Postgres
            // transaction observes the same value. Two competitions created
            // in the same transaction therefore have an identical
            // created_at, which is reproduced here explicitly rather than by
            // wrapping two inserts in a literal transaction — the same tie,
            // deterministically.
            //
            // Member A is seeded as 'p1' in both tied competitions on
            // purpose. Under the old `ORDER BY c.created_at DESC, m.slot
            // LIMIT 2` (applied to member rows, not to a chosen
            // competition), a created_at tie falls through to sorting by
            // slot — and with two 'p1' rows outranking both 'p2' rows, the
            // two rows returned would be member A's 'p1' row from EACH tied
            // competition: one competition entirely missing its 'p2' row.
            // toContext() would then find a p1, find no p2, and return null.
            const tiedCreatedAt = new Date().toISOString()

            const createdX = await admin.auth.admin.createUser({
                email: `rpc-tie-x-${fixture.stamp}@example.test`,
                password: PASSWORD,
                email_confirm: true,
            })
            expect(createdX.error).toBeNull()
            const partnerXId = createdX.data.user!.id

            const createdY = await admin.auth.admin.createUser({
                email: `rpc-tie-y-${fixture.stamp}@example.test`,
                password: PASSWORD,
                email_confirm: true,
            })
            expect(createdY.error).toBeNull()
            const partnerYId = createdY.data.user!.id

            const compX = await admin
                .from('competitions')
                .insert({ name: 'Tied Arena X', started_on: '2026-03-01', created_at: tiedCreatedAt })
                .select('id')
                .single()
            expect(compX.error).toBeNull()
            const compXId = compX.data!.id

            const compY = await admin
                .from('competitions')
                .insert({ name: 'Tied Arena Y', started_on: '2026-03-01', created_at: tiedCreatedAt })
                .select('id')
                .single()
            expect(compY.error).toBeNull()
            const compYId = compY.data!.id

            // Member A is 'p1' in both — the arrangement that reproduces the
            // bug (see comment above).
            const membersX = await admin.from('competition_members').insert([
                { competition_id: compXId, user_id: fixture.memberAId, slot: 'p1', accent: 'cyan' },
                { competition_id: compXId, user_id: partnerXId, slot: 'p2', accent: 'lime' },
            ])
            expect(membersX.error).toBeNull()

            const membersY = await admin.from('competition_members').insert([
                { competition_id: compYId, user_id: fixture.memberAId, slot: 'p1', accent: 'cyan' },
                { competition_id: compYId, user_id: partnerYId, slot: 'p2', accent: 'lime' },
            ])
            expect(membersY.error).toBeNull()

            try {
                const { data, error } = await fixture.memberA.rpc('get_my_competition')

                expect(error).toBeNull()
                expect(data).toHaveLength(2)

                const competitionIds = new Set(data!.map((row: { competition_id: string }) => row.competition_id))
                expect(competitionIds.size).toBe(1)
                expect([compXId, compYId]).toContain([...competitionIds][0])

                expect(data!.map((row: { slot: string }) => row.slot).sort()).toEqual(['p1', 'p2'])
                expect(data!.filter((row: { is_me: boolean }) => row.is_me)).toHaveLength(1)
            } finally {
                await admin.from('competitions').delete().eq('id', compXId)
                await admin.from('competitions').delete().eq('id', compYId)
                await admin.auth.admin.deleteUser(partnerXId)
                await admin.auth.admin.deleteUser(partnerYId)
            }
        })
    })

    describe('get_competition_week', () => {
        async function week(client: SupabaseClient, isoYear = ISO_YEAR, isoWeek = ISO_WEEK) {
            return client.rpc('get_competition_week', {
                p_competition_id: fixture.competitionId,
                p_iso_year: isoYear,
                p_iso_week: isoWeek,
            })
        }

        it('returns exactly the documented columns', async () => {
            const { data, error } = await week(fixture.memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                ['category', 'day_index', 'slot', 'workout_count'].sort(),
            )
        })

        it('maps Monday to day_index 0 and Sunday to 6', async () => {
            const { data } = await week(fixture.memberA)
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
            const { data } = await week(fixture.memberA)
            const opponent = data!.filter((r: { slot: string }) => r.slot === 'p2')

            expect(opponent).toHaveLength(1)
            expect(opponent[0]).toMatchObject({ day_index: 1, category: 'RUN', workout_count: 1 })
        })

        it('excludes a session whose activity type does not score', async () => {
            const { data, error } = await week(fixture.memberA)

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
            const { data, error } = await week(fixture.outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a week nobody trained in', async () => {
            const { data, error } = await week(fixture.memberA, 2026, 25)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a week before the competition started', async () => {
            // Player A genuinely trained in PRE_ISO_WEEK (see the fixture) —
            // this is not the "nobody trained" case above. Without the
            // s.date >= c.started_on floor, this would return that row.
            const { data, error } = await week(fixture.memberA, PRE_ISO_YEAR, PRE_ISO_WEEK)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a year with no sessions', async () => {
            // Named for what this actually proves, not what it might suggest:
            // there is no future ceiling on s.date (by design — see design
            // doc §7). This passes only because the fixture has no 2099
            // sessions, not because 2099 is "the future" to the query. A
            // future-dated session would still be visible to the opponent
            // through this RPC; buildYearGrid is what keeps it off the year
            // grid, by clipping at the current week.
            const { data, error } = await week(fixture.memberA, 2099, 1)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })

    describe('get_competition_week_detail', () => {
        async function detail(client: SupabaseClient, isoYear = ISO_YEAR, isoWeek = ISO_WEEK) {
            return client.rpc('get_competition_week_detail', {
                p_competition_id: fixture.competitionId,
                p_iso_year: isoYear,
                p_iso_week: isoWeek,
            })
        }

        // The column contract. This is the primary privacy proof for the new
        // boundary: it fails on any addition or rename, so a later change that
        // starts returning user_id or a session id cannot ship green.
        it('returns exactly the documented columns', async () => {
            const { data, error } = await detail(fixture.memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                [
                    'aerobic_te', 'activity_name', 'anaerobic_te', 'category', 'day_index',
                    'distance_km', 'duration_minutes', 'load', 'session_date', 'session_time',
                    'slot',
                ].sort(),
            )
        })

        it('returns one row per scoring session, not one per day', async () => {
            const { data } = await detail(fixture.memberA)
            const mondayP1 = data!.filter(
                (r: { slot: string; day_index: number }) => r.slot === 'p1' && r.day_index === 0,
            )

            expect(mondayP1).toHaveLength(2)
        })

        it('carries the opponent full session detail', async () => {
            const { data } = await detail(fixture.memberA)
            const theirs = data!.find((r: { slot: string }) => r.slot === 'p2')

            expect(theirs).toMatchObject({
                day_index: 1,
                category: 'RUN',
                duration_minutes: 38,
                distance_km: 6.4,
                aerobic_te: 2.9,
                anaerobic_te: 1.1,
                load: 130,
            })
            expect(theirs.activity_name).toContain('Run')
            expect(theirs.session_time).toMatch(/^06:45/)
        })

        it('returns a null distance as null, not zero', async () => {
            const { data } = await detail(fixture.memberA)
            const gym = data!.find((r: { category: string }) => r.category === 'GYM')

            expect(gym.distance_km).toBeNull()
            expect(gym.duration_minutes).toBe(60)
        })

        it('orders rows by slot, then date, then time', async () => {
            const { data } = await detail(fixture.memberA)
            const keys = data!.map(
                (r: { slot: string; session_date: string; session_time: string }) =>
                    `${r.slot} ${r.session_date} ${r.session_time}`,
            )

            // An empty or single-row payload would satisfy toEqual([...keys].sort())
            // trivially — assert there is more than one row to actually exercise
            // the ordering.
            expect(keys.length).toBeGreaterThan(1)
            expect(keys).toEqual([...keys].sort())
        })

        // The lifetime floor. Without it, a member could ask for a year before
        // the competition existed and read the opponent's pre-competition
        // history — now in full detail rather than as an aggregate.
        it('excludes sessions before started_on', async () => {
            const { data, error } = await detail(fixture.memberA, PRE_ISO_YEAR, PRE_ISO_WEEK)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('excludes non-scoring activity types', async () => {
            const { data, error } = await detail(fixture.memberA)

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

        // The authorization boundary. SECURITY DEFINER bypasses RLS entirely,
        // so the membership check is the whole of it.
        it('returns nothing to a non-member', async () => {
            const { data, error } = await detail(fixture.outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        // The other half of the membership check. fixture.outsider belongs to
        // no competition at all, so it cannot catch a guard that only checks
        // "is this caller a member of SOME competition" rather than "a
        // member of THIS ONE" — e.g. a query missing
        // `m.competition_id = p_competition_id`. A real Arena member,
        // fixture.memberA, targeting a second, wholly unrelated competition
        // they do not belong to closes that gap.
        it('returns nothing when a member queries a competition they do not belong to', async () => {
            const createdX = await admin.auth.admin.createUser({
                email: `rpc-otherx-${fixture.stamp}@example.test`,
                password: PASSWORD,
                email_confirm: true,
            })
            expect(createdX.error).toBeNull()
            const otherXId = createdX.data.user!.id

            const createdY = await admin.auth.admin.createUser({
                email: `rpc-othery-${fixture.stamp}@example.test`,
                password: PASSWORD,
                email_confirm: true,
            })
            expect(createdY.error).toBeNull()
            const otherYId = createdY.data.user!.id

            const otherCompetition = await admin
                .from('competitions')
                .insert({ name: 'Other Arena', started_on: STARTED_ON })
                .select('id')
                .single()
            expect(otherCompetition.error).toBeNull()
            const otherCompetitionId = otherCompetition.data!.id

            const otherMembers = await admin.from('competition_members').insert([
                { competition_id: otherCompetitionId, user_id: otherXId, slot: 'p1', accent: 'cyan' },
                { competition_id: otherCompetitionId, user_id: otherYId, slot: 'p2', accent: 'lime' },
            ])
            expect(otherMembers.error).toBeNull()

            // A real session, inside the same ISO week fixture.memberA is
            // about to query, so a non-empty result is possible in
            // principle and only the membership predicate prevents it.
            const otherRun = await addActivityType(admin, otherXId, `Other Run ${fixture.stamp}`, 'RUN')
            await addSession(admin, otherXId, otherRun, MONDAY)

            try {
                // Positive control: fixture.memberA reading their OWN
                // competition in the same test still returns rows, so a zero
                // below is provably the guard at work, not a broken client.
                const own = await detail(fixture.memberA)
                expect(own.error).toBeNull()
                expect(own.data!.length).toBeGreaterThan(0)

                const other = await fixture.memberA.rpc('get_competition_week_detail', {
                    p_competition_id: otherCompetitionId,
                    p_iso_year: ISO_YEAR,
                    p_iso_week: ISO_WEEK,
                })
                expect(other.error).toBeNull()
                expect(other.data).toEqual([])
            } finally {
                await admin.from('competitions').delete().eq('id', otherCompetitionId)
                await admin.auth.admin.deleteUser(otherXId)
                await admin.auth.admin.deleteUser(otherYId)
            }
        })
    })

    describe('get_competition_year', () => {
        async function year(client: SupabaseClient, isoYear = ISO_YEAR) {
            return client.rpc('get_competition_year', {
                p_competition_id: fixture.competitionId,
                p_iso_year: isoYear,
            })
        }

        it('returns exactly the documented columns', async () => {
            const { data, error } = await year(fixture.memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                ['gym_count', 'iso_week', 'points', 'run_count', 'slot'].sort(),
            )
        })

        it('aggregates points and category counts per slot per week', async () => {
            const { data } = await year(fixture.memberA)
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

        // A treadmill run counts toward the safety net's three runs. Added and
        // removed here, so the shared fixture's counts stay what every other
        // test in this file expects.
        it('counts a treadmill session in run_count', async () => {
            const treadmill = await addActivityType(admin, fixture.memberAId, `Treadmill ${fixture.stamp}`, 'TREADMILL')
            try {
                await addSession(admin, fixture.memberAId, treadmill, MONDAY)

                const { data } = await year(fixture.memberA)
                const p1 = data!.find(
                    (r: { iso_week: number; slot: string }) => r.iso_week === ISO_WEEK && r.slot === 'p1',
                )

                expect(p1).toMatchObject({ points: 4, run_count: 3, gym_count: 1 })
            } finally {
                await admin.from('sessions').delete().eq('activity_type_id', treadmill)
                await admin.from('activity_types').delete().eq('id', treadmill)
            }
        })

        it('omits weeks with no activity rather than returning zeros', async () => {
            const { data } = await year(fixture.memberA)

            // .every() on an empty array is vacuously true — assert there is
            // at least one row before trusting that every row matches.
            expect(data!.length).toBeGreaterThan(0)
            expect(data!.every((r: { iso_week: number }) => r.iso_week === ISO_WEEK)).toBe(true)
        })

        it('returns zero rows and no error to a non-member', async () => {
            const { data, error } = await year(fixture.outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a year with no activity', async () => {
            const { data, error } = await year(fixture.memberA, 2099)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })

    describe('privacy boundary', () => {
        // Every column the spec forbids crossing the boundary. Two sweeps
        // below — one per FORBIDDEN list — catch a column added later by
        // someone who did not read the spec; see the "Split deliberately"
        // comment just below for why there are two lists rather than one.
        //
        // This sweep is a secondary net, not the primary proof: substring
        // matching only catches a leaked column that keeps its forbidden
        // name. A duration_minutes re-exposed under a different key — say,
        // `mins` — would sail through undetected. The four
        // Object.keys(data![0]).sort() assertions in the "returns exactly the
        // documented columns" tests above — one per RPC, detail included —
        // are what actually prove the column contract; they fail on any
        // addition or rename, named or not.
        //
        // Split deliberately. The three original RPCs are still aggregate-only
        // and must never return a measurement; the detail RPC returns
        // measurements by design (Wave 8) but must still never return an
        // identifier. One combined list could only be satisfied by weakening
        // the guarantee on the original three.
        const FORBIDDEN_ON_AGGREGATES = [
            'duration_minutes',
            'distance_km',
            'load',
            'aerobic_te',
            'anaerobic_te',
            'user_id',
            'session_id',
            'email',
        ]

        const FORBIDDEN_EVERYWHERE = ['user_id', 'session_id', 'email']

        // 'time' is deliberately absent from both lists even though sessions
        // carries a `time` column: it is a substring of the legitimate
        // `timezone` key get_my_competition returns, and of the legitimate
        // `session_time` key the detail RPC returns. Coverage for a leaked
        // `time` column comes from the exact Object.keys assertions instead —
        // do not "fix" this by adding it back.

        async function aggregatePayloads(): Promise<string> {
            const mine = await fixture.memberA.rpc('get_my_competition')
            const week = await fixture.memberA.rpc('get_competition_week', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await fixture.memberA.rpc('get_competition_year', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
            })

            // A vacuous sweep is worse than no sweep: if every RPC errored,
            // each `data` would be null and the sweep would pass having proved
            // nothing. Assert the calls succeeded first.
            expect(mine.error).toBeNull()
            expect(week.error).toBeNull()
            expect(year.error).toBeNull()
            expect(mine.data).toHaveLength(2)
            expect(week.data!.length).toBeGreaterThan(0)
            expect(year.data!.length).toBeGreaterThan(0)

            return JSON.stringify([mine.data, week.data, year.data])
        }

        async function detailPayload(): Promise<string> {
            const detail = await fixture.memberA.rpc('get_competition_week_detail', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })

            expect(detail.error).toBeNull()
            expect(detail.data!.length).toBeGreaterThan(0)

            return JSON.stringify(detail.data)
        }

        async function allPayloads(): Promise<string> {
            return `${await aggregatePayloads()}${await detailPayload()}`
        }

        it('leaks no measurement through the three aggregate RPCs', async () => {
            const payload = await aggregatePayloads()

            for (const column of FORBIDDEN_ON_AGGREGATES) {
                expect(payload).not.toContain(column)
            }
        })

        it('leaks no identifier through any RPC, detail included', async () => {
            const payload = await allPayloads()

            for (const column of FORBIDDEN_EVERYWHERE) {
                expect(payload).not.toContain(column)
            }
        })

        // The detail RPC returns activity_name, which is free text either
        // player typed. The fixture's names contain no '@', so this stays a
        // valid email sweep — if a future fixture names an activity with an
        // '@' this will fail, and the fix is to rename the fixture activity,
        // not to drop the sweep.
        it('leaks no email address through any RPC', async () => {
            const payload = await allPayloads()

            expect(payload).not.toContain('@')
        })

        it('leaks no session id through any RPC', async () => {
            const { data: sessions } = await admin.from('sessions').select('id').eq('user_id', fixture.memberBId)
            const payload = await allPayloads()

            expect(sessions!.length).toBeGreaterThan(0)
            for (const session of sessions!) {
                expect(payload).not.toContain(session.id)
            }
        })

        it('does not let one player read the other raw sessions rows', async () => {
            const { data, error } = await fixture.memberA.from('sessions').select('*').eq('user_id', fixture.memberBId)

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
            const insert = await fixture.memberA.from('sessions').insert({
                user_id: fixture.memberBId,
                activity_type_id: fixture.bRunActivityTypeId,
                date: MONDAY,
                time: '07:30',
                duration_minutes: 45,
                load: 100,
            })
            expect(insert.error).not.toBeNull()

            const update = await fixture.memberA
                .from('sessions')
                .update({ load: 999 })
                .eq('user_id', fixture.memberBId)
                .select()
            expect(update.error).toBeNull()
            expect(update.data).toEqual([])

            const remove = await fixture.memberA
                .from('sessions')
                .delete()
                .eq('user_id', fixture.memberBId)
                .select()
            expect(remove.error).toBeNull()
            expect(remove.data).toEqual([])

            // Confirm player B's row actually survived — a passing update/
            // delete-affects-nothing assertion above would look identical if
            // player B had no sessions at all.
            const { data: survivors } = await admin
                .from('sessions')
                .select('id')
                .eq('user_id', fixture.memberBId)
                .eq('activity_type_id', fixture.bRunActivityTypeId)
            expect(survivors!.length).toBeGreaterThan(0)
        })

        it('denies the anon role every RPC', async () => {
            const anon = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })

            const mine = await anon.rpc('get_my_competition')
            const week = await anon.rpc('get_competition_week', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await anon.rpc('get_competition_year', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
            })
            const detail = await anon.rpc('get_competition_week_detail', {
                p_competition_id: fixture.competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })

            expect(mine.error).not.toBeNull()
            expect(week.error).not.toBeNull()
            expect(year.error).not.toBeNull()
            expect(detail.error).not.toBeNull()
        })
    })
})
