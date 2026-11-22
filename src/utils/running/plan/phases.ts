import { ALL_TAPER_MAX_WEEKS, BUILD_WEEKS, CUTBACK_EVERY_WEEKS, MAINTENANCE_BLOCK_WEEKS, PEAK_WEEKS, SHORT_PLAN_WEEKS, TAPER_WEEKS } from './constants'
import { addWeeks, seasonOf, weekStartOf, weeksBetween } from './season'
import type { Phase, PlanAdjustments, PlanWeek, RaceDistance } from './types'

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

/** W15: every cutback restart the plan holds, Wave 3's single rhythm_from included, sorted and once each. */
export function rhythmRestarts(adjustments: PlanAdjustments | undefined): string[] {
    const all = [...(adjustments?.restarts ?? []), ...(adjustments?.rhythm_from ? [adjustments.rhythm_from] : [])]
    return [...new Set(all)].sort()
}

/** W15: the adjustments with one more restart. Earlier restarts and every other key stay; rhythm_from becomes restarts. */
export function withRestart(adjustments: PlanAdjustments | undefined, week: string): PlanAdjustments {
    const next: PlanAdjustments = { ...(adjustments ?? {}), restarts: rhythmRestarts({ ...adjustments, restarts: [...(adjustments?.restarts ?? []), week] }) }
    delete next.rhythm_from
    return next
}

/** The restarts that count for a plan starting on `startWeek`: those on or after it (a restart before the start is ignored). */
function counted(startWeek: string, restarts: readonly string[]): string[] {
    return [...new Set(restarts.filter(r => r >= startWeek))].sort()
}

/**
 * The index the cutback rhythm counts `week` by (§6.7): weeks since the
 * plan's start. A restart (cutback_next_week, Wave 3 R2) is the fourth week of
 * its rhythm, a cutback, and the weeks after it count on from there. The
 * latest restart on or before `week` governs it (Wave 4 W15); with none, the
 * plan's start does.
 */
export function rhythmIndex(startWeek: string, week: string, restarts: readonly string[] = []): number {
    const latest = counted(startWeek, restarts).filter(r => r <= week).at(-1)
    if (latest) return weeksBetween(latest, week) + CUTBACK_EVERY_WEEKS - 1
    return weeksBetween(startWeek, week)
}

/** The race plan's weeks: start week to race week, then the recovery week after the race. */
export function raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string, restarts: readonly string[] = []): PlanWeek[] {
    const raceWeek = weekStartOf(raceDate)
    // Wave 2b: a race before the start would lay out zero weeks and a recovery week; callers check first (raceDateProblem).
    if (raceWeek < startWeek) throw new Error(`race week ${raceWeek} is before the plan start week ${startWeek}`)
    const total = weeksBetween(startWeek, raceWeek) + 1
    const weeks: PlanWeek[] = racePhases(distance, total).map((phase, index) => {
        const week_start = addWeeks(startWeek, index)
        const cutback = isCutbackWeek(rhythmIndex(startWeek, week_start, restarts), phase)
        return { week_start, index, season: seasonOf(week_start), phase, cutback, ...(cutback && restarts.includes(week_start) ? { restart: true } : {}) }
    })
    const recovery = addWeeks(raceWeek, 1)
    weeks.push({ week_start: recovery, index: total, season: seasonOf(recovery), phase: 'recovery', cutback: false })
    return weeks
}

/**
 * A maintenance week's place in its four-week block, counted from the plan's
 * start week. A restart (Wave 3 R2) is position 3 of the block it falls in,
 * which ends there; the next block starts the week after. With several
 * restarts (Wave 4 W15), the latest one on or before the week governs it, and
 * its own place is found through the restarts before it.
 */
export function maintenancePosition(startWeek: string, weekStart: string, restarts: readonly string[] = []): { block: number; position: number } {
    const all = counted(startWeek, restarts)
    const latest = all.filter(r => r <= weekStart).at(-1)
    if (latest) {
        const restart = maintenancePosition(startWeek, latest, all.filter(r => r < latest))
        const offset = weeksBetween(latest, weekStart) + MAINTENANCE_BLOCK_WEEKS - 1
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
