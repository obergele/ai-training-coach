import { format, parseISO } from 'date-fns'
import { fromZonedTime, toZonedTime } from 'date-fns-tz'
import type { BusyInterval } from '@/utils/planner/schedule'
import { fetchBusyIntervals } from './calendar'

/**
 * The planner reasons in "naive local" time: wall-clock strings with no
 * offset, in the user's zone. These convert Google's absolute intervals
 * into that frame. Moved from src/app/plan/google-actions.ts so the coach,
 * which has no cookie, can use them too.
 */

/** Converts a real (absolute) Google Calendar interval into the naive local frame `schedule.ts` operates in. */
export function toNaiveLocal(interval: BusyInterval, timeZone: string): BusyInterval {
    return {
        start: format(toZonedTime(parseISO(interval.start), timeZone), "yyyy-MM-dd'T'HH:mm:ss"),
        end: format(toZonedTime(parseISO(interval.end), timeZone), "yyyy-MM-dd'T'HH:mm:ss"),
        ...(interval.eventId === undefined ? {} : { eventId: interval.eventId }),
    }
}

/** Fetches Google Calendar busy intervals in `[rangeStart, rangeEnd)`, in the naive local frame. */
export async function fetchNaiveBusyIntervals(
    accessToken: string,
    rangeStart: Date,
    rangeEnd: Date,
    timeZone: string,
): Promise<BusyInterval[]> {
    const googleBusy = await fetchBusyIntervals(
        accessToken,
        fromZonedTime(rangeStart, timeZone).toISOString(),
        fromZonedTime(rangeEnd, timeZone).toISOString(),
    )
    return googleBusy.map(interval => toNaiveLocal(interval, timeZone))
}
