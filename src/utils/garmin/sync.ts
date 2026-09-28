import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format, parseISO } from 'date-fns'
import { GarminAuthenticationError, GarminClient } from 'garmin-auth/client'
import { DAILY_ENDPOINTS } from 'garmin-auth/endpoints'
import { activitiesRangePath, fetchDisplayName, garminGet } from './client'
import { mapActivities, mapDailyMetrics, type DailyPayloads } from './mapping'
import { SupabaseTokenStore } from './token-store'

/**
 * One Garmin sync for one user (spec §4.3): validate and refresh the tokens,
 * fetch yesterday's and today's daily metrics and 14 days of activities,
 * upsert them, persist the (possibly rotated) tokens, stamp the credential.
 *
 * Runs under the user's own session; every write is RLS-scoped and every
 * upsert names its conflict target so a re-run is a no-op, not a duplicate.
 *
 * Nothing here logs a payload. A failed endpoint becomes a warning of the
 * form "<name> <date>: <status>", stored on the credential row as last_error.
 */

export type SyncResult =
    | { status: 'synced'; daysUpserted: number; activitiesUpserted: number; warnings: string[] }
    | { status: 'disconnected'; reason: 'no_tokens' | 'rejected' }
    | { status: 'error'; message: string }

const ACTIVITY_DAYS = 14

type DailyEndpointName = 'sleep' | 'hrv' | 'readiness' | 'trainingStatus' | 'maxMetrics' | 'userSummary'

const DAILY: Record<DailyEndpointName, { spec: (typeof DAILY_ENDPOINTS)[string]; label: string }> = {
    sleep: { spec: DAILY_ENDPOINTS.sleep_data, label: 'sleep' },
    hrv: { spec: DAILY_ENDPOINTS.hrv_data, label: 'hrv' },
    readiness: { spec: DAILY_ENDPOINTS.training_readiness, label: 'readiness' },
    trainingStatus: { spec: DAILY_ENDPOINTS.training_status, label: 'training_status' },
    maxMetrics: { spec: DAILY_ENDPOINTS.max_metrics, label: 'max_metrics' },
    userSummary: { spec: DAILY_ENDPOINTS.user_summary, label: 'user_summary' },
}

function statusOf(err: unknown): string {
    // GarminClient throws GarminAuthenticationError("connectapi <path> → <status>") on any non-2xx.
    const match = err instanceof Error ? /(\d{3})$/.exec(err.message.trim()) : null
    return match ? match[1] : 'error'
}

/**
 * GarminClient throws the same error class for a dead credential and for a
 * bad minute at Garmin. Only the first may invalidate the stored tokens: a
 * 401/403 that survived the client's one refresh attempt, or a refresh that
 * was refused outright. A 500 on the profile call is a transient error.
 */
function isRejection(err: unknown): boolean {
    if (!(err instanceof GarminAuthenticationError)) return false
    const status = statusOf(err)
    return status === '401' || status === '403'
        || err.message.startsWith('DI refresh')
        || err.message.startsWith('No DI refresh')
}

/**
 * The six daily endpoints for one date, one after another — deliberately not
 * in parallel. GarminClient refreshes the DI token inside each request on a
 * 401, with no lock, and the refresh token can rotate; six concurrent
 * requests meeting an expired token would race six refreshes on one stale
 * refresh token and most would lose. Sequential costs about two seconds a
 * day and cannot race.
 */
async function fetchDay(
    client: GarminClient,
    display: string,
    cdate: string,
): Promise<{ payloads: DailyPayloads; warnings: string[] }> {
    const payloads: DailyPayloads = {}
    const warnings: string[] = []
    for (const name of Object.keys(DAILY) as DailyEndpointName[]) {
        try {
            payloads[name] = await garminGet<unknown>(client, DAILY[name].spec, { display, cdate })
        } catch (err) {
            warnings.push(`${DAILY[name].label} ${cdate}: ${statusOf(err)}`)
        }
    }
    return { payloads, warnings }
}

export async function syncGarmin(
    supabase: SupabaseClient,
    userId: string,
    opts: { today: string; now?: Date },
): Promise<SyncResult> {
    const store = new SupabaseTokenStore(supabase, userId)
    const fetchedAt = (opts.now ?? new Date()).toISOString()

    let tokens: string | null
    try {
        tokens = await store.load()
    } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : 'token load failed' }
    }
    if (!tokens) return { status: 'disconnected', reason: 'no_tokens' }

    const client = new GarminClient()
    client.loads(tokens)

    let display: string
    try {
        display = await fetchDisplayName(client)
    } catch (err) {
        if (isRejection(err)) {
            await store.delete()
            return { status: 'disconnected', reason: 'rejected' }
        }
        return { status: 'error', message: `socialProfile: ${statusOf(err)}` }
    }

    const today = parseISO(opts.today)
    const dates = [format(addDays(today, -1), 'yyyy-MM-dd'), opts.today]
    const warnings: string[] = []
    let daysUpserted = 0

    for (const cdate of dates) {
        const day = await fetchDay(client, display, cdate)
        warnings.push(...day.warnings)
        const row = mapDailyMetrics(userId, cdate, day.payloads, fetchedAt)
        const { error } = await supabase
            .from('garmin_daily_metrics')
            .upsert(row, { onConflict: 'user_id,date' })
        if (error) return { status: 'error', message: `garmin_daily_metrics upsert: ${error.code}` }
        daysUpserted += 1
    }

    let activitiesUpserted = 0
    try {
        const start = format(addDays(today, -ACTIVITY_DAYS), 'yyyy-MM-dd')
        const list = await client.connectapi<unknown>(activitiesRangePath(start, opts.today))
        const rows = mapActivities(userId, list, fetchedAt)
        if (rows.length > 0) {
            const { error } = await supabase
                .from('garmin_activities')
                .upsert(rows, { onConflict: 'user_id,garmin_activity_id' })
            if (error) return { status: 'error', message: `garmin_activities upsert: ${error.code}` }
        }
        activitiesUpserted = rows.length
    } catch (err) {
        warnings.push(`activities: ${statusOf(err)}`)
    }

    // Persist after the fetches: the refresh, if any, happened inside them.
    await store.save(client.dumps())
    await store.recordSync({ error: warnings.length > 0 ? warnings.join('; ') : null })

    return { status: 'synced', daysUpserted, activitiesUpserted, warnings }
}
