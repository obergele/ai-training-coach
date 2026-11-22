import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUser = vi.fn()
const retirePlanFrom = vi.fn()
const refreshWatchQuietly = vi.fn()
const revalidatePath = vi.fn()
const client = { auth: { getUser: (...args: unknown[]) => getUser(...args) } }

vi.mock('@/utils/supabase/server', () => ({ createClient: async () => client }))
vi.mock('./request-timezone', () => ({ getRequestToday: async () => '2026-11-23' }))
vi.mock('@/utils/planner/plan-rows', () => ({ retirePlanFrom: (...args: unknown[]) => retirePlanFrom(...args) }))
vi.mock('@/utils/garmin/watch-refresh', () => ({ refreshWatchQuietly: (...args: unknown[]) => refreshWatchQuietly(...args) }))
vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: vi.fn() }))
vi.mock('@/utils/planner/agent/run', () => ({ runMorningPlanner: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))

import { clearPlan } from './actions'

beforeEach(() => {
    vi.clearAllMocks()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    retirePlanFrom.mockResolvedValue({})
    refreshWatchQuietly.mockResolvedValue(undefined)
})

describe('clearPlan', () => {
    it('retires the plan from today, then brings the watch along, quietly (U6)', async () => {
        expect(await clearPlan()).toEqual({ success: true })
        expect(retirePlanFrom).toHaveBeenCalledWith(client, 'user-1', '2026-11-23')
        expect(refreshWatchQuietly).toHaveBeenCalledWith(client, 'user-1', '2026-11-23')
        expect(retirePlanFrom.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('leaves the watch alone when the plan could not be retired', async () => {
        retirePlanFrom.mockResolvedValue({ error: 'planned_sessions cancel: XX000' })
        expect(await clearPlan()).toEqual({ error: 'Could not clear your plan. Try again.' })
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
    })

    it('refuses a signed-out caller without retiring anything', async () => {
        getUser.mockResolvedValue({ data: { user: null } })
        expect(await clearPlan()).toEqual({ error: 'Not authenticated' })
        expect(retirePlanFrom).not.toHaveBeenCalled()
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
    })
})
