import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { refreshWatchQuietly } from './watch-refresh'

const syncWorkoutsToGarmin = vi.fn()
vi.mock('./workout-sync', () => ({ syncWorkoutsToGarmin: (...args: unknown[]) => syncWorkoutsToGarmin(...args) }))

const client = {} as SupabaseClient
const zero = { created: 0, recreated: 0, removed: 0, skipped: 0 }

describe('refreshWatchQuietly (U6)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => vi.restoreAllMocks())

    it('reconciles with the stored tokens for the given day, and says nothing when that works', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'synced', ...zero, removed: 2 })
        await refreshWatchQuietly(client, 'user-1', '2026-11-23')
        expect(syncWorkoutsToGarmin).toHaveBeenCalledWith(client, 'user-1', { today: '2026-11-23', client: null })
        expect(console.error).not.toHaveBeenCalled()
    })

    it('says nothing when sending is off or Garmin is not connected', async () => {
        syncWorkoutsToGarmin.mockResolvedValueOnce({ status: 'off' }).mockResolvedValueOnce({ status: 'disconnected' })
        await refreshWatchQuietly(client, 'user-1', '2026-11-23')
        await refreshWatchQuietly(client, 'user-1', '2026-11-23')
        expect(console.error).not.toHaveBeenCalled()
    })

    it('logs a failed reconcile by its step and status, and resolves', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'error', message: 'watch delete: 500', ...zero })
        await expect(refreshWatchQuietly(client, 'user-1', '2026-11-23')).resolves.toBeUndefined()
        expect(console.error).toHaveBeenCalledWith('Watch refresh failed:', 'watch delete: 500')
    })

    it('logs a throw by its name only, never its message, and resolves', async () => {
        syncWorkoutsToGarmin.mockRejectedValue(new TypeError('fetch failed for a URL with a token in it'))
        await expect(refreshWatchQuietly(client, 'user-1', '2026-11-23')).resolves.toBeUndefined()
        expect(console.error).toHaveBeenCalledWith('Watch refresh failed:', 'TypeError')
    })
})
