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

/**
 * The index the cutback rhythm counts `week` by (§6.7): weeks since the
 * plan's start. From a restart on (cutback_next_week, Wave 3 R2) the restart
 * week is the fourth of its rhythm, a cutback, and the weeks after it count
 * on from there; weeks before it keep their place. A restart before the start
 * week is ignored.
 */
export function rhythmIndex(startWeek: string, week: string, rhythmFrom: string | null = null): number {
    if (rhythmFrom && rhythmFrom >= startWeek && week >= rhythmFrom) return weeksBetween(rhythmFrom, week) + CUTBACK_EVERY_WEEKS - 1
    return weeksBetween(startWeek, week)
}

/** The race plan's weeks: start week to race week, then the recovery week after the race. */
export function raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string, rhythmFrom: string | null = null): PlanWeek[] {
    const raceWeek = weekStartOf(raceDate)
    // Wave 2b: a race before the start would lay out zero weeks and a recovery week; callers check first (raceDateProblem).
    if (raceWeek < startWeek) throw new Error(`race week ${raceWeek} is before the plan start week ${startWeek}`)
    const total = weeksBetween(startWeek, raceWeek) + 1
    const weeks: PlanWeek[] = racePhases(distance, total).map((phase, index) => {
        const week_start = addWeeks(startWeek, index)
        const cutback = isCutbackWeek(rhythmIndex(startWeek, week_start, rhythmFrom), phase)
        return { week_start, index, season: seasonOf(week_start), phase, cutback, ...(cutback && week_start === rhythmFrom ? { restart: true } : {}) }
    })
    const recovery = addWeeks(raceWeek, 1)
    weeks.push({ week_start: recovery, index: total, season: seasonOf(recovery), phase: 'recovery', cutback: false })
    return weeks
}

/**
 * A maintenance week's place in its four-week block, counted from the plan's
 * start week. A restart (Wave 3 R2) is position 3 of the block it falls in,
 * which ends there; the next block starts the week after.
 */
export function maintenancePosition(startWeek: string, weekStart: string, rhythmFrom: string | null = null): { block: number; position: number } {
    if (rhythmFrom && rhythmFrom >= startWeek && weekStart >= rhythmFrom) {
        const restart = maintenancePosition(startWeek, rhythmFrom)
        const offset = weeksBetween(rhythmFrom, weekStart) + MAINTENANCE_BLOCK_WEEKS - 1
        return { block: restart.block + Math.floor(offset / MAINTENANCE_BLOCK_WEEKS), position: offset % MAINTENANCE_BLOCK_WEEKS }
    }
    const index = weeksBetween(startWeek, weekStart)
    return { block: Math.floor(index / MAINTENANCE_BLOCK_WEEKS), position: index % MAINTENANCE_BLOCK_WEEKS }
}

export function shortPlanWarning(distance: RaceDistance, totalWeeks: number): string | null {
    const minimum = SHORT_PLAN_WEEKS[distance]
    if (totalWeeks >= minimum) return null
    return `Only ${totalWeeks} weeks to race day: a ${DISTANCE_LABEL[distance]} plan wants at least ${minimum}. The base phase is shortened first.`
}
