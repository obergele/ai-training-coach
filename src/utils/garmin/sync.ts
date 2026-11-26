import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format, parseISO } from 'date-fns'
import { GarminAuthenticationError, type GarminClient } from 'garmin-auth/client'
import { DAILY_ENDPOINTS } from 'garmin-auth/endpoints'
import { clientFromStored, saveIfRefreshed } from './token-persist'
import { activitiesRangePath, errorStatus, fetchDisplayName, garminGet } from './client'
import { mapActivities, mapDailyMetrics, withoutFailedEndpoints, type DailyPayloads } from './mapping'
import { SupabaseTokenStore, type StoredTokens } from './token-store'

/**
 * One Garmin sync for one user (spec §4.3): validate and refresh the tokens,
 * fetch yesterday's and today's daily metrics (the race predictor for today
 * only) and 14 days of activities, upsert them, persist the (possibly
 * rotated) tokens, stamp the credential. On success it returns the client, so
 * the Running Coach stage's lap sync reuses its refreshed tokens instead of
 * loading a second copy.
 *
 * Runs under the user's own session; every write is RLS-scoped and every
 * upsert names its conflict target so a re-run is a no-op, not a duplicate.
 *
 * Nothing here logs a payload. A failed endpoint becomes a warning of the
 * form "<name> <date>: <status>", stored on the credential row as last_error.
 */

export type SyncResult =
    | { status: 'synced'; daysUpserted: number; activitiesUpserted: number; warnings: string[]; client: GarminClient }
    | { status: 'disconnected'; reason: 'no_tokens' | 'rejected' }
    | { status: 'error'; message: string }

export const ACTIVITY_DAYS = 14

type DailyEndpointName = 'sleep' | 'hrv' | 'readiness' | 'trainingStatus' | 'maxMetrics' | 'userSummary' | 'racePredictions'

/**
 * `todayOnly` endpoints describe "now", not a date: the race predictor is
 * Garmin's latest estimate. Fetching it for yesterday would stamp today's
 * value onto yesterday's row, so it is fetched for today only and yesterday's
 * columns are left alone (running plan spec §4.3).
 */
const DAILY: Record<DailyEndpointName, { spec: (typeof DAILY_ENDPOINTS)[string]; label: string; todayOnly?: boolean }> = {
    sleep: { spec: DAILY_ENDPOINTS.sleep_data, label: 'sleep' },
    hrv: { spec: DAILY_ENDPOINTS.hrv_data, label: 'hrv' },
    readiness: { spec: DAILY_ENDPOINTS.training_readiness, label: 'readiness' },
    trainingStatus: { spec: DAILY_ENDPOINTS.training_status, label: 'training_status' },
    maxMetrics: { spec: DAILY_ENDPOINTS.max_metrics, label: 'max_metrics' },
    userSummary: { spec: DAILY_ENDPOINTS.user_summary, label: 'user_summary' },
    racePredictions: { spec: DAILY_ENDPOINTS.race_predictions, label: 'race_predictions', todayOnly: true },
}

/**
 * GarminClient throws the same error class for a dead credential and for a
 * bad minute at Garmin. A rejection is exactly: a `connectapi … → 401` (by
 * construction it already survived the client's one refresh attempt, so
 * nothing further can fix it), a refresh Garmin refused outright (`DI
 * refresh failed: 400`, `401` or `403`), or no refresh token to try at all
 * (`No DI refresh token …`). Everything else — a transient 5xx/429 from
 * `diauth.garmin.com` mid-refresh, or a plain 403 on `socialProfile` (the
 * client never refreshes on 403, so it proves nothing about the credential)
 * — is a transient error, not proof the credential is dead.
 */
function isRejection(err: unknown): boolean {
    if (!(err instanceof GarminAuthenticationError)) return false
    const message = err.message
    return /^connectapi .* → 401$/.test(message)
        || /^DI refresh failed: (400|401|403)$/.test(message)
        || message.startsWith('No DI refresh token')
}

type SignIn = { client: GarminClient; display: string } | { result: SyncResult }

/**
 * The profile call that validates the tokens (fetchDisplayName), from the stored tokens. A rejection marks the
 * connection invalid only while the row is still as this sync read it (running plan Wave 8 S5). If anything wrote it
 * since, another process may have refreshed first and spent the refresh token Garmin just refused, so the sync
 * starts again from the stored tokens, once.
 */
