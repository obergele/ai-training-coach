import { isTreadmillSport } from '@/utils/garmin/sports'
import {
    BAND_REPS, CUT_SHORT_RATIO, DECOUPLING_HIGH, DECOUPLING_MIN_S, HR_ABOVE_CAP_SHARE, HR_DRIFT_MAX, MIN_STRUCTURED_REPS,
    MIN_WORK_LAP_S, PACE_HIT_PCT, PACE_SHORT_PCT, QUALITY_FASTER, QUALITY_SLOWER,
} from '@/utils/running/plan/constants'
import type { RunningWorkoutRow, Structure, WorkoutKind, WorkSource } from '@/utils/running/plan/types'
import type { PaceZones } from '@/utils/running/plan/vdot'
import type { HrBand, HrZones } from '@/utils/running/plan/zones'
import { byLapIndex, detectSessionShape, lapMetres, paceAtHr, secondHalf, structuredReps, type SignalLap } from './shape'

/**
 * The review's signals (running plan spec §7.3). Pure. Every run gets its
 * completion. An easy, long or recovery run is judged by HR against the easy
 * cap and by decoupling; so are softened and unplanned runs (R11). A 3×10 or
 * 4×4 is judged by each rep's second-half HR and the pace held at that HR,
 * against the athlete's own reference. Race pace and the long finish are
 * judged by pace against their target. On an uncorrected treadmill run pace is reported but
 * never flagged; a treadmill run with belt speeds (treadmill belt speeds §7.3)
 * is judged like an outdoor one.
 */

export type SignalFlag = 'cut_short' | 'hr_above_cap' | 'decoupling_high' | 'quality_short' | 'quality_strong' | 'over_ceiling' | 'under_band'

export type RunSignals = {
    completion_ratio: number | null
    hr_share_above_cap: number | null
    avg_hr: number | null
    easy_cap: number | null
    decoupling: number | null
    work_source: WorkSource | null
    reps: number | null
    reps_prescribed: number | null
    /** Each rep's second-half HR (HR-steered) or average HR (pace-steered), one decimal. */
    rep_hr: number[]
    pace_at_hr: number | null
    reference: number | null
    /** % against the reference (HR-steered) or the target (pace-steered), one decimal; positive is slower. */
    pace_delta_pct: number | null
    hit_rate: number | null
    pace_reliable: boolean
    softened: boolean
    flags: SignalFlag[]
}

export type SignalInput = {
    laps: readonly SignalLap[]
    sport: string | null
    /** The activity's distance; the laps' sum stands in when it is null. */
    distance_km: number | null
    /** The matched workout; null for an unplanned run. */
    workout: Pick<RunningWorkoutRow, 'kind' | 'distance_km' | 'structure'> | null
    /** R11: the session the Morning Coach softened, with its length. */
    softened: { duration_minutes: number } | null
    hr: HrZones
    paces: PaceZones
    /** The median pace_at_hr of the athlete's recent same-kind sessions (history.ts); null for none. */
    reference: number | null
    /** Treadmill belt speeds §7.3: the laps carry the belt speeds the owner entered. Absent means uncorrected. */
    corrected?: boolean
}

const EASY_KINDS: readonly WorkoutKind[] = ['easy', 'easy_strides', 'long', 'recovery']

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits
const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

function blank(unreliable: boolean): RunSignals {
    return {
        completion_ratio: null, hr_share_above_cap: null, avg_hr: null, easy_cap: null, decoupling: null,
        work_source: null, reps: null, reps_prescribed: null, rep_hr: [], pace_at_hr: null, reference: null,
        pace_delta_pct: null, hit_rate: null, pace_reliable: !unreliable, softened: false, flags: [],
    }
}

/** Actual distance over prescribed; a softened session's moving time over its own length (R11). */
function completion(input: SignalInput): number | null {
    if (input.softened) {
        const moving = input.laps.reduce((sum, l) => sum + (l.moving_seconds ?? 0), 0)
        return moving > 0 && input.softened.duration_minutes > 0 ? round(moving / (input.softened.duration_minutes * 60), 2) : null
    }
    if (!input.workout || !(input.workout.distance_km > 0)) return null
    const km = input.distance_km ?? lapMetres(input.laps) / 1000
    return km > 0 ? round(km / input.workout.distance_km, 2) : null
}

/**
 * §7.3 decoupling: the pace:HR ratio of the first half, by cumulative moving
 * time, over the second half's, minus 1. A lap the half-point falls inside is
 * split pro rata. Null below 40 minutes or without HR and distance.
 */
