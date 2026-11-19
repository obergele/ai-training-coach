import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { mapHrSettings, type GarminHrValues, type HrSettingsPayloads } from './mapping'

/**
 * Max HR and LTHR from Garmin (running plan spec §4.4; spike note §5).
 *
 * - Sequential, like every Garmin fetch in this app: a refresh on 401 has no lock.
 * - The zones endpoint always goes first; the other two are asked only
 *   while LTHR is still unknown, so one request is the normal case.
 * - Never throws. A failed request is a warning naming the endpoint and a
 *   status, never a payload. `user-settings` is passed straight to the mapper,
 *   which reads one field of it; nothing else of it is kept.
 * - Tokens are not saved here: the Running Coach stage owns that, in a
 *   `finally` that covers every Garmin call it makes.
 */

export const HR_ZONES_PATH = '/biometric-service/heartRateZones'
export const LACTATE_THRESHOLD_PATH = '/biometric-service/biometric/latestLactateThreshold'
export const USER_SETTINGS_PATH = '/userprofile-service/userprofile/user-settings'

export type HrFetchResult = { values: GarminHrValues; warnings: string[] }

const STEPS: readonly { name: string; path: string; key: keyof HrSettingsPayloads }[] = [
    { name: 'zones', path: HR_ZONES_PATH, key: 'heartRateZones' },
    { name: 'lactate', path: LACTATE_THRESHOLD_PATH, key: 'latestLactateThreshold' },
    { name: 'settings', path: USER_SETTINGS_PATH, key: 'userSettings' },
]

export async function fetchHrInputs(client: GarminClient, opts: { deadline: number; now?: () => Date }): Promise<HrFetchResult> {
    const now = opts.now ?? (() => new Date())
    const payloads: HrSettingsPayloads = {}
    const warnings: string[] = []
    let values: GarminHrValues = { max: null, lthr: null }
    for (const step of STEPS) {
        // Only the zones endpoint carries max HR; the other two are there for LTHR alone.
        if (step.key !== 'heartRateZones' && values.lthr !== null) break
        // A clock that throws counts as out of time: the call must never reject.
        let overdue: boolean
        try {
            overdue = now().getTime() >= opts.deadline
        } catch {
            overdue = true
        }
        if (overdue) {
            warnings.push('hr: out of time')
            break
        }
        try {
            payloads[step.key] = await client.connectapi<unknown>(step.path)
        } catch (err) {
            warnings.push(`hr ${step.name}: ${errorStatus(err)}`)
            continue
        }
        values = mapHrSettings(payloads)
    }
    return { values, warnings }
}
