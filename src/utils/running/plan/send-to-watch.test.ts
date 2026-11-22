import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const syncWorkoutsToGarmin = vi.fn()
vi.mock('@/utils/garmin/workout-sync', () => ({ syncWorkoutsToGarmin: (...args: unknown[]) => syncWorkoutsToGarmin(...args) }))

import { WATCH_COPY, saveSendToWatch } from './send-to-watch'

const CTX = { today: '2026-11-23', timezone: 'Europe/Helsinki', now: () => new Date('2026-11-23T10:00:00Z') }
const ZERO = { created: 0, recreated: 0, removed: 0, skipped: 0 }

/** The one statement the save makes: update running_plans … select('id'). */
function db(result: { data: { id: string }[] | null; error: { code: string } | null }) {
    const calls: { table: string; patch: unknown; filters: [string, unknown][] }[] = []
    const client = {
        from(table: string) {
            const call = { table, patch: undefined as unknown, filters: [] as [string, unknown][] }
            calls.push(call)
            const chain = {
                update(patch: unknown) { call.patch = patch; return chain },
                eq(column: string, value: unknown) { call.filters.push([column, value]); return chain },
                select: async () => result,
            }
            return chain
        },
    }
    return { client: client as unknown as SupabaseClient, calls }
}

beforeEach(() => {
    vi.clearAllMocks()
    syncWorkoutsToGarmin.mockResolvedValue({ status: 'synced', ...ZERO })
})

describe('saveSendToWatch (W10)', () => {
    it("saves the switch on the user's own plan, then reconciles at once with the stored tokens", async () => {
        const { client, calls } = db({ data: [{ id: 'p' }], error: null })
        expect(await saveSendToWatch(client, 'u', true, CTX)).toEqual({ ok: true })
        expect(calls).toEqual([{ table: 'running_plans', patch: { send_to_watch: true, updated_at: '2026-11-23T10:00:00.000Z' }, filters: [['user_id', 'u']] }])
        expect(syncWorkoutsToGarmin).toHaveBeenCalledWith(client, 'u', { today: '2026-11-23', client: null })
    })

    it('is fine with nothing left to remove after switching off', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'off' })
        expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', false, CTX)).toEqual({ ok: true })
    })

    it('keeps the save and says so when Garmin is not connected', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'disconnected' })
        expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', true, CTX)).toEqual({ ok: true, warning: WATCH_COPY.disconnectedOn })
        expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', false, CTX)).toEqual({ ok: true, warning: WATCH_COPY.disconnectedOff })
    })

    it('keeps the save and says so when the reconcile throws, logging only the error name', async () => {
        syncWorkoutsToGarmin.mockRejectedValue(new TypeError('boom'))
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', true, CTX)).toEqual({ ok: true, warning: WATCH_COPY.failedOn })
            expect(logged).toHaveBeenCalledWith('Send to watch reconcile failed:', 'TypeError')
        } finally {
            logged.mockRestore()
        }
    })

    it('keeps the save and says so when Garmin fails, logging only the step', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'error', message: 'watch create: 500', ...ZERO })
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', true, CTX)).toEqual({ ok: true, warning: WATCH_COPY.failedOn })
            expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', false, CTX)).toEqual({ ok: true, warning: WATCH_COPY.failedOff })
            expect(logged).toHaveBeenCalledWith('Send to watch reconcile failed:', 'watch create: 500')
        } finally {
            logged.mockRestore()
        }
    })

    it('refuses without a plan, touching nothing on Garmin', async () => {
        expect(await saveSendToWatch(db({ data: [], error: null }).client, 'u', true, CTX)).toEqual({ error: WATCH_COPY.noPlan })
        expect(syncWorkoutsToGarmin).not.toHaveBeenCalled()
    })

    it('throws a database error as a step and a code', async () => {
        await expect(saveSendToWatch(db({ data: null, error: { code: 'XX000' } }).client, 'u', true, CTX)).rejects.toThrow('running_plans update: XX000')
    })
})
