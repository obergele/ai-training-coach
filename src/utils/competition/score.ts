import { differenceInCalendarDays, parseISO } from 'date-fns'
import type { DayEntry, DayIndex, WeekOutcome, WorkoutCategory } from './types'

/** One session row, already narrowed to what scoring needs. */
export type SessionRow = { date: string; category: WorkoutCategory; scores_points: boolean }

/** One sessions row = one point. gym_logs and home_logs never score. */
export function countPoints(days: DayEntry[]): number {
    return days.reduce((total, day) => total + day.categories.length, 0)
}

export function countCategory(days: DayEntry[], category: WorkoutCategory): number {
    return days.reduce(
        (total, day) => total + day.categories.filter((entry) => entry === category).length,
        0,
    )
}

/**
 * The categories that count as a run toward the safety net. A treadmill run is
 * a run; the category only says where it happened. The database applies the
 * same rule in get_competition_year and emit_competition_event
 * (20261124000000_arena_treadmill_counts_as_run.sql): change one, change both.
 */
export const SAFETY_NET_RUN_CATEGORIES: readonly WorkoutCategory[] = ['RUN', 'TREADMILL']

export function isRunCategory(category: string | null): boolean {
    return (SAFETY_NET_RUN_CATEGORIES as readonly (string | null)[]).includes(category)
}

/** Runs in the week, treadmill included: the number the safety net's run target is held against. */
export function countRuns(days: DayEntry[]): number {
    return days.reduce((total, day) => total + day.categories.filter(isRunCategory).length, 0)
}

/**
 * The tie condition's floor, in one place. Three screens render these numbers
 * as pips and labels and two functions derive the rule from them, so a change
 * here ("make it 4 runs") lands everywhere at once.
 */
export const SAFETY_NET_RUN_TARGET = 3
export const SAFETY_NET_GYM_TARGET = 1

/**
 * At LEAST 3 runs (RUN or TREADMILL) and at LEAST 1 GYM — a floor, not an
 * equality. Both counts only ever grow within a week, so "once secured, stays
 * secured" follows and needs no stored latch.
 */
export function isSafetyNetSecuredFromCounts(runCount: number, gymCount: number): boolean {
    return runCount >= SAFETY_NET_RUN_TARGET && gymCount >= SAFETY_NET_GYM_TARGET
}

/** The same rule from a day-by-day breakdown, which is what week screens hold. */
export function isSafetyNetSecured(days: DayEntry[]): boolean {
    return isSafetyNetSecuredFromCounts(countRuns(days), countCategory(days, 'GYM'))
}

/**
 * The only part of a week's result that decides the outcome. PlayerWeek
 * satisfies it structurally, so week screens pass their PlayerWeek unchanged
 * while the year grid passes raw counts.
 */
export type OutcomeInput = { points: number; safetyNetSecured: boolean }

/**
 * The safety net means its holder cannot lose the week: a win on points over a
 * secured opponent becomes a tie. A shielded player who leads still wins.
 *
 * With both secured nobody can lose, so the tie is reported mid-week too — it
 * can only ever become true, so reporting it early can never be contradicted.
 * With one secured it waits for the week to end, because the holder can still
 * overtake and win it outright.
 */
export function resolveOutcome(p1: OutcomeInput, p2: OutcomeInput, isComplete: boolean): WeekOutcome {
    if (p1.safetyNetSecured && p2.safetyNetSecured) return 'tie-condition'
    if (!isComplete) return 'in-progress'
    // Both at zero is only reachable when neither player logged anything, so
    // this is an unplayed week rather than a contested draw.
    if (p1.points === 0 && p2.points === 0) return 'empty'
    if (p1.points > p2.points) return p2.safetyNetSecured ? 'tie-condition' : 'p1'
    if (p2.points > p1.points) return p1.safetyNetSecured ? 'tie-condition' : 'p2'
    return 'draw'
}

/**
 * -1 … 1, positive when p1 leads. The sign is slot-absolute; mapping it onto a
 * viewer-relative left/right bar is the screen's job, not this function's.
 */
export function tugOfWarPosition(p1Points: number, p2Points: number): number {
    const total = p1Points + p2Points
    if (total === 0) return 0

    return Math.max(-1, Math.min(1, (p1Points - p2Points) / total))
}

const CATEGORY_BY_NAME: Record<string, WorkoutCategory> = {
    run: 'RUN',
    gym: 'GYM',
    tennis: 'TENNIS',
    cycling: 'CYCLING',
    swim: 'SWIM',
    'ice skating': 'SKATING',
    treadmill: 'TREADMILL',
    'cross-country skiing': 'SKIING',
}

/** Normalises a free-text activity name. Anything unmapped scores as OTHER. */
export function categoryFromName(name: string): WorkoutCategory {
    return CATEGORY_BY_NAME[name.trim().toLowerCase()] ?? 'OTHER'
}

/**
 * Seven days, Monday first, from raw session rows. The scores_points filter
 * lives here and nowhere else: a Sick session excuses a weekly goal and must
 * not also win an Arena week.
 */
export function buildDayEntries(rows: SessionRow[], weekStart: string): DayEntry[] {
    const start = parseISO(weekStart)
    const entries: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayIndex,
        categories: [],
        // This builder predates session detail and has no session rows to
        // carry — it exists for the raw-rows path, which the Arena no longer
        // takes. A caller that needs detail composes from the RPC instead.
        sessions: [],
        totalDurationMinutes: null,
        totalDistanceKm: null,
    }))

    for (const row of rows) {
        if (!row.scores_points) continue

        const offset = differenceInCalendarDays(parseISO(row.date), start)
        if (offset < 0 || offset > 6) continue

        entries[offset].categories.push(row.category)
    }

    return entries
}
