import { describe, it, expect } from 'vitest'
import { commitmentSlots, fromMinutes, hhmm, isFrozen, overlaps, toMinutes, windowDates } from './window'
import { CLOCK, TENNIS } from './__fixtures__/fixtures'

describe('windowDates', () => {
    it('is today and the six days after it', () => {
        expect(windowDates('2026-10-06')).toEqual([
            '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12',
        ])
    })

    it('crosses a month end', () => {
        expect(windowDates('2026-10-29').at(-1)).toBe('2026-11-04')
    })
})

describe('time arithmetic', () => {
    it('normalises Postgres TIME to HH:mm', () => {
        expect(hhmm('07:05:00')).toBe('07:05')
        expect(hhmm('07:05')).toBe('07:05')
    })

    it('round-trips minutes', () => {
        expect(toMinutes('18:30')).toBe(1110)
        expect(fromMinutes(1110)).toBe('18:30')
        expect(fromMinutes(65)).toBe('01:05')
    })

    it('treats touching intervals as not overlapping', () => {
        expect(overlaps(60, 120, 120, 180)).toBe(false)
        expect(overlaps(60, 121, 120, 180)).toBe(true)
    })
})

describe('isFrozen', () => {
    // CLOCK is 09:00 local on 2026-10-06; FREEZE_MINUTES is 60.
    it('freezes a session today that has already started', () => {
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: '08:00:00' }, CLOCK)).toBe(true)
    })

    it('freezes a session today starting within the next hour (deviation D6)', () => {
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: '09:59:00' }, CLOCK)).toBe(true)
    })

    it('does not freeze one exactly an hour away, or later', () => {
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: '10:00:00' }, CLOCK)).toBe(false)
    })

    it('never freezes another day or an unplaced slot', () => {
        expect(isFrozen({ planned_date: '2026-10-07', planned_time: '07:00:00' }, CLOCK)).toBe(false)
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: null }, CLOCK)).toBe(false)
    })
})

describe('commitmentSlots', () => {
    it('places a weekly commitment on each matching weekday of the window', () => {
        const slots = commitmentSlots(
            [{ activity_type_id: TENNIS, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
            '2026-10-06',
        )
        expect(slots).toEqual([
            { date: '2026-10-06', activity_type_id: TENNIS, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' },
        ])
    })

    it('is empty with no commitments', () => {
        expect(commitmentSlots([], '2026-10-06')).toEqual([])
    })
})
