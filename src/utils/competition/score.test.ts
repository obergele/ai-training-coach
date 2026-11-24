import { describe, it, expect } from 'vitest'
import type { DayEntry, PlayerWeek } from './types'
import {
    buildDayEntries,
    categoryFromName,
    countCategory,
    countPoints,
    countRuns,
    isRunCategory,
    isSafetyNetSecured,
    isSafetyNetSecuredFromCounts,
    resolveOutcome,
    SAFETY_NET_GYM_TARGET,
    SAFETY_NET_RUN_TARGET,
    tugOfWarPosition,
} from './score'

function days(entries: Partial<Record<number, string[]>>): DayEntry[] {
    return [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayEntry['day'],
        categories: (entries[day] ?? []) as DayEntry['categories'],
        // This helper only exercises category-based scoring — no test in this
        // file reads session detail.
        sessions: [],
        totalDurationMinutes: null,
        totalDistanceKm: null,
    }))
}

function player(overrides: Partial<PlayerWeek>): PlayerWeek {
    return {
        slot: 'p1',
        displayName: 'PLAYER',
        accent: 'cyan',
        days: days({}),
        points: 0,
        runCount: 0,
        gymCount: 0,
        safetyNetSecured: false,
        ...overrides,
    }
}

describe('countPoints', () => {
    it('gives one point per workout', () => {
        expect(countPoints(days({ 0: ['RUN'], 3: ['GYM'] }))).toBe(2)
    })

    it('gives two points for a double day', () => {
        expect(countPoints(days({ 0: ['RUN', 'GYM'] }))).toBe(2)
    })

    it('scores every workout on a triple day', () => {
        expect(countPoints(days({ 5: ['RUN', 'GYM', 'TENNIS'] }))).toBe(3)
    })

    it('returns zero for an empty week', () => {
        expect(countPoints(days({}))).toBe(0)
    })
})

describe('isSafetyNetSecured', () => {
    it('is secured at exactly 3 runs and 1 gym', () => {
        expect(isSafetyNetSecured(days({ 0: ['RUN'], 1: ['RUN'], 2: ['RUN'], 3: ['GYM'] }))).toBe(true)
    })

    it('stays secured after a 4th run — the rule is a floor, not an equality', () => {
        expect(
            isSafetyNetSecured(days({ 0: ['RUN'], 1: ['RUN'], 2: ['RUN'], 3: ['GYM'], 4: ['RUN'] })),
        ).toBe(true)
    })

    it('is not secured without a gym', () => {
        expect(isSafetyNetSecured(days({ 0: ['RUN'], 1: ['RUN'], 2: ['RUN'] }))).toBe(false)
    })

    it('is not secured with only two runs', () => {
        expect(isSafetyNetSecured(days({ 0: ['RUN'], 1: ['RUN'], 2: ['GYM'] }))).toBe(false)
    })

    it('counts a TREADMILL workout as a run', () => {
        expect(isSafetyNetSecured(days({ 0: ['RUN'], 1: ['TREADMILL'], 2: ['RUN'], 3: ['GYM'] }))).toBe(true)
    })

    it('does not count an OTHER workout as a run', () => {
        expect(
            isSafetyNetSecured(days({ 0: ['RUN'], 1: ['RUN'], 2: ['OTHER'], 3: ['GYM'] })),
        ).toBe(false)
    })
})

describe('countRuns', () => {
    it('counts RUN and TREADMILL workouts together, and nothing else', () => {
        expect(countRuns(days({ 0: ['RUN', 'GYM'], 1: ['TREADMILL'], 4: ['RUN', 'OTHER', 'CYCLING'] }))).toBe(3)
    })
})

describe('isRunCategory', () => {
    it('is true for RUN and TREADMILL only', () => {
        expect(['RUN', 'TREADMILL', 'GYM', 'OTHER', 'CYCLING', null].map(isRunCategory)).toEqual([
            true, true, false, false, false, false,
        ])
    })
})

describe('countCategory', () => {
    it('counts one category across the week', () => {
        expect(countCategory(days({ 0: ['RUN', 'GYM'], 4: ['RUN'] }), 'RUN')).toBe(2)
    })
})

