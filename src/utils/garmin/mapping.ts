import type { ActivityRow, DailyMetricsRow, LapRow } from './types'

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
    racePredictions?: unknown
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

/*
 * Garmin occasionally reports an impossible measurement: a 2025 lap averaged
 * 1009 m/s. One value its column cannot hold fails the whole upsert (22003).
 * For laps that stopped the lap sync at that run every morning; for the daily
 * row or the activity list it would fail the whole Garmin sync. Such a value is
 * a glitch, not a measurement: it maps to null, the row is kept, and `raw`
 * keeps exactly what Garmin sent.
 */

/** NUMERIC(precision, scale), once rounded to `scale` decimals, holds |v| < 10^(precision - scale). */
export function fitsNumeric(value: number | null, precision: number, scale: number): number | null {
    return value !== null && Math.abs(value) < 10 ** (precision - scale) ? value : null
}

const INTEGER_MIN = -(2 ** 31)
const INTEGER_MAX = 2 ** 31 - 1

/** INTEGER is asymmetric: -2^31 ≤ v ≤ 2^31 - 1. */
function fitsInteger(value: number | null): number | null {
    return value !== null && value >= INTEGER_MIN && value <= INTEGER_MAX ? value : null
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
    return fitsInteger(int(get(chosen, ['score'])))
}

/** acwrPercent arrives as a percentage (95); the column stores a ratio (0.95), NUMERIC(4, 2). */
function loadRatio(device: unknown): number | null {
    const percent = num(get(device, ['acuteTrainingLoadDTO', 'acwrPercent']))
    return percent === null ? null : fitsNumeric(round(percent / 100, 2), 4, 2)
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
    if (payloads.racePredictions !== undefined) raw.race_predictions = payloads.racePredictions

    return {
        user_id: userId,
        date,
        resting_hr: fitsInteger(int(get(payloads.userSummary, ['restingHeartRate']))),
        hrv_last_night: fitsInteger(int(get(hrvSummary, ['lastNightAvg']))),
        hrv_weekly_avg: fitsInteger(int(get(hrvSummary, ['weeklyAvg']))),
        hrv_status: str(get(hrvSummary, ['status'])),
        sleep_score: fitsInteger(int(get(dto, ['sleepScores', 'overall', 'value']))),
        sleep_minutes: fitsInteger(sleepSeconds === null ? null : Math.round(sleepSeconds / 60)),
        sleep_start: msToIso(get(dto, ['sleepStartTimestampGMT'])),
        sleep_end: msToIso(get(dto, ['sleepEndTimestampGMT'])),
        body_battery_wake: fitsInteger(int(get(payloads.userSummary, ['bodyBatteryAtWakeTime']))),
        body_battery_low: fitsInteger(int(get(payloads.userSummary, ['bodyBatteryLowestValue']))),
        body_battery_high: fitsInteger(int(get(payloads.userSummary, ['bodyBatteryHighestValue']))),
        stress_avg: fitsInteger(int(get(payloads.userSummary, ['averageStressLevel']))),
        steps: fitsInteger(int(get(payloads.userSummary, ['totalSteps']))),
        // max-metrics when Garmin fills it; this watch never does (spike note §3),
        // so the aggregated training status carries the current VO2max instead.
        vo2max: fitsNumeric(round(
            num(get(payloads.maxMetrics, [0, 'generic', 'vo2MaxPreciseValue']))
                ?? num(get(payloads.trainingStatus, ['mostRecentVO2Max', 'generic', 'vo2MaxPreciseValue'])),
            1,
        ), 4, 1),
        training_status: str(get(device, ['trainingStatusFeedbackPhrase'])),
        acute_load: fitsInteger(int(get(device, ['acuteTrainingLoadDTO', 'dailyTrainingLoadAcute']))),
        load_ratio: loadRatio(device),
        training_readiness: readinessScore(payloads.readiness),
        ...mapRacePredictions(payloads.racePredictions),
        raw,
        fetched_at: fetchedAt,
    }
}

