import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { ACTIVITY_DETAIL_ENDPOINTS } from 'garmin-auth/endpoints'
import { errorStatus, garminGet } from './client'
import { mapLaps } from './mapping'
import { RUNNING_SPORTS } from './sports'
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
 * - Any other failure leaves `laps_synced_at` NULL and becomes a warning
 *   naming the activity id and a status. It never contains the payload.
 * - Tokens are persisted on every path out, because a refresh during the
 *   fetches can rotate the refresh token.
 */

export const LAP_SYNC_LIMIT = 10

export type LapSyncResult = { synced: number; warnings: string[]; error: string | null }

export async function syncLaps(
    supabase: SupabaseClient,
    userId: string,
    client: GarminClient,
    opts: { deadline: number; now?: () => Date; limit?: number },
): Promise<LapSyncResult> {
    const now = opts.now ?? (() => new Date())
    const warnings: string[] = []

    const { data, error } = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id')
        .eq('user_id', userId)
        .is('laps_synced_at', null)
        .in('sport', [...RUNNING_SPORTS])
        .order('started_at', { ascending: false })
        .limit(opts.limit ?? LAP_SYNC_LIMIT)
    if (error) return { synced: 0, warnings, error: `garmin_activities read: ${error.code}` }

    let synced = 0
    let failure: string | null = null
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
            warnings.push(`laps ${aid}: ${status}`)
            if (status !== '404') continue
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

    try {
        await new SupabaseTokenStore(supabase, userId).save(client.dumps())
    } catch (err) {
        return { synced, warnings, error: failure ?? (err instanceof Error ? err.message : 'token persist failed') }
    }
    return { synced, warnings, error: failure }
}
