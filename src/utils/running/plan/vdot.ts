import {
    DETRAINING_MIN_GAP_DAYS, DETRAINING_POINTS, PCT_BASE, PCT_FAST_RATE, PCT_FAST_WEIGHT, PCT_SLOW_RATE,
    PCT_SLOW_WEIGHT, PREDICT_TOLERANCE_S, VO2_INTERCEPT, VO2_LINEAR, VO2_QUADRATIC, ZONE_FRACTIONS,
} from './constants'

/**
 * Daniels–Gilbert VDOT and the paces it implies (running plan spec §6.2).
 * Pure. Distances in metres, times in seconds, paces in whole seconds per km.
 */

export type PaceRange = [number, number]
/** Each zone as [fast, slow] seconds per km. */
export type PaceZones = { E: PaceRange; T: PaceRange; I: PaceRange }

/** VDOT is stored to one decimal (plan decision D6). */
export function roundVdot(vdot: number): number {
    return Math.round(vdot * 10) / 10
}

/** VDOT for a race of `distanceM` metres in `seconds`, unrounded. */
export function vdotFromResult(distanceM: number, seconds: number): number {
    const t = seconds / 60
    const v = distanceM / t
    const vo2 = VO2_INTERCEPT + VO2_LINEAR * v + VO2_QUADRATIC * v * v
    const pct = PCT_BASE + PCT_FAST_WEIGHT * Math.exp(-PCT_FAST_RATE * t) + PCT_SLOW_WEIGHT * Math.exp(-PCT_SLOW_RATE * t)
    return vo2 / pct
}

/** Velocity in m/min at fraction `f` of `vdot`. */
export function velocityAt(vdot: number, f: number): number {
    const disc = VO2_LINEAR * VO2_LINEAR + 4 * VO2_QUADRATIC * (-VO2_INTERCEPT + f * vdot)
    return (-VO2_LINEAR + Math.sqrt(disc)) / (2 * VO2_QUADRATIC)
}

/** Pace in whole seconds per km at fraction `f` of `vdot`. */
export function paceAt(vdot: number, f: number): number {
    return Math.round(60_000 / velocityAt(vdot, f))
}

export function paceZones(vdot: number): PaceZones {
    const zone = ([low, high]: readonly [number, number]): PaceRange => [paceAt(vdot, high), paceAt(vdot, low)]
    return { E: zone(ZONE_FRACTIONS.E), T: zone(ZONE_FRACTIONS.T), I: zone(ZONE_FRACTIONS.I) }
}

/** The pace used to turn easy minutes into kilometres and back: the middle of E (plan decision D7). */
export function easyMidPace(zones: PaceZones): number {
    return Math.round((zones.E[0] + zones.E[1]) / 2)
}

/** Finish time in whole seconds for `distanceM` at `vdot`, by bisection to within 1 s. */
export function predictSeconds(vdot: number, distanceM: number): number {
    let fast = 1
    let slow = 24 * 3600
    while (slow - fast > PREDICT_TOLERANCE_S) {
        const mid = (fast + slow) / 2
        if (vdotFromResult(distanceM, mid) > vdot) fast = mid
        else slow = mid
    }
    return Math.round((fast + slow) / 2)
}

/** Daniels' detraining factor for a gap of `gapDays` without running. */
export function detrainingFactor(gapDays: number): number {
    const points = DETRAINING_POINTS
    if (gapDays <= points[0][0]) return points[0][1]
    for (let i = 1; i < points.length; i++) {
        const [d1, f1] = points[i]
        if (gapDays <= d1) {
            const [d0, f0] = points[i - 1]
            return f0 + ((gapDays - d0) / (d1 - d0)) * (f1 - f0)
        }
    }
    return points[points.length - 1][1]
}

/** True when a gap this long lowers VDOT (§6.2: 10 days or more). */
export function isDetrainingGap(gapDays: number): boolean {
    return gapDays >= DETRAINING_MIN_GAP_DAYS
}
