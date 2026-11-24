import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { toBusyIntervals, fetchBusyIntervals, insertCalendarEvent, updateCalendarEvent, deleteCalendarEvent, listPlanEvents, planOwnerTag } from '@/utils/google/calendar'
import type { GoogleCalendarEvent } from '@/utils/google/calendar'

// Contract under test (not yet implemented):
// - `toBusyIntervals(events)` is a pure mapper: raw Google Calendar API v3
//   events -> `BusyInterval[]` (from `@/utils/planner/schedule`), excluding
//   all-day events (`start.date` / `end.date`, no `dateTime`), multi-day
//   timed events (start and end fall on different calendar days), and
//   cancelled events (`status === 'cancelled'`).
// - `fetchBusyIntervals(accessToken, timeMinISO, timeMaxISO)` calls Google's
//   `events.list` via `fetch` with the access token as a Bearer header and
//   returns `toBusyIntervals(response.items)`.
// - `insertCalendarEvent(accessToken, event)` POSTs to `events.insert` and
//   returns `{ id }` on success or `{ error }` on a non-2xx response.

function timedEvent(id: string, startISO: string, endISO: string, status = 'confirmed'): GoogleCalendarEvent {
    return {
        id,
        status,
        start: { dateTime: startISO, timeZone: 'Europe/Berlin' },
        end: { dateTime: endISO, timeZone: 'Europe/Berlin' },
    }
}

function allDayEvent(id: string, startDate: string, endDate: string): GoogleCalendarEvent {
    return { id, status: 'confirmed', start: { date: startDate }, end: { date: endDate } }
}

describe('toBusyIntervals', () => {
    it('maps a single-day timed event to a busy interval', () => {
        const events = [timedEvent('1', '2026-07-13T09:00:00+02:00', '2026-07-13T10:00:00+02:00')]
        expect(toBusyIntervals(events)).toEqual([
            { start: '2026-07-13T09:00:00+02:00', end: '2026-07-13T10:00:00+02:00', eventId: '1' },
        ])
    })

    it('excludes an all-day event', () => {
        const events = [allDayEvent('1', '2026-07-13', '2026-07-14')]
        expect(toBusyIntervals(events)).toEqual([])
    })

    it('excludes a multi-day timed event', () => {
        const events = [timedEvent('1', '2026-07-13T20:00:00+02:00', '2026-07-15T08:00:00+02:00')]
        expect(toBusyIntervals(events)).toEqual([])
    })

    it('excludes a cancelled event', () => {
        const events = [timedEvent('1', '2026-07-13T09:00:00+02:00', '2026-07-13T10:00:00+02:00', 'cancelled')]
        expect(toBusyIntervals(events)).toEqual([])
    })

    it('maps multiple valid events and preserves order', () => {
        const events = [
            timedEvent('1', '2026-07-13T09:00:00+02:00', '2026-07-13T10:00:00+02:00'),
            timedEvent('2', '2026-07-14T18:00:00+02:00', '2026-07-14T19:00:00+02:00'),
        ]
        expect(toBusyIntervals(events)).toEqual([
            { start: '2026-07-13T09:00:00+02:00', end: '2026-07-13T10:00:00+02:00', eventId: '1' },
            { start: '2026-07-14T18:00:00+02:00', end: '2026-07-14T19:00:00+02:00', eventId: '2' },
        ])
    })

    it('returns an empty array for no events', () => {
        expect(toBusyIntervals([])).toEqual([])
    })
})

describe('fetchBusyIntervals', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('sends the access token as a Bearer header and maps the response', async () => {
        const items = [timedEvent('1', '2026-07-13T09:00:00+02:00', '2026-07-13T10:00:00+02:00')]
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: true,
            json: async () => ({ items }),
        })

        const result = await fetchBusyIntervals('token-123', '2026-07-13T00:00:00Z', '2026-07-20T00:00:00Z')

        expect(fetch).toHaveBeenCalledTimes(1)
        const [url, init] = (fetch as ReturnType<typeof vi.fn>).mock.calls[0]
        expect(String(url)).toContain('timeMin=')
        expect(String(url)).toContain('timeMax=')
        expect(init.headers.Authorization).toBe('Bearer token-123')
        expect(result).toEqual([
            { start: '2026-07-13T09:00:00+02:00', end: '2026-07-13T10:00:00+02:00', eventId: '1' },
        ])
    })

    it('throws or rejects when Google returns a non-ok response', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: false,
            status: 401,
            json: async () => ({ error: 'invalid_token' }),
        })

        await expect(
            fetchBusyIntervals('bad-token', '2026-07-13T00:00:00Z', '2026-07-20T00:00:00Z'),
        ).rejects.toBeTruthy()
    })
})

