import { describe, it, expect } from 'vitest'
import {
    buildWeekScore,
    buildYearGrid,
    daysFromCounts,
    toContext,
    type MemberRow,
    type WeekCountRow,
    type YearCountRow,
} from './compose'

const members: MemberRow[] = [
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p1',
        is_me: true,
        accent: 'cyan',
        display_name: 'Ada',
    },
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p2',
        is_me: false,
        accent: 'lime',
        display_name: '',
    },
]

describe('toContext', () => {
    it('reads the caller slot from is_me', () => {
        expect(toContext(members)?.me).toBe('p1')
    })

    it('reads the caller slot when the caller is p2', () => {
        const flipped = members.map((row) => ({ ...row, is_me: row.slot === 'p2' }))

        expect(toContext(flipped)?.me).toBe('p2')
    })

    it('carries both players, applying the display-name fallback', () => {
        const context = toContext(members)!

        expect(context.p1).toEqual({ displayName: 'Ada', accent: 'cyan' })
        expect(context.p2).toEqual({ displayName: 'PLAYER', accent: 'lime' })
    })

    it('carries the competition identity', () => {
        expect(toContext(members)).toMatchObject({
            competitionId: 'comp-1',
            timezone: 'Europe/Helsinki',
            startedOn: '2026-01-05',
        })
    })

    it('returns null when the caller is in no competition', () => {
        expect(toContext([])).toBeNull()
    })

    it('returns null when a slot is missing', () => {
        expect(toContext([members[0]])).toBeNull()
    })
})

