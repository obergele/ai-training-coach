import { describe, it, expect } from 'vitest'
import {
    addDays, addWeeks, daysBetween, environmentOf, isSlot3Return, nextMonday,
    planStartWeek, seasonOf, slotsOf, weekStartOf, weeksBetween,
} from './season'

describe('calendar arithmetic', () => {
    it('adds days and weeks across a month end', () => {
        expect(addDays('2026-11-29', 3)).toBe('2026-12-02')
        expect(addWeeks('2026-11-23', 2)).toBe('2026-12-07')
        expect(addWeeks('2026-11-23', -1)).toBe('2026-11-16')
    })

    it('counts days and weeks between dates', () => {
        expect(daysBetween('2026-11-16', '2026-11-19')).toBe(3)
        expect(daysBetween('2026-11-19', '2026-11-16')).toBe(-3)
        expect(weeksBetween('2026-11-16', '2027-01-04')).toBe(7)
    })

    it('names a week by its Monday', () => {
        expect(weekStartOf('2026-11-19')).toBe('2026-11-16')
        expect(weekStartOf('2026-11-16')).toBe('2026-11-16')
        expect(weekStartOf('2026-11-22')).toBe('2026-11-16')
        expect(nextMonday('2026-11-22')).toBe('2026-11-23')
        expect(nextMonday('2026-11-16')).toBe('2026-11-23')
    })
})

describe('seasonOf: the Thursday rule', () => {
    it('puts the week holding 1 December in winter when its Thursday is in December', () => {
        // Monday 30 Nov 2026, Thursday 3 Dec.
        expect(seasonOf('2026-11-30')).toBe('winter')
    })

    it('keeps a week in November when its Thursday is in November', () => {
        // Monday 23 Nov 2026, Thursday 26 Nov.
        expect(seasonOf('2026-11-23')).toBe('summer')
        // Monday 27 Nov 2028, Thursday 30 Nov, though Friday is 1 December.
        expect(seasonOf('2028-11-27')).toBe('summer')
    })

    it('puts the week holding 1 March in summer only when its Thursday is in March', () => {
        // Monday 1 Mar 2027, Thursday 4 Mar.
        expect(seasonOf('2027-03-01')).toBe('summer')
        // Monday 26 Feb 2029, Thursday 1 Mar.
        expect(seasonOf('2029-02-26')).toBe('summer')
        // Monday 22 Feb 2027, Thursday 25 Feb.
        expect(seasonOf('2027-02-22')).toBe('winter')
    })

    it('gives winter two treadmill slots and summer three outdoor slots', () => {
        expect(slotsOf('winter')).toEqual([1, 2])
        expect(slotsOf('summer')).toEqual([1, 2, 3])
        expect(environmentOf('winter')).toBe('treadmill')
        expect(environmentOf('summer')).toBe('outdoor')
    })

    it('marks the first summer week after winter as the week slot 3 returns', () => {
        expect(isSlot3Return('2027-03-01')).toBe(true)
        expect(isSlot3Return('2027-03-08')).toBe(false)
        expect(isSlot3Return('2027-02-22')).toBe(false)
    })
})

describe('planStartWeek: the start-week rule', () => {
    it('starts this week from Monday to Wednesday', () => {
        expect(planStartWeek('2026-11-16')).toBe('2026-11-16')
        expect(planStartWeek('2026-11-18')).toBe('2026-11-16')
    })

    it('starts next Monday from Thursday to Sunday', () => {
        expect(planStartWeek('2026-11-19')).toBe('2026-11-23')
        expect(planStartWeek('2026-11-22')).toBe('2026-11-23')
    })
})
