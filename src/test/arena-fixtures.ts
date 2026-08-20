import { countCategory, countPoints, isSafetyNetSecured } from '@/utils/competition/score'
import type {
    CompetitionContext,
    DayEntry,
    DayIndex,
    PlayerWeek,
    WeekScore,
    WorkoutCategory,
    YearGrid,
    YearWeek,
} from '@/utils/competition/types'

/**
 * Pure builders for the Arena UI suites. Every one returns a complete, valid
 * object, so no test needs an `as WeekScore` cast over a half-built literal —
 * the shallow casts this file replaces broke the moment a panel read real data.
 *
 * Deliberately imports nothing from Supabase, unlike `competition-fixtures.ts`
 * next door, which seeds a real database. A jsdom component test should not
 * pull a database client into its module graph.
 *
 * Not itself a test file — vitest's `include` glob only picks up
 * `*.test.{ts,tsx}`, so this module never runs on its own.
 */

/** Seven days, Monday first. Pass only the days that have workouts. */
export function makeDays(byDay: Partial<Record<DayIndex, WorkoutCategory[]>> = {}): DayEntry[] {
    return ([0, 1, 2, 3, 4, 5, 6] as DayIndex[]).map((day) => ({
        day,
        categories: byDay[day] ?? [],
    }))
}

/**
 * Points and counts are derived from `days` rather than taken as arguments, so
 * a fixture cannot claim 4 points while holding 2 workouts. Override them
 * explicitly only when a test needs exactly that inconsistency.
 */
export function makePlayerWeek(overrides: Partial<PlayerWeek> = {}): PlayerWeek {
    const days = overrides.days ?? makeDays()

    return {
        slot: 'p1',
        displayName: 'Ada',
        accent: 'cyan',
        days,
        points: countPoints(days),
        runCount: countCategory(days, 'RUN'),
        gymCount: countCategory(days, 'GYM'),
        safetyNetSecured: isSafetyNetSecured(days),
        ...overrides,
    }
}

export function makeCompetition(overrides: Partial<CompetitionContext> = {}): CompetitionContext {
    return {
        competitionId: 'comp-1',
        timezone: 'Europe/Helsinki',
        startedOn: '2026-01-05',
        me: 'p1',
        p1: { displayName: 'Ada', accent: 'cyan' },
        p2: { displayName: 'Linus', accent: 'lime' },
        ...overrides,
    }
}

/** ISO week 24 of 2026 runs Monday 2026-06-08 to Sunday 2026-06-14. */
export function makeWeekScore(overrides: Partial<WeekScore> = {}): WeekScore {
    return {
        competitionId: 'comp-1',
        isoYear: 2026,
        isoWeek: 24,
        weekStart: '2026-06-08',
        timezone: 'Europe/Helsinki',
        p1: makePlayerWeek({ slot: 'p1', displayName: 'Ada', accent: 'cyan' }),
        p2: makePlayerWeek({ slot: 'p2', displayName: 'Linus', accent: 'lime' }),
        outcome: 'in-progress',
        ...overrides,
    }
}

export function makeYearWeek(overrides: Partial<YearWeek> = {}): YearWeek {
    return {
        isoWeek: 1,
        p1Points: 0,
        p2Points: 0,
        p1Secured: false,
        p2Secured: false,
        outcome: 'empty',
        ...overrides,
    }
}

export function makeYearGrid(overrides: Partial<YearGrid> = {}): YearGrid {
    return {
        competitionId: 'comp-1',
        isoYear: 2026,
        weeks: [],
        ...overrides,
    }
}
