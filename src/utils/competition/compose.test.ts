import { describe, it, expect } from 'vitest'
import { daysFromCounts, toContext, type MemberRow, type WeekCountRow } from './compose'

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
