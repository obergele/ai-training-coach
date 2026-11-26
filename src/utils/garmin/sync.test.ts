import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import sleep from './__fixtures__/sleep.json'
import hrv from './__fixtures__/hrv.json'
import readiness from './__fixtures__/readiness.json'
import trainingStatus from './__fixtures__/training-status.json'
import maxMetrics from './__fixtures__/max-metrics.json'
import userSummary from './__fixtures__/user-summary.json'
import activities from './__fixtures__/activities.json'
import racePredictions from './__fixtures__/race-predictions.json'
import { GarminClient } from 'garmin-auth/client'
import { SupabaseTokenStore } from './token-store'
import { syncGarmin } from './sync'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch

type Route = (url: URL, init?: RequestInit) => Response | null

/** Serve Garmin from `route`; everything else goes to the network as before. */
function stubGarmin(route: Route) {
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.hostname.endsWith('garmin.com')) {
            const response = route(url, init)
            return Promise.resolve(response ?? new Response('{"error":"unrouted"}', { status: 500 }))
        }
        return realFetch(input, init)
    })
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** The happy path: every endpoint answers with its fixture. */
const happy: Route = (url) => {
    const p = url.pathname
    if (p.endsWith('/socialProfile')) return json({ displayName: 'display-1' })
    if (p.includes('/dailySleepData/')) return json(sleep)
    if (p.includes('/hrv-service/hrv/')) return json(hrv)
    if (p.includes('/trainingreadiness/')) return json(readiness)
    if (p.includes('/trainingstatus/')) return json(trainingStatus)
    if (p.includes('/maxmet/')) return json(maxMetrics)
    if (p.includes('/usersummary/daily/')) return json(userSummary)
    if (p.includes('/activities/search/')) return json(activities)
    if (p.includes('/racepredictions/latest/')) return json(racePredictions)
    return null
}

