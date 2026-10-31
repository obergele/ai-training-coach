import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockGetUser, mockInsert, mockRevalidatePath } = vi.hoisted(() => ({
    mockGetUser: vi.fn(),
    mockInsert: vi.fn(),
    mockRevalidatePath: vi.fn(),
}))

vi.mock('next/cache', () => ({ revalidatePath: mockRevalidatePath }))
vi.mock('@/utils/supabase/server', () => ({
    createClient: async () => ({
        auth: { getUser: mockGetUser },
        from: () => ({ insert: mockInsert }),
    }),
}))

import { logGymExercise } from './actions'

const SET = { exercise_id: 'squat', sets: 3, reps: 6, weight_kg: 85 }

beforeEach(() => {
    vi.clearAllMocks()
    mockGetUser.mockResolvedValue({ data: { user: { id: 'user-1' } }, error: null })
    mockInsert.mockResolvedValue({ error: null })
})

describe('logGymExercise', () => {
    it('saves the set for the signed-in user', async () => {
        const result = await logGymExercise(SET)

        expect(result.error).toBeUndefined()
        expect(mockInsert).toHaveBeenCalledWith(expect.objectContaining({ user_id: 'user-1', exercise_id: 'squat', weight_kg: 85 }))
    })

    // /stats charts gym logs, so a new one must not leave it stale.
    it('refreshes the stats page after saving', async () => {
        await logGymExercise(SET)

        expect(mockRevalidatePath).toHaveBeenCalledWith('/stats')
    })

    it('refreshes nothing when the save fails', async () => {
        mockInsert.mockResolvedValue({ error: { message: 'boom' } })

        const result = await logGymExercise(SET)

        expect(result.error).toBe('boom')
        expect(mockRevalidatePath).not.toHaveBeenCalled()
    })

    it('saves nothing when signed out', async () => {
        mockGetUser.mockResolvedValue({ data: { user: null }, error: null })

        const result = await logGymExercise(SET)

        expect(result.error).toBe('Not authenticated')
        expect(mockInsert).not.toHaveBeenCalled()
    })
})
