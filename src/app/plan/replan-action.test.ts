import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUser = vi.fn()
const getMyTier = vi.fn()
const runMorningPlanner = vi.fn()
const revalidatePath = vi.fn()
const client = { auth: { getUser: (...args: unknown[]) => getUser(...args) } }

vi.mock('@/utils/supabase/server', () => ({ createClient: async () => client }))
vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: (...args: unknown[]) => getMyTier(...args) }))
vi.mock('@/utils/planner/agent/run', () => ({ runMorningPlanner: (...args: unknown[]) => runMorningPlanner(...args) }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))

import { replanNow } from './actions'

beforeEach(() => {
    vi.clearAllMocks()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    getMyTier.mockResolvedValue('full')
    runMorningPlanner.mockResolvedValue({ status: 'done', runId: 'r', message: 'Easy day' })
})

describe('replanNow', () => {
    it('runs the coach manually as the signed-in user and refreshes the page', async () => {
        expect(await replanNow()).toEqual({ status: 'done', message: 'Plan updated.' })
        expect(runMorningPlanner).toHaveBeenCalledWith(client, 'user-1', { trigger: 'manual' })
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('explains waiting_sync in words', async () => {
        runMorningPlanner.mockResolvedValue({ status: 'waiting_sync', runId: 'r' })
        const result = await replanNow()
        expect(result).toMatchObject({ status: 'waiting_sync' })
        expect('message' in result && result.message).toContain("hasn't synced")
    })

    it('refuses a signed-out caller and a competitor without running anything', async () => {
        getUser.mockResolvedValue({ data: { user: null } })
        expect(await replanNow()).toEqual({ error: 'Not authenticated' })
        getUser.mockResolvedValue({ data: { user: { id: 'user-2' } } })
        getMyTier.mockResolvedValue('competitor')
        expect(await replanNow()).toEqual({ error: 'The coach is not available on this account.' })
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })
})