export function decouplingOf(laps: readonly SignalLap[]): number | null {
    const usable = byLapIndex(laps).filter(l => (l.moving_seconds ?? 0) > 0 && l.avg_hr !== null && l.distance_m !== null)
    const total = usable.reduce((sum, l) => sum + l.moving_seconds!, 0)
    if (total < DECOUPLING_MIN_S) return null
    const half = total / 2
    const halves = [{ metres: 0, beats: 0 }, { metres: 0, beats: 0 }]
    let elapsed = 0
    for (const l of usable) {
        const seconds = l.moving_seconds!
        const first = Math.max(0, Math.min(seconds, half - elapsed))
        halves[0].metres += (l.distance_m! * first) / seconds
        halves[0].beats += l.avg_hr! * first
        halves[1].metres += (l.distance_m! * (seconds - first)) / seconds
        halves[1].beats += l.avg_hr! * (seconds - first)
        elapsed += seconds
    }
    // Speed over HR in a half is its metres over its heartbeats.
    const [a, b] = halves.map(h => h.metres / h.beats)
    return Number.isFinite(a) && Number.isFinite(b) && b > 0 ? round(a / b - 1, 3) : null
}

/** HR against the easy cap, weighted by moving time, and decoupling. */
function easySignals(laps: readonly SignalLap[], cap: number | null, unreliable: boolean): Partial<RunSignals> {
    const timed = laps.filter(l => (l.moving_seconds ?? 0) > 0 && l.avg_hr !== null)
    const total = timed.reduce((sum, l) => sum + l.moving_seconds!, 0)
    const above = cap === null ? null : timed.filter(l => l.avg_hr! > cap).reduce((sum, l) => sum + l.moving_seconds!, 0)
    const share = above === null || total === 0 ? null : above / total
    const decoupling = decouplingOf(laps)
    const flags: SignalFlag[] = []
    if (share !== null && share > HR_ABOVE_CAP_SHARE) flags.push('hr_above_cap')
    if (decoupling !== null && decoupling > DECOUPLING_HIGH && !unreliable) flags.push('decoupling_high')
    return {
        hr_share_above_cap: share === null ? null : round(share, 2),
        avg_hr: total === 0 ? null : round(timed.reduce((sum, l) => sum + l.avg_hr! * l.moving_seconds!, 0) / total, 1),
        easy_cap: cap,
        decoupling,
        flags,
    }
}

/**
 * R7: structured steps (one is enough for a long finish), then this kind's
 * detected shape, then the fallback laps. A 3×10 or 4×4 whose laps show the
 * other shape was not this workout, so only the fallback reads it.
 */
function findReps(laps: readonly SignalLap[], kind: WorkoutKind, fallback: (lap: SignalLap) => boolean): { reps: SignalLap[][]; source: WorkSource } | null {
    const shape = kind === 'tempo' || kind === 'intervals' ? detectSessionShape(laps) : null
    const contradicted = shape !== null && shape.kind !== kind
    const structured = contradicted ? [] : structuredReps(laps)
    if (structured.length >= (kind === 'long_finish' ? 1 : MIN_STRUCTURED_REPS)) return { reps: structured, source: 'structure' }
    if (shape && !contradicted) return { reps: shape.reps, source: 'shape' }
    const loose = byLapIndex(laps).filter(l => (l.duration_seconds ?? 0) >= MIN_WORK_LAP_S && fallback(l))
    return loose.length > 0 ? { reps: loose.map(l => [l]), source: 'fallback' } : null
}

const mainOf = (structure: Structure) => structure.segments.find(s => s.label === 'Main')

/** §7.3, the 3×10 and 4×4: second-half HR against the band, the pace held at it against the reference. */
function hrSteered(input: SignalInput, kind: 'tempo' | 'intervals', unreliable: boolean): Partial<RunSignals> {
    const band: HrBand | null = kind === 'tempo' ? input.hr.tempo : input.hr.intervals
    const prescribed = mainOf(input.workout!.structure)?.repeat ?? null
    const found = findReps(input.laps, kind, l => band !== null && l.avg_hr !== null && l.avg_hr >= band[0])
    // I2: nothing found is not evidence of a short session. Auto-laps blur the reps, and without a band there is nothing to match them to.
    if (!found) return { reps: 0, reps_prescribed: prescribed, flags: [] }

    const repHr = found.reps.map(r => secondHalf(r).hr).filter((h): h is number => h !== null)
    const pace = paceAtHr(found.reps)
    // R7: a fallback reading is too coarse to compare with a reference.
    const reference = found.source === 'fallback' ? null : input.reference
    // I2: a fallback count is a guess from coarse laps, so it never proves fewer reps than prescribed.
    const fewer = found.source !== 'fallback' && prescribed !== null && found.reps.length < prescribed
    const flags: SignalFlag[] = []
    if (band !== null && repHr.length > 0) {
        const inBand = mean(repHr) >= band[0] && mean(repHr) <= band[1]
        const overCeiling = kind === 'tempo' && repHr.filter(h => h > band[1]).length >= BAND_REPS
        const underBand = kind === 'intervals' && repHr.filter(h => h < band[0]).length >= BAND_REPS
        if (overCeiling) flags.push('over_ceiling')
        if (underBand) flags.push('under_band')
        const judged = inBand && !unreliable && pace !== null && reference !== null
        if (fewer || (judged && pace! > reference! * (1 + QUALITY_SLOWER))) flags.push('quality_short')
        else if (judged && !overCeiling && pace! <= reference! * (1 - QUALITY_FASTER)) flags.push('quality_strong')
    } else if (fewer) {
        flags.push('quality_short')
    }
    return {
        work_source: found.source,
        reps: found.reps.length,
        reps_prescribed: prescribed,
        rep_hr: repHr.map(h => round(h, 1)),
        pace_at_hr: pace,
        reference,
        pace_delta_pct: pace !== null && reference !== null ? round(((pace - reference) / reference) * 100, 1) : null,
        flags,
    }
}

