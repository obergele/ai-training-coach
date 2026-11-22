import { describe, it, expect } from 'vitest'
import { isCutbackWeek, maintenancePosition, racePhases, raceWeeks, rhythmIndex, rhythmRestarts, shortPlanWarning, withRestart } from './phases'

const count = (phases: string[]) =>
    phases.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p]: (acc[p] ?? 0) + 1 }), {})

describe('racePhases', () => {
    it('lays out a full half plan: base, then 6 build, 4 peak, 2 taper', () => {
        expect(count(racePhases('half', 20))).toEqual({ base: 8, build: 6, peak: 4, taper: 2 })
        expect(racePhases('half', 20).slice(-3)).toEqual(['peak', 'taper', 'taper'])
    })

    it('gives the 10K and the 5K a single taper week', () => {
        expect(count(racePhases('10k', 20))).toEqual({ base: 9, build: 6, peak: 4, taper: 1 })
        expect(count(racePhases('5k', 12))).toEqual({ base: 1, build: 6, peak: 4, taper: 1 })
    })

    it('shrinks base first, then build, then peak', () => {
        expect(count(racePhases('half', 9))).toEqual({ build: 3, peak: 4, taper: 2 })
        expect(count(racePhases('half', 6))).toEqual({ peak: 4, taper: 2 })
        expect(count(racePhases('half', 5))).toEqual({ peak: 3, taper: 2 })
        expect(count(racePhases('10k', 4))).toEqual({ peak: 3, taper: 1 })
    })

    it('makes a plan of three weeks or fewer all taper', () => {
        expect(racePhases('half', 3)).toEqual(['taper', 'taper', 'taper'])
        expect(racePhases('5k', 1)).toEqual(['taper'])
    })
})

describe('raceWeeks', () => {
    const weeks = raceWeeks('half', '2026-11-23', '2027-04-11')

    it('runs from the start week to race week, then a recovery week', () => {
        expect(weeks).toHaveLength(21)
        expect(weeks[0]).toEqual({ week_start: '2026-11-23', index: 0, season: 'summer', phase: 'base', cutback: false })
        expect(weeks[19]).toEqual({ week_start: '2027-04-05', index: 19, season: 'summer', phase: 'taper', cutback: false })
        expect(weeks[20]).toEqual({ week_start: '2027-04-12', index: 20, season: 'summer', phase: 'recovery', cutback: false })
    })

    it('keeps each winter week\'s phase', () => {
        expect(weeks[1]).toMatchObject({ week_start: '2026-11-30', season: 'winter', phase: 'base' })
        expect(weeks[13]).toMatchObject({ week_start: '2027-02-22', season: 'winter', phase: 'build' })
        expect(weeks[14]).toMatchObject({ week_start: '2027-03-01', season: 'summer', phase: 'peak' })
    })

    it('cuts back every fourth week in base and build only', () => {
        expect(weeks.filter(w => w.cutback).map(w => w.index)).toEqual([3, 7, 11])
        expect(weeks[15]).toMatchObject({ phase: 'peak', cutback: false })
    })
})

describe('cutbacks and maintenance blocks', () => {
    it('never cuts back in peak, taper or recovery', () => {
        expect(isCutbackWeek(3, 'base')).toBe(true)
        expect(isCutbackWeek(7, 'maintenance_pace')).toBe(true)
        expect(isCutbackWeek(3, 'peak')).toBe(false)
        expect(isCutbackWeek(3, 'taper')).toBe(false)
        expect(isCutbackWeek(3, 'recovery')).toBe(false)
        expect(isCutbackWeek(4, 'build')).toBe(false)
    })

    it('places a maintenance week in its four-week block', () => {
        expect(maintenancePosition('2026-11-23', '2026-11-23')).toEqual({ block: 0, position: 0 })
        expect(maintenancePosition('2026-11-23', '2026-12-14')).toEqual({ block: 0, position: 3 })
        expect(maintenancePosition('2026-11-23', '2026-12-21')).toEqual({ block: 1, position: 0 })
    })
})

describe('shortPlanWarning', () => {
    it('warns below 10, 8 and 6 weeks', () => {
        expect(shortPlanWarning('half', 9)).toBe('Only 9 weeks to race day: a half-marathon plan wants at least 10. The base phase is shortened first.')
        expect(shortPlanWarning('half', 10)).toBeNull()
        expect(shortPlanWarning('10k', 7)).toBe('Only 7 weeks to race day: a 10K plan wants at least 8. The base phase is shortened first.')
        expect(shortPlanWarning('5k', 6)).toBeNull()
    })
})

describe('raceWeeks guard (Wave 2b)', () => {
    it('refuses a race before the plan\'s start week instead of laying out no weeks', () => {
        expect(() => raceWeeks('half', '2026-11-23', '2026-11-21')).toThrow('race week 2026-11-16 is before the plan start week 2026-11-23')
    })

    it('accepts a race in the start week: a plan that is all race week', () => {
        expect(raceWeeks('5k', '2026-11-23', '2026-11-29').map(w => w.phase)).toEqual(['taper', 'recovery'])
    })
})

