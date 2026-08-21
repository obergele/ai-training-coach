import { describe, it, expect, vi, beforeEach } from 'vitest'
import { format } from 'date-fns'
import { toZonedTime } from 'date-fns-tz'
import type { CompetitionContext } from '@/utils/competition/types'

const { mockGetMyTier, mockInsert, mockGetUser, mockLoadMyCompetition, mockActivityType } =
    vi.hoisted(() => ({
        mockGetMyTier: vi.fn<() => Promise<'full' | 'competitor'>>(),
        mockInsert: vi.fn(),
        mockGetUser: vi.fn(),
        mockLoadMyCompetition: vi.fn(),
        mockActivityType: vi.fn(),
    }))

vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: mockGetMyTier }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/utils/supabase/server', () => ({
    createClient: async () => ({
        auth: { getUser: mockGetUser },
        // The only read the actions make is the celebration's scores_points
        // lookup, so one select chain covers it.
        from: () => ({
            insert: mockInsert,
            select: () => ({ eq: () => ({ maybeSingle: mockActivityType }) }),
        }),
    }),
}))
vi.mock('@/utils/competition/queries', () => ({ loadMyCompetition: mockLoadMyCompetition }))

import { addWeightLog, addSession } from './actions'

const WEIGHT = { date: '2026-08-19', weight_kg: 80 }
const validInput = { activity_type_id: 'a-1', date: '2026-08-19' }

/** 'yyyy-MM-dd' for the current instant in Europe/Helsinki, matching how the
 *  competition timezone below resolves "the current week". */
function todayInHelsinki(): string {
    return format(toZonedTime(new Date(), 'Europe/Helsinki'), 'yyyy-MM-dd')
}

function mockCompetition(overrides: Partial<CompetitionContext> = {}) {
    mockLoadMyCompetition.mockResolvedValue({
        competitionId: 'comp-1',
        timezone: 'Europe/Helsinki',
        startedOn: '2020-01-06',
        me: 'p1',
        p1: { displayName: 'Me', accent: 'cyan' },
        p2: { displayName: 'Rival', accent: 'lime' },
        ...overrides,
    })
}

function mockNoCompetition() {
    mockLoadMyCompetition.mockResolvedValue(null)
}

function mockInsertError(message: string) {
    mockInsert.mockResolvedValue({ error: { message } })
}

beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockInsert.mockResolvedValue({ error: null })
    mockGetMyTier.mockResolvedValue('full')
    mockLoadMyCompetition.mockResolvedValue(null)
    mockActivityType.mockResolvedValue({ data: { scores_points: true }, error: null })
})

describe('addWeightLog', () => {
    it('writes the log for a full user', async () => {
        const result = await addWeightLog(WEIGHT)

        expect(result).toEqual({ success: true })
        expect(mockInsert).toHaveBeenCalledTimes(1)
    })

    it('refuses a competitor', async () => {
        mockGetMyTier.mockResolvedValue('competitor')

        const result = await addWeightLog(WEIGHT)

        expect(result.success).toBeUndefined()
        expect(result.error).toBeTruthy()
        expect(mockInsert).not.toHaveBeenCalled()
    })
})

describe('addSession', () => {
    it('is not gated by tier — logging a session is the competitor\'s whole purpose', async () => {
        mockGetMyTier.mockResolvedValue('competitor')

        const result = await addSession({ activity_type_id: 'a-1', date: '2026-08-19' })

        expect(result).toEqual({ success: true })
        expect(mockInsert).toHaveBeenCalledTimes(1)
    })
})

describe('addSession redirect', () => {
    it('sends a competing user to the celebrating Arena for a current-week session', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })
        const res = await addSession({ ...validInput, date: todayInHelsinki() })
        expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week&celebrate=1' })
    })

    it('sends a non-competing user nowhere new', async () => {
        mockNoCompetition()
        const res = await addSession({ ...validInput, date: todayInHelsinki() })
        expect(res).toEqual({ success: true })
    })

    it('opens the Arena without celebrating for a back-dated session', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })
        const res = await addSession({ ...validInput, date: '2020-01-06' })
        expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week' })
    })

    it('opens the Arena without celebrating for a future-dated session', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })
        const res = await addSession({ ...validInput, date: '2099-01-06' })
        expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week' })
    })

    it('does not redirect when the insert failed', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })
        mockInsertError('boom')
        expect(await addSession(validInput)).toEqual({ error: 'boom' })
    })

    // `scores_points = false` — "Sick" is the documented case — makes
    // buildDayEntries skip the row, so the week's points do not move. The
    // celebration would otherwise count the hero up from `points - 1` and
    // sweep the bar in from a position that never existed, telling the user
    // they scored when they did not. Same shape as the back-dated case: the
    // Arena still opens, it just does not celebrate.
    it('opens the Arena without celebrating for a non-scoring activity type', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })
        mockActivityType.mockResolvedValue({ data: { scores_points: false }, error: null })

        const res = await addSession({ ...validInput, date: todayInHelsinki() })

        expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week' })
    })

    it('does not celebrate when the activity type cannot be read', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })
        mockActivityType.mockResolvedValue({ data: null, error: { message: 'boom' } })

        const res = await addSession({ ...validInput, date: todayInHelsinki() })

        expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week' })
    })

    /**
     * M1. `started_on` can fall mid-week, so "in the current ISO week" and "in
     * the competition" are different questions. Every scoring path asks the
     * second one: the event trigger at 20260820000000:116 and :157, and both
     * RPCs at 20260819040000:156 and :213. A session below the floor therefore
     * moves nothing — and celebrating it counts the hero up from `points - 1`
     * and sweeps the bar in from a position that never existed. That is the
     * exact failure the `scores_points` gate was added to stop, reached by a
     * different route.
     */
    it('opens the Arena without celebrating for a session dated before started_on', async () => {
        vi.useFakeTimers()
        // Friday of ISO week 34, noon in Helsinki.
        vi.setSystemTime(new Date('2026-08-21T09:00:00Z'))

        try {
            // Competition opened on the Wednesday; the session is the Monday
            // two days before it, inside the same ISO week and below the floor.
            mockCompetition({ timezone: 'Europe/Helsinki', startedOn: '2026-08-19' })

            const res = await addSession({ ...validInput, date: '2026-08-17' })

            expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week' })
            // And the floor is checked before the lookup: same round-trip
            // argument as the out-of-week case below.
            expect(mockActivityType).not.toHaveBeenCalled()
        } finally {
            vi.useRealTimers()
        }
    })

    // The floor is `date >= started_on` in all four scoring paths, so the
    // opening day itself is inside the competition and does celebrate.
    it('celebrates a session dated exactly on started_on', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-08-21T09:00:00Z'))

        try {
            mockCompetition({ timezone: 'Europe/Helsinki', startedOn: '2026-08-19' })

            const res = await addSession({ ...validInput, date: '2026-08-19' })

            expect(res).toEqual({ success: true, redirectTo: '/arena?tab=this-week&celebrate=1' })
        } finally {
            vi.useRealTimers()
        }
    })

    // The lookup costs a round trip, so it must not happen when the answer
    // cannot change the destination.
    it('does not look up scores_points for a session outside the current week', async () => {
        mockCompetition({ timezone: 'Europe/Helsinki' })

        await addSession({ ...validInput, date: '2020-01-06' })

        expect(mockActivityType).not.toHaveBeenCalled()
    })
})
