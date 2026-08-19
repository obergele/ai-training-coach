import { addWeeks, endOfISOWeek, format, getISOWeek, getISOWeekYear, setISOWeek, startOfISOWeek } from 'date-fns'
import { fromZonedTime, toZonedTime } from 'date-fns-tz'

/**
 * Every function here takes the competition's own timezone. The per-user `tz`
 * cookie the Weekly Planner uses is deliberately never read: two players in
 * different zones must agree on which week a workout landed in.
 *
 * The pattern is always the same — toZonedTime() shifts an instant so its local
 * getters read as wall-clock time in the target zone, date-fns then does plain
 * calendar arithmetic on it, and fromZonedTime() converts back to a real
 * instant. That last step is what makes the countdown DST-correct.
 */

export function getCompetitionWeek(
    now: Date,
    timezone: string,
): { isoYear: number; isoWeek: number; weekStart: string; weekEnd: string } {
    const zoned = toZonedTime(now, timezone)

    return {
        isoYear: getISOWeekYear(zoned),
        isoWeek: getISOWeek(zoned),
        weekStart: format(startOfISOWeek(zoned), 'yyyy-MM-dd'),
        weekEnd: format(endOfISOWeek(zoned), 'yyyy-MM-dd'),
    }
}

export function getWeekStartFor(isoYear: number, isoWeek: number, timezone: string): string {
    // 4 January is always in ISO week 1, in every year and every zone.
    const jan4 = toZonedTime(new Date(Date.UTC(isoYear, 0, 4, 12)), timezone)

    return format(startOfISOWeek(setISOWeek(jan4, isoWeek)), 'yyyy-MM-dd')
}

export function getWeekReset(
    now: Date,
    timezone: string,
): { days: number; hours: number; minutes: number; totalMs: number } {
    const zoned = toZonedTime(now, timezone)
    const nextWeekStartWallClock = startOfISOWeek(addWeeks(zoned, 1))
    const totalMs = fromZonedTime(nextWeekStartWallClock, timezone).getTime() - now.getTime()

    return {
        days: Math.floor(totalMs / 86_400_000),
        hours: Math.floor(totalMs / 3_600_000) % 24,
        minutes: Math.floor(totalMs / 60_000) % 60,
        totalMs,
    }
}
