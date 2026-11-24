import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { LIBRARY_GRACE_MINUTES, LIBRARY_LOOKBACK_DAYS, sweepOrphanWorkouts } from './watch-library'

const NOW = new Date('2026-11-24T09:00:00.000Z')
/** Garmin's createdDate for an instant `ms` before NOW: UTC, no zone mark (Task 0, V4). */
const created = (ms: number) => new Date(NOW.getTime() - ms).toISOString().replace('Z', '').replace(/\.(\d)\d\d$/, '.$1')
const MIN = 60_000
const DAY = 86_400_000

function garminWith(library: unknown, failDelete: boolean | ((path: string) => Error) = false) {
    return {
        connectapi: vi.fn(async () => library),
        delete: vi.fn(async (path: string) => {
            if (typeof failDelete === 'function') throw failDelete(path)
            if (failDelete) throw new Error(`connectapi DELETE ${path} → 500`)
        }),
    } as unknown as GarminClient & { connectapi: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }
}
function rowsHolding(held: number[], error: { code: string } | null = null) {
    const read = vi.fn(async () => ({ data: error ? null : held.map(id => ({ garmin_workout_id: id })), error }))
    return { client: { from: () => ({ select: () => ({ eq: () => ({ in: read }) }) }) } as unknown as SupabaseClient, read }
}

describe('sweepOrphanWorkouts (S10)', () => {
    it('deletes a planner workout no row holds, made between the grace period and the look-back ago', async () => {
        const garmin = garminWith([
            { workoutId: 1, workoutName: 'ST · orphan', createdDate: created(LIBRARY_GRACE_MINUTES * MIN) },
            { workoutId: 2, workoutName: 'ST · held', createdDate: created(DAY) },
            { workoutId: 3, workoutName: 'ST · young', createdDate: created(LIBRARY_GRACE_MINUTES * MIN - 1000) },
            { workoutId: 4, workoutName: 'ST · old', createdDate: created(LIBRARY_LOOKBACK_DAYS * DAY + MIN) },
            { workoutId: 5, workoutName: 'Club tempo', createdDate: created(DAY) },
        ])
        const { client, read } = rowsHolding([2])

        expect(await sweepOrphanWorkouts(client, 'user-1', garmin, NOW)).toEqual({ removed: 1 })
        expect(read).toHaveBeenCalledWith('garmin_workout_id', [1, 2])
        expect(garmin.delete.mock.calls).toEqual([['/workout-service/workout/1']])
    })

    it('reads no rows when no planner workout is in range', async () => {
        const { client, read } = rowsHolding([])
        expect(await sweepOrphanWorkouts(client, 'user-1', garminWith([{ workoutId: 5, workoutName: 'Club tempo', createdDate: created(DAY) }]), NOW)).toEqual({ removed: 0 })
        expect(read).not.toHaveBeenCalled()
    })

    it('reports a library it cannot read, a row read that fails, and a delete that fails', async () => {
        const failing = { connectapi: vi.fn(async () => { throw new Error('connectapi /workout-service/workouts → 503') }) } as unknown as GarminClient
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', failing, NOW)).toEqual({ removed: 0, error: 'watch library: 503' })
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', garminWith({ not: 'a list' }), NOW)).toEqual({ removed: 0, error: 'watch library: error' })
        const orphan = [{ workoutId: 1, workoutName: 'ST · orphan', createdDate: created(DAY) }]
        expect(await sweepOrphanWorkouts(rowsHolding([], { code: '57014' }).client, 'user-1', garminWith(orphan), NOW)).toEqual({ removed: 0, error: 'planned_sessions read: 57014' })
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', garminWith(orphan, true), NOW)).toEqual({ removed: 0, error: 'watch delete: 500' })
    })

    it('counts a connectapi 404 as gone and goes on; a 404 from the token refresh is an error and stops', async () => {
        const two = [
            { workoutId: 1, workoutName: 'ST · a', createdDate: created(DAY) },
            { workoutId: 2, workoutName: 'ST · b', createdDate: created(DAY) },
        ]
        const gone = garminWith(two, path => new Error(`connectapi DELETE ${path} → 404`))
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', gone, NOW)).toEqual({ removed: 2 })
        expect(gone.delete).toHaveBeenCalledTimes(2)

        const refresh = garminWith(two, () => new Error('DI refresh failed: 404'))
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', refresh, NOW)).toEqual({ removed: 0, error: 'watch delete: 404' })
        expect(refresh.delete).toHaveBeenCalledTimes(1)
    })
})
