import type { LapRow } from '@/utils/garmin/types'
import { AUTO_LAP_TOLERANCE_M, SHAPE_3X10, SHAPE_4X4, SHAPE_RECOVERY_SPEED_MAX } from '@/utils/running/plan/constants'

/**
 * A session's reps (running plan spec §7.3; Wave 3 plan R6–R8). Pure. The
 * structured steps come first: Garmin marks them on each lap. A detected
 * 4×4 or 3×10 shape comes next, which also lets backfilled and unplanned
 * runs serve as references. Each rep's second half, by time, is what HR is
 * judged over, because HR lags for the first minute or two.
 */

/** A lap as the review reads it. */
export type SignalLap = Pick<LapRow,
    | 'lap_index' | 'duration_seconds' | 'moving_seconds' | 'distance_m' | 'avg_speed_mps' | 'avg_hr' | 'max_hr'
    | 'avg_cadence' | 'elevation_gain_m' | 'intensity_type' | 'wkt_step_index'>

/** What structuredReps reads; the reconcile's laps carry it too. */
type StepLap = Pick<LapRow, 'lap_index' | 'intensity_type' | 'wkt_step_index'>

export type ShapeKind = 'tempo' | 'intervals'
export type Shape = { kind: ShapeKind; reps: SignalLap[][] }
export type SecondHalf = { seconds: number; metres: number; hr: number | null }

const WORK_TYPES: readonly string[] = ['ACTIVE', 'INTERVAL']

export function byLapIndex<T extends { lap_index: number }>(laps: readonly T[]): T[] {
    return [...laps].sort((a, b) => a.lap_index - b.lap_index)
}

export const lapSeconds = (laps: readonly { duration_seconds: number | null }[]): number =>
    laps.reduce((sum, l) => sum + (l.duration_seconds ?? 0), 0)
export const lapMetres = (laps: readonly { distance_m: number | null }[]): number =>
    laps.reduce((sum, l) => sum + (l.distance_m ?? 0), 0)

/**
 * The structured work steps as reps: maximal runs of consecutive ACTIVE or
 * INTERVAL laps sharing one wkt_step_index; any other lap ends a run (Wave 1
 * spike §8: every rep shares index 1, RECOVERY laps delimit them, and the 1 km
 * auto-lap splits a 3×10 rep in two). The stop lap carries no index and is
 * never work.
 */
export function structuredReps<T extends StepLap>(laps: readonly T[]): T[][] {
    const reps: T[][] = []
    let current: T[] = []
    for (const l of byLapIndex(laps)) {
        const work = l.wkt_step_index !== null && WORK_TYPES.includes(l.intensity_type ?? '')
        if (work && current.length > 0 && current[current.length - 1].wkt_step_index === l.wkt_step_index) {
            current.push(l)
            continue
        }
        if (current.length > 0) reps.push(current)
        current = work ? [l] : []
    }
    if (current.length > 0) reps.push(current)
    return reps
}

/**
 * A rep's second half, by time. Each lap contributes the seconds it spends
 * past the half-point, with its distance pro rata. Its HR is its average,
 * except for the lap the half-point falls inside, which stands at the midpoint
 * of its average and maximum (owner decision R6): in a hard rep HR climbs and
 * peaks near the end.
 */
export function secondHalf(rep: readonly SignalLap[]): SecondHalf {
    const half = lapSeconds(rep) / 2
    let start = 0
    let seconds = 0
    let metres = 0
    let beats = 0
    let beatSeconds = 0
    for (const l of byLapIndex(rep)) {
        const duration = l.duration_seconds ?? 0
        const end = start + duration
        const portion = Math.max(0, end - Math.max(start, half))
        if (portion > 0) {
            seconds += portion
            metres += ((l.distance_m ?? 0) * portion) / duration
            const straddles = start < half
            const hr = straddles && l.avg_hr !== null && l.max_hr !== null ? (l.avg_hr + l.max_hr) / 2 : l.avg_hr
            if (hr !== null) {
                beats += hr * portion
                beatSeconds += portion
            }
        }
        start = end
    }
    return { seconds, metres, hr: beatSeconds > 0 ? beats / beatSeconds : null }
}

/** §7.3 pace_at_hr: the second halves' total time over their total distance, in whole s/km; null without distance. */
export function paceAtHr(reps: readonly (readonly SignalLap[])[]): number | null {
    const halves = reps.map(secondHalf)
    const metres = halves.reduce((sum, h) => sum + h.metres, 0)
    const seconds = halves.reduce((sum, h) => sum + h.seconds, 0)
    return metres > 0 ? Math.round((seconds / metres) * 1000) : null
}

/** R8: every structured work run collapsed into one segment, and every other lap a segment of its own. */
function segments(laps: readonly SignalLap[]): SignalLap[][] {
    const sorted = byLapIndex(laps)
    const runOf = new Map<number, SignalLap[]>()
    for (const run of structuredReps(sorted)) for (const l of run) runOf.set(l.lap_index, run)
    const out: SignalLap[][] = []
    for (const l of sorted) {
        const run = runOf.get(l.lap_index)
        if (!run) out.push([l])
        else if (run[0] === l) out.push(run)
    }
    return out
}

const speedOf = (segment: readonly SignalLap[]): number => {
    const seconds = lapSeconds(segment)
    return seconds > 0 ? lapMetres(segment) / seconds : 0
}

const within = (value: number, [min, max]: readonly [number, number]): boolean => value >= min && value <= max

/** R8: an unstructured run of mostly whole-kilometre laps is auto-lapped; its laps say nothing about reps. */
function autoLapped(laps: readonly SignalLap[]): boolean {
    const whole = laps.filter(l => l.distance_m !== null && Math.abs(l.distance_m - 1000) <= AUTO_LAP_TOLERANCE_M).length
    return whole * 2 > laps.length
}

/**
 * §7.3's shapes among a run's segments (R8). A 4×4 is four reps of 3:30–4:30,
 * each followed by 2–4 min. A 3×10 is three reps of 9–11 min, each followed by
 * 0:30–2:30. Every recovery runs at most SHAPE_RECOVERY_SPEED_MAX of the
 * reps' mean speed, so steady running never reads as a shape. Null when
 * neither is there.
 */
export function detectSessionShape(laps: readonly SignalLap[]): Shape | null {
    const structured = laps.some(l => l.wkt_step_index !== null)
    if (!structured && autoLapped(laps)) return null
    const segs = segments(laps)
    for (const shape of [SHAPE_4X4, SHAPE_3X10]) {
        for (let start = 0; start + 2 * shape.reps <= segs.length; start++) {
            const reps: SignalLap[][] = []
            const recoveries: SignalLap[][] = []
            for (let r = 0; r < shape.reps; r++) {
                const work = segs[start + 2 * r]
                const recover = segs[start + 2 * r + 1]
                if (!within(lapSeconds(work), shape.work) || !within(lapSeconds(recover), shape.recover)) break
                reps.push(work)
                recoveries.push(recover)
            }
            if (reps.length < shape.reps) continue
            const repSpeed = reps.reduce((sum, r) => sum + speedOf(r), 0) / reps.length
            if (recoveries.every(r => speedOf(r) <= SHAPE_RECOVERY_SPEED_MAX * repSpeed)) return { kind: shape.kind, reps }
        }
    }
    return null
}
