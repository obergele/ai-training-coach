import { formatInTimeZone } from 'date-fns-tz'
import type { PlannerClock } from './types'

/**
 * Spec §4.4: today's readiness describes this morning once today's
 * garmin_daily_metrics row has a sleep_end on today's local date. Garmin
 * writes a night only after the watch syncs post-wake, so anything else
 * means planning would run on yesterday's numbers.
 */
export function isFreshReadiness(sleepEnd: string | null | undefined, clock: PlannerClock): boolean {
    if (!sleepEnd) return false
    const ended = new Date(sleepEnd)
    if (Number.isNaN(ended.getTime())) return false
    return formatInTimeZone(ended, clock.timezone, 'yyyy-MM-dd') === clock.today
}
