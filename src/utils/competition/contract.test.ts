import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import {
    ISO_YEAR,
    ISO_WEEK,
    checkStackIsUp,
    guardCIStackDown,
    makeAdminClient,
    seedCompetitionFixture,
    teardownCompetitionFixture,
    type CompetitionFixture,
} from '@/test/competition-fixtures'
import {
    buildWeekScore,
    buildYearGrid,
    toContext,
    type MemberRow,
    type WeekSessionRow,
    type YearCountRow,
} from './compose'

/**
 * Track A wrote three SECURITY DEFINER RPCs. Track B wrote row types and
 * composition functions that map those RPCs' columns by name. Neither track
 * could catch a mismatch: Track B never touched a database, and Track A never
 * imported the TypeScript. This suite is the only place both halves run
 * together — the real RPC payload from the applied migration, fed straight
 * into buildWeekScore / buildYearGrid / toContext with no fixture rows in
 * between.
 *
 * A column renamed on either side surfaces here as an `undefined` or a
 * `null` on a composed field, not as a type error, which is why every
 * assertion below checks a value rather than merely a shape.
 */

const stackIsUp = await checkStackIsUp()

guardCIStackDown(
    stackIsUp,
    'contract.test.ts is the only test that proves compose.ts matches the real column ' +
        'names in 20260819040000_competition_rpcs.sql and ' +
        '20260831000000_competition_week_detail.sql — it must not be allowed to skip ' +
        'silently. Fix the stack instead of ignoring this.',
)

// After ISO week 24 of 2026 (2026-06-08 .. 2026-06-14) has completed, so
// buildWeekScore reports a finished outcome instead of 'in-progress', and
// buildYearGrid treats week 10 as a finished, untrained week rather than the
// current one.
const NOW = new Date('2026-08-19T12:00:00Z')

describe.skipIf(!stackIsUp)('RPC payloads compose into WeekScore and YearGrid', () => {
    const admin = makeAdminClient()
    let fixture: CompetitionFixture

    beforeAll(async () => {
        fixture = await seedCompetitionFixture(admin)
    })

    afterAll(async () => {
        await teardownCompetitionFixture(admin, fixture)
    })

    it('composes a WeekScore from the real RPC payloads', async () => {
        const members = await fixture.memberA.rpc('get_my_competition')
        const sessions = await fixture.memberA.rpc('get_competition_week_detail', {
            p_competition_id: fixture.competitionId,
            p_iso_year: ISO_YEAR,
            p_iso_week: ISO_WEEK,
        })

        expect(members.error).toBeNull()
        expect(sessions.error).toBeNull()

        const score = buildWeekScore(
            members.data as MemberRow[],
            sessions.data as WeekSessionRow[],
            ISO_YEAR,
            ISO_WEEK,
            NOW,
        )

        // Every field populated means every column name matched. A rename on
        // either side lands here as an undefined, not as a type error.
        expect(score).not.toBeNull()
        expect(score!.competitionId).toBe(fixture.competitionId)
        expect(score!.p1.displayName).toBe('Ada')
        expect(score!.p2.displayName).toBe('Linus')

        const monday = score!.p1.days[0]

        // Column names match: a rename on either side lands here as undefined.
        expect(monday.sessions).toHaveLength(2)
        expect(monday.sessions[0].activityName).toContain('Run')
        expect(monday.sessions[0].time).toMatch(/^\d{2}:\d{2}$/)
        expect(monday.totalDurationMinutes).toBe(75)
        expect(monday.totalDistanceKm).toBe(13.3)

        // The gym session on Sunday recorded no distance.
        expect(score!.p1.days[6].totalDistanceKm).toBeNull()
        expect(score!.p1.days[6].totalDurationMinutes).toBe(60)

        // p1 (Ada): 2 runs + 1 gym = 3 points. p2 (Linus): 1 run = 1 point.
        // The non-scoring Sick session and the pre-competition run count
        // toward neither total.
        // Scoring is unchanged by the switch to per-session rows.
        expect(score!.p1.points).toBe(3)
        expect(score!.p2.points).toBe(1)
        expect(score!.outcome).toBe('p1')
    })

    it('composes a YearGrid from the real RPC payload', async () => {
        const members = await fixture.memberA.rpc('get_my_competition')
        const counts = await fixture.memberA.rpc('get_competition_year', {
            p_competition_id: fixture.competitionId,
            p_iso_year: ISO_YEAR,
        })

        expect(members.error).toBeNull()
        expect(counts.error).toBeNull()

        const grid = buildYearGrid(members.data as MemberRow[], counts.data as YearCountRow[], ISO_YEAR, NOW)

        expect(grid).not.toBeNull()
        expect(grid!.competitionId).toBe(fixture.competitionId)

        const playedWeek = grid!.weeks.find((week) => week.isoWeek === ISO_WEEK)
        expect(playedWeek).toMatchObject({ p1Points: 3, p2Points: 1, outcome: 'p1' })

        // Week 10 sits inside the competition's active range (started
        // 2026-01-05, "now" is 2026-08-19) but nobody trained in it: it must
        // be present in the grid — not silently absent — with outcome
        // 'empty', not 'draw' and not missing.
        const untrainedWeek = grid!.weeks.find((week) => week.isoWeek === 10)
        expect(untrainedWeek).toMatchObject({ p1Points: 0, p2Points: 0, outcome: 'empty' })
    })

    it('reads the caller slot from the real is_me column', async () => {
        const { data, error } = await fixture.memberA.rpc('get_my_competition')

        expect(error).toBeNull()
        expect(toContext(data as MemberRow[])?.me).toBe('p1')
    })

    it('carries both real display names and the competition id through toContext', async () => {
        const { data, error } = await fixture.memberA.rpc('get_my_competition')

        expect(error).toBeNull()
        const context = toContext(data as MemberRow[])

        expect(context?.competitionId).toBe(fixture.competitionId)
        expect(context?.p1.displayName).toBe('Ada')
        expect(context?.p2.displayName).toBe('Linus')
    })
})
