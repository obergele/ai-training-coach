import { describe, it, expect } from 'vitest'
import { addDays, format, getDay, isWithinInterval, parseISO, startOfDay, subDays } from 'date-fns'
import { buildWeeklySchedule, findFreeStart } from '@/utils/planner/schedule'
import type { BusyInterval, EffortRequest, HistorySession, Timeframe } from '@/utils/planner/schedule'

// Fixed, arbitrary anchor so tests are deterministic. We never hardcode the
// calendar weekday — history is built relative to weekStart so the assertions
// hold regardless of which day of the week the anchor lands on.
const weekStart = startOfDay(new Date(2026, 5, 29)) // 2026-06-29
const fmt = (d: Date) => format(d, 'yyyy-MM-dd')

const inWindow = (date: string) =>
    isWithinInterval(startOfDay(new Date(date)), {
        start: weekStart,
        end: addDays(weekStart, 6),
    })

describe('buildWeeklySchedule', () => {
    it('returns no slots for an empty request list', () => {
        expect(buildWeeklySchedule([], [], weekStart)).toEqual([])
    })

    it('returns exactly the total number of requested sessions', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 2 },
            { activityTypeId: 'tennis', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, [], weekStart)
        expect(slots).toHaveLength(3)
        expect(slots.filter(s => s.activityTypeId === 'run')).toHaveLength(2)
        expect(slots.filter(s => s.activityTypeId === 'tennis')).toHaveLength(1)
    })

    it('places every slot within the next 7 days (today .. today+6)', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 7 }]
        const slots = buildWeeklySchedule(requests, [], weekStart)
        expect(slots).toHaveLength(7)
        for (const slot of slots) {
            expect(inWindow(slot.date)).toBe(true)
        }
    })

    it('with no history, spreads a single activity across distinct days', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 3 }]
        const slots = buildWeeklySchedule(requests, [], weekStart)
        const days = new Set(slots.map(s => s.date))
        expect(days.size).toBe(3)
    })

    it('spreads different activities across empty days before doubling up (no history)', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 2 },
            { activityTypeId: 'tennis', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, [], weekStart)
        // Three sessions, seven empty days: every session should be on its own day.
        expect(new Set(slots.map(s => s.date)).size).toBe(3)
    })

    it('prefers an empty day over another activity\'s preferred weekday', () => {
        // Both activities were historically performed on the same weekday as
        // weekStart. The first takes that day; the second must move to an empty
        // day rather than stack onto the shared favorite.
        const sameWeekday = getDay(weekStart)
        const history: HistorySession[] = ['run', 'gym'].flatMap(id => [
            { activity_type_id: id, date: fmt(subDays(weekStart, 7)), time: '07:00' },
            { activity_type_id: id, date: fmt(subDays(weekStart, 14)), time: '07:00' },
        ])
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 1 },
            { activityTypeId: 'gym', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, history, weekStart)
        expect(new Set(slots.map(s => s.date)).size).toBe(2)
        // One of them still lands on the shared preferred weekday.
        expect(slots.some(s => getDay(parseISO(s.date)) === sameWeekday)).toBe(true)
    })

    it('never schedules the same activity twice on the same day', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 7 }]
        const slots = buildWeeklySchedule(requests, [], weekStart)
        const days = slots.map(s => s.date)
        expect(new Set(days).size).toBe(days.length)
    })

    it('biases an activity toward the weekday it was historically performed on', () => {
        // Three past "run" sessions, all on the same weekday as weekStart.
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '07:00' },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 14)), time: '07:00' },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 21)), time: '07:00' },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, history, weekStart)
        expect(getDay(new Date(slot.date))).toBe(getDay(weekStart))
    })

    it('suggests the most common historical time for an activity', () => {
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '07:00' },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 14)), time: '07:00' },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 21)), time: '18:30' },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, history, weekStart)
        expect(slot.time).toBe('07:00')
    })

    it('leaves the suggested time null when the activity has no history', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, [], weekStart)
        expect(slot.time).toBeNull()
    })

    it('is deterministic for identical inputs', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 2 },
            { activityTypeId: 'gym', count: 2 },
        ]
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '07:00' },
            { activity_type_id: 'gym', date: fmt(subDays(weekStart, 5)), time: '17:00' },
        ]
        const first = buildWeeklySchedule(requests, history, weekStart)
        const second = buildWeeklySchedule(requests, history, weekStart)
        expect(first).toEqual(second)
    })

    it('interprets date-only history strings as local days (timezone-stable weekday bias)', () => {
        // Literal yyyy-MM-dd strings: 2026-06-22 and 2026-06-29 are both Mondays.
        // The window is anchored with parseISO so weekday handling matches the
        // scheduler's internal (local) date math regardless of the host timezone.
        const anchor = parseISO('2026-06-29')
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: '2026-06-22', time: '07:00' },
            { activity_type_id: 'run', date: '2026-06-15', time: '07:00' },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, history, anchor)
        expect(getDay(parseISO(slot.date))).toBe(getDay(anchor))
    })

    it('ignores unrelated history when biasing (other activities do not leak)', () => {
        // Only "tennis" history exists; "run" has none, so run falls back to a
        // distinct-day spread and is unaffected by tennis preferences.
        const history: HistorySession[] = [
            { activity_type_id: 'tennis', date: fmt(subDays(weekStart, 7)), time: '19:00' },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 2 }]
        const slots = buildWeeklySchedule(requests, history, weekStart)
        expect(slots).toHaveLength(2)
        expect(slots.every(s => s.time === null)).toBe(true)
        expect(new Set(slots.map(s => s.date)).size).toBe(2)
    })
})

