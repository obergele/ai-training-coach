import type { ActivityRow, DailyMetricsRow } from './types'

/**
 * Pure Garmin JSON → row mappers. No I/O. The paths below are the ones the
 * Vercel spike observed for this watch (docs/superpowers/spikes/
 * 2026-09-29-garmin-from-vercel.md); mapping.test.ts pins them against the
 * scrubbed fixtures, so a Garmin payload change fails a test rather than
 * silently writing nulls.
 */

export type DailyPayloads = {
    sleep?: unknown
    hrv?: unknown
    readiness?: unknown
    trainingStatus?: unknown
    maxMetrics?: unknown
    userSummary?: unknown
}

function get(source: unknown, path: readonly (string | number)[]): unknown {
    let current: unknown = source
    for (const key of path) {
        if (current === null || typeof current !== 'object') return undefined
        current = (current as Record<string | number, unknown>)[key]
    }
    return current
}

function num(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Same as `num`, rounded — for the columns typed INTEGER in Postgres. */
function int(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? Math.round(value) : null
}

function str(value: unknown): string | null {
    return typeof value === 'string' && value.length > 0 ? value : null
}

function round(value: number | null, decimals: number): number | null {
    if (value === null) return null
    const factor = 10 ** decimals
    return Math.round(value * factor) / factor
}

function msToIso(value: unknown): string | null {
    const ms = num(value)
    return ms === null ? null : new Date(ms).toISOString()
}

/** Garmin's aggregated training status is keyed by device id; take the first device. */
function firstDevice(trainingStatus: unknown): unknown {
    const byDevice = get(trainingStatus, ['mostRecentTrainingStatus', 'latestTrainingStatusData'])
    if (byDevice === null || typeof byDevice !== 'object') return undefined
    return Object.values(byDevice as Record<string, unknown>)[0]
}

/** The post-sleep readiness snapshot wins; otherwise the first entry. */
function readinessScore(readiness: unknown): number | null {
    if (!Array.isArray(readiness) || readiness.length === 0) return null
    const valid = readiness.filter(entry => get(entry, ['validSleep']) === true)
    const chosen = valid.length > 0 ? valid[valid.length - 1] : readiness[0]
    return int(get(chosen, ['score']))
}

/** acwrPercent arrives as a percentage (95); the column stores a ratio (0.95). */
function loadRatio(device: unknown): number | null {
    const percent = num(get(device, ['acuteTrainingLoadDTO', 'acwrPercent']))
    return percent === null ? null : round(percent / 100, 2)
}

export function mapDailyMetrics(
    userId: string,
    date: string,
    payloads: DailyPayloads,
    fetchedAt: string,
): DailyMetricsRow {
    const dto = get(payloads.sleep, ['dailySleepDTO'])
    const hrvSummary = get(payloads.hrv, ['hrvSummary'])
    const device = firstDevice(payloads.trainingStatus)
    const sleepSeconds = num(get(dto, ['sleepTimeSeconds']))

    const raw: Record<string, unknown> = {}
    if (payloads.sleep !== undefined) raw.sleep = payloads.sleep
    if (payloads.hrv !== undefined) raw.hrv = payloads.hrv
    if (payloads.readiness !== undefined) raw.readiness = payloads.readiness
    if (payloads.trainingStatus !== undefined) raw.training_status = payloads.trainingStatus
    if (payloads.maxMetrics !== undefined) raw.max_metrics = payloads.maxMetrics
    if (payloads.userSummary !== undefined) raw.user_summary = payloads.userSummary

    return {
        user_id: userId,
        date,
        resting_hr: int(get(payloads.userSummary, ['restingHeartRate'])),
        hrv_last_night: int(get(hrvSummary, ['lastNightAvg'])),
        hrv_weekly_avg: int(get(hrvSummary, ['weeklyAvg'])),
        hrv_status: str(get(hrvSummary, ['status'])),
        sleep_score: int(get(dto, ['sleepScores', 'overall', 'value'])),
        sleep_minutes: sleepSeconds === null ? null : Math.round(sleepSeconds / 60),
        sleep_start: msToIso(get(dto, ['sleepStartTimestampGMT'])),
        sleep_end: msToIso(get(dto, ['sleepEndTimestampGMT'])),
        body_battery_wake: int(get(payloads.userSummary, ['bodyBatteryAtWakeTime'])),
        body_battery_low: int(get(payloads.userSummary, ['bodyBatteryLowestValue'])),
        body_battery_high: int(get(payloads.userSummary, ['bodyBatteryHighestValue'])),
        stress_avg: int(get(payloads.userSummary, ['averageStressLevel'])),
        steps: int(get(payloads.userSummary, ['totalSteps'])),
        // max-metrics when Garmin fills it; this watch never does (spike note §3),
        // so the aggregated training status carries the current VO2max instead.
        vo2max: round(
            num(get(payloads.maxMetrics, [0, 'generic', 'vo2MaxPreciseValue']))
                ?? num(get(payloads.trainingStatus, ['mostRecentVO2Max', 'generic', 'vo2MaxPreciseValue'])),
            1,
        ),
        training_status: str(get(device, ['trainingStatusFeedbackPhrase'])),
        acute_load: int(get(device, ['acuteTrainingLoadDTO', 'dailyTrainingLoadAcute'])),
        load_ratio: loadRatio(device),
        training_readiness: readinessScore(payloads.readiness),
        raw,
        fetched_at: fetchedAt,
    }
}

/** "2026-09-27 05:12:34" (GMT) → ISO. Anything else → null, and the activity is skipped. */
function gmtToIso(value: unknown): string | null {
    const text = str(value)
    if (!text) return null
    const iso = `${text.replace(' ', 'T')}Z`
    const ms = Date.parse(iso)
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}

export function mapActivities(userId: string, list: unknown, fetchedAt: string): ActivityRow[] {
    if (!Array.isArray(list)) return []
    const rows: ActivityRow[] = []
    for (const item of list) {
        const id = num(get(item, ['activityId']))
        const startedAt = gmtToIso(get(item, ['startTimeGMT']))
        if (id === null || startedAt === null) continue
        const seconds = num(get(item, ['duration']))
        const meters = num(get(item, ['distance']))
        const load = num(get(item, ['activityTrainingLoad']))
        rows.push({
            user_id: userId,
            garmin_activity_id: id,
            started_at: startedAt,
            sport: str(get(item, ['activityType', 'typeKey'])),
            name: str(get(item, ['activityName'])),
            duration_minutes: seconds === null ? null : Math.round(seconds / 60),
            distance_km: meters === null ? null : round(meters / 1000, 2),
            avg_hr: int(get(item, ['averageHR'])),
            max_hr: int(get(item, ['maxHR'])),
            aerobic_te: round(num(get(item, ['aerobicTrainingEffect'])), 1),
            anaerobic_te: round(num(get(item, ['anaerobicTrainingEffect'])), 1),
            training_load: load === null ? null : Math.round(load),
            raw: item as Record<string, unknown>,
            fetched_at: fetchedAt,
        })
    }
    return rows
}

/** Which `garmin_daily_metrics` columns only a given endpoint's payload feeds. */
const COLUMNS_BY_ENDPOINT: Record<keyof DailyPayloads, (keyof DailyMetricsRow)[]> = {
    sleep: ['sleep_score', 'sleep_minutes', 'sleep_start', 'sleep_end'],
    hrv: ['hrv_last_night', 'hrv_weekly_avg', 'hrv_status'],
    readiness: ['training_readiness'],
    trainingStatus: ['training_status', 'acute_load', 'load_ratio'],
    maxMetrics: [],
    userSummary: ['resting_hr', 'body_battery_wake', 'body_battery_low', 'body_battery_high', 'stress_avg', 'steps'],
}

/**
 * A daily row is upserted with `onConflict: 'user_id,date'`, which is a
 * PostgREST merge-duplicates upsert: whatever columns the payload carries
 * replace the stored values, and whatever it omits are left alone. Sending
 * every column with `null` for a failed endpoint therefore erases data an
 * earlier, successful slot already stored for that same date. Dropping the
 * failed endpoints' own columns instead means a transient failure loses
 * nothing but what it failed to fetch — a brand-new row still gets nulls
 * from the table's own column defaults.
 *
 * `vo2max` reads both `maxMetrics` and `trainingStatus` (mapDailyMetrics'
 * fallback), so either failing taints it. `raw` mixes every endpoint's
 * payload, so any failure at all taints it.
 */
export function withoutFailedEndpoints(
    row: DailyMetricsRow,
    failed: ReadonlySet<keyof DailyPayloads>,
): Partial<DailyMetricsRow> {
    const dropped = new Set<keyof DailyMetricsRow>()
    for (const endpoint of failed) {
        for (const column of COLUMNS_BY_ENDPOINT[endpoint]) dropped.add(column)
    }
    if (failed.has('maxMetrics') || failed.has('trainingStatus')) dropped.add('vo2max')
    if (failed.size > 0) dropped.add('raw')

    const result: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
        if (dropped.has(key as keyof DailyMetricsRow)) continue
        result[key] = value
    }
    return result as Partial<DailyMetricsRow>
}
