import { describe, it, expect } from 'vitest'
import { addDays, format, startOfDay, subDays } from 'date-fns'
import { buildWeeklySchedule, preferredDurationMinutes } from '@/utils/planner/schedule'
import type { EffortRequest, HistorySession, Timeframe } from '@/utils/planner/schedule'

// Fixed, arbitrary anchor so tests are deterministic. History is always built
// relative to weekStart so assertions hold regardless of the host weekday.
const weekStart = startOfDay(new Date(2026, 5, 29)) // 2026-06-29
const fmt = (d: Date) => format(d, 'yyyy-MM-dd')

// Contract under test (not yet implemented):
//
// `preferredDurationMinutes(history, activityTypeId)` returns the activity's
// typical session length derived from history: the average of its historical
// `duration_minutes`, rounded to the nearest 30-minute interval, floored at a
// minimum of 30. Halfway values round up. Entries without a duration are
// ignored. Returns `null` when the activity has no history with a duration, so
// the caller can fall back to a global default.
//
// `buildWeeklySchedule`, when `calendarOptions` is provided, stamps each slot
// with a `durationMinutes` derived per-activity from history (falling back to
// `calendarOptions.sessionDurationMinutes`), and uses that per-exercise length
// when reserving busy time — so two different activities on the same day are
// packed by their own lengths and never overlap.

describe('preferredDurationMinutes', () => {
    const runHistory = (durations: (number | undefined)[]): HistorySession[] =>
        durations.map((duration_minutes, i) => ({
            activity_type_id: 'run',
            date: fmt(subDays(weekStart, 7 * (i + 1))),
            time: '07:00',
            duration_minutes,
            load: 50,
        }))

    it('averages historical durations and rounds to the nearest 30 minutes', () => {
        // avg 55 -> nearest 30 is 60
        expect(preferredDurationMinutes(runHistory([50, 60]), 'run')).toBe(60)
    })

    it('rounds down when the average is closer to the lower interval', () => {
        // avg 40 -> nearest 30 is 30
        expect(preferredDurationMinutes(runHistory([30, 50]), 'run')).toBe(30)
    })

    it('rounds halfway averages up', () => {
        // avg 45 -> equidistant between 30 and 60 -> rounds up to 60
        expect(preferredDurationMinutes(runHistory([30, 60]), 'run')).toBe(60)
    })

    it('floors to a minimum of 30 minutes for very short sessions', () => {
        // avg 10 -> would round to 0, floored to 30
        expect(preferredDurationMinutes(runHistory([10, 10]), 'run')).toBe(30)
    })

    it('produces larger 30-minute multiples for longer sessions', () => {
        // avg 90 -> 90, avg 120 -> 120
        expect(preferredDurationMinutes(runHistory([80, 100]), 'run')).toBe(90)
        expect(preferredDurationMinutes(runHistory([120, 120]), 'run')).toBe(120)
    })

    it('derives duration per activity, ignoring other activities', () => {
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '07:00', duration_minutes: 120, load: 50 },
            { activity_type_id: 'gym', date: fmt(subDays(weekStart, 7)), time: '17:00', duration_minutes: 30, load: 50 },
        ]
        expect(preferredDurationMinutes(history, 'run')).toBe(120)
        expect(preferredDurationMinutes(history, 'gym')).toBe(30)
    })

    it('ignores history entries that have no duration', () => {
        expect(preferredDurationMinutes(runHistory([60, undefined]), 'run')).toBe(60)
    })

    it('returns null when the activity has no history with a duration', () => {
        expect(preferredDurationMinutes([], 'run')).toBeNull()
        const otherOnly: HistorySession[] = [
            { activity_type_id: 'gym', date: fmt(subDays(weekStart, 7)), time: '17:00', duration_minutes: 60, load: 50 },
        ]
        expect(preferredDurationMinutes(otherOnly, 'run')).toBeNull()
    })
})

describe('buildWeeklySchedule per-exercise duration', () => {
    const timeframe: Timeframe = { startTime: '09:00', endTime: '22:00' }

    it('stamps each slot with the activity’s history-derived duration', () => {
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '07:00', duration_minutes: 90, load: 50 },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 14)), time: '07:00', duration_minutes: 90, load: 50 },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, history, weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: [],
        })
        expect(slot.durationMinutes).toBe(90)
    })

    it('falls back to the calendar default duration when the activity has no history', () => {
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 45,
            busyIntervals: [],
        })
        expect(slot.durationMinutes).toBe(45)
    })

    it('packs two different activities on one day using their own durations, without overlap', () => {
        // Book every day except weekStart, and book weekStart from 12:00 on, so
        // the only free window is 09:00-12:00 (3h). Both activities have a
        // 90-minute history, so they must land at 09:00 and 10:30 (not 10:00,
        // which a 60-minute default would allow).
        const otherDays = Array.from({ length: 6 }, (_, i) => ({
            start: `${fmt(addDays(weekStart, i + 1))}T09:00:00`,
            end: `${fmt(addDays(weekStart, i + 1))}T22:00:00`,
        }))
        const busy = [
            ...otherDays,
            { start: `${fmt(weekStart)}T12:00:00`, end: `${fmt(weekStart)}T22:00:00` },
        ]
        const history: HistorySession[] = [
            { activity_type_id: 'a', date: fmt(subDays(weekStart, 7)), time: null, duration_minutes: 90, load: 15 },
            { activity_type_id: 'b', date: fmt(subDays(weekStart, 7)), time: null, duration_minutes: 90, load: 15 },
        ]
        const requests: EffortRequest[] = [
            { activityTypeId: 'a', count: 1 },
            { activityTypeId: 'b', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, history, weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: busy,
        })
        expect(slots.every(s => !s.unplaceable)).toBe(true)
        expect(slots.every(s => s.date === fmt(weekStart))).toBe(true)
        expect(slots.map(s => s.time).sort()).toEqual(['09:00', '10:30'])
        expect(slots.every(s => s.durationMinutes === 90)).toBe(true)
    })
})
