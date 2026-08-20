import { getISOWeek, getISOWeekYear, getISOWeeksInYear, parseISO } from 'date-fns'
import { displayNameOrFallback } from '@/utils/profile/profile'
import {
    countCategory,
    countPoints,
    isSafetyNetSecured,
    isSafetyNetSecuredFromCounts,
    resolveOutcome,
} from './score'
import type {
    CompetitionContext,
    DayEntry,
    DayIndex,
    PlayerAccent,
    PlayerSlot,
    PlayerWeek,
    WeekScore,
    WorkoutCategory,
    YearGrid,
    YearWeek,
} from './types'
import { getCompetitionWeek, getWeekStartFor } from './week'

/**
 * Pure composition of the arena-04 RPC payloads. Nothing here does I/O and
 * nothing here reads the clock — `now` is always a parameter — so every rule
 * below is testable without a database and without fake timers.
 *
 * The row types mirror `20260819040000_competition_rpcs.sql` exactly. Their
 * fields are snake_case because that is what PostgREST returns; renaming one
 * silently breaks the wrapper at runtime, where TypeScript cannot see it.
 */

/** One row of `public.get_my_competition()`. */
export type MemberRow = {
    competition_id: string
    timezone: string
    started_on: string
    slot: PlayerSlot
    is_me: boolean
    accent: PlayerAccent
    display_name: string
}

/** One row of `public.get_competition_week()`. */
export type WeekCountRow = {
    slot: PlayerSlot
    day_index: number
    category: WorkoutCategory
    workout_count: number
}

/** One row of `public.get_competition_year()`. */
export type YearCountRow = {
    iso_week: number
    slot: PlayerSlot
    points: number
    run_count: number
    gym_count: number
}

/**
 * Null whenever the caller is in no competition, or the RPC returned something
 * that is not a complete two-player competition. Callers render an empty state.
 */
export function toContext(rows: MemberRow[]): CompetitionContext | null {
    const p1 = rows.find((row) => row.slot === 'p1')
    const p2 = rows.find((row) => row.slot === 'p2')
    const me = rows.find((row) => row.is_me)
    if (!p1 || !p2 || !me) return null

    return {
        competitionId: p1.competition_id,
        timezone: p1.timezone,
        startedOn: p1.started_on,
        me: me.slot,
        p1: { displayName: displayNameOrFallback(p1.display_name), accent: p1.accent },
        p2: { displayName: displayNameOrFallback(p2.display_name), accent: p2.accent },
    }
}

/**
 * Seven days, Monday first, for one player. The RPC returns aggregates, so a
 * count of 2 becomes two entries — that is what makes `countPoints` score a
 * double session correctly.
 */
export function daysFromCounts(rows: WeekCountRow[], slot: PlayerSlot): DayEntry[] {
    const days: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayIndex,
        categories: [],
    }))

    for (const row of rows) {
        if (row.slot !== slot) continue
        if (row.day_index < 0 || row.day_index > 6) continue

        for (let n = 0; n < row.workout_count; n += 1) {
            days[row.day_index].categories.push(row.category)
        }
    }

    return days
}

/**
 * True when the requested week has finished in the competition's timezone.
 * The current week is never complete, so its outcome stays 'in-progress'.
 */
function isWeekComplete(isoYear: number, isoWeek: number, timezone: string, now: Date): boolean {
    const current = getCompetitionWeek(now, timezone)

    return isoYear < current.isoYear || (isoYear === current.isoYear && isoWeek < current.isoWeek)
}

export function buildWeekScore(
    members: MemberRow[],
    counts: WeekCountRow[],
    isoYear: number,
    isoWeek: number,
    now: Date,
): WeekScore | null {
    const context = toContext(members)
    if (!context) return null

    const player = (slot: PlayerSlot): PlayerWeek => {
        const days = daysFromCounts(counts, slot)

        return {
            slot,
            displayName: context[slot].displayName,
            accent: context[slot].accent,
            days,
            points: countPoints(days),
            runCount: countCategory(days, 'RUN'),
            gymCount: countCategory(days, 'GYM'),
            safetyNetSecured: isSafetyNetSecured(days),
        }
    }

    const p1 = player('p1')
    const p2 = player('p2')

    return {
        competitionId: context.competitionId,
        isoYear,
        isoWeek,
        weekStart: getWeekStartFor(isoYear, isoWeek, context.timezone),
        timezone: context.timezone,
        p1,
        p2,
        outcome: resolveOutcome(p1, p2, isWeekComplete(isoYear, isoWeek, context.timezone, now)),
    }
}

export function buildYearGrid(
    members: MemberRow[],
    counts: YearCountRow[],
    isoYear: number,
    now: Date,
): YearGrid | null {
    const context = toContext(members)
    if (!context) return null

    // started_on is a bare 'yyyy-MM-dd', so it is read at face value for the
    // same reason the RPC reads sessions.date at face value: there is no
    // instant to convert. The timezone only decides which week is current.
    const startedOn = parseISO(context.startedOn)
    const startYear = getISOWeekYear(startedOn)
    const current = getCompetitionWeek(now, context.timezone)

    if (isoYear < startYear || isoYear > current.isoYear) {
        return { competitionId: context.competitionId, isoYear, weeks: [] }
    }

    const firstWeek = isoYear === startYear ? getISOWeek(startedOn) : 1
    const lastWeek =
        isoYear === current.isoYear
            ? current.isoWeek
            // Any mid-year date resolves the ISO year unambiguously.
            : getISOWeeksInYear(new Date(Date.UTC(isoYear, 5, 1)))

    const bySlotAndWeek = new Map<string, YearCountRow>()
    for (const row of counts) bySlotAndWeek.set(`${row.iso_week}:${row.slot}`, row)

    const weeks: YearWeek[] = []
    for (let isoWeek = firstWeek; isoWeek <= lastWeek; isoWeek += 1) {
        const p1 = bySlotAndWeek.get(`${isoWeek}:p1`)
        const p2 = bySlotAndWeek.get(`${isoWeek}:p2`)

        // The same floor the week screens use, from the one function that
        // owns it. The year grid never needs the day-by-day breakdown.
        const p1Secured = isSafetyNetSecuredFromCounts(p1?.run_count ?? 0, p1?.gym_count ?? 0)
        const p2Secured = isSafetyNetSecuredFromCounts(p2?.run_count ?? 0, p2?.gym_count ?? 0)

        weeks.push({
            isoWeek,
            p1Points: p1?.points ?? 0,
            p2Points: p2?.points ?? 0,
            p1Secured,
            p2Secured,
            outcome: resolveOutcome(
                { points: p1?.points ?? 0, safetyNetSecured: p1Secured },
                { points: p2?.points ?? 0, safetyNetSecured: p2Secured },
                isWeekComplete(isoYear, isoWeek, context.timezone, now),
            ),
        })
    }

    return { competitionId: context.competitionId, isoYear, weeks }
}
