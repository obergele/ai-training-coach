import { z } from 'zod'

/**
 * Everything Garmin-shaped that crosses a boundary in the app, in one place.
 * Database rows keep their snake_case column names (PostgREST does not
 * rename), exactly as `@/utils/push/types` does.
 */

/** The DI OAuth token bundle garminconnect 0.3 and garmin-auth exchange. */
export const diTokensSchema = z.object({
    di_token: z.string().min(1).max(8192),
    di_refresh_token: z.string().min(1).max(8192),
    di_client_id: z.string().min(1).max(256),
})
export type DiTokens = z.infer<typeof diTokensSchema>

export type GarminCredentialStatus = 'connected' | 'invalid'

export type GarminCredentialRow = {
    user_id: string
    tokens_encrypted: string | null
    status: GarminCredentialStatus
    connected_at: string
    last_synced_at: string | null
    last_error: string | null
}

/** One garmin_daily_metrics row as the sync writes it. */
export type DailyMetricsRow = {
    user_id: string
    date: string
    resting_hr: number | null
    hrv_last_night: number | null
    hrv_weekly_avg: number | null
    hrv_status: string | null
    sleep_score: number | null
    sleep_minutes: number | null
    sleep_start: string | null
    sleep_end: string | null
    body_battery_wake: number | null
    body_battery_low: number | null
    body_battery_high: number | null
    stress_avg: number | null
    steps: number | null
    vo2max: number | null
    training_status: string | null
    acute_load: number | null
    load_ratio: number | null
    training_readiness: number | null
    race_pred_5k_seconds: number | null
    race_pred_10k_seconds: number | null
    race_pred_half_seconds: number | null
    raw: Record<string, unknown>
    fetched_at: string
}

/** One garmin_activities row as the sync writes it. */
export type ActivityRow = {
    user_id: string
    garmin_activity_id: number
    started_at: string
    sport: string | null
    name: string | null
    duration_minutes: number | null
    distance_km: number | null
    avg_hr: number | null
    max_hr: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    training_load: number | null
    raw: Record<string, unknown>
    fetched_at: string
}

/** One garmin_activity_laps row as the lap sync writes it (running plan spec §5.1). */
export type LapRow = {
    user_id: string
    garmin_activity_id: number
    lap_index: number
    started_at: string | null
    duration_seconds: number | null
    moving_seconds: number | null
    distance_m: number | null
    avg_speed_mps: number | null
    avg_hr: number | null
    max_hr: number | null
    avg_cadence: number | null
    elevation_gain_m: number | null
    elevation_loss_m: number | null
    avg_power: number | null
    intensity_type: string | null
    wkt_step_index: number | null
    raw: Record<string, unknown>
    fetched_at: string
}
