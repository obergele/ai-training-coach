import { differenceInCalendarDays, parseISO } from 'date-fns'
import type { DayEntry, DayIndex, PlayerWeek, WeekOutcome, WorkoutCategory } from './types'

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
 * At LEAST 3 RUN and at LEAST 1 GYM — a floor, not an equality. Both counts
 * only ever grow within a week, so "once secured, stays secured" follows and
 * needs no stored latch.
 */
export function isSafetyNetSecured(days: DayEntry[]): boolean {
    return countCategory(days, 'RUN') >= 3 && countCategory(days, 'GYM') >= 1
}

/**
 * The tie condition outranks points, and it outranks them mid-week too: it can
 * only ever become true, so reporting it early can never be contradicted later.
 */
export function resolveOutcome(p1: PlayerWeek, p2: PlayerWeek, isComplete: boolean): WeekOutcome {
    if (p1.safetyNetSecured && p2.safetyNetSecured) return 'tie-condition'
    if (!isComplete) return 'in-progress'
    if (p1.points > p2.points) return 'p1'
    if (p2.points > p1.points) return 'p2'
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
    }))

    for (const row of rows) {
        if (!row.scores_points) continue

        const offset = differenceInCalendarDays(parseISO(row.date), start)
        if (offset < 0 || offset > 6) continue

        entries[offset].categories.push(row.category)
    }

    return entries
}