describe('daysFromCounts', () => {
    const counts: WeekCountRow[] = [
        { slot: 'p1', day_index: 0, category: 'RUN', workout_count: 2 },
        { slot: 'p1', day_index: 6, category: 'GYM', workout_count: 1 },
        { slot: 'p2', day_index: 1, category: 'RUN', workout_count: 1 },
    ]

    it('always returns seven days, Monday first', () => {
        const days = daysFromCounts(counts, 'p1')

        expect(days).toHaveLength(7)
        expect(days.map((day) => day.day)).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('expands a count into that many entries', () => {
        expect(daysFromCounts(counts, 'p1')[0].categories).toEqual(['RUN', 'RUN'])
    })

    it('ignores the other player rows', () => {
        expect(daysFromCounts(counts, 'p1')[1].categories).toEqual([])
        expect(daysFromCounts(counts, 'p2')[1].categories).toEqual(['RUN'])
    })

    it('leaves untrained days empty', () => {
        const days = daysFromCounts(counts, 'p1')

        expect(days[2].categories).toEqual([])
        expect(days[6].categories).toEqual(['GYM'])
    })

    it('returns seven empty days for a player with no rows', () => {
        expect(daysFromCounts([], 'p1').every((day) => day.categories.length === 0)).toBe(true)
    })
})

describe('buildWeekScore', () => {
    // ISO week 24 of 2026 is Mon 2026-06-08 to Sun 2026-06-14.
    const DURING_WEEK_24 = new Date('2026-06-10T12:00:00Z')
    const AFTER_WEEK_24 = new Date('2026-08-19T12:00:00Z')

    const counts: WeekCountRow[] = [
        { slot: 'p1', day_index: 0, category: 'RUN', workout_count: 2 },
        { slot: 'p1', day_index: 2, category: 'RUN', workout_count: 1 },
        { slot: 'p1', day_index: 6, category: 'GYM', workout_count: 1 },
        { slot: 'p2', day_index: 1, category: 'RUN', workout_count: 1 },
    ]

    it('counts points, categories and the safety net per player', () => {
        const score = buildWeekScore(members, counts, 2026, 24, AFTER_WEEK_24)!

        expect(score.p1).toMatchObject({
            points: 4,
            runCount: 3,
            gymCount: 1,
            safetyNetSecured: true,
            displayName: 'Ada',
            accent: 'cyan',
        })
        expect(score.p2).toMatchObject({ points: 1, runCount: 1, gymCount: 0, safetyNetSecured: false })
    })

    it('carries the competition identity and the week start', () => {
        const score = buildWeekScore(members, counts, 2026, 24, AFTER_WEEK_24)!

        expect(score).toMatchObject({
            competitionId: 'comp-1',
            isoYear: 2026,
            isoWeek: 24,
            weekStart: '2026-06-08',
            timezone: 'Europe/Helsinki',
        })
    })

    it('reports a finished week as won', () => {
        expect(buildWeekScore(members, counts, 2026, 24, AFTER_WEEK_24)!.outcome).toBe('p1')
    })

    it('reports the current week as in-progress', () => {
        expect(buildWeekScore(members, counts, 2026, 24, DURING_WEEK_24)!.outcome).toBe('in-progress')
    })

    it('reports a finished week nobody played as empty', () => {
        expect(buildWeekScore(members, [], 2026, 24, AFTER_WEEK_24)!.outcome).toBe('empty')
    })

    it('gives an unplayed week seven empty days rather than crashing', () => {
        const score = buildWeekScore(members, [], 2026, 24, AFTER_WEEK_24)!

        expect(score.p1.days).toHaveLength(7)
        expect(score.p1.points).toBe(0)
    })

    it('returns null when the caller is in no competition', () => {
        expect(buildWeekScore([], counts, 2026, 24, AFTER_WEEK_24)).toBeNull()
    })
})

describe('buildYearGrid', () => {
    // members starts the competition on 2026-01-05, which is ISO week 2 of 2026.
    const NOW = new Date('2026-08-19T12:00:00Z') // ISO week 34 of 2026
    const counts: YearCountRow[] = [
        { iso_week: 24, slot: 'p1', points: 4, run_count: 3, gym_count: 1 },
        { iso_week: 24, slot: 'p2', points: 1, run_count: 1, gym_count: 0 },
        { iso_week: 25, slot: 'p2', points: 2, run_count: 2, gym_count: 0 },
    ]

    it('starts at the competition start week, not week 1', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks[0].isoWeek).toBe(2)
    })

    it('ends at the current week', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks[grid.weeks.length - 1].isoWeek).toBe(34)
    })

    it('has no gaps', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks.map((week) => week.isoWeek)).toEqual(
            Array.from({ length: 33 }, (_, index) => index + 2),
        )
    })

    it('marks a week neither player played as empty', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!
        const week10 = grid.weeks.find((week) => week.isoWeek === 10)!

        expect(week10).toMatchObject({
            p1Points: 0,
            p2Points: 0,
            p1Secured: false,
            p2Secured: false,
            outcome: 'empty',
        })
    })

    it('scores a contested week and its safety net', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!
        const week24 = grid.weeks.find((week) => week.isoWeek === 24)!

        expect(week24).toMatchObject({
            p1Points: 4,
            p2Points: 1,
            p1Secured: true,
            p2Secured: false,
            outcome: 'p1',
        })
    })

    it('scores a week only one player played', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks.find((week) => week.isoWeek === 25)!.outcome).toBe('p2')
    })

    it('marks the current week in-progress, not empty', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks.find((week) => week.isoWeek === 34)!.outcome).toBe('in-progress')
    })

    it('returns no weeks for a year before the competition started', () => {
        expect(buildYearGrid(members, counts, 2025, NOW)!.weeks).toEqual([])
    })

    it('returns no weeks for a year after the current one', () => {
        expect(buildYearGrid(members, counts, 2027, NOW)!.weeks).toEqual([])
    })

    it('fills a whole past year, including a 53rd week', () => {
        // 2026 has 53 ISO weeks. Viewed from 2027, all of it is history.
        const grid = buildYearGrid(members, [], 2026, new Date('2027-03-01T12:00:00Z'))!

        expect(grid.weeks[0].isoWeek).toBe(2)
        expect(grid.weeks[grid.weeks.length - 1].isoWeek).toBe(53)
    })

    it('returns null when the caller is in no competition', () => {
        expect(buildYearGrid([], counts, 2026, NOW)).toBeNull()
    })
})
