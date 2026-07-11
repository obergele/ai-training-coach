import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { toBusyIntervals, fetchBusyIntervals, insertCalendarEvent } from '@/utils/google/calendar'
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
            { start: '2026-07-13T09:00:00+02:00', end: '2026-07-13T10:00:00+02:00' },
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
            { start: '2026-07-13T09:00:00+02:00', end: '2026-07-13T10:00:00+02:00' },
            { start: '2026-07-14T18:00:00+02:00', end: '2026-07-14T19:00:00+02:00' },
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
            { start: '2026-07-13T09:00:00+02:00', end: '2026-07-13T10:00:00+02:00' },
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
        })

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
        })

        expect('error' in result).toBe(true)
    })
})
