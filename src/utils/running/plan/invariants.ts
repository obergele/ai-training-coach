import { EASY_MIN_KM, LONGEST_FLOOR_KM, PEAK_LONG_KM, RACE_DISTANCE_M, RACE_WEEK_EASY_MIN, RACE_WEEK_EASY_STRIDES_MIN, RACE_WEEK_FACTOR, TAPER_WEEK_FACTOR, LONG_RAMP, LONG_STEP_KM } from './constants'
import { maintenanceCeilingKm } from './maintenance'
import { isCutbackWeek, rhythmIndex } from './phases'
import { seasonOf, slotsOf, weekStartOf } from './season'
import type { Phase, PlanKind, PlanWorkout, RaceDistance, VolumeInputs } from './types'
import { KM_EPSILON, rampFactor } from './volume'

/**
 * `checkPlanInvariants(workouts, context)` (running plan spec §6.10). Pure.
 * Runs after every generation, where a violation is a bug and throws, and
 * after every set of operations (Wave 3), where it is a violation sent back
 * to the agent. Each message starts with the invariant's number.
 */

export type InvariantContext = {
    plan: { kind: PlanKind; distance: RaceDistance | null; race_date: string | null; start_week: string; rhythm_from?: string | null }
    /** The first week the change touched: the long-run, ramp and taper checks start here. */
    fromWeek: string
    /** The references for the first week from `fromWeek` (§6.7: every regeneration re-anchors on actual runs). */
    volume: VolumeInputs
    treadmillCapKm: number
    /** The plan's rows before the change; their completed and missed rows must come through unchanged. */
    previous: readonly PlanWorkout[]
    /** The race row before a set of operations; null for a generation, which may legitimately rebuild it. */
    previousRace: PlanWorkout | null
}

export const PROGRESSING: readonly Phase[] = ['base', 'build', 'peak', 'maintenance_distance', 'maintenance_pace']

const total = (rows: readonly PlanWorkout[]) => rows.reduce((sum, r) => sum + r.distance_km, 0)
const slot = (rows: readonly PlanWorkout[], n: number) => rows.find(r => r.slot === n)
const isLong = (row: PlanWorkout | undefined) => row?.kind === 'long' || row?.kind === 'long_finish'

/** Minutes of a time-based run's steady part, strides excluded. */
function steadyMinutes(row: PlanWorkout | undefined): number {
    const step = row?.structure.segments.find(s => s.label === 'Main')?.steps[0]
    return (step?.seconds ?? 0) / 60
}

function same(a: PlanWorkout, b: PlanWorkout): boolean {
    const pick = (r: PlanWorkout) => JSON.stringify([
        r.week_start, r.slot, r.status, r.phase, r.environment, r.kind, r.intensity, r.distance_km, r.est_minutes,
        r.structure, r.title, r.notes, r.garmin_activity_id ?? null, r.actual ?? null,
    ])
    return pick(a) === pick(b)
}

