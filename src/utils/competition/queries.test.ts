import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn()

vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({ rpc })),
}))

const { loadCurrentWeekScore, loadMyCompetition, loadWeekScore, loadYearGrid, loadArenaScreen } = await import(
    './queries'
)

const memberRows = [
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p1',
        is_me: true,
        accent: 'cyan',
        display_name: 'Ada',
    },
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p2',
        is_me: false,
        accent: 'lime',
        display_name: 'Linus',
    },
]

describe('competition queries', () => {
    beforeEach(() => {
        rpc.mockReset()
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('loads the competition context', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })

        expect(await loadMyCompetition()).toMatchObject({ competitionId: 'comp-1', me: 'p1' })
    })

    it('returns null when the caller is in no competition', async () => {
        rpc.mockResolvedValueOnce({ data: [], error: null })

        expect(await loadMyCompetition()).toBeNull()
    })

    it('returns null and logs when the context RPC errors', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

        expect(await loadMyCompetition()).toBeNull()
        expect(console.error).toHaveBeenCalled()
    })

    it('passes the competition id and week to the week RPC', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: [], error: null })

        await loadWeekScore(2026, 24)

        expect(rpc).toHaveBeenNthCalledWith(2, 'get_competition_week_detail', {
            p_competition_id: 'comp-1',
            p_iso_year: 2026,
            p_iso_week: 24,
        })
    })

    it('composes a WeekScore from the week RPC payload', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({
            data: [
                {
                    slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Morning Run',
                    session_date: '2026-06-08', session_time: '07:30:00', duration_minutes: 45,
                    distance_km: 8.2, aerobic_te: 3.4, anaerobic_te: 0.8, load: 100,
                },
                {
                    slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Evening Run',
                    session_date: '2026-06-08', session_time: '18:40:00', duration_minutes: 30,
                    distance_km: 5.1, aerobic_te: 2.1, anaerobic_te: 0.4, load: 60,
                },
            ],
            error: null,
        })

        const score = await loadWeekScore(2026, 24)

        expect(score).toMatchObject({ isoYear: 2026, isoWeek: 24 })
        expect(score!.p1.points).toBe(2)
    })

    it('returns null and logs when the week RPC errors', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

        expect(await loadWeekScore(2026, 24)).toBeNull()
        expect(console.error).toHaveBeenCalled()
    })

    it('never calls the week RPC when there is no competition', async () => {
        rpc.mockResolvedValueOnce({ data: [], error: null })

        expect(await loadWeekScore(2026, 24)).toBeNull()
        expect(rpc).toHaveBeenCalledTimes(1)
    })

    it('resolves the current week itself', async () => {
        // Only this test touches the clock, so the fake timer is installed and
        // torn down inside it — every other test stays on the real one.
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-06-10T12:00:00Z')) // ISO week 24 of 2026
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: [], error: null })

        try {
            const score = await loadCurrentWeekScore()

            expect(score).toMatchObject({ isoYear: 2026, isoWeek: 24 })
        } finally {
            vi.useRealTimers()
        }
    })

    it('passes the competition id and year to the year RPC', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: [], error: null })

        await loadYearGrid(2026)

        expect(rpc).toHaveBeenNthCalledWith(2, 'get_competition_year', {
            p_competition_id: 'comp-1',
            p_iso_year: 2026,
        })
    })

    it('returns null and logs when the year RPC errors', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

        expect(await loadYearGrid(2026)).toBeNull()
        expect(console.error).toHaveBeenCalled()
    })

    // Nested (not a sibling describe) so the beforeEach above — which resets
    // rpc between every test — still applies here too.
    describe('loadArenaScreen', () => {
        const weekRows = [
            {
                slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Morning Run',
                session_date: '2026-06-08', session_time: '07:30:00', duration_minutes: 45,
                distance_km: 8.2, aerobic_te: 3.4, anaerobic_te: 0.8, load: 100,
            },
        ]
        // YearCountRow is { iso_week, slot, points, run_count, gym_count } — the
        // year RPC returns `points`, the week detail RPC returns one row per session.
        const yearRows = [{ iso_week: 24, slot: 'p1', points: 2, run_count: 2, gym_count: 0 }]

        it('resolves the competition context exactly once', async () => {
            rpc.mockResolvedValueOnce({ data: memberRows, error: null })
            rpc.mockResolvedValue({ data: [], error: null })

            await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))

            const contextCalls = rpc.mock.calls.filter(([name]) => name === 'get_my_competition')
            expect(contextCalls).toHaveLength(1)
            expect(rpc).toHaveBeenCalledTimes(4)
        })

        it('asks for this week, last week and the current year', async () => {
            rpc.mockResolvedValueOnce({ data: memberRows, error: null })
            rpc.mockResolvedValue({ data: [], error: null })

            // 2026-06-10 is a Wednesday in ISO week 24.
            await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))

            const args = rpc.mock.calls.slice(1)
            expect(args).toEqual(
                expect.arrayContaining([
                    ['get_competition_week_detail', { p_competition_id: 'comp-1', p_iso_year: 2026, p_iso_week: 24 }],
                    ['get_competition_week_detail', { p_competition_id: 'comp-1', p_iso_year: 2026, p_iso_week: 23 }],
                    ['get_competition_year', { p_competition_id: 'comp-1', p_iso_year: 2026 }],
                ]),
            )
        })

        it('composes every dataset on the happy path', async () => {
            rpc.mockResolvedValueOnce({ data: memberRows, error: null })
            rpc.mockResolvedValueOnce({ data: weekRows, error: null })
            rpc.mockResolvedValueOnce({ data: weekRows, error: null })
            rpc.mockResolvedValueOnce({ data: yearRows, error: null })

            const screen = await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))

            expect(screen.status).toBe('ok')
            if (screen.status !== 'ok') throw new Error('expected an ok result')

            expect(screen.data.competition).toMatchObject({ competitionId: 'comp-1', me: 'p1' })
            expect(screen.data.thisWeek).not.toBeNull()
            expect(screen.data.lastWeek).not.toBeNull()
            expect(screen.data.yearGrid).not.toBeNull()
        })

        // Distinct from F2's error status below: an empty roster is a normal
        // state with a designed empty screen, not a failure.
        it('reports a no-competition status when the caller is in no competition', async () => {
            rpc.mockResolvedValueOnce({ data: [], error: null })

            expect(await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))).toEqual({ status: 'no-competition' })
        })

        // F2: a failed context RPC must not be reported the same way as a
        // genuine "no competition" — the first is an outage, the second is
        // normal, and page.tsx renders a different card for each.
        it('reports an error status, distinct from no-competition, when the context RPC fails', async () => {
            rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

            expect(await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))).toEqual({ status: 'error' })
        })

        // The competition started on the Monday of the current ISO week
        // (2026-06-08, ISO week 24), so the previous ISO week (23, ending
        // 2026-06-07) entirely predates the rivalry. No row of it can exist,
        // so the RPC must not even be asked — F1.
        it('nulls the previous week without an RPC when it predates the competition', async () => {
            const freshStart = memberRows.map((row) => ({ ...row, started_on: '2026-06-08' }))
            rpc.mockResolvedValueOnce({ data: freshStart, error: null })
            rpc.mockResolvedValue({ data: weekRows, error: null })

            const screen = await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))

            if (screen.status !== 'ok') throw new Error('expected an ok result')
            expect(screen.data.lastWeek).toBeNull()
            expect(screen.data.thisWeek).not.toBeNull()

            const weekCalls = rpc.mock.calls.filter(([name]) => name === 'get_competition_week_detail')
            expect(weekCalls).toEqual([
                ['get_competition_week_detail', { p_competition_id: 'comp-1', p_iso_year: 2026, p_iso_week: 24 }],
            ])
            // context + this-week + year — no round trip for last week.
            expect(rpc).toHaveBeenCalledTimes(3)
        })

        /**
         * The overlap case, which the test above cannot reach because its
         * started_on is pinned to a Monday.
         *
         * started_on is Wednesday 2026-06-03, so ISO week 23 (Mon 2026-06-01 to
         * Sun 2026-06-07) began before the competition but ended two days after
         * it started. The rule is overlap, not containment: the week counts, and
         * the RPC floors its sessions at started_on so the result is genuine.
         *
         * LastWeekPanel used to re-apply a stricter containment test on top of
         * this and hide the very week the All-Time grid rendered as won. Nothing
         * covered that until this test — every other fixture starts on a Monday,
         * where containment and overlap agree and the bug is invisible.
         */
        it('fetches the previous week when it overlaps a mid-week start', async () => {
            const midWeekStart = memberRows.map((row) => ({ ...row, started_on: '2026-06-03' }))
            rpc.mockResolvedValueOnce({ data: midWeekStart, error: null })
            rpc.mockResolvedValue({ data: weekRows, error: null })

            const screen = await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))

            if (screen.status !== 'ok') throw new Error('expected an ok result')
            expect(screen.data.lastWeek).not.toBeNull()
            expect(screen.data.lastWeek?.isoWeek).toBe(23)
            expect(screen.data.lastWeek?.weekStart).toBe('2026-06-01')

            const weekCalls = rpc.mock.calls.filter(([name]) => name === 'get_competition_week_detail')
            expect(weekCalls).toEqual([
                ['get_competition_week_detail', { p_competition_id: 'comp-1', p_iso_year: 2026, p_iso_week: 24 }],
                ['get_competition_week_detail', { p_competition_id: 'comp-1', p_iso_year: 2026, p_iso_week: 23 }],
            ])
        })

        // One failed aggregate must not blank the other two. This is what makes
        // yearGrid and lastWeek nullable in the frozen props.
        it('isolates a single failed aggregate', async () => {
            rpc.mockResolvedValueOnce({ data: memberRows, error: null })
            rpc.mockImplementation((name: string, args: { p_iso_week?: number }) => {
                if (name === 'get_competition_year')
                    return Promise.resolve({ data: null, error: { message: 'boom' } })
                if (args?.p_iso_week === 23) return Promise.resolve({ data: null, error: { message: 'boom' } })
                return Promise.resolve({ data: weekRows, error: null })
            })

            const screen = await loadArenaScreen(new Date('2026-06-10T09:00:00Z'))

            if (screen.status !== 'ok') throw new Error('expected an ok result')
            expect(screen.data.thisWeek).not.toBeNull()
            expect(screen.data.lastWeek).toBeNull()
            expect(screen.data.yearGrid).toBeNull()
        })
    })
})