/** "2026-09-27 05:12:34" or "2026-11-10T06:00:00.0" (GMT, with or without a Z) → ISO. Anything else → null. */
function gmtToIso(value: unknown): string | null {
    const text = str(value)
    if (!text) return null
    const normalised = text.replace(' ', 'T')
    const iso = normalised.endsWith('Z') ? normalised : `${normalised}Z`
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
            duration_minutes: fitsInteger(seconds === null ? null : Math.round(seconds / 60)),
            distance_km: fitsNumeric(meters === null ? null : round(meters / 1000, 2), 6, 2),
            avg_hr: fitsInteger(int(get(item, ['averageHR']))),
            max_hr: fitsInteger(int(get(item, ['maxHR']))),
            aerobic_te: fitsNumeric(round(num(get(item, ['aerobicTrainingEffect'])), 1), 2, 1),
            anaerobic_te: fitsNumeric(round(num(get(item, ['anaerobicTrainingEffect'])), 1), 2, 1),
            training_load: fitsInteger(load === null ? null : Math.round(load)),
            raw: item as Record<string, unknown>,
            fetched_at: fetchedAt,
        })
    }
    return rows
}

export type RacePredictionColumns = Pick<
    DailyMetricsRow,
    'race_pred_5k_seconds' | 'race_pred_10k_seconds' | 'race_pred_half_seconds'
>

/** Garmin's latest race predictions → three whole-second columns (running plan spec §4.3). */
export function mapRacePredictions(payload: unknown): RacePredictionColumns {
    const source = Array.isArray(payload) ? payload[0] : payload
    return {
        race_pred_5k_seconds: fitsInteger(int(get(source, ['time5K']))),
        race_pred_10k_seconds: fitsInteger(int(get(source, ['time10K']))),
        race_pred_half_seconds: fitsInteger(int(get(source, ['timeHalfMarathon']))),
    }
}

/**
 * Garmin's splits payload → one row per lap (running plan spec §4.2). Paths
 * pinned by the spike (docs/superpowers/spikes/2026-11-19-running-plan-garmin.md
 * §1). A lap without an index, or a payload whose indexes repeat, falls back
 * to 1-based positions for every lap: the upsert's unique key
 * (user_id, garmin_activity_id, lap_index) must never meet the same index twice
 * in one statement. An index INTEGER cannot hold counts as missing.
 */
export function mapLaps(userId: string, garminActivityId: number, payload: unknown, fetchedAt: string): LapRow[] {
    const laps = get(payload, ['lapDTOs'])
    if (!Array.isArray(laps)) return []
    const indexes = laps.map(lap => fitsInteger(int(get(lap, ['lapIndex']))))
    const usable = indexes.every(index => index !== null) && new Set(indexes).size === indexes.length
    return laps.map((lap, position) => ({
        user_id: userId,
        garmin_activity_id: garminActivityId,
        lap_index: usable ? (indexes[position] as number) : position + 1,
        started_at: gmtToIso(get(lap, ['startTimeGMT'])),
        duration_seconds: fitsNumeric(round(num(get(lap, ['duration'])), 1), 8, 1),
        moving_seconds: fitsNumeric(round(num(get(lap, ['movingDuration'])), 1), 8, 1),
        distance_m: fitsNumeric(round(num(get(lap, ['distance'])), 1), 8, 1),
        avg_speed_mps: fitsNumeric(round(num(get(lap, ['averageSpeed'])), 3), 6, 3),
        avg_hr: fitsInteger(int(get(lap, ['averageHR']))),
        max_hr: fitsInteger(int(get(lap, ['maxHR']))),
        avg_cadence: fitsInteger(int(get(lap, ['averageRunCadence']))),
        elevation_gain_m: fitsNumeric(round(num(get(lap, ['elevationGain'])), 1), 6, 1),
        elevation_loss_m: fitsNumeric(round(num(get(lap, ['elevationLoss'])), 1), 6, 1),
        avg_power: fitsInteger(int(get(lap, ['averagePower']))),
        intensity_type: str(get(lap, ['intensityType'])),
        wkt_step_index: fitsInteger(int(get(lap, ['wktStepIndex']))),
        raw: (lap !== null && typeof lap === 'object' ? lap : {}) as Record<string, unknown>,
        fetched_at: fetchedAt,
    }))
}

