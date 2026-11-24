import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const listPlanEvents = vi.fn()
const deleteCalendarEvent = vi.fn()
vi.mock('@/utils/google/calendar', () => ({
    listPlanEvents: (...args: unknown[]) => listPlanEvents(...args),
    deleteCalendarEvent: (...args: unknown[]) => deleteCalendarEvent(...args),
    planOwnerTag: (userId: string) => `tag-of-${userId}`,
}))

import { ORPHAN_GRACE_MINUTES, sweepOrphanEvents } from './calendar-orphans'

const NOW = new Date('2026-10-06T09:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const GRACE_MS = ORPHAN_GRACE_MINUTES * 60_000

/** planned_sessions as the sweep reads it: the event ids held, or a failure. */
function rowsHolding(held: string[], error: { code: string } | null = null) {
    const read = vi.fn(async () => ({ data: error ? null : held.map(id => ({ google_event_id: id })), error }))
    const client = { from: () => ({ select: () => ({ eq: () => ({ in: read }) }) }) } as unknown as SupabaseClient
    return { client, read }
}
const sweep = (client: SupabaseClient) => sweepOrphanEvents(client, 'user-1', 'token', { timeMinISO: '2026-09-28T21:00:00.000Z', now: NOW })

beforeEach(() => {
    vi.clearAllMocks()
    deleteCalendarEvent.mockResolvedValue({ ok: true })
})

describe('sweepOrphanEvents (T4, S2, S12)', () => {
    it("lists this account's events, from the time it is given", async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [] })
        expect(await sweep(rowsHolding([]).client)).toEqual({ deleted: 0 })
        expect(listPlanEvents).toHaveBeenCalledWith('token', 'tag-of-user-1', '2026-09-28T21:00:00.000Z')
    })

    it('sweeps an event exactly the grace period old, and not one a second younger', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'old', created: ago(GRACE_MS) }, { id: 'young', created: ago(GRACE_MS - 1000) }] })
        const { client, read } = rowsHolding([])
        expect(await sweep(client)).toEqual({ deleted: 1 })
        expect(read).toHaveBeenCalledWith('google_event_id', ['old'])
        expect(deleteCalendarEvent.mock.calls).toEqual([['token', 'old']])
    })

    it('reads no rows when nothing is old enough', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'young', created: ago(1000) }] })
        const { client, read } = rowsHolding([])
        expect(await sweep(client)).toEqual({ deleted: 0 })
        expect(read).not.toHaveBeenCalled()
    })

    it('keeps an event a row holds', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'held', created: ago(GRACE_MS * 10) }] })
        expect(await sweep(rowsHolding(['held']).client)).toEqual({ deleted: 0 })
        expect(deleteCalendarEvent).not.toHaveBeenCalled()
    })

    it('reports a list that fails, deleting nothing', async () => {
        listPlanEvents.mockResolvedValue({ ok: false, status: 503 })
        expect(await sweep(rowsHolding([]).client)).toEqual({ deleted: 0, error: 'calendar list: 503' })
        expect(deleteCalendarEvent).not.toHaveBeenCalled()
    })

    it('reports a row read that fails, deleting nothing', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'old', created: ago(GRACE_MS * 10) }] })
        expect(await sweep(rowsHolding([], { code: '57014' }).client)).toEqual({ deleted: 0, error: 'planned_sessions read: 57014' })
        expect(deleteCalendarEvent).not.toHaveBeenCalled()
    })

    it('stops at the first delete that fails, counting what went before', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'one', created: ago(GRACE_MS * 10) }, { id: 'two', created: ago(GRACE_MS * 10) }, { id: 'three', created: ago(GRACE_MS * 10) }] })
        deleteCalendarEvent.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, status: 500, error: 'Backend Error' })
        expect(await sweep(rowsHolding([]).client)).toEqual({ deleted: 1, error: 'calendar delete: 500' })
        expect(deleteCalendarEvent).toHaveBeenCalledTimes(2)
    })
})