describe('insertCalendarEvent', () => {
    beforeEach(() => {
        vi.stubGlobal('fetch', vi.fn())
    })

    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it("chooses the event's id, tags it with the account and that id, and answers Google's id (T4, S2)", async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockImplementation(async (_url: string, init: { body: string }) => ({
            ok: true, json: async () => ({ id: JSON.parse(init.body).id }),
        }))
        const result = await insertCalendarEvent('token-123', {
            summary: 'Run', startISO: '2026-07-13T09:00:00+02:00', endISO: '2026-07-13T10:00:00+02:00', timeZone: 'Europe/Berlin',
        }, 'owner-tag')
        const body = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
        expect(body.id).toMatch(/^[0-9a-f]{32}$/)
        expect(body.extendedProperties).toEqual({ private: { sportTrackerOwner: 'owner-tag', sportTrackerEvent: body.id } })
        expect(result).toEqual({ id: body.id })
    })

    it('chooses a fresh id for every event (S2)', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, json: async () => ({ id: 'evt-1' }) })
        const event = { summary: 'Run', startISO: '2026-07-13T09:00:00+02:00', endISO: '2026-07-13T10:00:00+02:00', timeZone: 'Europe/Berlin' }
        await insertCalendarEvent('t', event, 'owner-tag')
        await insertCalendarEvent('t', event, 'owner-tag')
        expect(JSON.parse(mock.mock.calls[0][1].body).id).not.toBe(JSON.parse(mock.mock.calls[1][1].body).id)
    })

    it('returns the created event id on success', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: true,
            json: async () => ({ id: 'evt-1' }),
        })

        const result = await insertCalendarEvent('token-123', {
            summary: 'Run',
            startISO: '2026-07-13T09:00:00+02:00',
            endISO: '2026-07-13T10:00:00+02:00',
            timeZone: 'Europe/Berlin',
        }, 'owner-tag')

        expect(result).toEqual({ id: 'evt-1' })
    })

    it('returns a structured error when Google rejects the insert', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({
            ok: false,
            status: 403,
            json: async () => ({ error: { message: 'insufficient permissions' } }),
        })

        const result = await insertCalendarEvent('token-123', {
            summary: 'Run',
            startISO: '2026-07-13T09:00:00+02:00',
            endISO: '2026-07-13T10:00:00+02:00',
            timeZone: 'Europe/Berlin',
        }, 'owner-tag')

        expect('error' in result).toBe(true)
    })
})

describe('insertCalendarEvent with a description', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    it('sends the description when one is given, and omits it otherwise', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, json: async () => ({ id: 'evt-1' }) })
        const base = { summary: 'Run', startISO: '2026-10-07T04:00:00.000Z', endISO: '2026-10-07T04:45:00.000Z', timeZone: 'Europe/Helsinki' }

        await insertCalendarEvent('t', { ...base, description: 'Zone 2.' }, 'owner-tag')
        await insertCalendarEvent('t', base, 'owner-tag')

        expect(JSON.parse(mock.mock.calls[0][1].body).description).toBe('Zone 2.')
        expect(JSON.parse(mock.mock.calls[1][1].body)).not.toHaveProperty('description')
    })
})

