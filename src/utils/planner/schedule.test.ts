import { describe, it, expect } from 'vitest'
import { addDays, format, getDay, isWithinInterval, parseISO, startOfDay, subDays } from 'date-fns'
import { buildWeeklySchedule } from '@/utils/planner/schedule'
import type { EffortRequest, HistorySession } from '@/utils/planner/schedule'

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