// --- Google Calendar conflict-aware scheduling ------------------------------
//
// Contract under test (not yet implemented):
// - `findFreeStart(date, timeframe, durationMinutes, busy)` returns the
//   earliest 'HH:mm' start (checked in 15-minute increments) within
//   `timeframe` on `date` whose [start, start+duration) does not overlap any
//   interval in `busy`, or `null` when no such slot exists.
// - `buildWeeklySchedule` gains an optional 4th `calendarOptions` argument:
//   `{ timeframe, sessionDurationMinutes, busyIntervals }`. When provided,
//   every returned slot gets a concrete `time` chosen via `findFreeStart`
//   instead of the history-derived `preferredTime`, honoring the same
//   distinct-day-per-activity rule as before. If the top-ranked day has no
//   free slot, the scheduler tries the next-ranked day instead of giving up.
//   A slot is only `unplaceable: true` (with `time: null`) when no day in the
//   7-day window has a free slot for that effort. Slots placed earlier in the
//   same `buildWeeklySchedule` call count as busy for slots placed after them,
//   so two different activities on the same calendar-aware run never overlap
//   each other either.

describe('findFreeStart', () => {
    const day = startOfDay(new Date(2026, 5, 29)) // Monday, arbitrary
    const timeframe: Timeframe = { startTime: '09:00', endTime: '22:00' }

    it('returns the timeframe start when there are no busy intervals', () => {
        expect(findFreeStart(day, timeframe, 60, [])).toBe('09:00')
    })

    it('skips a busy interval that covers the timeframe start', () => {
        const busy: BusyInterval[] = [
            { start: '2026-06-29T09:00:00', end: '2026-06-29T10:00:00' },
        ]
        expect(findFreeStart(day, timeframe, 60, busy)).toBe('10:00')
    })

    it('fits a session into a gap between two busy intervals', () => {
        const busy: BusyInterval[] = [
            { start: '2026-06-29T09:00:00', end: '2026-06-29T10:00:00' },
            { start: '2026-06-29T11:00:00', end: '2026-06-29T22:00:00' },
        ]
        expect(findFreeStart(day, timeframe, 60, busy)).toBe('10:00')
    })

    it('returns null when no gap in the timeframe fits the requested duration', () => {
        const busy: BusyInterval[] = [
            { start: '2026-06-29T09:00:00', end: '2026-06-29T21:30:00' },
        ]
        // Only 30 minutes remain before the 22:00 timeframe end.
        expect(findFreeStart(day, timeframe, 60, busy)).toBeNull()
    })

    it('ignores busy intervals on other days', () => {
        const busy: BusyInterval[] = [
            { start: '2026-06-30T09:00:00', end: '2026-06-30T22:00:00' },
        ]
        expect(findFreeStart(day, timeframe, 60, busy)).toBe('09:00')
    })

    it('does not return a start time whose session would run past the timeframe end', () => {
        const tightTimeframe: Timeframe = { startTime: '21:30', endTime: '22:00' }
        expect(findFreeStart(day, tightTimeframe, 60, [])).toBeNull()
    })
})