describe('updateCalendarEvent', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    const event = { summary: 'Intervals', description: '6×3 min', startISO: '2026-10-08T15:00:00.000Z', endISO: '2026-10-08T16:00:00.000Z', timeZone: 'Europe/Helsinki' }

    it('PATCHes the event by id', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 'evt/1' }) })

        expect(await updateCalendarEvent('token-123', 'evt/1', event)).toEqual({ ok: true })
        const [url, init] = mock.mock.calls[0]
        expect(url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/evt%2F1')
        expect(init.method).toBe('PATCH')
        expect(init.headers.Authorization).toBe('Bearer token-123')
        expect(JSON.parse(init.body)).toMatchObject({ summary: 'Intervals', description: '6×3 min', start: { dateTime: event.startISO } })
    })

    it('clears the description when the row no longer has notes', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
        await updateCalendarEvent('t', 'e', { ...event, description: undefined })
        expect(JSON.parse(mock.mock.calls[0][1].body).description).toBe('')
    })

    it('sends neither an id nor the tags, so a PATCH keeps what the insert set (S12)', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
        await updateCalendarEvent('t', 'e', event)
        const body = JSON.parse(mock.mock.calls[0][1].body)
        expect(body).not.toHaveProperty('id')
        expect(body).not.toHaveProperty('extendedProperties')
    })

    it('reports the status of a failure', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 404, json: async () => ({ error: { message: 'Not Found' } }) })
        expect(await updateCalendarEvent('t', 'gone', event)).toEqual({ ok: false, status: 404, error: 'Not Found' })
    })
})

describe('deleteCalendarEvent', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    it('DELETEs the event by id', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 204, json: async () => { throw new Error('no body') } })
        expect(await deleteCalendarEvent('t', 'evt-1')).toEqual({ ok: true })
        expect(mock.mock.calls[0][1].method).toBe('DELETE')
    })

    it.each([404, 410])('treats %i as already gone', async status => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status, json: async () => ({}) })
        expect(await deleteCalendarEvent('t', 'evt-1')).toEqual({ ok: true })
    })

    it('reports any other failure', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: { message: 'Backend Error' } }) })
        expect(await deleteCalendarEvent('t', 'evt-1')).toEqual({ ok: false, status: 500, error: 'Backend Error' })
    })
})

describe('listPlanEvents (T4)', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    it("asks for this account's events only, keeps those whose tag names their own id, and follows every page (S2)", async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        const tagged = (own: string) => ({ extendedProperties: { private: { sportTrackerOwner: 'owner-tag', sportTrackerEvent: own } } })
        mock
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: 'a', created: '2026-07-01T08:00:00.000Z', ...tagged('a') }], nextPageToken: 'p2' }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [
                { id: 'b', created: '2026-07-02T08:00:00.000Z', ...tagged('b') },
                { id: 'c', created: '2026-07-02T09:00:00.000Z', status: 'cancelled', ...tagged('c') },
                // A copy of b, made with "Duplicate": its tag still names b.
                { id: 'copy', created: '2026-07-02T10:00:00.000Z', ...tagged('b') },
                { id: 'bare', created: '2026-07-02T11:00:00.000Z' },
            ] }) })

        expect(await listPlanEvents('token-123', 'owner-tag', '2026-07-13T00:00:00.000Z')).toEqual({
            ok: true,
            events: [{ id: 'a', created: '2026-07-01T08:00:00.000Z' }, { id: 'b', created: '2026-07-02T08:00:00.000Z' }],
        })
        const first = new URL(String(mock.mock.calls[0][0]))
        expect(first.searchParams.get('privateExtendedProperty')).toBe('sportTrackerOwner=owner-tag')
        expect(first.searchParams.get('timeMin')).toBe('2026-07-13T00:00:00.000Z')
        expect(new URL(String(mock.mock.calls[1][0])).searchParams.get('pageToken')).toBe('p2')
        expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer token-123')
    })

    it('reports the status of a failure', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 503, json: async () => ({}) })
        expect(await listPlanEvents('t', 'owner-tag', '2026-07-13T00:00:00.000Z')).toEqual({ ok: false, status: 503 })
    })
})

describe('planOwnerTag (S2)', () => {
    it('is 32 hex characters, the same for one account, different for another, and not the id itself', () => {
        const id = '7f1c2e9a-0b3d-4c5e-8f6a-1b2c3d4e5f60'
        expect(planOwnerTag(id)).toMatch(/^[0-9a-f]{32}$/)
        expect(planOwnerTag(id)).toBe(planOwnerTag(id))
        expect(planOwnerTag('another-account')).not.toBe(planOwnerTag(id))
        expect(planOwnerTag(id)).not.toBe(id.replace(/-/g, ''))
    })
})
