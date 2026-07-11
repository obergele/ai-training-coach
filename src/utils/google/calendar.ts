import type { BusyInterval } from '@/utils/planner/schedule'

/**
 * Google Calendar API v3 access for the Weekly Planner's Calendar
 * integration. Server-only: every call takes an already-valid access token.
 */

const CALENDAR_ID = 'primary'
const EVENTS_URL = `https://www.googleapis.com/calendar/v3/calendars/${CALENDAR_ID}/events`

export type GoogleCalendarEventTime = {
    /** Present (date-only) for all-day events. */
    date?: string
    /** Present (RFC3339) for timed events. */
    dateTime?: string
    timeZone?: string
}

export type GoogleCalendarEvent = {
    id: string
    status?: string
    start: GoogleCalendarEventTime
    end: GoogleCalendarEventTime
}

/**
 * Maps raw Google Calendar events to busy intervals for conflict checking.
 * Excludes all-day events, multi-day timed events, and cancelled events —
 * none of these should block a planner slot.
 */
export function toBusyIntervals(events: GoogleCalendarEvent[]): BusyInterval[] {
    return events
        .filter(event => event.status !== 'cancelled')
        .filter(event => Boolean(event.start.dateTime) && Boolean(event.end.dateTime))
        .filter(event => event.start.dateTime!.slice(0, 10) === event.end.dateTime!.slice(0, 10))
        .map(event => ({ start: event.start.dateTime!, end: event.end.dateTime! }))
}

/** Fetches events in the given range and maps them to busy intervals. */
export async function fetchBusyIntervals(
    accessToken: string,
    timeMinISO: string,
    timeMaxISO: string,
): Promise<BusyInterval[]> {
    const params = new URLSearchParams({
        timeMin: timeMinISO,
        timeMax: timeMaxISO,
        singleEvents: 'true',
        orderBy: 'startTime',
    })

    const response = await fetch(`${EVENTS_URL}?${params.toString()}`, {
        headers: { Authorization: `Bearer ${accessToken}` },
    })

    if (!response.ok) {
        const body = await response.json().catch(() => null)
        const detail = body?.error?.message ?? body?.error ?? `status ${response.status}`
        throw new Error(`Failed to fetch Google Calendar events: ${detail}`)
    }

    const data = await response.json()
    return toBusyIntervals(data.items ?? [])
}

/** Creates a new event on the user's primary Google Calendar. */
export async function insertCalendarEvent(
    accessToken: string,
    event: { summary: string; startISO: string; endISO: string; timeZone: string },
): Promise<{ id: string } | { error: string }> {
    const response = await fetch(EVENTS_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify({
            summary: event.summary,
            start: { dateTime: event.startISO, timeZone: event.timeZone },
            end: { dateTime: event.endISO, timeZone: event.timeZone },
        }),
    })

    const data = await response.json()

    if (!response.ok) {
        return { error: data.error?.message ?? 'Failed to add event to Google Calendar.' }
    }

    return { id: data.id }
}
