import { ALL_TAPER_MAX_WEEKS, BUILD_WEEKS, CUTBACK_EVERY_WEEKS, MAINTENANCE_BLOCK_WEEKS, PEAK_WEEKS, SHORT_PLAN_WEEKS, TAPER_WEEKS } from './constants'
import { addWeeks, seasonOf, weekStartOf, weeksBetween } from './season'
import type { Phase, PlanWeek, RaceDistance } from './types'

/**
 * The phase layout (running plan spec §6.5) and the cutback rhythm (§6.7).
 * Pure. Phases are counted back from race week, the last taper week.
 */

const DISTANCE_LABEL: Record<RaceDistance, string> = { '5k': '5K', '10k': '10K', half: 'half-marathon' }

/** One phase per week, start week first and race week last. */
export function racePhases(distance: RaceDistance, totalWeeks: number): Phase[] {
    if (totalWeeks <= ALL_TAPER_MAX_WEEKS) return Array<Phase>(Math.max(totalWeeks, 0)).fill('taper')
    const taper = TAPER_WEEKS[distance]
    let remaining = totalWeeks - taper
    const peak = Math.min(PEAK_WEEKS, remaining)
    remaining -= peak
    const build = Math.min(BUILD_WEEKS, remaining)
    const base = remaining - build
    return [
        ...Array<Phase>(base).fill('base'),
        ...Array<Phase>(build).fill('build'),
        ...Array<Phase>(peak).fill('peak'),
        ...Array<Phase>(taper).fill('taper'),
    ]
}

/** Every fourth week from the plan's start, in base, build and maintenance; never in peak, taper or recovery. */
export function isCutbackWeek(index: number, phase: Phase): boolean {
    const eligible = phase === 'base' || phase === 'build' || phase === 'maintenance_distance' || phase === 'maintenance_pace'
    return eligible && (index + 1) % CUTBACK_EVERY_WEEKS === 0
}

/** The race plan's weeks: start week to race week, then the recovery week after the race. */
export function raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string): PlanWeek[] {
    const raceWeek = weekStartOf(raceDate)
    // Wave 2b: a race before the start would lay out zero weeks and a recovery week; callers check first (raceDateProblem).
    if (raceWeek < startWeek) throw new Error(`race week ${raceWeek} is before the plan start week ${startWeek}`)
    const total = weeksBetween(startWeek, raceWeek) + 1
    const weeks: PlanWeek[] = racePhases(distance, total).map((phase, index) => {
        const week_start = addWeeks(startWeek, index)
        return { week_start, index, season: seasonOf(week_start), phase, cutback: isCutbackWeek(index, phase) }
    })
    const recovery = addWeeks(raceWeek, 1)
    weeks.push({ week_start: recovery, index: total, season: seasonOf(recovery), phase: 'recovery', cutback: false })
    return weeks
}

/** A maintenance week's place in its four-week block, counted from the plan's start week. */
export function maintenancePosition(startWeek: string, weekStart: string): { block: number; position: number } {
    const index = weeksBetween(startWeek, weekStart)
    return { block: Math.floor(index / MAINTENANCE_BLOCK_WEEKS), position: index % MAINTENANCE_BLOCK_WEEKS }
}

export function shortPlanWarning(distance: RaceDistance, totalWeeks: number): string | null {
    const minimum = SHORT_PLAN_WEEKS[distance]
    if (totalWeeks >= minimum) return null
    return `Only ${totalWeeks} weeks to race day: a ${DISTANCE_LABEL[distance]} plan wants at least ${minimum}. The base phase is shortened first.`
}
