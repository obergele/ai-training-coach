import { describe, it, expect } from 'vitest'
import {
    buildWeekScore,
    buildYearGrid,
    daysFromSessions,
    toContext,
    type MemberRow,
    type WeekSessionRow,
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

describe('daysFromSessions', () => {
    const rows: WeekSessionRow[] = [
        {
            slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Morning Run',
            session_date: '2026-06-08', session_time: '07:15:00', duration_minutes: 45,
            distance_km: 8.2, aerobic_te: 3.4, anaerobic_te: 0.8, load: 212,
        },
        {
            slot: 'p1', day_index: 0, category: 'GYM', activity_name: 'Evening Gym',
            session_date: '2026-06-08', session_time: '18:40:00', duration_minutes: 60,
            distance_km: null, aerobic_te: 1.2, anaerobic_te: 2.1, load: 148,
        },
        {
            slot: 'p2', day_index: 1, category: 'RUN', activity_name: 'Juoksu',
            session_date: '2026-06-09', session_time: '06:45:00', duration_minutes: 38,
            distance_km: 6.4, aerobic_te: 2.9, anaerobic_te: 1.1, load: 130,
        },
    ]

    it('always returns seven days, Monday first', () => {
        const days = daysFromSessions(rows, 'p1')

        expect(days).toHaveLength(7)
        expect(days.map((day) => day.day)).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('derives categories from the sessions, one per session', () => {
        expect(daysFromSessions(rows, 'p1')[0].categories).toEqual(['RUN', 'GYM'])
    })

    it('ignores the other player rows', () => {
        expect(daysFromSessions(rows, 'p1')[1].sessions).toEqual([])
        expect(daysFromSessions(rows, 'p2')[1].sessions).toHaveLength(1)
    })

    it('carries every session field through, trimming the seconds off time', () => {
        expect(daysFromSessions(rows, 'p1')[0].sessions[0]).toEqual({
            category: 'RUN',
            activityName: 'Morning Run',
            date: '2026-06-08',
            time: '07:15',
            durationMinutes: 45,
            distanceKm: 8.2,
            aerobicTe: 3.4,
            anaerobicTe: 0.8,
            load: 212,
        })
    })

    // Production has session_time nullable (format.ts's file note). Without
    // the `?.` this threw a TypeError inside daysFromSessions, which — because
    // one RPC call returns both players' rows — would take both players'
    // Arena screens down over one bad row.
    it('composes a null session_time to a null time instead of throwing', () => {
        const nullTime = [{ ...rows[0], session_time: null }]

        expect(() => daysFromSessions(nullTime, 'p1')).not.toThrow()
        expect(daysFromSessions(nullTime, 'p1')[0].sessions[0].time).toBeNull()
    })

    it('sums the day duration across sessions', () => {
        expect(daysFromSessions(rows, 'p1')[0].totalDurationMinutes).toBe(105)
    })

    // A gym session has no distance. The day's total is the run's alone, and
    // must not be dragged to 0 by the null.
    it('sums only the sessions that recorded a distance', () => {
        expect(daysFromSessions(rows, 'p1')[0].totalDistanceKm).toBe(8.2)
    })

    it('leaves the distance null when no session recorded one', () => {
        const gymOnly = [rows[1]]

        expect(daysFromSessions(gymOnly, 'p1')[0].totalDistanceKm).toBeNull()
        expect(daysFromSessions(gymOnly, 'p1')[0].totalDurationMinutes).toBe(60)
    })

    // Floating point: 8.2 + 3.1 is 11.299999999999999 unrounded, which would
    // render as '11.30 km' in the sheet by luck and could render otherwise.
    it('rounds a summed distance to two decimals', () => {
        const two: WeekSessionRow[] = [
            { ...rows[0], distance_km: 8.2 },
            { ...rows[0], session_time: '19:00:00', distance_km: 3.1 },
        ]

        expect(daysFromSessions(two, 'p1')[0].totalDistanceKm).toBe(11.3)
    })

    // Production nullability drift: duration can be null even though
    // init.sql says otherwise. A day of only such sessions has no total.
    it('leaves the duration null when every session has a null duration', () => {
        const nullDuration = [{ ...rows[0], duration_minutes: null, distance_km: null }]

        expect(daysFromSessions(nullDuration, 'p1')[0].totalDurationMinutes).toBeNull()
    })

    it('leaves untrained days empty with null totals', () => {
        const days = daysFromSessions(rows, 'p1')

        expect(days[2].sessions).toEqual([])
        expect(days[2].categories).toEqual([])
        expect(days[2].totalDurationMinutes).toBeNull()
        expect(days[2].totalDistanceKm).toBeNull()
    })

    it('returns seven empty days for a player with no rows', () => {
        expect(daysFromSessions([], 'p1').every((day) => day.sessions.length === 0)).toBe(true)
    })

    // Unreachable from the RPC, which derives day_index from ISODOW, but the
    // guard exists so a malformed payload cannot write past the array.
    it('drops a row with an out-of-range day index', () => {
        const bad = [{ ...rows[0], day_index: 9 }]

        expect(daysFromSessions(bad, 'p1').every((day) => day.sessions.length === 0)).toBe(true)
    })
})

describe('buildWeekScore', () => {
    // ISO week 24 of 2026 is Mon 2026-06-08 to Sun 2026-06-14.
    const DURING_WEEK_24 = new Date('2026-06-10T12:00:00Z')
    const AFTER_WEEK_24 = new Date('2026-08-19T12:00:00Z')

    const sessions: WeekSessionRow[] = [
        {
            slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Morning Run',
            session_date: '2026-06-08', session_time: '07:15:00', duration_minutes: 45,
            distance_km: 8.2, aerobic_te: 3.4, anaerobic_te: 0.8, load: 212,
        },
        {
            slot: 'p1', day_index: 0, category: 'RUN', activity_name: 'Evening Run',
            session_date: '2026-06-08', session_time: '18:40:00', duration_minutes: 30,
            distance_km: 5.1, aerobic_te: 2.1, anaerobic_te: 0.4, load: 130,
        },
        {
            slot: 'p1', day_index: 2, category: 'RUN', activity_name: 'Midweek Run',
            session_date: '2026-06-10', session_time: '07:00:00', duration_minutes: 40,
            distance_km: 7.0, aerobic_te: 3.0, anaerobic_te: 0.6, load: 180,
        },
        {
            slot: 'p1', day_index: 6, category: 'GYM', activity_name: 'Sunday Gym',
            session_date: '2026-06-14', session_time: '18:00:00', duration_minutes: 60,
            distance_km: null, aerobic_te: 1.2, anaerobic_te: 2.1, load: 148,
        },
        {
            slot: 'p2', day_index: 1, category: 'RUN', activity_name: 'Juoksu',
            session_date: '2026-06-09', session_time: '06:45:00', duration_minutes: 38,
            distance_km: 6.4, aerobic_te: 2.9, anaerobic_te: 1.1, load: 130,
        },
    ]

    it('counts points, categories and the safety net per player', () => {
        const score = buildWeekScore(members, sessions, 2026, 24, AFTER_WEEK_24)!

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

    it('counts a treadmill session toward the runs', () => {
        const treadmill: WeekSessionRow = {
            slot: 'p2', day_index: 3, category: 'TREADMILL', activity_name: 'Treadmill',
            session_date: '2026-06-11', session_time: '19:00:00', duration_minutes: 40,
            distance_km: null, aerobic_te: 2.5, anaerobic_te: 0.5, load: 110,
        }
        const score = buildWeekScore(members, [...sessions, treadmill], 2026, 24, AFTER_WEEK_24)!

        expect(score.p2).toMatchObject({ points: 2, runCount: 2, gymCount: 0 })
    })

    it('carries the competition identity and the week start', () => {
        const score = buildWeekScore(members, sessions, 2026, 24, AFTER_WEEK_24)!

        expect(score).toMatchObject({
            competitionId: 'comp-1',
            isoYear: 2026,
            isoWeek: 24,
            weekStart: '2026-06-08',
            timezone: 'Europe/Helsinki',
        })
    })

    it('reports a finished week as won', () => {
        expect(buildWeekScore(members, sessions, 2026, 24, AFTER_WEEK_24)!.outcome).toBe('p1')
    })

    it('reports the current week as in-progress', () => {
        expect(buildWeekScore(members, sessions, 2026, 24, DURING_WEEK_24)!.outcome).toBe('in-progress')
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
        expect(buildWeekScore([], sessions, 2026, 24, AFTER_WEEK_24)).toBeNull()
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
