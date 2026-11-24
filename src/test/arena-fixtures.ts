import { countCategory, countPoints, countRuns, isSafetyNetSecured } from '@/utils/competition/score'
import type {
    CompetitionContext,
    DayEntry,
    DayIndex,
    PlayerWeek,
    SessionDetail,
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

/**
 * One session with plausible values. Overrides only what a test cares about,
 * so a test asserting a null distance says exactly that and nothing else.
 */
export function makeSessionDetail(overrides: Partial<SessionDetail> = {}): SessionDetail {
    return {
        category: 'RUN',
        activityName: 'Morning Run',
        date: '2026-06-08',
        time: '07:15',
        durationMinutes: 45,
        distanceKm: 8.2,
        aerobicTe: 3.4,
        anaerobicTe: 0.8,
        load: 212,
        ...overrides,
    }
}

/**
 * Which categories record a distance. Copied from the app's own default
 * activity types in `src/app/(auth)/actions.ts` — `seedActivities` sets
 * `has_distance` true for Run, Cycling, Swim, Ice Skating and Cross-Country
 * Skiing, and FALSE for Treadmill, Tennis and Gym.
 *
 * Treadmill is the counter-intuitive one and is deliberately absent: a
 * treadmill session records no distance in this app. Do not "complete" this
 * list by adding it.
 *
 * Not derived programmatically from that file on purpose — `seedActivities`
 * takes a `SupabaseClient`, and this module states that it deliberately imports
 * nothing from Supabase so a jsdom component test never pulls a database client
 * into its module graph. The cost is that the two can drift; the comment above
 * names the source so a reader knows where to check.
 *
 * Load-bearing, not decoration. `makeSessionDetail`'s default `distanceKm` is
 * 8.2, so overriding only the category would build a GYM or TREADMILL day
 * carrying 8.2 km — contradicting the rule other tests in this plan assert, and
 * doing it inside `this-week-panel.test.tsx`, `last-week-panel.test.tsx` and
 * `celebration-hydration.test.tsx`, none of which this plan otherwise touches.
 */
const DISTANCE_CATEGORIES = new Set<WorkoutCategory>([
    'RUN',
    'CYCLING',
    'SWIM',
    'SKATING',
    'SKIING',
])

/**
 * Seven days, Monday first. Pass only the days that have workouts.
 *
 * Sessions and totals are derived from the categories given, so a fixture
 * cannot claim two categories and one session. A test needing specific
 * durations or a distance on an unusual category uses `makeDaysFromSessions`.
 */
export function makeDays(byDay: Partial<Record<DayIndex, WorkoutCategory[]>> = {}): DayEntry[] {
    return makeDaysFromSessions(
        Object.fromEntries(
            Object.entries(byDay).map(([day, categories]) => [
                day,
                (categories ?? []).map((category) =>
                    makeSessionDetail({
                        category,
                        distanceKm: DISTANCE_CATEGORIES.has(category) ? 8.2 : null,
                    }),
                ),
            ]),
        ) as Partial<Record<DayIndex, SessionDetail[]>>,
    )
}

/** The same seven days, when a test needs to control each session's values. */
export function makeDaysFromSessions(
    byDay: Partial<Record<DayIndex, SessionDetail[]>> = {},
): DayEntry[] {
    return ([0, 1, 2, 3, 4, 5, 6] as DayIndex[]).map((day) => {
        const sessions = byDay[day] ?? []
        const durations = sessions
            .map((session) => session.durationMinutes)
            .filter((value): value is number => value !== null)
        const distances = sessions
            .map((session) => session.distanceKm)
            .filter((value): value is number => value !== null)

        return {
            day,
            categories: sessions.map((session) => session.category),
            sessions,
            totalDurationMinutes: durations.length
                ? durations.reduce((total, value) => total + value, 0)
                : null,
            totalDistanceKm: distances.length
                ? Math.round(distances.reduce((total, value) => total + value, 0) * 100) / 100
                : null,
        }
    })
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
        runCount: countRuns(days),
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