describe('the restarted cutback rhythm (Wave 3 R2)', () => {
    it('counts from the start week until the restart, which is a cutback, and on from it after', () => {
        expect(rhythmIndex('2026-03-02', '2026-03-09')).toBe(1)
        expect(rhythmIndex('2026-03-02', '2026-03-09', ['2026-03-16'])).toBe(1)
        expect(rhythmIndex('2026-03-02', '2026-03-16', ['2026-03-16'])).toBe(3)
        expect(rhythmIndex('2026-03-02', '2026-04-13', ['2026-03-16'])).toBe(7)
        // A restart before the plan's start is ignored.
        expect(rhythmIndex('2026-03-09', '2026-03-16', ['2026-03-02'])).toBe(1)
    })

    it("moves a race plan's cutbacks to the restart and every fourth week after it, never into peak", () => {
        // A 10K on Saturday 4 July 2026 from Monday 2 March: base to 13 Apr, build to 25 May, peak to 22 Jun.
        const usual = raceWeeks('10k', '2026-03-02', '2026-07-04')
        expect(usual.filter(w => w.cutback).map(w => w.week_start)).toEqual(['2026-03-23', '2026-04-20', '2026-05-18'])
        const restarted = raceWeeks('10k', '2026-03-02', '2026-07-04', ['2026-03-16'])
        expect(restarted.filter(w => w.cutback).map(w => w.week_start)).toEqual(['2026-03-16', '2026-04-13', '2026-05-11'])
        expect(restarted.filter(w => w.restart).map(w => w.week_start)).toEqual(['2026-03-16'])
    })

    it('marks every restart that falls on a cutback-eligible week', () => {
        // Both Mondays sit in the base phase, which runs to 13 April.
        const weeks = raceWeeks('10k', '2026-03-02', '2026-07-04', ['2026-03-09', '2026-03-30'])
        expect(weeks.filter(w => w.restart).map(w => w.week_start)).toEqual(['2026-03-09', '2026-03-30'])
    })

    it('cuts a maintenance block short at the restart and starts a new block after it', () => {
        expect(maintenancePosition('2026-03-02', '2026-03-02', ['2026-03-09'])).toEqual({ block: 0, position: 0 })
        expect(maintenancePosition('2026-03-02', '2026-03-09', ['2026-03-09'])).toEqual({ block: 0, position: 3 })
        expect(maintenancePosition('2026-03-02', '2026-03-16', ['2026-03-09'])).toEqual({ block: 1, position: 0 })
        expect(maintenancePosition('2026-03-02', '2026-04-13', ['2026-03-09'])).toEqual({ block: 2, position: 0 })
    })
})

describe('two cutback restarts (Wave 4 W15)', () => {
    const restarts = ['2026-03-09', '2026-03-30']

    it('counts each week from the latest restart on or before it', () => {
        // 23 March sits between the restarts: counted from 9 March, it is index 5, not a cutback.
        expect(rhythmIndex('2026-03-02', '2026-03-23', restarts)).toBe(5)
        expect(rhythmIndex('2026-03-02', '2026-03-30', restarts)).toBe(3)
        expect(rhythmIndex('2026-03-02', '2026-04-27', restarts)).toBe(7)
        // Only the later restart kept (the overwrite this fixes) made 23 March a cutback: index 3.
        expect(rhythmIndex('2026-03-02', '2026-03-23', ['2026-03-30'])).toBe(3)
    })

    it('places maintenance blocks through every restart', () => {
        expect(maintenancePosition('2026-03-02', '2026-03-09', restarts)).toEqual({ block: 0, position: 3 })
        expect(maintenancePosition('2026-03-02', '2026-03-23', restarts)).toEqual({ block: 1, position: 1 })
        expect(maintenancePosition('2026-03-02', '2026-03-30', restarts)).toEqual({ block: 1, position: 3 })
        expect(maintenancePosition('2026-03-02', '2026-04-06', restarts)).toEqual({ block: 2, position: 0 })
    })

    it('reads restarts and the legacy rhythm_from, sorted and once each', () => {
        expect(rhythmRestarts(undefined)).toEqual([])
        expect(rhythmRestarts({ rhythm_from: '2026-03-09' })).toEqual(['2026-03-09'])
        expect(rhythmRestarts({ restarts: ['2026-03-30', '2026-03-09'], rhythm_from: '2026-03-09' })).toEqual(['2026-03-09', '2026-03-30'])
    })

    it('adds a restart, keeping the earlier ones and every other adjustment, and drops rhythm_from', () => {
        const hold = { from_week: '2026-03-02', until_week: '2026-03-09', km: 22, long_km: 10 }
        expect(withRestart({ rhythm_from: '2026-03-09', hold }, '2026-03-30')).toEqual({ hold, restarts: ['2026-03-09', '2026-03-30'] })
        expect(withRestart(undefined, '2026-03-30')).toEqual({ restarts: ['2026-03-30'] })
    })
})
