import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const authenticateBearer = vi.fn()
const requireFullTier = vi.fn()
const syncGarmin = vi.fn()
const getPlannerTimezone = vi.fn()

vi.mock('@/utils/supabase/bearer', () => ({
    authenticateBearer: (...args: unknown[]) => authenticateBearer(...args),
    requireFullTier: (...args: unknown[]) => requireFullTier(...args),
}))
vi.mock('@/utils/garmin/sync', () => ({ syncGarmin: (...args: unknown[]) => syncGarmin(...args) }))
vi.mock('@/utils/planner/settings', () => ({ getPlannerTimezone: (...args: unknown[]) => getPlannerTimezone(...args) }))

import { POST } from './route'

function post(body: unknown = { trigger: 'schedule' }) {
    return POST(new Request('http://x/api/planner/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify(body),
    }))
}

beforeEach(() => {
    vi.clearAllMocks()
    authenticateBearer.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
    requireFullTier.mockResolvedValue(true)
    getPlannerTimezone.mockResolvedValue('Europe/Helsinki')
    syncGarmin.mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 3, warnings: [] })
})

describe('POST /api/planner/run', () => {
    it('returns the authenticator\'s 401 untouched', async () => {
        authenticateBearer.mockResolvedValue(NextResponse.json({ error: 'Not signed in' }, { status: 401 }))
        expect((await post()).status).toBe(401)
        expect(syncGarmin).not.toHaveBeenCalled()
    })

    it('answers 403 for a competitor', async () => {
        requireFullTier.mockResolvedValue(false)
        expect((await post()).status).toBe(403)
    })

    it('answers 400 for an unknown trigger', async () => {
        expect((await post({ trigger: 'cron' })).status).toBe(400)
    })

    it('syncs with today in the profile timezone and reports the counts', async () => {
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-09-29T22:30:00Z')) // already 30 Sept in Helsinki
        const res = await post()
        vi.useRealTimers()
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ status: 'synced', daysUpserted: 2, activitiesUpserted: 3, warnings: [] })
        expect(syncGarmin).toHaveBeenCalledWith({}, 'user-1', expect.objectContaining({ today: '2026-09-30' }))
    })

    it('reports a disconnected Garmin as 200 so the clock does not alarm every slot', async () => {
        syncGarmin.mockResolvedValue({ status: 'disconnected', reason: 'rejected' })
        const res = await post()
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ status: 'garmin_disconnected', reason: 'rejected' })
    })

    it('reports a sync error as 502 so the workflow step fails loudly', async () => {
        syncGarmin.mockResolvedValue({ status: 'error', message: 'garmin_daily_metrics upsert: 42501' })
        const res = await post()
        expect(res.status).toBe(502)
        expect(await res.json()).toEqual({ status: 'sync_error' })
    })

    it('defaults the trigger to schedule when the body is empty', async () => {
        const res = await POST(new Request('http://x/api/planner/run', { method: 'POST', headers: { authorization: 'Bearer t' } }))
        expect(res.status).toBe(200)
    })
})
