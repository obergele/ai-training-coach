import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetMyTier, mockInsert, mockGetUser } = vi.hoisted(() => ({
    mockGetMyTier: vi.fn<() => Promise<'full' | 'competitor'>>(),
    mockInsert: vi.fn(),
    mockGetUser: vi.fn(),
}))

vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: mockGetMyTier }))
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('@/utils/supabase/server', () => ({
    createClient: async () => ({
        auth: { getUser: mockGetUser },
        from: () => ({ insert: mockInsert }),
    }),
}))

import { addWeightLog, addSession } from './actions'

const WEIGHT = { date: '2026-08-19', weight_kg: 80 }

beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    mockInsert.mockResolvedValue({ error: null })
    mockGetMyTier.mockResolvedValue('full')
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
