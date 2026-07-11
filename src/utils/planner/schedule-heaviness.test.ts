import { describe, it, expect } from 'vitest'
import { addDays, differenceInCalendarDays, format, parseISO, startOfDay, subDays } from 'date-fns'
import { buildWeeklySchedule } from '@/utils/planner/schedule'
import type { EffortRequest, HistorySession, Timeframe } from '@/utils/planner/schedule'

const weekStart = startOfDay(new Date(2026, 5, 29)) // 2026-06-29
const fmt = (d: Date) => format(d, 'yyyy-MM-dd')
const offsetOf = (dateStr: string) => differenceInCalendarDays(parseISO(dateStr), weekStart)

// Contract under test (not yet implemented):
//
// The scheduler classifies each activity as "heavy" or "light" from its
// historical training `load`. It then:
//   - never schedules two heavy activities on the same day (a heavy and a
//     light activity may still share a day), and
//   - spaces heavy days apart across the week when the window allows (rest
//     between heavy sessions).
// Heaviness is unambiguous in these fixtures (load ~220 vs ~12), so the tests
// don't pin the exact threshold — only the resulting placement behavior.

// Seven history entries, one per weekday, so the historical *weekday* bias is
// flat and day ranking falls back to calendar order — isolating the heavy-day
// rules from weekday preference.
const flatWeekdayHistory = (activityTypeId: string, load: number): HistorySession[] =>
    Array.from({ length: 7 }, (_, i) => ({
        activity_type_id: activityTypeId,
        date: fmt(subDays(weekStart, i + 1)),
        time: null,
        duration_minutes: 60,
        load,
    }))

describe('buildWeeklySchedule heavy-day rules', () => {
    const timeframe: Timeframe = { startTime: '09:00', endTime: '22:00' }

    it('never schedules two heavy activities on the same day', () => {
        // Both heavy activities are biased toward weekStart's weekday, so
        // without the rule they would both land on weekStart.
        const history: HistorySession[] = [
            { activity_type_id: 'a', date: fmt(subDays(weekStart, 7)), time: '18:00', duration_minutes: 90, load: 220 },
            { activity_type_id: 'a', date: fmt(subDays(weekStart, 14)), time: '18:00', duration_minutes: 90, load: 220 },
            { activity_type_id: 'b', date: fmt(subDays(weekStart, 7)), time: '18:00', duration_minutes: 90, load: 210 },
            { activity_type_id: 'b', date: fmt(subDays(weekStart, 14)), time: '18:00', duration_minutes: 90, load: 210 },
        ]
        const requests: EffortRequest[] = [
            { activityTypeId: 'a', count: 1 },
            { activityTypeId: 'b', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, history, weekStart)
        const a = slots.find(s => s.activityTypeId === 'a')!
        const b = slots.find(s => s.activityTypeId === 'b')!
        expect(a.date).not.toBe(b.date)
    })

    it('allows a heavy and a light activity to share the same day', () => {
        // Only weekStart is free (every other day fully booked), so the heavy
        // and light activity must co-locate there. If heavy+light were wrongly
        // forbidden, one would be marked unplaceable.
        const otherDays = Array.from({ length: 6 }, (_, i) => ({
            start: `${fmt(addDays(weekStart, i + 1))}T09:00:00`,
            end: `${fmt(addDays(weekStart, i + 1))}T22:00:00`,
        }))
        const history: HistorySession[] = [
            { activity_type_id: 'heavy', date: fmt(subDays(weekStart, 7)), time: '09:00', duration_minutes: 60, load: 220 },
            { activity_type_id: 'light', date: fmt(subDays(weekStart, 7)), time: '09:00', duration_minutes: 60, load: 12 },
        ]
        const requests: EffortRequest[] = [
            { activityTypeId: 'heavy', count: 1 },
            { activityTypeId: 'light', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, history, weekStart, {
            timeframe,
            sessionDurationMinutes: 60,
            busyIntervals: otherDays,
        })
        expect(slots.every(s => !s.unplaceable)).toBe(true)
        expect(slots.every(s => s.date === fmt(weekStart))).toBe(true)
    })

    it('spaces two heavy sessions at least one rest day apart', () => {
        // Flat weekday bias, so nothing pulls either activity to a specific day.
        // The two heavy days should not be consecutive (>= 2 days apart).
        const history: HistorySession[] = [
            ...flatWeekdayHistory('a', 220),
            ...flatWeekdayHistory('b', 210),
        ]
        const requests: EffortRequest[] = [
            { activityTypeId: 'a', count: 1 },
            { activityTypeId: 'b', count: 1 },
        ]
        const slots = buildWeeklySchedule(requests, history, weekStart)
        const a = slots.find(s => s.activityTypeId === 'a')!
        const b = slots.find(s => s.activityTypeId === 'b')!
        expect(Math.abs(offsetOf(a.date) - offsetOf(b.date))).toBeGreaterThanOrEqual(2)
    })
})