async function signIn(store: SupabaseTokenStore, first: StoredTokens): Promise<SignIn> {
    let loaded = first
    for (let attempt = 1; ; attempt++) {
        const client = clientFromStored(loaded.tokens)
        try {
            return { client, display: await fetchDisplayName(client) }
        } catch (err) {
            if (!isRejection(err)) {
                // A refresh can still have succeeded before this failure and rotated the refresh token; that must
                // reach the database even though the sync itself is about to report an error.
                await saveIfRefreshed(store, client).catch(() => false)
                const message = err instanceof Error ? err.message : ''
                const label = message.startsWith('DI refresh failed') ? 'refresh' : 'socialProfile'
                return { result: { status: 'error', message: `${label}: ${errorStatus(err)}` } }
            }
        }
        try {
            if (await store.invalidateIf(loaded.version)) return { result: { status: 'disconnected', reason: 'rejected' } }
            if (attempt === 2) return { result: { status: 'error', message: 'tokens: changed during the sync' } }
            const reloaded = await store.loadVersioned()
            if (!reloaded) return { result: { status: 'disconnected', reason: 'no_tokens' } }
            loaded = reloaded
        } catch (err) {
            return { result: { status: 'error', message: err instanceof Error ? err.message : 'garmin_credentials invalidate failed' } }
        }
    }
}

/**
 * The daily endpoints for one date, one after another — deliberately not
 * in parallel. GarminClient refreshes the DI token inside each request on a
 * 401, with no lock, and the refresh token can rotate; concurrent requests
 * meeting an expired token would race refreshes on one stale refresh token
 * and most would lose. Sequential costs about two seconds a day and cannot race.
 */
async function fetchDay(
    client: GarminClient,
    display: string,
    cdate: string,
    isToday: boolean,
): Promise<{ payloads: DailyPayloads; warnings: string[]; failed: Set<DailyEndpointName>; notFetched: Set<DailyEndpointName> }> {
    const payloads: DailyPayloads = {}
    const warnings: string[] = []
    const failed = new Set<DailyEndpointName>()
    const notFetched = new Set<DailyEndpointName>()
    for (const name of Object.keys(DAILY) as DailyEndpointName[]) {
        if (DAILY[name].todayOnly && !isToday) {
            notFetched.add(name)
            continue
        }
        try {
            payloads[name] = await garminGet<unknown>(client, DAILY[name].spec, { display, cdate })
        } catch (err) {
            warnings.push(`${DAILY[name].label} ${cdate}: ${errorStatus(err)}`)
            failed.add(name)
        }
    }
    return { payloads, warnings, failed, notFetched }
}

export async function syncGarmin(
    supabase: SupabaseClient,
    userId: string,
    opts: { today: string; now?: Date },
): Promise<SyncResult> {
    const store = new SupabaseTokenStore(supabase, userId)
    const fetchedAt = (opts.now ?? new Date()).toISOString()

    let loaded: StoredTokens | null
    try {
        loaded = await store.loadVersioned()
    } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : 'token load failed' }
    }
    if (!loaded) return { status: 'disconnected', reason: 'no_tokens' }

    // S5: a rejection invalidates only the tokens this sync read; tokens another process saved meanwhile get one try.
    const signedIn = await signIn(store, loaded)
    if ('result' in signedIn) return signedIn.result
    const { client, display } = signedIn

    /**
     * Best effort, on every path out of the fetch phase: a rotated refresh token must reach the database even
     * when the run fails. Tokens no refresh changed are left alone (Wave 7 T5).
     */
    async function persistTokens(): Promise<string | null> {
        try {
            await saveIfRefreshed(store, client)
            return null
        } catch (err) {
            return err instanceof Error ? err.message : 'token persist failed'
        }
    }

    const today = parseISO(opts.today)
    const dates = [format(addDays(today, -1), 'yyyy-MM-dd'), opts.today]
    const warnings: string[] = []
    let daysUpserted = 0

    for (const cdate of dates) {
        const day = await fetchDay(client, display, cdate, cdate === opts.today)
        warnings.push(...day.warnings)
        const row = mapDailyMetrics(userId, cdate, day.payloads, fetchedAt)
        // Omit the failed endpoints' own columns so the merge-duplicates
        // upsert leaves whatever an earlier, successful slot stored for this
        // date alone, instead of nulling it out (mapping.ts).
        const payload = withoutFailedEndpoints(row, day.failed, day.notFetched)
        const { error } = await supabase
            .from('garmin_daily_metrics')
            .upsert(payload, { onConflict: 'user_id,date' })
        if (error) {
            await persistTokens()
            return { status: 'error', message: `garmin_daily_metrics upsert: ${error.code}` }
        }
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
            if (error) {
                await persistTokens()
                return { status: 'error', message: `garmin_activities upsert: ${error.code}` }
            }
        }
        activitiesUpserted = rows.length
    } catch (err) {
        warnings.push(`activities: ${errorStatus(err)}`)
    }

    // Tokens are persisted on every path out of the fetch phase, not only
    // here: the two early returns above call persistTokens() too, because a
    // refresh (and its rotated refresh token) can happen during the fetches
    // and must reach the database even when a later write fails.
    const persistError = await persistTokens()
    if (persistError) return { status: 'error', message: persistError }

    try {
        await store.recordSync({ error: warnings.length > 0 ? warnings.join('; ') : null })
    } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : 'sync stamp failed' }
    }

    return { status: 'synced', daysUpserted, activitiesUpserted, warnings, client }
}