describe.skipIf(!stackIsUp)('syncGarmin', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `garmin-sync-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    const tokens = { di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterEach(() => vi.unstubAllGlobals())

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('is disconnected (no_tokens) before any login', async () => {
        stubGarmin(happy)
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'disconnected', reason: 'no_tokens' })
    })

    it('syncs two days of metrics and the activity list, and stamps the credential', async () => {
        await new SupabaseTokenStore(user, userId).connect(tokens)
        stubGarmin(happy)

        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result).toMatchObject({ status: 'synced', daysUpserted: 2, activitiesUpserted: 2, warnings: [] })

        const metrics = await admin.from('garmin_daily_metrics').select('date, sleep_score, steps')
            .eq('user_id', userId).order('date')
        expect(metrics.data).toEqual([
            { date: '2026-09-28', sleep_score: 82, steps: 8421 },
            { date: '2026-09-29', sleep_score: 82, steps: 8421 },
        ])

        const acts = await admin.from('garmin_activities').select('garmin_activity_id, sport').eq('user_id', userId)
        expect(acts.data).toHaveLength(2)

        const cred = await admin.from('garmin_credentials').select('last_synced_at, last_error').eq('user_id', userId).single()
        expect(cred.data!.last_synced_at).not.toBeNull()
        expect(cred.data!.last_error).toBeNull()
    })

    it('is idempotent: a second run upserts, it does not duplicate', async () => {
        stubGarmin(happy)
        await syncGarmin(user, userId, { today: '2026-09-29' })
        const metrics = await admin.from('garmin_daily_metrics').select('id').eq('user_id', userId)
        expect(metrics.data).toHaveLength(2)
        const acts = await admin.from('garmin_activities').select('id').eq('user_id', userId)
        expect(acts.data).toHaveLength(2)
    })

    it('leaves the belt speed columns alone when it downloads an activity again (treadmill belt speeds D8)', async () => {
        stubGarmin(happy)
        await syncGarmin(user, userId, { today: '2026-09-29' })
        const first = await admin.from('garmin_activities').select('garmin_activity_id').eq('user_id', userId).limit(1).single()
        expect(first.error).toBeNull()
        const id = Number(first.data!.garmin_activity_id)
        expect((await admin.from('garmin_activities').update({ belt_distance_km: 9.87 }).eq('user_id', userId).eq('garmin_activity_id', id)).error).toBeNull()
        expect((await admin.from('garmin_activity_laps').upsert(
            { user_id: userId, garmin_activity_id: id, lap_index: 1, duration_seconds: 600, distance_m: 1500, belt_speed_mps: 2.778 },
            { onConflict: 'user_id,garmin_activity_id,lap_index' },
        )).error).toBeNull()

        stubGarmin(happy)
        await syncGarmin(user, userId, { today: '2026-09-29' })

        const activity = await admin.from('garmin_activities').select('belt_distance_km').eq('user_id', userId).eq('garmin_activity_id', id).single()
        expect(Number(activity.data!.belt_distance_km)).toBe(9.87)
        const lap = await admin.from('garmin_activity_laps').select('belt_speed_mps, belt_distance_m').eq('user_id', userId).eq('garmin_activity_id', id).eq('lap_index', 1).single()
        expect(Number(lap.data!.belt_speed_mps)).toBe(2.778)
        // Generated: round(2.778 × 600, 1).
        expect(Number(lap.data!.belt_distance_m)).toBe(1666.8)
    })

    it('stores the race predictor on today\'s row only, and leaves yesterday\'s stored value alone', async () => {
        // Yesterday's row was written by an earlier morning, when yesterday was "today".
        const seeded = await admin.from('garmin_daily_metrics').update({ race_pred_half_seconds: 7777 })
            .eq('user_id', userId).eq('date', '2026-09-28')
        expect(seeded.error).toBeNull()

        stubGarmin(happy)
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')

        const rows = await admin.from('garmin_daily_metrics')
            .select('date, race_pred_5k_seconds, race_pred_10k_seconds, race_pred_half_seconds')
            .eq('user_id', userId).order('date')
        expect(rows.data).toEqual([
            { date: '2026-09-28', race_pred_5k_seconds: null, race_pred_10k_seconds: null, race_pred_half_seconds: 7777 },
            { date: '2026-09-29', race_pred_5k_seconds: 1500, race_pred_10k_seconds: 3150, race_pred_half_seconds: 7020 },
        ])
    })

    it('treats a failed race predictor as a warning and keeps today\'s stored predictions', async () => {
        stubGarmin((url, init) => (url.pathname.includes('/racepredictions/') ? json({ message: 'boom' }, 500) : happy(url, init)))
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        if (result.status !== 'synced') return
        expect(result.warnings).toEqual(['race_predictions 2026-09-29: 500'])
        const row = await admin.from('garmin_daily_metrics').select('race_pred_half_seconds')
            .eq('user_id', userId).eq('date', '2026-09-29').single()
        expect(row.data!.race_pred_half_seconds).toBe(7020)
    })

    it('returns the client it synced with, for the lap sync to reuse', async () => {
        stubGarmin(happy)
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        if (result.status !== 'synced') return
        expect(result.client).toBeInstanceOf(GarminClient)
        expect(result.client.di_refresh_token).toBe('refresh')
    })

    it('keeps going when one endpoint fails: earlier data for that field survives, a warning, last_error set', async () => {
        stubGarmin((url, init) => (url.pathname.includes('/hrv-service/') ? json({ message: 'boom' }, 500) : happy(url, init)))
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        if (result.status !== 'synced') return
        expect(result.warnings).toEqual(['hrv 2026-09-28: 500', 'hrv 2026-09-29: 500'])

        // A previous (happy) slot already stored hrv_last_night: 55 for this
        // date. The failed hrv column must be omitted from this upsert, not
        // sent as null, or this transient failure erases that earlier value.
        const row = await admin.from('garmin_daily_metrics').select('hrv_last_night, sleep_score')
            .eq('user_id', userId).eq('date', '2026-09-29').single()
        expect(row.data).toEqual({ hrv_last_night: 55, sleep_score: 82 })

        const cred = await admin.from('garmin_credentials').select('last_error').eq('user_id', userId).single()
        expect(cred.data!.last_error).toBe('hrv 2026-09-28: 500; hrv 2026-09-29: 500')
    })

    it('persists a refreshed token when Garmin rotates it', async () => {
        let profileCalls = 0
        stubGarmin((url, init) => {
            if (url.hostname === 'diauth.garmin.com') return json({ access_token: 'access-2', refresh_token: 'refresh-2' })
            if (url.pathname.endsWith('/socialProfile') && profileCalls++ === 0) return json({ message: 'expired' }, 401)
            return happy(url, init)
        })
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual({
            di_token: 'access-2', di_refresh_token: 'refresh-2', di_client_id: 'client',
        })
    })

    it('persists a rotated token even when a later Postgres write fails', async () => {
        let profileCalls = 0
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname.endsWith('garmin.com')) {
                if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json({ access_token: 'access-3', refresh_token: 'refresh-3' }))
                if (url.pathname.endsWith('/socialProfile') && profileCalls++ === 0) return Promise.resolve(json({ message: 'expired' }, 401))
                const response = happy(url, init)
                return Promise.resolve(response ?? new Response('{"error":"unrouted"}', { status: 500 }))
            }
            if (init?.method === 'POST' && url.pathname.includes('/rest/v1/garmin_daily_metrics')) {
                return Promise.resolve(
                    new Response(JSON.stringify({ message: 'boom', code: 'XX000' }), {
                        status: 500,
                        headers: { 'content-type': 'application/json' },
                    }),
                )
            }
            return realFetch(input, init)
        })

        // supabase-js captures fetch when a client is created; a fresh client
        // made after the stub above is the one whose Postgres writes actually
        // reach the injected 500 (`user`, made in beforeAll, would bypass it).
        const late = await signIn(email)

        const result = await syncGarmin(late, userId, { today: '2026-09-29' })
        expect(result).toEqual({ status: 'error', message: 'garmin_daily_metrics upsert: XX000' })

        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual({
            di_token: 'access-3', di_refresh_token: 'refresh-3', di_client_id: 'client',
        })
    })

    it('writes back no tokens it did not refresh (T5)', async () => {
        stubGarmin(happy)
        const cipher = async () =>
            (await admin.from('garmin_credentials').select('tokens_encrypted').eq('user_id', userId).single()).data!.tokens_encrypted as string
        const before = await cipher()

        expect((await syncGarmin(user, userId, { today: '2026-09-29' })).status).toBe('synced')
        // recordSync moves updated_at; only a token save re-encrypts.
        expect(await cipher()).toBe(before)
    })

    it('treats a 500 on the profile call as transient, not as a dead credential', async () => {
        stubGarmin((url) => (url.pathname.endsWith('/socialProfile') ? json({ message: 'boom' }, 500) : null))
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'error', message: 'socialProfile: 500' })
        const cred = await admin.from('garmin_credentials').select('status').eq('user_id', userId).single()
        expect(cred.data!.status).toBe('connected')
    })

    it('treats a transient refresh failure (503) as an error, not a dead credential', async () => {
        let profileCalls = 0
        stubGarmin((url) => {
            if (url.hostname === 'diauth.garmin.com') return json({ error: 'server_error' }, 503)
            if (url.pathname.endsWith('/socialProfile') && profileCalls++ === 0) return json({ message: 'expired' }, 401)
            return null
        })
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'error', message: 'refresh: 503' })
        const cred = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(cred.data!.status).toBe('connected')
        expect(cred.data!.tokens_encrypted).not.toBeNull()
    })

    it('treats a 403 on the profile call as an error, not a dead credential (the client never refreshes on 403)', async () => {
        stubGarmin((url) => (url.pathname.endsWith('/socialProfile') ? json({ message: 'forbidden' }, 403) : null))
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'error', message: 'socialProfile: 403' })
        const cred = await admin.from('garmin_credentials').select('status').eq('user_id', userId).single()
        expect(cred.data!.status).toBe('connected')
    })

    it('marks the credential invalid when the refresh itself is refused', async () => {
        stubGarmin((url) => {
            if (url.hostname === 'diauth.garmin.com') return json({ error: 'invalid_grant' }, 400)
            if (url.pathname.endsWith('/socialProfile')) return json({ message: 'expired' }, 401)
            return null
        })
        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'disconnected', reason: 'rejected' })
        const cred = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(cred.data).toEqual({ status: 'invalid', tokens_encrypted: null })
    })

    /**
     * Garmin where only `live` is a valid access token and every refresh is refused. `onRefresh` runs at the first
     * refresh: another process refreshing first, so the refresh token this sync holds is spent.
     */
    function stubRotatedElsewhere(live: string, onRefresh: () => Promise<void>) {
        let refreshed = false
        vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname === 'diauth.garmin.com') {
                if (!refreshed) {
                    refreshed = true
                    await onRefresh()
                }
                return json({ error: 'invalid_grant' }, 400)
            }
            if (url.hostname.endsWith('garmin.com')) {
                if (new Headers(init?.headers).get('Authorization') !== `Bearer ${live}`) return json({ message: 'expired' }, 401)
                return happy(url, init) ?? json({ error: 'unrouted' }, 500)
            }
            return realFetch(input, init)
        })
    }
    const theirs = { di_token: 'access-theirs', di_refresh_token: 'refresh-theirs', di_client_id: 'client' }

    it('keeps the connection, and syncs with them, when another process saved tokens while Garmin refused these (S5)', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)
        stubRotatedElsewhere('access-theirs', async () => {
            await new Promise(resolve => setTimeout(resolve, 5))
            await store.save(theirs)
        })

        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toMatchObject({ status: 'synced' })
        const cred = await admin.from('garmin_credentials').select('status').eq('user_id', userId).single()
        expect(cred.data!.status).toBe('connected')
        expect(JSON.parse((await store.load())!)).toEqual(theirs)
    })

    it('marks the credential invalid when the tokens another process saved are refused too (S5)', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)
        stubRotatedElsewhere('access-nobody-has', async () => {
            await new Promise(resolve => setTimeout(resolve, 5))
            await store.save(theirs)
        })

        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'disconnected', reason: 'rejected' })
        const cred = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(cred.data).toEqual({ status: 'invalid', tokens_encrypted: null })
    })
})
