import { addDays, format, parseISO } from 'date-fns'

/**
 * Last night's HRV against the owner's own recent nights (HRV-guided run moves
 * spec §4). Pure. A morning is low when last night is more than HRV_LOW_SDS
 * sample standard deviations below the mean of the HRV_BASELINE_NIGHTS nights
 * before it, and unknown without last night's value or with fewer than
 * HRV_MIN_NIGHTS baseline nights. Garmin dates a night by the morning it ends,
 * so today's row is last night.
 */

export const HRV_BASELINE_NIGHTS = 30
export const HRV_MIN_NIGHTS = 14
export const HRV_LOW_SDS = 1

export type HrvState = 'low' | 'normal' | 'unknown'

export type HrvCheck = {
    state: HrvState
    /** Today's hrv_last_night: the night that ended this morning. */
    last_night: number | null
    /** The baseline's mean, its sample SD, and mean − HRV_LOW_SDS × sd, to 1 decimal. Null when the baseline is too short. */
    mean: number | null
    sd: number | null
    threshold: number | null
    /** Baseline nights that held a value. */
    nights: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

export function hrvCheck(today: string, metrics: readonly { date: string; hrv_last_night: number | null }[]): HrvCheck {
    const from = format(addDays(parseISO(today), -HRV_BASELINE_NIGHTS), 'yyyy-MM-dd')
    const lastNight = metrics.find(m => m.date === today)?.hrv_last_night ?? null
    const baseline = metrics
        .filter(m => m.date >= from && m.date < today)
        .flatMap(m => (m.hrv_last_night === null ? [] : [m.hrv_last_night]))
    const nights = baseline.length
    if (nights < HRV_MIN_NIGHTS) {
        return { state: 'unknown', last_night: lastNight, mean: null, sd: null, threshold: null, nights }
    }
    const mean = baseline.reduce((sum, v) => sum + v, 0) / nights
    const sd = Math.sqrt(baseline.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (nights - 1))
    const threshold = mean - HRV_LOW_SDS * sd
    const state: HrvState = lastNight === null ? 'unknown' : lastNight < threshold ? 'low' : 'normal'
    return { state, last_night: lastNight, mean: round1(mean), sd: round1(sd), threshold: round1(threshold), nights }
}
