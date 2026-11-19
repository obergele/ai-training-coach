import { addDays as addDaysFns, differenceInCalendarDays, format, getISODay, parseISO, startOfISOWeek } from 'date-fns'
import { ENVIRONMENT_BY_SEASON, SLOTS_BY_SEASON, START_THIS_WEEK_LAST_ISO_DAY, WINTER_MONTHS } from './constants'
import type { Environment, Season, Slot } from './types'

/**
 * Calendar arithmetic on local dates, `yyyy-MM-dd` strings in and out (running
 * plan spec §6.1). Weeks run Monday to Sunday; a week is named by its Monday.
 */

export function addDays(date: string, days: number): string {
    return format(addDaysFns(parseISO(date), days), 'yyyy-MM-dd')
}

export function addWeeks(weekStart: string, weeks: number): string {
    return addDays(weekStart, weeks * 7)
}

export function daysBetween(from: string, to: string): number {
    return differenceInCalendarDays(parseISO(to), parseISO(from))
}

export function weeksBetween(fromWeek: string, toWeek: string): number {
    return Math.round(daysBetween(fromWeek, toWeek) / 7)
}

/** The Monday of the week holding `date`. */
export function weekStartOf(date: string): string {
    return format(startOfISOWeek(parseISO(date)), 'yyyy-MM-dd')
}

/** The Monday after the week holding `date`. */
export function nextMonday(date: string): string {
    return addWeeks(weekStartOf(date), 1)
}

/** A week's season is the month its Thursday falls in (spec decision 10). */
export function seasonOf(weekStart: string): Season {
    const thursday = addDaysFns(parseISO(weekStart), 3)
    return WINTER_MONTHS.includes(thursday.getMonth() + 1) ? 'winter' : 'summer'
}

export function slotsOf(season: Season): readonly Slot[] {
    return SLOTS_BY_SEASON[season]
}

export function environmentOf(season: Season): Environment {
    return ENVIRONMENT_BY_SEASON[season]
}

/** This week if today is Monday to Wednesday, otherwise next Monday (§6.1). */
export function planStartWeek(today: string): string {
    return getISODay(parseISO(today)) <= START_THIS_WEEK_LAST_ISO_DAY ? weekStartOf(today) : nextMonday(today)
}

/** True for the first summer week after a winter week: the week slot 3 is added back. */
export function isSlot3Return(weekStart: string): boolean {
    return seasonOf(weekStart) === 'summer' && seasonOf(addWeeks(weekStart, -1)) === 'winter'
}