describe('resolveOutcome', () => {
    it('is in-progress while the week is unfinished and nobody is secured', () => {
        expect(resolveOutcome(player({ points: 3 }), player({ slot: 'p2', points: 1 }), false)).toBe('in-progress')
    })

    it('is tie-condition when both are secured, whatever the points', () => {
        const p1 = player({ points: 9, safetyNetSecured: true })
        const p2 = player({ slot: 'p2', points: 4, safetyNetSecured: true })

        expect(resolveOutcome(p1, p2, true)).toBe('tie-condition')
        expect(resolveOutcome(p1, p2, false)).toBe('tie-condition')
    })

    it('awards the completed week to the higher score', () => {
        expect(resolveOutcome(player({ points: 5 }), player({ slot: 'p2', points: 2 }), true)).toBe('p1')
        expect(resolveOutcome(player({ points: 1 }), player({ slot: 'p2', points: 6 }), true)).toBe('p2')
    })

    it('is a draw on equal points in a completed week', () => {
        expect(resolveOutcome(player({ points: 4 }), player({ slot: 'p2', points: 4 }), true)).toBe('draw')
    })

    // The shield means its holder cannot lose the week. Before this, only a
    // shield on BOTH sides tied it, so a holder outscored by an unshielded
    // opponent was handed a loss.
    it('ties a completed week the only shield-holder lost on points', () => {
        const shielded = { points: 4, safetyNetSecured: true }
        const ahead = { points: 6, safetyNetSecured: false }

        expect(resolveOutcome(shielded, ahead, true)).toBe('tie-condition')
        expect(resolveOutcome(ahead, shielded, true)).toBe('tie-condition')
    })

    it('still awards the week to a shield-holder who leads on points', () => {
        const shielded = { points: 6, safetyNetSecured: true }
        const behind = { points: 4, safetyNetSecured: false }

        expect(resolveOutcome(shielded, behind, true)).toBe('p1')
        expect(resolveOutcome(behind, shielded, true)).toBe('p2')
    })

    it('keeps a one-shield week in progress, since the holder can still win it', () => {
        const shielded = { points: 4, safetyNetSecured: true }
        const ahead = { points: 6, safetyNetSecured: false }

        expect(resolveOutcome(shielded, ahead, false)).toBe('in-progress')
    })

    it('is a plain draw on equal points when only one player is shielded', () => {
        const shielded = { points: 5, safetyNetSecured: true }
        const level = { points: 5, safetyNetSecured: false }

        expect(resolveOutcome(shielded, level, true)).toBe('draw')
    })
})

describe('tugOfWarPosition', () => {
    it('is centred at equal scores', () => {
        expect(tugOfWarPosition(0, 0)).toBe(0)
        expect(tugOfWarPosition(3, 3)).toBe(0)
    })

    it('is positive when p1 leads and negative when p2 leads', () => {
        expect(tugOfWarPosition(3, 1)).toBeCloseTo(0.5)
        expect(tugOfWarPosition(1, 3)).toBeCloseTo(-0.5)
    })

    it('clamps to the -1…1 range', () => {
        expect(tugOfWarPosition(7, 0)).toBe(1)
        expect(tugOfWarPosition(0, 7)).toBe(-1)
    })
})

describe('categoryFromName', () => {
    it('maps every seeded activity name', () => {
        expect(categoryFromName('Run')).toBe('RUN')
        expect(categoryFromName('Gym')).toBe('GYM')
        expect(categoryFromName('Tennis')).toBe('TENNIS')
        expect(categoryFromName('Cycling')).toBe('CYCLING')
        expect(categoryFromName('Swim')).toBe('SWIM')
        expect(categoryFromName('Ice Skating')).toBe('SKATING')
        expect(categoryFromName('Treadmill')).toBe('TREADMILL')
        expect(categoryFromName('Cross-Country Skiing')).toBe('SKIING')
    })

    it('ignores case and surrounding whitespace', () => {
        expect(categoryFromName('  ICE SKATING ')).toBe('SKATING')
    })

    it('falls back to OTHER for an unmapped name', () => {
        expect(categoryFromName('Padel')).toBe('OTHER')
    })
})

