import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { PlannedSlot } from '@/utils/planner/schedule'

const retirePlanFrom = vi.fn()
const refreshWatchQuietly = vi.fn()
const insert = vi.fn()

vi.mock('@/utils/planner/plan-rows', () => ({ retirePlanFrom: (...args: unknown[]) => retirePlanFrom(...args) }))
vi.mock('@/utils/garmin/watch-refresh', () => ({ refreshWatchQuietly: (...args: unknown[]) => refreshWatchQuietly(...args) }))

import { persistPlanRows } from './persist-plan'

const slot: PlannedSlot = { activityTypeId: 'type-1', date: '2026-11-24', time: '07:00', durationMinutes: 30 }

const client = {
    from: (table: string) => {
        if (table === 'activity_types') {
            return { select: () => ({ eq: () => ({ in: async () => ({ data: [{ id: 'type-1' }], error: null }) }) }) }
        }
        return { insert: (rows: unknown) => insert(rows) }
    },
} as unknown as SupabaseClient

beforeEach(() => {
    vi.clearAllMocks()
    retirePlanFrom.mockResolvedValue({})
    refreshWatchQuietly.mockResolvedValue(undefined)
    insert.mockResolvedValue({ error: null })
})

describe('persistPlanRows', () => {
    it('refreshes the watch once, after the new rows are written (U6)', async () => {
        expect(await persistPlanRows(client, 'user-1', [slot], '2026-11-23')).toEqual({ success: true })
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(refreshWatchQuietly).toHaveBeenCalledWith(client, 'user-1', '2026-11-23')
        expect(insert.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
    })

    it('still refreshes the watch, after the insert, when the insert fails', async () => {
        insert.mockResolvedValue({ error: { message: 'insert failed' } })
        expect(await persistPlanRows(client, 'user-1', [slot], '2026-11-23')).toEqual({ error: 'insert failed' })
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(insert.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
    })

    it('refreshes the watch once for an empty plan, with nothing inserted', async () => {
        expect(await persistPlanRows(client, 'user-1', [], '2026-11-23')).toEqual({ success: true })
        expect(insert).not.toHaveBeenCalled()
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
    })

    it('touches neither the insert nor the watch when the retire failed', async () => {
        retirePlanFrom.mockResolvedValue({ error: 'planned_sessions cancel: XX000' })
        expect(await persistPlanRows(client, 'user-1', [slot], '2026-11-23')).toEqual({
            error: 'Could not replace your saved plan. Try again.',
        })
        expect(insert).not.toHaveBeenCalled()
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
    })
})
