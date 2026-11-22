import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { ACTIVITY_DETAIL_ENDPOINTS } from 'garmin-auth/endpoints'
import { errorStatus, garminGet } from './client'
import { mapLaps } from './mapping'
import { RUNNING_SPORTS } from './sports'
import { saveIfRefreshed } from './token-persist'
import { SupabaseTokenStore } from './token-store'

/**
 * The lap sync (running plan spec §4.2). Fetches the `splits` of running
 * activities whose laps have not been synced, newest first, at most `limit`
 * per run and never past `deadline`. Everything it does not reach waits for
 * the next morning.
 *
 * - Sequential, never parallel: GarminClient refreshes on a 401 inside each
 *   request with no lock (see `fetchDay` in sync.ts).
 * - An activity whose payload has no laps is stamped, so it never re-enters
 *   the queue. So is a 404: Garmin no longer has the activity.
 *   Only a `connectapi` 404 means that: a 404 from the token refresh
 *   (`DI refresh failed: 404`) says nothing about the activity.
 * - A run the API has refused for more than LAPS_GIVE_UP_DAYS is stamped without laps (Wave 2b B3),
 *   unless the refusal is a rate limit (429), which never gives up.
 * - Any other failure leaves `laps_synced_at` NULL and becomes a warning
 *   naming the activity id and a status. It never contains the payload.
 * - Tokens are persisted on every path out after the queue read, a throw
 *   included, because a refresh during the fetches can rotate the refresh
 *   token. A throw is rethrown after the save attempt, unmasked.
 * - `persistTokens: false` leaves that save to a caller that makes more
 *   Garmin calls after this one: the Running Coach stage saves once, in a
 *   `finally` that covers all of them.
 */

export const LAP_SYNC_LIMIT = 10

/**
 * Wave 2b B3: an activity Garmin's API still refuses this many days after the
 * run is stamped with no laps, so a week (or a race) never waits on it
 * forever; it is then reviewed lap-less. Only an answer from the API counts:
 * a token-refresh failure says nothing about the activity.
 */
export const LAPS_GIVE_UP_DAYS = 7
const DAY_MS = 86_400_000

export type LapSyncResult = { synced: number; warnings: string[]; error: string | null }

export async function syncLaps(
    supabase: SupabaseClient,
    userId: string,
    client: GarminClient,
    opts: { deadline: number; now?: () => Date; limit?: number; persistTokens?: boolean },
): Promise<LapSyncResult> {
    const now = opts.now ?? (() => new Date())
    const warnings: string[] = []

    const { data, error } = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id, started_at')
        .eq('user_id', userId)
        .is('laps_synced_at', null)
        .in('sport', [...RUNNING_SPORTS])
        .order('started_at', { ascending: false })
        .limit(opts.limit ?? LAP_SYNC_LIMIT)
    if (error) return { synced: 0, warnings, error: `garmin_activities read: ${error.code}` }

    let synced = 0
    let failure: string | null = null
    let thrown: { error: unknown } | null = null
    try {
        for (const row of data ?? []) {
            if (now().getTime() >= opts.deadline) {
                warnings.push('laps: out of time')
                break
            }
            const aid = Number(row.garmin_activity_id)
            const fetchedAt = now().toISOString()

            let payload: unknown = null
            try {
                payload = await garminGet<unknown>(client, ACTIVITY_DETAIL_ENDPOINTS.splits, { aid })
            } catch (err) {
                const status = errorStatus(err)
                const fromApi = err instanceof Error && err.message.startsWith('connectapi ')
                const gone = status === '404' && fromApi
                // A rate limit (429) is always transient: it says nothing about the activity.
                const stale = fromApi && !gone && status !== '429' && now().getTime() - Date.parse(row.started_at as string) > LAPS_GIVE_UP_DAYS * DAY_MS
                warnings.push(stale ? `laps ${aid}: ${status}, gave up` : `laps ${aid}: ${status}`)
                if (!gone && !stale) continue
            }

            const laps = mapLaps(userId, aid, payload, fetchedAt)
            if (laps.length > 0) {
                const { error: upsertError } = await supabase
                    .from('garmin_activity_laps')
                    .upsert(laps, { onConflict: 'user_id,garmin_activity_id,lap_index' })
                if (upsertError) {
                    failure = `garmin_activity_laps upsert: ${upsertError.code}`
                    break
                }
            }
            const { error: stampError } = await supabase
                .from('garmin_activities')
                .update({ laps_synced_at: fetchedAt })
                .eq('user_id', userId)
                .eq('garmin_activity_id', aid)
            if (stampError) {
                failure = `garmin_activities stamp: ${stampError.code}`
                break
            }
            synced += 1
        }
    } catch (err) {
        thrown = { error: err }
    }

    let tokenError: string | null = null
    if (opts.persistTokens !== false) {
        try {
            await saveIfRefreshed(new SupabaseTokenStore(supabase, userId), client)
        } catch (err) {
            tokenError = err instanceof Error ? err.message : 'token persist failed'
        }
    }
    // The original error wins over a save failure; it is the one the caller can act on.
    if (thrown) throw thrown.error
    if (tokenError !== null) return { synced, warnings, error: failure ? `${failure}; ${tokenError}` : tokenError }
    return { synced, warnings, error: failure }
}