describe('buildWeeklySchedule with calendar constraints', () => {
    const timeframe: Timeframe = { startTime: '09:00', endTime: '22:00' }

    it('assigns every slot a concrete time within the timeframe when calendarOptions is provided', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 3 }]
        const slots = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: [],
        })
        expect(slots).toHaveLength(3)
        for (const slot of slots) {
            expect(slot.time).not.toBeNull()
            expect(slot.time! >= '09:00' && slot.time! <= '21:00').toBe(true)
        }
    })

    it('never places a slot overlapping a provided busy interval', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const busy: BusyInterval[] = [
            { start: `${fmt(weekStart)}T09:00:00`, end: `${fmt(weekStart)}T21:00:00` },
        ]
        const [slot] = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: busy,
        })
        expect(slot.date).toBe(fmt(weekStart))
        expect(slot.time).toBe('21:00')
    })

    it('falls back to the next-ranked day when the preferred day has no free slot', () => {
        // History biases "run" toward weekStart's weekday, but that day is
        // fully booked for the whole timeframe.
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '09:00' },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 14)), time: '09:00' },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const busy: BusyInterval[] = [
            { start: `${fmt(weekStart)}T09:00:00`, end: `${fmt(weekStart)}T22:00:00` },
        ]
        const [slot] = buildWeeklySchedule(requests, history, weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: busy,
        })
        expect(slot.date).not.toBe(fmt(weekStart))
        expect(slot.time).not.toBeNull()
    })

    it('marks a slot unplaceable when every day in the window is fully booked', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const busy: BusyInterval[] = Array.from({ length: 7 }, (_, offset) => ({
            start: `${fmt(addDays(weekStart, offset))}T09:00:00`,
            end: `${fmt(addDays(weekStart, offset))}T22:00:00`,
        }))
        const [slot] = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: busy,
        })
        expect(slot.unplaceable).toBe(true)
        expect(slot.time).toBeNull()
    })

    it('does not double-book two different activities into overlapping times on the same day', () => {
        // Force both efforts onto the same single day by fully booking every
        // other day, leaving exactly a 2-hour window (09:00-11:00) — just
        // enough for two back-to-back 60-minute sessions, none other.
        const otherDays = Array.from({ length: 6 }, (_, i) => ({
            start: `${fmt(addDays(weekStart, i + 1))}T09:00:00`,
            end: `${fmt(addDays(weekStart, i + 1))}T22:00:00`,
        }))
        const busy: BusyInterval[] = [
            ...otherDays,
            { start: `${fmt(weekStart)}T11:00:00`, end: `${fmt(weekStart)}T22:00:00` },
        ]
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 1 },
            { activityTypeId: 'gym', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: busy,
        })
        expect(slots.every(s => !s.unplaceable)).toBe(true)
        expect(slots.every(s => s.date === fmt(weekStart))).toBe(true)
        const times = slots.map(s => s.time).sort()
        expect(times).toEqual(['09:00', '10:00'])
    })

    it('spreads different activities onto empty days when the calendar leaves them free', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 1 },
            { activityTypeId: 'gym', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: [],
        })
        expect(slots).toHaveLength(2)
        expect(slots.every(s => !s.unplaceable)).toBe(true)
        // Two free activities, seven empty days: they must not share a day.
        expect(new Set(slots.map(s => s.date)).size).toBe(2)
    })

    it('remains backward compatible: omitting calendarOptions keeps history-based/null time behavior', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, [], weekStart)
        expect(slot.time).toBeNull()
        expect(slot.unplaceable).toBeUndefined()
    })
})
