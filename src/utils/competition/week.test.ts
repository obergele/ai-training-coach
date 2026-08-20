import { describe, it, expect } from 'vitest'
import { getCompetitionWeek, getWeekStartFor, getWeekReset, getPreviousIsoWeek, weeksInIsoYear } from './week'

const TZ = 'Europe/Helsinki'

describe('getCompetitionWeek', () => {
    it('returns the ISO week of a mid-week moment', () => {
        // 2026-08-19 is a Wednesday; its ISO week starts Monday 2026-08-17.
        const week = getCompetitionWeek(new Date('2026-08-19T09:00:00Z'), TZ)

        expect(week).toEqual({ isoYear: 2026, isoWeek: 34, weekStart: '2026-08-17', weekEnd: '2026-08-23' })
    })

    it('uses the competition timezone, not UTC, to decide the week', () => {
        // 21:30 UTC on Sunday is already 00:30 Monday in Helsinki (UTC+3 in
        // August), so this instant belongs to the NEXT week.
        const week = getCompetitionWeek(new Date('2026-08-16T21:30:00Z'), TZ)

        expect(week.isoWeek).toBe(34)
        expect(week.weekStart).toBe('2026-08-17')
    })

    it('handles a 53-week ISO year', () => {
        // 2026 starts on a Thursday, so it has 53 ISO weeks and 2027-01-01
        // still belongs to 2026.
        const week = getCompetitionWeek(new Date('2027-01-01T10:00:00Z'), TZ)

        expect(week.isoYear).toBe(2026)
        expect(week.isoWeek).toBe(53)
        expect(week.weekStart).toBe('2026-12-28')
    })

    it('handles a week that straddles the year boundary', () => {
        const week = getCompetitionWeek(new Date('2026-01-01T10:00:00Z'), TZ)

        expect(week.isoYear).toBe(2026)
        expect(week.isoWeek).toBe(1)
        expect(week.weekStart).toBe('2025-12-29')
    })
})

describe('getWeekStartFor', () => {
    it('resolves an ISO year and week to its Monday', () => {
        expect(getWeekStartFor(2026, 34, TZ)).toBe('2026-08-17')
        expect(getWeekStartFor(2026, 1, TZ)).toBe('2025-12-29')
        expect(getWeekStartFor(2026, 53, TZ)).toBe('2026-12-28')
    })
})

describe('getWeekReset', () => {
    it('counts down to next Monday midnight in the competition timezone', () => {
        // Friday 2026-08-21 12:00 UTC = 15:00 Helsinki. Next reset is Monday
        // 2026-08-24 00:00 Helsinki = 2026-08-23T21:00Z, i.e. 57 hours later.
        const reset = getWeekReset(new Date('2026-08-21T12:00:00Z'), TZ)

        expect(reset.totalMs).toBe(57 * 60 * 60 * 1000)
        expect(reset).toMatchObject({ days: 2, hours: 9, minutes: 0 })
    })

    it('does not drift across the spring DST transition', () => {
        // The week containing Sunday 2026-03-29 loses an hour: Monday
        // 2026-03-30 00:00 is EEST (UTC+3), so the reset instant is
        // 2026-03-29T21:00Z — 57 hours after Friday 12:00 UTC, not 58.
        const reset = getWeekReset(new Date('2026-03-27T12:00:00Z'), TZ)

        expect(reset.totalMs).toBe(57 * 60 * 60 * 1000)
        expect(reset).toMatchObject({ days: 2, hours: 9 })
    })

    it('does not drift across the autumn DST transition', () => {
        // The week containing Sunday 2026-10-25 gains an hour: Monday
        // 2026-10-26 00:00 is EET (UTC+2), so the reset instant is
        // 2026-10-25T22:00Z — 58 hours after Friday 12:00 UTC.
        const reset = getWeekReset(new Date('2026-10-23T12:00:00Z'), TZ)

        expect(reset.totalMs).toBe(58 * 60 * 60 * 1000)
        expect(reset).toMatchObject({ days: 2, hours: 10 })
    })
})

describe('getPreviousIsoWeek', () => {
    const TZ = 'Europe/Helsinki'

    it('steps back one week inside a year', () => {
        expect(getPreviousIsoWeek(2026, 24, TZ)).toEqual({ isoYear: 2026, isoWeek: 23 })
    })

    // 2026-01-01 is a Thursday, which makes ISO year 2026 a 53-week year.
    // Week 1 of 2027 is therefore preceded by week 53 of 2026, not week 52.
    // This is the case a naive `isoWeek - 1 || 52` gets wrong.
    it('crosses into a 53-week year', () => {
        expect(getPreviousIsoWeek(2027, 1, TZ)).toEqual({ isoYear: 2026, isoWeek: 53 })
    })

    it('crosses into a 52-week year', () => {
        expect(getPreviousIsoWeek(2026, 1, TZ)).toEqual({ isoYear: 2025, isoWeek: 52 })
    })

    it('gives the same answer in a far-away zone', () => {
        expect(getPreviousIsoWeek(2027, 1, 'Pacific/Auckland')).toEqual({ isoYear: 2026, isoWeek: 53 })
        expect(getPreviousIsoWeek(2027, 1, 'America/Anchorage')).toEqual({ isoYear: 2026, isoWeek: 53 })
    })
})

// Moved here from year-grid-months.test.ts when the helper was hoisted out of
// that module: buildYearGrid() and groupWeeksByMonth() had derived the same
// count independently.
describe('weeksInIsoYear', () => {
    it('counts 53 weeks in a long ISO year', () => {
        expect(weeksInIsoYear(2026)).toBe(53)
    })

    it('counts 52 weeks in a normal ISO year', () => {
        expect(weeksInIsoYear(2025)).toBe(52)
    })
})
