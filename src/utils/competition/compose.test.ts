import { describe, it, expect } from 'vitest'
import { buildWeekScore, daysFromCounts, toContext, type MemberRow, type WeekCountRow } from './compose'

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
