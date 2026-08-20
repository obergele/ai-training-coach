import { getISOWeeksInYear, parseISO } from 'date-fns'
import type { YearGrid, YearWeek } from './types'
import { getWeekStartFor } from './week'

/**
 * Turns a YearGrid into the twelve month rows spec §4.C asks for. Pure: no
 * clock, no I/O, so every rule below is testable without a database.
 *
 * It takes no `now`. It does not need one — YearGrid.weeks already stops at
 * the current week, so every future week is simply absent, and resolveOutcome()
 * already stamped the current week 'in-progress' when the grid was built
 * server-side. A second clock read here could only disagree with the first.
 */

export type WeekBoxState =
    | 'p1'
    | 'p2'
    | 'draw'
    | 'tie-condition'
    | 'empty'
    | 'in-progress'
    /** Before the competition started, or still in the future. Not a result. */
    | 'out-of-range'

export type WeekBox = {
    isoWeek: number
    state: WeekBoxState
    p1Points: number
    p2Points: number
}

export type MonthRow = { month: number; label: string; weeks: WeekBox[] }

export const MONTH_LABELS = [
    'JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN',
    'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC',
] as const

export function weeksInIsoYear(isoYear: number): number {
    // Any mid-year date resolves the ISO year unambiguously — the same trick
    // buildYearGrid() uses for the same reason.
    return getISOWeeksInYear(new Date(Date.UTC(isoYear, 5, 1)))
}

export function groupWeeksByMonth(grid: YearGrid | null, timezone: string): MonthRow[] {
    const rows: MonthRow[] = MONTH_LABELS.map((label, month) => ({ month, label, weeks: [] }))
    if (!grid) return rows

    const byWeek = new Map<number, YearWeek>()
    for (const week of grid.weeks) byWeek.set(week.isoWeek, week)

    for (let isoWeek = 1; isoWeek <= weeksInIsoYear(grid.isoYear); isoWeek += 1) {
        /**
         * A week belongs to the month containing its MONDAY — its ISO week
         * start, in the competition's timezone. That makes the assignment
         * unambiguous for a week that straddles a month boundary, which is why
         * week 5 of 2026 sits in January rather than February.
         *
         * The consequence, which FR 09 explicitly prefers over prettiness: ISO
         * week 1 can start in late December, so it lands in the DEC row of its
         * own ISO year's grid and the JAN row starts at week 2.
         */
        const monday = getWeekStartFor(grid.isoYear, isoWeek, timezone)
        const month = parseISO(monday).getMonth()
        const week = byWeek.get(isoWeek)

        rows[month].weeks.push({
            isoWeek,
            state: week ? week.outcome : 'out-of-range',
            p1Points: week?.p1Points ?? 0,
            p2Points: week?.p2Points ?? 0,
        })
    }

    return rows
}