describe('buildDayEntries', () => {
    const weekStart = '2026-08-17'

    it('always returns seven days in Monday-first order', () => {
        const entries = buildDayEntries([], weekStart)

        expect(entries).toHaveLength(7)
        expect(entries.map((entry) => entry.day)).toEqual([0, 1, 2, 3, 4, 5, 6])
        expect(entries.every((entry) => entry.categories.length === 0)).toBe(true)
    })

    it('places a workout on its weekday', () => {
        const entries = buildDayEntries(
            [{ date: '2026-08-19', category: 'RUN', scores_points: true }],
            weekStart,
        )

        expect(entries[2].categories).toEqual(['RUN'])
    })

    it('keeps both workouts of a double day', () => {
        const entries = buildDayEntries(
            [
                { date: '2026-08-17', category: 'RUN', scores_points: true },
                { date: '2026-08-17', category: 'GYM', scores_points: true },
            ],
            weekStart,
        )

        expect(entries[0].categories).toEqual(['RUN', 'GYM'])
    })

    it('drops a non-scoring activity — a sick day must not win the week', () => {
        const entries = buildDayEntries(
            [{ date: '2026-08-18', category: 'OTHER', scores_points: false }],
            weekStart,
        )

        expect(countPoints(entries)).toBe(0)
    })

    it('ignores a row outside the week', () => {
        const entries = buildDayEntries(
            [{ date: '2026-08-24', category: 'RUN', scores_points: true }],
            weekStart,
        )

        expect(countPoints(entries)).toBe(0)
    })
})

describe('resolveOutcome — empty weeks', () => {
    const nobody = { points: 0, safetyNetSecured: false }

    it('reports a finished week nobody played as empty, not a draw', () => {
        expect(resolveOutcome(nobody, nobody, true)).toBe('empty')
    })

    it('reports the current week nobody has played yet as in-progress', () => {
        expect(resolveOutcome(nobody, nobody, false)).toBe('in-progress')
    })

    it('still reports a contested equal week as a draw', () => {
        const three = { points: 3, safetyNetSecured: false }

        expect(resolveOutcome(three, three, true)).toBe('draw')
    })

    it('prefers the tie condition over every other result', () => {
        const secured = { points: 4, safetyNetSecured: true }

        expect(resolveOutcome(secured, secured, true)).toBe('tie-condition')
        expect(resolveOutcome(secured, secured, false)).toBe('tie-condition')
    })

    it('still picks a winner when only one player played', () => {
        expect(resolveOutcome({ points: 1, safetyNetSecured: false }, nobody, true)).toBe('p1')
        expect(resolveOutcome(nobody, { points: 1, safetyNetSecured: false }, true)).toBe('p2')
    })
})

describe('the safety-net floor', () => {
    it('derives isSafetyNetSecured from the exported targets', () => {
        const atFloor = days({
            0: Array.from({ length: SAFETY_NET_RUN_TARGET }, () => 'RUN'),
            1: Array.from({ length: SAFETY_NET_GYM_TARGET }, () => 'GYM'),
        })

        expect(isSafetyNetSecured(atFloor)).toBe(true)
    })

    it('is a floor, not an equality — extra work never un-secures it', () => {
        const overFloor = days({
            0: ['RUN', 'RUN', 'RUN', 'RUN'],
            1: ['GYM', 'GYM'],
        })

        expect(isSafetyNetSecured(overFloor)).toBe(true)
    })

    // The year grid has no day-by-day breakdown, so it cannot call
    // isSafetyNetSecured(). Before this, it re-derived the threshold from raw
    // counts instead — two sites, one rule, and a rule change that edited only
    // one of them passed green.
    it('agrees with the count-based form for every combination around the floor', () => {
        for (let runCount = 0; runCount <= 4; runCount += 1) {
            for (let gymCount = 0; gymCount <= 2; gymCount += 1) {
                const fromDays = isSafetyNetSecured(
                    days({
                        0: Array.from({ length: runCount }, () => 'RUN'),
                        1: Array.from({ length: gymCount }, () => 'GYM'),
                    }),
                )

                expect(isSafetyNetSecuredFromCounts(runCount, gymCount)).toBe(fromDays)
            }
        }
    })
})
