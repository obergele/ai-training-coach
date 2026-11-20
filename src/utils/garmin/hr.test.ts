import { describe, it, expect, afterEach, vi } from 'vitest'
import { GarminClient } from 'garmin-auth/client'
import hrSettings from './__fixtures__/hr-settings.json'
import { fetchHrInputs, HR_ZONES_PATH, LACTATE_THRESHOLD_PATH, USER_SETTINGS_PATH } from './hr'

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Garmin answers each HR path from `routes`; records the paths asked for. */
function stubGarmin(routes: Record<string, () => Response>): string[] {
    const asked: string[] = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        asked.push(url.pathname)
        const route = routes[url.pathname]
        return Promise.resolve(route ? route() : json({ error: 'unrouted' }, 500))
    })
    return asked
}

function client(): GarminClient {
    const c = new GarminClient()
    c.loads(JSON.stringify({ di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }))
    return c
}

const later = () => Date.now() + 60_000
const zonesWithoutLthr = hrSettings.heartRateZones.map(z => ({ ...z, lactateThresholdHeartRateUsed: null }))

describe('fetchHrInputs', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('reads both values from the zones endpoint in one request', async () => {
        const asked = stubGarmin({ [HR_ZONES_PATH]: () => json(hrSettings.heartRateZones) })
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({ values: { max: 190, lthr: 172 }, warnings: [] })
        expect(asked).toEqual([HR_ZONES_PATH])
    })

    it('asks the lactate threshold endpoint only when the zones carry no LTHR', async () => {
        const asked = stubGarmin({
            [HR_ZONES_PATH]: () => json(zonesWithoutLthr),
            [LACTATE_THRESHOLD_PATH]: () => json(hrSettings.latestLactateThreshold),
        })
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({ values: { max: 190, lthr: 172 }, warnings: [] })
        expect(asked).toEqual([HR_ZONES_PATH, LACTATE_THRESHOLD_PATH])
    })

    it('falls through to user-settings and turns each failure into a warning', async () => {
        const asked = stubGarmin({
            [HR_ZONES_PATH]: () => json({ error: 'down' }, 503),
            [LACTATE_THRESHOLD_PATH]: () => json({ error: 'down' }, 500),
            [USER_SETTINGS_PATH]: () => json(hrSettings['user-settings']),
        })
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({
            values: { max: null, lthr: 172 },
            warnings: ['hr zones: 503', 'hr lactate: 500'],
        })
        expect(asked).toEqual([HR_ZONES_PATH, LACTATE_THRESHOLD_PATH, USER_SETTINGS_PATH])
    })

    it('returns nulls with a warning per endpoint when all three fail', async () => {
        stubGarmin({})
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({
            values: { max: null, lthr: null },
            warnings: ['hr zones: 500', 'hr lactate: 500', 'hr settings: 500'],
        })
    })

    it('asks nothing past its deadline', async () => {
        const asked = stubGarmin({ [HR_ZONES_PATH]: () => json(hrSettings.heartRateZones) })
        expect(await fetchHrInputs(client(), { deadline: Date.now() - 1 })).toEqual({ values: { max: null, lthr: null }, warnings: ['hr: out of time'] })
        expect(asked).toEqual([])
    })

    it('treats a throwing clock as out of time and resolves without a request', async () => {
        const asked = stubGarmin({ [HR_ZONES_PATH]: () => json(hrSettings.heartRateZones) })
        const clock = () => {
            throw new RangeError('clock')
        }
        await expect(fetchHrInputs(client(), { deadline: later(), now: clock })).resolves.toEqual({
            values: { max: null, lthr: null },
            warnings: ['hr: out of time'],
        })
        expect(asked).toEqual([])
    })

    it('returns the values gathered so far when the clock throws mid-fetch', async () => {
        const asked = stubGarmin({ [HR_ZONES_PATH]: () => json(zonesWithoutLthr) })
        let reads = 0
        const clock = () => {
            reads += 1
            if (reads > 1) throw new RangeError('clock')
            return new Date()
        }
        await expect(fetchHrInputs(client(), { deadline: later(), now: clock })).resolves.toEqual({
            values: { max: 190, lthr: null },
            warnings: ['hr: out of time'],
        })
        expect(asked).toEqual([HR_ZONES_PATH])
    })
})
