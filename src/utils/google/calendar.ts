import type { BusyInterval } from '@/utils/planner/schedule'

/**
 * Google Calendar API v3 access for the Weekly Planner's Calendar
 * integration. Server-only: every call takes an already-valid access token.
 */

const CALENDAR_ID = 'primary'
const EVENTS_URL = `https://www.googleapis.com/calendar/v3/calendars/${CALENDAR_ID}/events`

/**
 * The private property every event the planner inserts carries (running plan Wave 7 T4), so an event that
 * has lost its row can be found again. Google's private extended properties are private to this calendar's
 * copy of the event, and any client that can read the calendar sees them. The value is a constant, so it
 * exposes nothing.
 */
export const PLAN_EVENT_TAG = { key: 'sportTracker', value: 'planned-session' } as const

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
        .map(event => ({ start: event.start.dateTime!, end: event.end.dateTime!, eventId: event.id }))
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

export type CalendarEventInput = {
    summary: string
    /** The workout notes. Omitted on insert when absent; cleared on update. */
    description?: string
    startISO: string
    endISO: string
    timeZone: string
}

export type CalendarWriteResult = { ok: true } | { ok: false; status: number; error: string }

function eventBody(event: CalendarEventInput, mode: 'insert' | 'update'): Record<string, unknown> {
    return {
        summary: event.summary,
        ...(event.description ? { description: event.description } : mode === 'update' ? { description: '' } : {}),
        start: { dateTime: event.startISO, timeZone: event.timeZone },
        end: { dateTime: event.endISO, timeZone: event.timeZone },
        ...(mode === 'insert' ? { extendedProperties: { private: { [PLAN_EVENT_TAG.key]: PLAN_EVENT_TAG.value } } } : {}),
    }
}

function eventUrl(eventId: string): string {
    return `${EVENTS_URL}/${encodeURIComponent(eventId)}`
}

async function failure(response: Response): Promise<CalendarWriteResult> {
    const data = await response.json().catch(() => null)
    return { ok: false, status: response.status, error: data?.error?.message ?? `status ${response.status}` }
}

/** Creates a new event on the user's primary Google Calendar. */
export async function insertCalendarEvent(
    accessToken: string,
    event: CalendarEventInput,
): Promise<{ id: string } | { error: string }> {
    const response = await fetch(EVENTS_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody(event, 'insert')),
    })

    const data = await response.json()

    if (!response.ok) {
        return { error: data.error?.message ?? 'Failed to add event to Google Calendar.' }
    }

    return { id: data.id }
}

/** Rewrites an existing event's summary, description and times (PATCH: other fields are left alone). */
export async function updateCalendarEvent(
    accessToken: string,
    eventId: string,
    event: CalendarEventInput,
): Promise<CalendarWriteResult> {
    const response = await fetch(eventUrl(eventId), {
        method: 'PATCH',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody(event, 'update')),
    })
    return response.ok ? { ok: true } : failure(response)
}

/** Deletes an event. 404 and 410 mean it is already gone, which is the outcome asked for. */
export async function deleteCalendarEvent(accessToken: string, eventId: string): Promise<CalendarWriteResult> {
    const response = await fetch(eventUrl(eventId), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (response.ok || response.status === 404 || response.status === 410) return { ok: true }
    return failure(response)
}

export type PlanEvent = { id: string; created: string }

/**
 * Every live event from `timeMinISO` on that carries PLAN_EVENT_TAG (Wave 7 T4), every page of them.
 * A failure answers its status.
 */
export async function listPlanEvents(
    accessToken: string,
    timeMinISO: string,
): Promise<{ ok: true; events: PlanEvent[] } | { ok: false; status: number }> {
    const events: PlanEvent[] = []
    let pageToken: string | undefined
    do {
        const params = new URLSearchParams({
            timeMin: timeMinISO,
            privateExtendedProperty: `${PLAN_EVENT_TAG.key}=${PLAN_EVENT_TAG.value}`,
            singleEvents: 'true',
            maxResults: '250',
        })
        if (pageToken) params.set('pageToken', pageToken)
        const response = await fetch(`${EVENTS_URL}?${params.toString()}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (!response.ok) return { ok: false, status: response.status }
        const data = (await response.json()) as { items?: { id: string; created?: string; status?: string }[]; nextPageToken?: string }
        for (const item of data.items ?? []) {
            if (item.status !== 'cancelled' && item.created) events.push({ id: item.id, created: item.created })
        }
        pageToken = data.nextPageToken
    } while (pageToken)
    return { ok: true, events }
}
