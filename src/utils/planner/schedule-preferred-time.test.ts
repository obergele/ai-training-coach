import { describe, it, expect } from 'vitest'
import { format, startOfDay, subDays } from 'date-fns'
import { buildWeeklySchedule, findFreeStart } from '@/utils/planner/schedule'
import type { BusyInterval, EffortRequest, HistorySession, Timeframe } from '@/utils/planner/schedule'

const weekStart = startOfDay(new Date(2026, 5, 29)) // 2026-06-29
const fmt = (d: Date) => format(d, 'yyyy-MM-dd')

// Contract under test (not yet implemented):
//
// `findFreeStart` gains an optional 5th `preferredTime` argument ('HH:mm').
// - Without it: behavior is unchanged — the earliest free start (regression).
// - With it, and the preferred start is free: returns exactly that time.
// - With it, and the preferred start is blocked: returns the *nearest* free
//   start to the preference within the timeframe (searching outward), rather
//   than the earliest free start.
// - A preferred time before the timeframe start collapses to the earliest
//   in-timeframe free slot.
//
// `buildWeeklySchedule` in calendar mode places each activity at its most
// common historical start time when that time is free on the chosen day, and
// only slides to the nearest free time when the preferred one collides. The
// day is still chosen by historical weekday bias; a slot only changes day when
// its chosen day is fully booked.

describe('findFreeStart with a preferred time', () => {
    const day = startOfDay(new Date(2026, 5, 29))
    const timeframe: Timeframe = { startTime: '09:00', endTime: '22:00' }

    it('returns the preferred time when it is free (not merely the earliest slot)', () => {
        expect(findFreeStart(day, timeframe, 60, [], '18:00')).toBe('18:00')
    })

    it('returns the nearest free slot to the preferred time when it is blocked', () => {
        // Busy 17:30-19:00 straddles the 18:00 preference. The nearest free
        // starts are 16:30 (90 min before) and 19:00 (60 min after) -> 19:00.
        const busy: BusyInterval[] = [
            { start: '2026-06-29T17:30:00', end: '2026-06-29T19:00:00' },
        ]
        expect(findFreeStart(day, timeframe, 60, busy, '18:00')).toBe('19:00')
    })

    it('still returns the earliest free slot when no preferred time is given', () => {
        const busy: BusyInterval[] = [
            { start: '2026-06-29T09:00:00', end: '2026-06-29T10:00:00' },
        ]
        expect(findFreeStart(day, timeframe, 60, busy)).toBe('10:00')
    })

    it('collapses a preferred time earlier than the timeframe to the earliest free slot', () => {
        expect(findFreeStart(day, timeframe, 60, [], '06:00')).toBe('09:00')
    })
})

describe('buildWeeklySchedule preferred-time placement', () => {
    const timeframe: Timeframe = { startTime: '09:00', endTime: '22:00' }

    it('places an activity at its most common historical time when that time is free', () => {
        // "run" history is always on weekStart's weekday at 18:00, so the
        // preferred day is weekStart and the preferred time is 18:00.
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '18:00', duration_minutes: 60, load: 50 },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 14)), time: '18:00', duration_minutes: 60, load: 50 },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, history, weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: [],
        })
        expect(slot.date).toBe(fmt(weekStart))
        expect(slot.time).toBe('18:00')
    })

    it('slides to the nearest free time on the same day when the preferred time collides', () => {
        const history: HistorySession[] = [
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 7)), time: '18:00', duration_minutes: 60, load: 50 },
            { activity_type_id: 'run', date: fmt(subDays(weekStart, 14)), time: '18:00', duration_minutes: 60, load: 50 },
        ]
        const busy: BusyInterval[] = [
            { start: `${fmt(weekStart)}T17:30:00`, end: `${fmt(weekStart)}T19:00:00` },
        ]
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, history, weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: busy,
        })
        expect(slot.unplaceable).toBeFalsy()
        expect(slot.date).toBe(fmt(weekStart))
        expect(slot.time).toBe('19:00')
    })

    it('falls back to the earliest free slot when the activity has no time history', () => {
        // No preferred time -> calendar mode still fills from the timeframe start.
        const requests: EffortRequest[] = [{ activityTypeId: 'run', count: 1 }]
        const [slot] = buildWeeklySchedule(requests, [], weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: [],
        })
        expect(slot.time).toBe('09:00')
    })
})
