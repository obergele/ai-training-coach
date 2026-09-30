import { cookies } from 'next/headers'
import { formatInTimeZone } from 'date-fns-tz'

/**
 * The browser's IANA timezone, which WeeklyPlanner writes to the `tz`
 * cookie. Used only by the manual planner's actions; the coach reads
 * planner_settings.timezone instead, because a cron call has no cookie.
 * Falls back to UTC with no cookie, or a zone this runtime cannot resolve.
 */
export async function getRequestTimeZone(): Promise<string> {
    const cookieStore = await cookies()
    const zone = cookieStore.get('tz')?.value
    if (!zone) return 'UTC'
    try {
        new Intl.DateTimeFormat('en', { timeZone: zone })
        return zone
    } catch {
        return 'UTC'
    }
}

/** Today's date (yyyy-MM-dd) in the request's timezone. */
export async function getRequestToday(): Promise<string> {
    return formatInTimeZone(new Date(), await getRequestTimeZone(), 'yyyy-MM-dd')
}
