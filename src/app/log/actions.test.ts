import { describe, it, expect, vi, beforeEach } from 'vitest'
import { format } from 'date-fns'
import { toZonedTime } from 'date-fns-tz'
import type { CompetitionContext } from '@/utils/competition/types'

const { mockGetMyTier, mockInsert, mockGetUser, mockLoadMyCompetition } = vi.hoisted(() => ({
    mockGetMyTier: vi.fn<() => Promise<'full' | 'competitor'>>(),
    mockInsert: vi.fn(),
    mockGetUser: vi.fn(),
    mockLoadMyCompetition: vi.fn(),
}))

vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: mockGetMyTier }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/utils/supabase/server', () => ({
    createClient: async () => ({
        auth: { getUser: mockGetUser },
        from: () => ({ insert: mockInsert }),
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
})
