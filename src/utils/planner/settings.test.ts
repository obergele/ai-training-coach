import { describe, it, expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { readPlannerTimezone } from './settings'

/** A client whose planner_settings read answers with the given result. */
function stubClient(result: { data: unknown; error: { code: string } | null }) {
    const calls: { table: string; filters: [string, unknown][] } = { table: '', filters: [] }
    const query = {
        select: () => query,
        eq: (column: string, value: unknown) => {
            calls.filters.push([column, value])
            return query
        },
        maybeSingle: async () => result,
    }
    const client = {
        from: (table: string) => {
            calls.table = table
            return query
        },
    } as unknown as SupabaseClient
    return { client, calls }
}

describe('readPlannerTimezone', () => {
    it('returns the saved timezone, read for this user only', async () => {
        const { client, calls } = stubClient({ data: { timezone: 'Europe/Helsinki' }, error: null })
        expect(await readPlannerTimezone(client, 'user-1')).toEqual({ ok: true, timezone: 'Europe/Helsinki' })
        expect(calls).toEqual({ table: 'planner_settings', filters: [['user_id', 'user-1']] })
    })

    it('defaults to UTC for a user who never saved one', async () => {
        expect(await readPlannerTimezone(stubClient({ data: null, error: null }).client, 'user-1')).toEqual({ ok: true, timezone: 'UTC' })
        expect(await readPlannerTimezone(stubClient({ data: { timezone: '' }, error: null }).client, 'user-1')).toEqual({ ok: true, timezone: 'UTC' })
    })

    it('reports a read error instead of guessing UTC', async () => {
        expect(await readPlannerTimezone(stubClient({ data: null, error: { code: 'XX000' } }).client, 'user-1')).toEqual({
            ok: false,
            error: 'planner_settings read: XX000',
        })
    })
})
