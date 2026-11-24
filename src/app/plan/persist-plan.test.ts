import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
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

// S12: a failing assertion must not leave console.error muted for the tests after it. restoreAllMocks restores
// every mock, the module mocks above included; beforeEach re-arms those before each test.
afterEach(() => {
    vi.restoreAllMocks()
})

describe('persistPlanRows', () => {
    it('refreshes the watch once, after the new rows are written (U6)', async () => {
        expect(await persistPlanRows(client, 'user-1', [slot], '2026-11-23')).toEqual({ success: true })
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(refreshWatchQuietly).toHaveBeenCalledWith(client, 'user-1', '2026-11-23')
        expect(insert.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
    })

    it('still refreshes the watch, after the insert, when the insert fails; the user sees no database text (T9)', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        insert.mockResolvedValue({ error: { code: '23503', message: 'insert or update on table "planned_sessions" violates foreign key constraint' } })
        expect(await persistPlanRows(client, 'user-1', [slot], '2026-11-23')).toEqual({ error: 'Could not save your new plan. Try again.' })
        expect(logged).toHaveBeenCalledWith('Plan save failed:', 'planned_sessions insert: 23503')
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(insert.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
    })

    it('says it could not check the activities when their read fails, and changes nothing (T9)', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const failing = {
            from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }) }) }),
        } as unknown as SupabaseClient
        expect(await persistPlanRows(failing, 'user-1', [slot], '2026-11-23')).toEqual({ error: 'Could not check your activities. Try again.' })
        expect(logged).toHaveBeenCalledWith('Plan save failed:', 'activity_types read: 57014')
        expect(retirePlanFrom).not.toHaveBeenCalled()
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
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
