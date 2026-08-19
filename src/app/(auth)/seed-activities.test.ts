import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }))
vi.mock('next/navigation', () => ({ redirect: vi.fn() }))
vi.mock('@/utils/supabase/server', () => ({ createClient: vi.fn() }))

import { seedActivities } from './actions'

type SeedRow = { name: string; category: string; scores_points?: boolean }

function stubClient(existing: unknown[]) {
    const inserted: SeedRow[] = []
    const client = {
        from: () => ({
            select: () => ({
                eq: () => ({ limit: async () => ({ data: existing }) }),
            }),
            insert: async (rows: SeedRow[]) => {
                inserted.push(...rows)
                return { error: null }
            },
        }),
    } as unknown as SupabaseClient

    return { client, inserted }
}

describe('seedActivities', () => {
    it('gives every seeded type the category the Arena scores on', async () => {
        const { client, inserted } = stubClient([])

        await seedActivities(client, 'user-1')

        expect(Object.fromEntries(inserted.map((row) => [row.name, row.category]))).toEqual({
            Run: 'RUN',
            Cycling: 'CYCLING',
            Swim: 'SWIM',
            'Ice Skating': 'SKATING',
            Treadmill: 'TREADMILL',
            'Cross-Country Skiing': 'SKIING',
            Tennis: 'TENNIS',
            Gym: 'GYM',
        })
    })

    it('leaves every seeded type scoring', async () => {
        const { client, inserted } = stubClient([])

        await seedActivities(client, 'user-1')

        expect(inserted.every((row) => row.scores_points !== false)).toBe(true)
    })

    it('seeds nothing when the user already has activity types', async () => {
        const { client, inserted } = stubClient([{ id: 'existing' }])

        await seedActivities(client, 'user-1')

        expect(inserted).toEqual([])
    })
})
