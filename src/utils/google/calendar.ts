import { createHash, randomUUID } from 'node:crypto'
import type { BusyInterval } from '@/utils/planner/schedule'

/**
 * Google Calendar API v3 access for the Weekly Planner's Calendar
 * integration. Server-only: every call takes an already-valid access token.
 */

const CALENDAR_ID = 'primary'
const EVENTS_URL = `https://www.googleapis.com/calendar/v3/calendars/${CALENDAR_ID}/events`

/**
 * The private properties every event the planner inserts carries (running plan Wave 7 T4, Wave 8 S2), so an
 * event that has lost its row can be found again, by its own account only:
 * - owner: planOwnerTag(userId), so two app accounts sharing one Google calendar never sweep each other's events;
 * - event: the event's own id, which the planner chooses. A copy of the event (Google Calendar's "Duplicate")
 *   gets a new id from Google, so the id its copied tag names is not its own, and it is never swept.
 * Private properties are private to this calendar's copy of the event, and any client that can read the calendar
 * sees them, so the owner tag is a digest, never the account id.
 */
export const PLAN_EVENT_KEYS = { owner: 'sportTrackerOwner', event: 'sportTrackerEvent' } as const

/** S2: the account's tag, 32 hex characters of a SHA-256 of its id. */
export function planOwnerTag(userId: string): string {
    return createHash('sha256').update(`sport-tracker:${userId}`).digest('hex').slice(0, 32)
}

/**
 * S2: a fresh event id. Google accepts 5-1024 characters of base32hex (a-v, 0-9) as a client-chosen id;
 * lowercase hex is a subset, and a random UUID makes a clash practically impossible (one answers 409).
 */
export function newPlanEventId(): string {
    return randomUUID().replace(/-/g, '')
}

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

/** What an insert adds: the id the planner chose, and the tags (S2). */
type InsertTags = { id: string; owner: string }

function eventBody(event: CalendarEventInput, insert: InsertTags | null): Record<string, unknown> {
    return {
        ...(insert ? { id: insert.id } : {}),
        summary: event.summary,
        // The notes: omitted on insert when absent, cleared on update.
        ...(event.description ? { description: event.description } : insert ? {} : { description: '' }),
        start: { dateTime: event.startISO, timeZone: event.timeZone },
        end: { dateTime: event.endISO, timeZone: event.timeZone },
        // A PATCH leaves the fields it does not name alone, so an update keeps these (S12).
        ...(insert ? { extendedProperties: { private: { [PLAN_EVENT_KEYS.owner]: insert.owner, [PLAN_EVENT_KEYS.event]: insert.id } } } : {}),
    }
}

function eventUrl(eventId: string): string {
    return `${EVENTS_URL}/${encodeURIComponent(eventId)}`
}

async function failure(response: Response): Promise<CalendarWriteResult> {
    const data = await response.json().catch(() => null)
    return { ok: false, status: response.status, error: data?.error?.message ?? `status ${response.status}` }
}

/** Creates a new event on the user's primary Google Calendar, with an id the planner chose and its tags (S2). */
export async function insertCalendarEvent(
    accessToken: string,
    event: CalendarEventInput,
    ownerTag: string,
): Promise<{ id: string } | { error: string }> {
    const response = await fetch(EVENTS_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody(event, { id: newPlanEventId(), owner: ownerTag })),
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
        body: JSON.stringify(eventBody(event, null)),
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
 * Every live event from `timeMinISO` on that the planner inserted for the account `ownerTag` names, every page of them
 * (Wave 7 T4, Wave 8 S2). An event whose event tag does not name its own id is a copy, and is left out. A failure
 * answers its status.
 */
export async function listPlanEvents(
    accessToken: string,
    ownerTag: string,
    timeMinISO: string,
): Promise<{ ok: true; events: PlanEvent[] } | { ok: false; status: number }> {
    const events: PlanEvent[] = []
    let pageToken: string | undefined
    do {
        const params = new URLSearchParams({
            timeMin: timeMinISO,
            privateExtendedProperty: `${PLAN_EVENT_KEYS.owner}=${ownerTag}`,
            singleEvents: 'true',
            maxResults: '250',
        })
        if (pageToken) params.set('pageToken', pageToken)
        const response = await fetch(`${EVENTS_URL}?${params.toString()}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (!response.ok) return { ok: false, status: response.status }
        const data = (await response.json()) as {
            items?: { id: string; created?: string; status?: string; extendedProperties?: { private?: Record<string, string> } }[]
            nextPageToken?: string
        }
        for (const item of data.items ?? []) {
            if (item.status === 'cancelled' || !item.created) continue
            if (item.extendedProperties?.private?.[PLAN_EVENT_KEYS.event] !== item.id) continue
            events.push({ id: item.id, created: item.created })
        }
        pageToken = data.nextPageToken
    } while (pageToken)
    return { ok: true, events }
}
