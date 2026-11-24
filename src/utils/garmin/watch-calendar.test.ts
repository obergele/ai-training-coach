import { describe, it, expect, vi } from 'vitest'
import type { GarminClient } from 'garmin-auth/client'
import { driftedRows, readSnapshot, unknownEntries } from './watch-calendar'
import type { CalendarEntry } from './watch-garmin'
import type { HeldRow, WatchRow, WatchWork } from './watch-plan'

const item = (id: number, workoutId: number, date: string, title = 'ST · Easy') => ({ id, itemType: 'workout', workoutId, date, title })
const entry = (id: number, workoutId: number, date: string, title = 'ST · Easy'): CalendarEntry => ({ id, workoutId, date, title })

/** Garmin's calendar, by 0-based month index; a month not listed answers 500. */
function clientWith(months: Record<string, unknown[]>) {
    return {
        connectapi: vi.fn(async (path: string) => {
            const month = /\/month\/(\d+)$/.exec(path)![1]
            if (!months[month]) throw new Error(`connectapi ${path} → 500`)
            return { calendarItems: months[month] }
        }),
    } as unknown as GarminClient & { connectapi: ReturnType<typeof vi.fn> }
}

const ROW: HeldRow = {
    id: 'r', status: 'planned', planned_date: '2026-11-25', running_workout_id: 'w', title: null, notes: null, intensity: null,
    duration_minutes: null, updated_at: '2026-11-20T08:00:00.000Z', google_event_id: null,
    garmin_workout_id: 11, garmin_schedule_id: 1, garmin_synced_at: '2026-11-20T08:00:00.000Z',
}
const NONE: WatchWork = { create: [], recreate: [], remove: [] }
const ON = { today: '2026-11-23', sendToWatch: true }

describe('readSnapshot (S6)', () => {
    it("reads both months a run's days span, and keeps each entry once, inside the days", async () => {
        // 3 December: from 19 November (14 days back) to 9 December (the window's last day).
        const garmin = clientWith({
            '10': [item(1, 11, '2026-11-18'), item(2, 12, '2026-11-19'), item(3, 13, '2026-12-01')],
            '11': [item(3, 13, '2026-12-01'), item(4, 14, '2026-12-09'), item(5, 15, '2026-12-10'), { id: 6, itemType: 'activity', date: '2026-12-02' }],
        })
        expect(await readSnapshot(garmin, '2026-12-03')).toEqual({ entries: [
            entry(2, 12, '2026-11-19'), entry(3, 13, '2026-12-01'), entry(4, 14, '2026-12-09'),
        ] })
        expect(garmin.connectapi.mock.calls.map(call => call[0])).toEqual([
            '/calendar-service/year/2026/month/10', '/calendar-service/year/2026/month/11',
        ])
    })

    it('reads one month when the days fit in it', async () => {
        const garmin = clientWith({ '10': [item(1, 11, '2026-11-24')] })
        expect(await readSnapshot(garmin, '2026-11-23')).toEqual({ entries: [entry(1, 11, '2026-11-24')] })
        expect(garmin.connectapi).toHaveBeenCalledTimes(1)
    })

    it('answers the step and the status when a month cannot be read', async () => {
        expect(await readSnapshot(clientWith({ '10': [] }), '2026-12-03')).toEqual({ error: 'watch calendar: 500' })
    })
})

describe('unknownEntries (S7)', () => {
    const snapshot = { entries: [entry(1, 11, '2026-11-25'), entry(7, 11, '2026-11-24'), entry(2, 12, '2026-11-25')] }

    it("gives a row without an entry id every entry of its workout", () => {
        expect(unknownEntries(snapshot, { ...ROW, garmin_schedule_id: null })).toEqual([1, 7])
    })

    it('gives nothing to a row that knows its entry, or without a snapshot', () => {
        expect(unknownEntries(snapshot, ROW)).toEqual([])
        expect(unknownEntries(null, { ...ROW, garmin_schedule_id: null })).toEqual([])
        expect(unknownEntries({ error: 'watch calendar: 500' }, { ...ROW, garmin_schedule_id: null })).toEqual([])
    })
})

describe('driftedRows (S8)', () => {
    it('queues a synced session after today whose entry has gone, and none whose entry is there', () => {
        const gone: WatchRow = { ...ROW, id: 'gone' }
        const there: WatchRow = { ...ROW, id: 'there', garmin_workout_id: 12, garmin_schedule_id: 2 }
        expect(driftedRows([gone, there], NONE, { entries: [entry(2, 12, '2026-11-25')] }, ON).map(row => row.id)).toEqual(['gone'])
    })

    it("counts an entry as there only for the row's own workout", () => {
        expect(driftedRows([ROW], NONE, { entries: [entry(1, 99, '2026-11-25')] }, ON).map(row => row.id)).toEqual(['r'])
    })

    it('leaves alone today, the past, beyond the window, a queued row, a row without an entry id, a cancelled row, a row that is no run, and a switch that is off', () => {
        const rows: WatchRow[] = [
            { ...ROW, id: 'today', planned_date: '2026-11-23' },
            { ...ROW, id: 'past', planned_date: '2026-11-20' },
            { ...ROW, id: 'beyond', planned_date: '2026-11-30' },
            { ...ROW, id: 'queued' },
            { ...ROW, id: 'no-entry', garmin_schedule_id: null },
            { ...ROW, id: 'cancelled', status: 'cancelled' },
            { ...ROW, id: 'no-run', running_workout_id: null },
            { ...ROW, id: 'not-held', garmin_workout_id: null },
        ]
        const work: WatchWork = { create: [], recreate: [{ ...ROW, id: 'queued' }], remove: [] }
        expect(driftedRows(rows, work, { entries: [] }, ON)).toEqual([])
        expect(driftedRows([ROW], NONE, { entries: [] }, { ...ON, sendToWatch: false })).toEqual([])
    })
})