/** A work step's target pace in s/km: its pace range's middle, or its belt speed. */
function targetPace(structure: Structure): number | null {
    const step = mainOf(structure)?.steps.find(s => s.kind === 'work')
    if (step?.pace_s_per_km) return (step.pace_s_per_km[0] + step.pace_s_per_km[1]) / 2
    if (step?.speed_kmh) return 3600 / step.speed_kmh
    return null
}

function lapPace(l: SignalLap): number | null {
    const speed = l.avg_speed_mps ?? (l.distance_m !== null && (l.duration_seconds ?? 0) > 0 ? l.distance_m / l.duration_seconds! : null)
    return speed !== null && speed > 0 ? 1000 / speed : null
}

/** A rep's HR, weighted by time. */
function repHrOf(rep: readonly SignalLap[]): number | null {
    const timed = rep.filter(l => l.avg_hr !== null && (l.duration_seconds ?? 0) > 0)
    const seconds = timed.reduce((sum, l) => sum + l.duration_seconds!, 0)
    return seconds > 0 ? timed.reduce((sum, l) => sum + l.avg_hr! * l.duration_seconds!, 0) / seconds : null
}

/** §7.3, race pace and the long finish: each work lap's pace against the target. */
function paceSteered(input: SignalInput, kind: 'race_pace' | 'long_finish', unreliable: boolean): Partial<RunSignals> {
    const structure = input.workout!.structure
    const prescribed = kind === 'race_pace' ? (mainOf(structure)?.repeat ?? null) : null
    const target = targetPace(structure)
    // The fallback: laps faster than the midpoint between E-fast and T-slow pace.
    const threshold = (input.paces.E[0] + input.paces.T[1]) / 2
    const found = findReps(input.laps, kind, l => {
        const pace = lapPace(l)
        return pace !== null && pace < threshold
    })
    if (!found || target === null) return { work_source: found?.source ?? null, reps: found?.reps.length ?? 0, reps_prescribed: prescribed, flags: [] }

    const deltas = found.reps.flat().map(lapPace).filter((p): p is number => p !== null).map(p => ((p - target) / target) * 100)
    const repHr = found.reps.map(repHrOf).filter((h): h is number => h !== null)
    if (deltas.length === 0) return { work_source: found.source, reps: found.reps.length, reps_prescribed: prescribed, flags: [] }
    const hits = deltas.filter(d => Math.abs(d) <= PACE_HIT_PCT).length
    const flags: SignalFlag[] = []
    if (!unreliable) {
        if (mean(deltas) > PACE_SHORT_PCT) flags.push('quality_short')
        // Fallback laps are pre-selected as fast, so 'strong' from them is biased; 'short' stays (Wave 3 plan R7, controller ruling).
        else if (found.source !== 'fallback' && hits === deltas.length && repHr.length > 0 && repHr[repHr.length - 1] <= repHr[0] * (1 + HR_DRIFT_MAX)) flags.push('quality_strong')
    }
    return {
        work_source: found.source,
        reps: found.reps.length,
        reps_prescribed: prescribed,
        rep_hr: repHr.map(h => round(h, 1)),
        pace_delta_pct: round(mean(deltas), 1),
        hit_rate: round(hits / deltas.length, 2),
        flags,
    }
}

export function runSignals(input: SignalInput): RunSignals {
    // Treadmill belt speeds §7.3: only an uncorrected treadmill run has pace the review cannot trust.
    const unreliable = isTreadmillSport(input.sport) && input.corrected !== true
    const out = blank(unreliable)
    out.completion_ratio = completion(input)
    const base: SignalFlag[] = out.completion_ratio !== null && out.completion_ratio < CUT_SHORT_RATIO ? ['cut_short'] : []
    const kind = input.workout?.kind ?? null

    let judged: Partial<RunSignals> = {}
    if (input.softened || kind === null || EASY_KINDS.includes(kind)) judged = easySignals(input.laps, input.hr.easy_cap, unreliable)
    else if (kind === 'tempo' || kind === 'intervals') judged = hrSteered(input, kind, unreliable)
    else if (kind === 'race_pace' || kind === 'long_finish') judged = paceSteered(input, kind, unreliable)
    // A time trial and the race carry their completion only; the reconcile reads their result.

    return { ...out, ...judged, softened: input.softened !== null, flags: [...base, ...(judged.flags ?? [])] }
}
