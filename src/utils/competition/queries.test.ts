import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn()

vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({ rpc })),
}))

const { loadCurrentWeekScore, loadMyCompetition, loadWeekScore, loadYearGrid } = await import('./queries')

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

        expect(rpc).toHaveBeenNthCalledWith(2, 'get_competition_week', {
            p_competition_id: 'comp-1',
            p_iso_year: 2026,
            p_iso_week: 24,
        })
    })

    it('composes a WeekScore from the week RPC payload', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({
            data: [{ slot: 'p1', day_index: 0, category: 'RUN', workout_count: 2 }],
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
})