export function checkPlanInvariants(workouts: readonly PlanWorkout[], ctx: InvariantContext): string[] {
    const violations: string[] = []
    const byWeek = new Map<string, PlanWorkout[]>()
    for (const w of workouts) byWeek.set(w.week_start, [...(byWeek.get(w.week_start) ?? []), w])
    const weeks = [...byWeek.keys()].sort()
    const raceWeek = ctx.plan.kind === 'race' && ctx.plan.race_date ? weekStartOf(ctx.plan.race_date) : null

    // 1. Each week has exactly its season's slots; race week has an outdoor race in slot 1.
    for (const week of weeks) {
        const season = seasonOf(week)
        const got = byWeek.get(week)!.map(r => r.slot).sort().join(',')
        const want = slotsOf(season).join(',')
        if (got !== want) violations.push(`1: week ${week} has slots ${got}; ${season} needs ${want}`)
    }
    if (raceWeek && byWeek.has(raceWeek)) {
        const first = slot(byWeek.get(raceWeek)!, 1)
        if (first?.kind !== 'race' || first.environment !== 'outdoor') violations.push(`1: race week ${raceWeek} has no outdoor race in slot 1`)
    }

    // 2 and 3. Long runs within §6.7's limits; the weekly ramp. The references start
    // from actual runs at fromWeek and follow the plan's own progressing weeks.
    let refLong = ctx.volume.longest_30d_km
    let lastFullKm = ctx.volume.recent_weekly_km
    let first = true
    for (const week of weeks.filter(w => w >= ctx.fromWeek)) {
        const rows = byWeek.get(week)!
        const phase = rows[0].phase
        const progressing = PROGRESSING.includes(phase)
        const cutback = isCutbackWeek(rhythmIndex(ctx.plan.start_week, week, ctx.plan.rhythm_from ?? null), phase)
        const long = slot(rows, 2)
        const easy = slot(rows, 3)
        const peak = isLong(long)
            ? (ctx.plan.kind === 'race' && ctx.plan.distance
                ? PEAK_LONG_KM[ctx.plan.distance]
                : maintenanceCeilingKm(long!.environment, ctx.treadmillCapKm))
            : 0
        const chained = progressing && !cutback && isLong(long)
        // Every planned long run is held to the treadmill cap; the others also to the peak.
        if (isLong(long) && long!.status === 'planned') {
            if (long!.environment === 'treadmill' && long!.distance_km > ctx.treadmillCapKm + KM_EPSILON) {
                violations.push(`2: week ${week} treadmill long run ${long!.distance_km} km is over 90 minutes`)
            }
            if (!chained && long!.distance_km > peak + KM_EPSILON) {
                violations.push(`2: week ${week} long run ${long!.distance_km} km is over its peak ${peak.toFixed(2)} km`)
            }
        }
        if (chained) {
            const limit = Math.min(refLong + LONG_STEP_KM, LONG_RAMP * refLong, peak)
            if (long!.status === 'planned' && long!.distance_km > limit + KM_EPSILON) {
                violations.push(`2: week ${week} long run ${long!.distance_km} km is over its limit ${limit.toFixed(2)} km`)
            }
            // R26 (Wave 2a carry-forward): §6.7's first week targets max(recent volume, its runs' minimum sizes),
            // so it may total more than the recent volume only with its easy run at the 4 km floor. A week with a
            // completed or missed run is not sized by the generator (its km are fixed), so the bound does not apply.
            if (first && rows.every(r => r.status === 'planned') && total(rows) > ctx.volume.recent_weekly_km + KM_EPSILON && easy && easy.distance_km > EASY_MIN_KM + KM_EPSILON) {
                violations.push(`3: week ${week} is the first week and totals ${total(rows).toFixed(2)} km, over the recent ${ctx.volume.recent_weekly_km.toFixed(2)} km a week`)
            }
            if (!first) {
                const cap = rampFactor(week) * lastFullKm
                const atMinimum = (!easy || easy.distance_km <= EASY_MIN_KM + KM_EPSILON) && long!.distance_km <= refLong + KM_EPSILON
                if (total(rows) > cap + KM_EPSILON && !atMinimum) {
                    violations.push(`3: week ${week} totals ${total(rows).toFixed(2)} km, over ${rampFactor(week)} × ${lastFullKm.toFixed(2)} km`)
                }
            }
            refLong = long!.distance_km
            lastFullKm = total(rows)
        }
        first = false
    }

    // 4. The race workout exists, in race week, unchanged. Only this plan's weeks count: rows
    // before its start week are an earlier goal's history (Wave 2b B5).
    if (ctx.plan.kind === 'race' && ctx.plan.distance && raceWeek) {
        const races = workouts.filter(w => w.kind === 'race' && w.week_start >= ctx.plan.start_week)
        const race = races[0]
        const distanceKm = Math.round(RACE_DISTANCE_M[ctx.plan.distance] / 10) / 100
        if (races.length !== 1 || race.week_start !== raceWeek || race.slot !== 1 || race.distance_km !== distanceKm) {
            violations.push(`4: the plan needs exactly one ${distanceKm} km race in slot 1 of ${raceWeek}`)
        } else if (ctx.previousRace && !same(race, ctx.previousRace)) {
            violations.push('4: the race workout changed')
        }
    }

    // 5. A recovery week has no quality run and no long run; taper volumes respect §6.7.
    for (const week of weeks.filter(w => w >= ctx.fromWeek && byWeek.get(w)![0].phase === 'recovery')) {
        if (byWeek.get(week)!.some(r => r.kind !== 'recovery')) violations.push(`5: recovery week ${week} has a quality or long run`)
    }
    if (ctx.plan.kind === 'race' && raceWeek) {
        const peakWeek = weeks.filter(w => w >= ctx.plan.start_week && byWeek.get(w)![0].phase === 'peak').at(-1)
        const peakKm = peakWeek ? total(byWeek.get(peakWeek)!) : ctx.volume.recent_weekly_km
        for (const week of weeks.filter(w => w >= ctx.fromWeek && byWeek.get(w)![0].phase === 'taper')) {
            const rows = byWeek.get(week)!
            if (week === raceWeek) {
                const others = rows.filter(r => r.kind !== 'race')
                const atMinimum = steadyMinutes(slot(rows, 2)) <= RACE_WEEK_EASY_STRIDES_MIN[0]
                    && (!slot(rows, 3) || steadyMinutes(slot(rows, 3)) <= RACE_WEEK_EASY_MIN[0])
                if (total(others) > RACE_WEEK_FACTOR * peakKm + KM_EPSILON && !atMinimum) {
                    violations.push(`5: race week ${week}'s other runs total ${total(others).toFixed(2)} km, over 50% of ${peakKm.toFixed(2)} km`)
                }
            } else {
                const atMinimum = (!slot(rows, 3) || slot(rows, 3)!.distance_km <= EASY_MIN_KM + KM_EPSILON)
                    && (slot(rows, 2)?.distance_km ?? 0) <= LONGEST_FLOOR_KM + KM_EPSILON
                if (total(rows) > TAPER_WEEK_FACTOR * peakKm + KM_EPSILON && !atMinimum) {
                    violations.push(`5: taper week ${week} totals ${total(rows).toFixed(2)} km, over 70% of ${peakKm.toFixed(2)} km`)
                }
            }
        }
    }
    // 6. No completed or missed workout has changed.
    for (const before of ctx.previous.filter(r => r.status !== 'planned')) {
        const after = workouts.find(w => w.week_start === before.week_start && w.slot === before.slot)
        if (!after || !same(before, after)) violations.push(`6: the ${before.status} workout in ${before.week_start} slot ${before.slot} changed`)
    }

    return violations
}
