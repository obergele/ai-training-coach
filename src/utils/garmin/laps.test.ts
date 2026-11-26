import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import splitsOutdoor from './__fixtures__/splits-outdoor.json'
import { SupabaseTokenStore } from './token-store'
import { syncLaps } from './laps'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch
const LAPS_PER_RUN = (splitsOutdoor as { lapDTOs: unknown[] }).lapDTOs.length

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Garmin answers `splits` per activity id from `byAid`; unlisted ids get the outdoor fixture. Records every requested id. */
function stubSplits(byAid: Record<number, () => Response> = {}): number[] {
    const requested: number[] = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.hostname.endsWith('garmin.com')) {
            const match = /\/activity-service\/activity\/(\d+)\/splits$/.exec(url.pathname)
            if (match) {
                const aid = Number(match[1])
                requested.push(aid)
                return Promise.resolve(byAid[aid] ? byAid[aid]() : json(splitsOutdoor))
            }
            return Promise.resolve(new Response('{"error":"unrouted"}', { status: 500 }))
        }
        return realFetch(input, init)
    })
    return requested
}

describe.skipIf(!stackIsUp)('syncLaps', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `garmin-laps-${stamp}@example.test`
    const tokens = { di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }
    let userId = ''
    let user: SupabaseClient
    let next = stamp * 10

    function newClient(): GarminClient {
        const client = new GarminClient()
        client.loads(JSON.stringify(tokens))
        return client
    }

    async function seedActivity(sport: string, startedAt: string): Promise<number> {
        const id = next++
        const { error } = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport,
        })
        expect(error).toBeNull()
        return id
    }

    async function stampOf(id: number): Promise<string | null> {
        const { data } = await admin.from('garmin_activities').select('laps_synced_at')
            .eq('user_id', userId).eq('garmin_activity_id', id).single()
        return (data?.laps_synced_at as string | null) ?? null
    }

    async function lapCount(id: number): Promise<number> {
        const { data } = await admin.from('garmin_activity_laps').select('id')
            .eq('user_id', userId).eq('garmin_activity_id', id)
        return data?.length ?? 0
    }

    const later = () => Date.now() + 60_000

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        await new SupabaseTokenStore(user, userId).connect(tokens)
    })

    afterEach(async () => {
        vi.unstubAllGlobals()
        // Each test starts with an empty queue: whatever a test left unsynced is marked done.
        await admin.from('garmin_activities').update({ laps_synced_at: new Date().toISOString() })
            .eq('user_id', userId).is('laps_synced_at', null)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('syncs running activities only, newest first, at most the limit, then the rest on the next run', async () => {
        const oldest = await seedActivity('running', '2026-11-01T06:00:00Z')
        const middle = await seedActivity('running', '2026-11-02T06:00:00Z')
        const treadmill = await seedActivity('treadmill_running', '2026-11-03T06:00:00Z')
        const strength = await seedActivity('strength_training', '2026-11-04T06:00:00Z')

        const first = stubSplits()
        const result = await syncLaps(user, userId, newClient(), { deadline: later(), limit: 2 })
        expect(result).toEqual({ synced: 2, warnings: [], error: null })
        expect(first).toEqual([treadmill, middle])
        expect(await lapCount(treadmill)).toBe(LAPS_PER_RUN)
        expect(await stampOf(oldest)).toBeNull()
        expect(await stampOf(strength)).toBeNull()

        vi.unstubAllGlobals()
        const second = stubSplits()
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(second).toEqual([oldest])
        expect(await lapCount(oldest)).toBe(LAPS_PER_RUN)
        expect(await stampOf(oldest)).not.toBeNull()

        vi.unstubAllGlobals()
        const third = stubSplits()
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 0, warnings: [], error: null })
        expect(third).toEqual([])
    })

    it('stamps an activity whose payload has no laps', async () => {
        const id = await seedActivity('running', '2026-11-05T06:00:00Z')
        stubSplits({ [id]: () => json({ lapDTOs: [] }) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(await stampOf(id)).not.toBeNull()
        expect(await lapCount(id)).toBe(0)
    })

    it('leaves an activity for next time on a 500, with a warning', async () => {
        const id = await seedActivity('running', '2026-11-06T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'boom' }, 500) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-08T06:00:00Z') })).toEqual({
            synced: 0, warnings: [`laps ${id}: 500`], error: null,
        })
        expect(await stampOf(id)).toBeNull()
    })

    it('stamps an activity Garmin no longer has (404), with a warning', async () => {
        const id = await seedActivity('running', '2026-11-07T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'gone' }, 404) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({
            synced: 1, warnings: [`laps ${id}: 404`], error: null,
        })
        expect(await stampOf(id)).not.toBeNull()
    })

    it('gives up on an activity the API has refused for more than seven days: stamped, no laps, said so (B3)', async () => {
        const id = await seedActivity('running', '2026-11-01T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'boom' }, 500) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-09T06:00:01Z') })).toEqual({
            synced: 1, warnings: [`laps ${id}: 500, gave up`], error: null,
        })
        expect(await stampOf(id)).not.toBeNull()
        expect(await lapCount(id)).toBe(0)
    })

    it('never gives up on a rate limit (429), however old the run: unstamped, the plain warning (final review FIX 10)', async () => {
        const id = await seedActivity('running', '2026-11-01T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'slow down' }, 429) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-09T06:00:01Z') })).toEqual({
            synced: 0, warnings: [`laps ${id}: 429`], error: null,
        })
        expect(await stampOf(id)).toBeNull()
    })

    it('keeps trying an activity refused at exactly seven days', async () => {
        const id = await seedActivity('running', '2026-11-01T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'boom' }, 500) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-08T06:00:00Z') })).toEqual({
            synced: 0, warnings: [`laps ${id}: 500`], error: null,
        })
        expect(await stampOf(id)).toBeNull()
    })

    it('stops at the deadline and says so', async () => {
        const id = await seedActivity('running', '2026-11-08T06:00:00Z')
        const requested = stubSplits()
        expect(await syncLaps(user, userId, newClient(), { deadline: Date.now() - 1 })).toEqual({
            synced: 0, warnings: ['laps: out of time'], error: null,
        })
        expect(requested).toEqual([])
        expect(await stampOf(id)).toBeNull()
    })

    it('upserts: syncing the same activity twice does not duplicate its laps', async () => {
        const id = await seedActivity('running', '2026-11-09T06:00:00Z')
        stubSplits()
        await syncLaps(user, userId, newClient(), { deadline: later() })
        await admin.from('garmin_activities').update({ laps_synced_at: null }).eq('user_id', userId).eq('garmin_activity_id', id)
        await syncLaps(user, userId, newClient(), { deadline: later() })
        expect(await lapCount(id)).toBe(LAPS_PER_RUN)
    })

    it('is not undone when the activity list is re-synced', async () => {
        const id = await seedActivity('running', '2026-11-10T06:00:00Z')
        stubSplits()
        await syncLaps(user, userId, newClient(), { deadline: later() })
        const stamped = await stampOf(id)
        expect(stamped).not.toBeNull()

        // The activity sync's own upsert: it never names laps_synced_at.
        const upsert = await user.from('garmin_activities').upsert(
            { user_id: userId, garmin_activity_id: id, started_at: '2026-11-10T06:00:00Z', sport: 'running', name: 'renamed', raw: {}, fetched_at: new Date().toISOString() },
            { onConflict: 'user_id,garmin_activity_id' },
        )
        expect(upsert.error).toBeNull()
        expect(await stampOf(id)).toBe(stamped)
    })

    it('persists a rotated refresh token', async () => {
        const id = await seedActivity('running', '2026-11-11T06:00:00Z')
        let splitsCalls = 0
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json({ access_token: 'access-9', refresh_token: 'refresh-9' }))
            if (url.hostname.endsWith('garmin.com')) {
                if (url.pathname.endsWith(`/${id}/splits`) && splitsCalls++ === 0) return Promise.resolve(json({ message: 'expired' }, 401))
                return Promise.resolve(json(splitsOutdoor))
            }
            return realFetch(input, init)
        })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual({
            di_token: 'access-9', di_refresh_token: 'refresh-9', di_client_id: 'client',
        })
    })

    it('persists a rotated refresh token even when the run then throws', async () => {
        const first = await seedActivity('running', '2026-11-12T06:00:00Z')
        const second = await seedActivity('running', '2026-11-12T07:00:00Z')
        let splitsCalls = 0
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json({ access_token: 'access-8', refresh_token: 'refresh-8' }))
            if (url.hostname.endsWith('garmin.com')) {
                if (url.pathname.endsWith('/splits') && splitsCalls++ === 0) return Promise.resolve(json({ message: 'expired' }, 401))
                return Promise.resolve(json(splitsOutdoor))
            }
            return realFetch(input, init)
        })
        // Per activity now() runs twice (deadline check, fetchedAt); the third call is the second activity's deadline check.
        let nowCalls = 0
        const now = () => {
            if (++nowCalls === 3) throw new Error('clock exploded')
            return new Date()
        }
        await expect(syncLaps(user, userId, newClient(), { deadline: later(), now })).rejects.toThrow('clock exploded')
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual({
            di_token: 'access-8', di_refresh_token: 'refresh-8', di_client_id: 'client',
        })
        expect(await stampOf(second)).not.toBeNull()
        expect(await stampOf(first)).toBeNull()
    })

    it('does not stamp an activity when the token refresh itself answers 404', async () => {
        const id = await seedActivity('running', '2026-11-13T06:00:00Z')
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json({ message: 'nope' }, 404))
            if (url.hostname.endsWith('garmin.com')) return Promise.resolve(json({ message: 'expired' }, 401))
            return realFetch(input, init)
        })
        expect(await syncLaps(user, userId, newClient(), { deadline: Date.parse('2026-11-30T07:00:00Z'), now: () => new Date('2026-11-30T06:00:00Z') })).toEqual({
            synced: 0, warnings: [`laps ${id}: 404`], error: null,
        })
        expect(await stampOf(id)).toBeNull()
    })

    it('syncs a run whose lap carries a value no column can hold, storing that value as null', async () => {
        const id = await seedActivity('running', '2026-11-15T06:00:00Z')
        stubSplits({
            [id]: () => json({ lapDTOs: [
                { lapIndex: 1, distance: 1000, averageSpeed: 3.03 },
                { lapIndex: 2, distance: 1000, averageSpeed: 1009.082 },
            ] }),
        })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(await stampOf(id)).not.toBeNull()
        const { data } = await admin.from('garmin_activity_laps').select('lap_index, avg_speed_mps')
            .eq('user_id', userId).eq('garmin_activity_id', id).order('lap_index')
        expect(data).toEqual([{ lap_index: 1, avg_speed_mps: 3.03 }, { lap_index: 2, avg_speed_mps: null }])
    })

    it('derives km/h and pace per km from the stored speed, leaving pace null when the lap did not move', async () => {
        const id = await seedActivity('running', '2026-11-16T06:00:00Z')
        stubSplits({
            [id]: () => json({ lapDTOs: [
                { lapIndex: 1, distance: 1000, averageSpeed: 3.03 },
                { lapIndex: 2, distance: 1000, averageSpeed: 2.778 },
                { lapIndex: 3, distance: 0, averageSpeed: 0 },
                { lapIndex: 4, distance: 0 },
            ] }),
        })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        const { data } = await admin.from('garmin_activity_laps').select('lap_index, avg_speed_kmh, avg_pace_per_km')
            .eq('user_id', userId).eq('garmin_activity_id', id).order('lap_index')
        expect(data).toEqual([
            // 1000 / 3.03 = 330.03 s, rounded to the whole second.
            { lap_index: 1, avg_speed_kmh: 10.91, avg_pace_per_km: '00:05:30' },
            // 1000 / 2.778 = 359.97 s rounds up to 6:00.
            { lap_index: 2, avg_speed_kmh: 10, avg_pace_per_km: '00:06:00' },
            { lap_index: 3, avg_speed_kmh: 0, avg_pace_per_km: null },
            { lap_index: 4, avg_speed_kmh: null, avg_pace_per_km: null },
        ])
    })

    it('joins a token-persist failure to an earlier write failure instead of dropping either', async () => {
        const id = await seedActivity('running', '2026-11-14T06:00:00Z')
        // The activity disappears between the queue read and the upsert, so the lap
        // upsert fails on the composite foreign key (23503).
        vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname.endsWith('garmin.com')) {
                await admin.from('garmin_activities').delete().eq('user_id', userId).eq('garmin_activity_id', id)
                return json(splitsOutdoor)
            }
            return realFetch(input, init)
        })
        const save = vi.spyOn(SupabaseTokenStore.prototype, 'save')
            .mockRejectedValueOnce(new Error('garmin_credentials upsert failed: XX000'))
        try {
            expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({
                synced: 0,
                warnings: [],
                error: 'garmin_activity_laps upsert: 23503; garmin_credentials upsert failed: XX000',
            })
            expect(save).toHaveBeenCalledTimes(1)
            expect(await stampOf(id)).toBeNull()
        } finally {
            save.mockRestore()
        }
    })

    it('leaves the token save to its caller when told to', async () => {
        const id = await seedActivity('running', '2026-11-13T06:00:00Z')
        stubSplits()
        const save = vi.spyOn(SupabaseTokenStore.prototype, 'save')
        try {
            expect(await syncLaps(user, userId, newClient(), { deadline: later(), persistTokens: false }))
                .toEqual({ synced: 1, warnings: [], error: null })
            expect(save).not.toHaveBeenCalled()
            expect(await stampOf(id)).not.toBeNull()
        } finally {
            save.mockRestore()
        }
    })
})
