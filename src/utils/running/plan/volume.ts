import {
    CUTBACK_FACTOR, DISTANCE_STEP_KM, EASY_MAX_KM, EASY_MIN_KM, LONG_RAMP, LONG_STEP_KM, LONGEST_DAYS,
    LONGEST_FLOOR_KM, RACE_WEEK_EASY_MIN, RACE_WEEK_EASY_STRIDES_MIN, RACE_WEEK_FACTOR, RECENT_WEEKS,
    TAPER_WEEK_FACTOR, TREADMILL_LONG_MAX_MIN, WEEKLY_RAMP, WEEKLY_RAMP_SLOT3_RETURN,
} from './constants'
import { addDays, addWeeks, isSlot3Return, weekStartOf } from './season'
import type { Environment, VolumeInputs } from './types'
import type { PaceZones } from './vdot'

/**
 * Weekly volume (running plan spec §6.7). Pure. Long and easy runs are sized
 * in half kilometres, rounded down, so a rounded size never passes a cap
 * (plan decision D7). Minimum sizes override every volume ceiling, as §6.7
 * already says of the first week (plan decision D9).
 */

/** Floating-point slack for "≤" between sums of two-decimal distances. */
export const KM_EPSILON = 1e-6

export function floorHalf(km: number): number {
    return Math.floor((km + KM_EPSILON) / DISTANCE_STEP_KM) * DISTANCE_STEP_KM
}

export function clampEasy(km: number): number {
    return Math.min(EASY_MAX_KM, Math.max(EASY_MIN_KM, floorHalf(km)))
}

/** The distance covered in 90 minutes at the slow end of E pace, in km. */
export function treadmillCapKm(paces: PaceZones): number {
    return (TREADMILL_LONG_MAX_MIN * 60) / paces.E[1]
}

/** min(previous + 1 km, 1.10 × reference, peak, treadmill cap), in half kilometres. */
export function longRunCap(input: { reference: number; peak: number; environment: Environment; treadmillCapKm: number }): number {
    const caps = [input.reference + LONG_STEP_KM, LONG_RAMP * input.reference, input.peak]
    if (input.environment === 'treadmill') caps.push(input.treadmillCapKm)
    return floorHalf(Math.min(...caps))
}

/** 1.20 in the week slot 3 is added back, 1.10 otherwise. */
export function rampFactor(weekStart: string): number {
    return isSlot3Return(weekStart) ? WEEKLY_RAMP_SLOT3_RETURN : WEEKLY_RAMP
}

export type WeekSizing = { long_km: number; easy_km: number | null }

/**
 * A progressing week: the easy run takes what the target leaves (race plans)
 * or its own progression (maintenance); then, above the ramp cap, the easy run
 * is trimmed first (to 4 km) and then the long run's growth (to its reference).
 */
export function sizeProgressingWeek(input: {
    qualityKm: number
    long: number
    /** The long run with no growth: the floor the trim stops at. */
    referenceLong: number
    /** The easy run before trimming; null in winter. */
    easy: number | null
    /** The ramp cap; null for the first generated week, unless a hold is active (Wave 3 R2), which gives even the first week a cap. */
    cap: number | null
}): WeekSizing {
    let long = input.long
    let easy = input.easy
    if (input.cap === null) return { long_km: long, easy_km: easy }
    const total = () => input.qualityKm + long + (easy ?? 0)
    if (total() > input.cap + KM_EPSILON && easy !== null) {
        easy = Math.max(EASY_MIN_KM, floorHalf(input.cap - input.qualityKm - long))
    }
    if (total() > input.cap + KM_EPSILON) {
        long = Math.max(Math.min(input.referenceLong, long), floorHalf(input.cap - input.qualityKm - (easy ?? 0)))
    }
    return { long_km: long, easy_km: easy }
}

/** The easy run that fills a target: at least 4 km, at most 10. */
export function fillEasy(target: number, qualityKm: number, long: number): number {
    return clampEasy(target - qualityKm - long)
}

/** A cutback week: 75% of the previous week's volume, the long run at 75% of the previous one. */
export function sizeCutbackWeek(input: { previousKm: number; previousLong: number; qualityKm: number; summer: boolean }): WeekSizing {
    const target = CUTBACK_FACTOR * input.previousKm
    const long = Math.max(LONGEST_FLOOR_KM, floorHalf(CUTBACK_FACTOR * input.previousLong))
    return { long_km: long, easy_km: input.summer ? fillEasy(target, input.qualityKm, long) : null }
}

/** A taper week before race week: at most 70% of the peak week, trimming the easy run, then the long run, to their minimums. */
export function sizeTaperWeek(input: { peakKm: number; peakLong: number; qualityKm: number; summer: boolean }): WeekSizing {
    const target = TAPER_WEEK_FACTOR * input.peakKm
    let long = Math.max(LONGEST_FLOOR_KM, floorHalf(TAPER_WEEK_FACTOR * input.peakLong))
    let easy = input.summer ? fillEasy(target, input.qualityKm, long) : null
    const total = () => input.qualityKm + long + (easy ?? 0)
    if (total() > target + KM_EPSILON && easy !== null) easy = Math.max(EASY_MIN_KM, floorHalf(target - input.qualityKm - long))
    if (total() > target + KM_EPSILON) long = Math.max(LONGEST_FLOOR_KM, floorHalf(target - input.qualityKm - (easy ?? 0)))
    return { long_km: long, easy_km: easy }
}

/**
 * Race week's runs besides the race, in minutes: start at the top of each
 * range and take a minute at a time, from whichever run is further above its
 * floor, until they total at most 50% of the peak week or both are at their floors.
 */
export function sizeRaceWeek(input: { peakKm: number; summer: boolean; kmOf: (minutes: number, slot: 2 | 3) => number }): { slot2_min: number; slot3_min: number | null } {
    const cap = RACE_WEEK_FACTOR * input.peakKm
    let slot2: number = RACE_WEEK_EASY_STRIDES_MIN[1]
    let slot3: number | null = input.summer ? RACE_WEEK_EASY_MIN[1] : null
    const total = () => input.kmOf(slot2, 2) + (slot3 === null ? 0 : input.kmOf(slot3, 3))
    while (total() > cap + KM_EPSILON) {
        const room2 = slot2 - RACE_WEEK_EASY_STRIDES_MIN[0]
        const room3 = slot3 === null ? 0 : slot3 - RACE_WEEK_EASY_MIN[0]
        if (room2 <= 0 && room3 <= 0) break
        if (room2 >= room3) slot2 -= 1
        else if (slot3 !== null) slot3 -= 1
    }
    return { slot2_min: slot2, slot3_min: slot3 }
}

/** `recent_weekly_km` over the last four complete weeks, and `longest_30d_km` with its 5 km floor. */
export function volumeInputs(runs: readonly { date: string; km: number }[], today: string): VolumeInputs {
    const thisMonday = weekStartOf(today)
    const from = addWeeks(thisMonday, -RECENT_WEEKS)
    const recent = runs.filter(r => r.date >= from && r.date < thisMonday).reduce((sum, r) => sum + r.km, 0) / RECENT_WEEKS
    const since = addDays(today, -LONGEST_DAYS)
    const longest = runs.filter(r => r.date >= since && r.date <= today).reduce((max, r) => Math.max(max, r.km), 0)
    return { recent_weekly_km: Math.round(recent * 10) / 10, longest_30d_km: Math.max(LONGEST_FLOOR_KM, longest) }
}