/** The three HR settings payloads (running plan spec §4.4); any of them may be missing. */
export type HrSettingsPayloads = { heartRateZones?: unknown; latestLactateThreshold?: unknown; userSettings?: unknown }
export type GarminHrValues = { max: number | null; lthr: number | null }

/** The Running tab's own input ranges (spec §9.2); a Garmin value outside them is a glitch, not a setting. */
const HR_MAX_RANGE = [100, 230] as const
const LTHR_RANGE = [100, 220] as const

function inRange(value: number | null, [low, high]: readonly [number, number]): number | null {
    return value !== null && value >= low && value <= high ? value : null
}

/**
 * Max HR and LTHR from Garmin's HR settings (running plan spec §4.4; spike
 * note §5). Max HR comes from the RUNNING zones entry, falling back to
 * DEFAULT. LTHR comes from the RUNNING entry, then `latestLactateThreshold`'s
 * `hearRate` (Garmin's spelling), then `user-settings`. That last payload
 * holds profile PII: only `userData.lactateThresholdHeartRate` is read, and
 * nothing of it is kept or logged. Every value passes `fitsInteger` and the
 * tab's input range, or maps to null.
 */
export function mapHrSettings(payloads: HrSettingsPayloads): GarminHrValues {
    const zones = Array.isArray(payloads.heartRateZones) ? payloads.heartRateZones : []
    const running = zones.find(z => get(z, ['sport']) === 'RUNNING')
    const fallback = zones.find(z => get(z, ['sport']) === 'DEFAULT')
    const bpm = (source: unknown, path: readonly string[]) => fitsInteger(int(get(source, path)))

    const max = inRange(bpm(running, ['maxHeartRateUsed']), HR_MAX_RANGE)
        ?? inRange(bpm(fallback, ['maxHeartRateUsed']), HR_MAX_RANGE)
    const lactate = Array.isArray(payloads.latestLactateThreshold)
        ? payloads.latestLactateThreshold.map(entry => inRange(bpm(entry, ['hearRate']), LTHR_RANGE)).find(v => v !== null) ?? null
        : null
    const lthr = inRange(bpm(running, ['lactateThresholdHeartRateUsed']), LTHR_RANGE)
        ?? lactate
        ?? inRange(bpm(payloads.userSettings, ['userData', 'lactateThresholdHeartRate']), LTHR_RANGE)
    return { max, lthr }
}

/** Which `garmin_daily_metrics` columns only a given endpoint's payload feeds. */
const COLUMNS_BY_ENDPOINT: Record<keyof DailyPayloads, (keyof DailyMetricsRow)[]> = {
    sleep: ['sleep_score', 'sleep_minutes', 'sleep_start', 'sleep_end'],
    hrv: ['hrv_last_night', 'hrv_weekly_avg', 'hrv_status'],
    readiness: ['training_readiness'],
    trainingStatus: ['training_status', 'acute_load', 'load_ratio'],
    maxMetrics: [],
    userSummary: ['resting_hr', 'body_battery_wake', 'body_battery_low', 'body_battery_high', 'stress_avg', 'steps'],
    racePredictions: ['race_pred_5k_seconds', 'race_pred_10k_seconds', 'race_pred_half_seconds'],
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
 *
 * `notFetched` names endpoints this sync deliberately skipped — the race
 * predictor on yesterday's row (running plan spec §4.3). Their columns are
 * dropped for the same reason, but nothing failed, so `raw` is kept.
 */
export function withoutFailedEndpoints(
    row: DailyMetricsRow,
    failed: ReadonlySet<keyof DailyPayloads>,
    notFetched: ReadonlySet<keyof DailyPayloads> = new Set(),
): Partial<DailyMetricsRow> {
    const dropped = new Set<keyof DailyMetricsRow>()
    for (const endpoint of [...failed, ...notFetched]) {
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
