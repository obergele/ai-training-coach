import {
    GARMIN_LTHR_ZONE_FLOORS_PCT, KARVONEN_EASY_CAP, KARVONEN_FOUR_BY_FOUR, KARVONEN_SUB_THRESHOLD, LTHR_EASY_CAP, LTHR_FOUR_BY_FOUR,
    LTHR_SUB_THRESHOLD, MAX_EASY_CAP, MAX_FOUR_BY_FOUR, MAX_SUB_THRESHOLD,
} from './constants'
import type { EffectiveHr, Environment, HrInputs } from './types'
import { paceZones, type PaceZones } from './vdot'

/**
 * The plan's three HR targets and its pace zones (running plan spec §6.2,
 * §6.4). Pure. Every bound is rounded to a whole bpm with Math.round, which is
 * what §6.4's worked example (158–167, 159–168, 160–167) pins.
 */

export type HrSourceUsed = 'lthr' | 'karvonen' | 'max' | 'none'
export type HrBand = [number, number]
export type HrZones = {
    easy_cap: number | null
    /** The sub-threshold band, for the 3×10 family. */
    tempo: HrBand | null
    /** The 4×4 band. */
    intervals: HrBand | null
    /** Where the easy cap and the tempo band came from; they share one search order. */
    source: HrSourceUsed
    intervals_source: HrSourceUsed
    /** The LTHR the Garmin zone labels read; null labels nothing. */
    lthr: number | null
}

export type GuideSource = 'daniels' | 'last_time'
export type Guide = { pace: number; source: GuideSource }
export type GuidePaces = { tempo: Record<Environment, Guide>; intervals: Record<Environment, Guide> }
/** `pace_at_hr` from the most recent completed session of each kind and environment (Wave 3 fills it). */
export type LastTimePaces = {
    tempo?: Partial<Record<Environment, number>>
    intervals?: Partial<Record<Environment, number>>
}

export type Zones = { hr: HrZones; paces: PaceZones; guides: GuidePaces }

const band = (low: number, high: number): HrBand => [Math.round(low), Math.round(high)]

function lthrRow(lthr: number) {
    return {
        easy: Math.round(LTHR_EASY_CAP * lthr),
        tempo: band(LTHR_SUB_THRESHOLD[0] * lthr, LTHR_SUB_THRESHOLD[1] * lthr),
        intervals: band(LTHR_FOUR_BY_FOUR[0] * lthr, LTHR_FOUR_BY_FOUR[1] * lthr),
    }
}

function karvonenRow(max: number, rest: number) {
    const reserve = max - rest
    return {
        easy: Math.round(rest + KARVONEN_EASY_CAP * reserve),
        tempo: band(rest + KARVONEN_SUB_THRESHOLD[0] * reserve, rest + KARVONEN_SUB_THRESHOLD[1] * reserve),
        intervals: band(rest + KARVONEN_FOUR_BY_FOUR[0] * reserve, rest + KARVONEN_FOUR_BY_FOUR[1] * reserve),
    }
}

function maxRow(max: number) {
    return {
        easy: Math.round(MAX_EASY_CAP * max),
        tempo: band(MAX_SUB_THRESHOLD[0] * max, MAX_SUB_THRESHOLD[1] * max),
        intervals: band(MAX_FOUR_BY_FOUR[0] * max, MAX_FOUR_BY_FOUR[1] * max),
    }
}

/**
 * The easy cap and the tempo band look at LTHR, then Karvonen, then max only.
 * The 4×4 band looks at the rows that use max HR first (Karvonen, then max
 * only), then LTHR (plan decision D5).
 */
export function hrZones(hr: EffectiveHr): HrZones {
    const lthr = hr.lthr !== null ? lthrRow(hr.lthr) : null
    const karvonen = hr.max !== null && hr.rest !== null ? karvonenRow(hr.max, hr.rest) : null
    const max = hr.max !== null ? maxRow(hr.max) : null

    const easyAndTempo = lthr ? { row: lthr, source: 'lthr' as const }
        : karvonen ? { row: karvonen, source: 'karvonen' as const }
        : max ? { row: max, source: 'max' as const }
        : null
    const intervals = karvonen ? { row: karvonen, source: 'karvonen' as const }
        : max ? { row: max, source: 'max' as const }
        : lthr ? { row: lthr, source: 'lthr' as const }
        : null

    return {
        easy_cap: easyAndTempo?.row.easy ?? null,
        tempo: easyAndTempo?.row.tempo ?? null,
        intervals: intervals?.row.intervals ?? null,
        source: easyAndTempo?.source ?? 'none',
        intervals_source: intervals?.source ?? 'none',
        lthr: hr.lthr,
    }
}

/** The Garmin LTHR zone a bpm sits in, 1–5, counting a floor as its own zone; 0 below Z1. */
function garminZone(bpm: number, lthr: number): number {
    return GARMIN_LTHR_ZONE_FLOORS_PCT.filter(pct => bpm * 100 >= pct * lthr).length
}

/**
 * A target's Garmin zone label: 'Z2' for a cap or a band inside one zone,
 * 'Z3–Z4' for a band across two. Null without LTHR, or when a bound is below Z1.
 */
export function garminZoneLabel(low: number | null, high: number, lthr: number | null): string | null {
    if (lthr === null) return null
    const top = garminZone(high, lthr)
    const bottom = low === null ? top : garminZone(low, lthr)
    if (bottom === 0) return null
    return bottom === top ? `Z${top}` : `Z${bottom}–Z${top}`
}

/** The stored HR inputs, with resting HR falling back to the 7-day median (§4.4). */
export function effectiveHr(hr: HrInputs, restingMedian: number | null): EffectiveHr {
    return {
        max: hr.max?.value ?? null,
        rest: hr.rest?.value ?? restingMedian,
        lthr: hr.lthr?.value ?? null,
    }
}

/** Median of the non-null values, a mean of the middle two rounded for an even count. */
export function medianRestingHr(values: readonly (number | null)[]): number | null {
    const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b)
    if (sorted.length === 0) return null
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/** Guide paces: last time's `pace_at_hr` where one exists, else Daniels' T (3×10) and I (4×4) pace. */
export function guidePaces(paces: PaceZones, lastTime: LastTimePaces): GuidePaces {
    const guide = (last: number | undefined, daniels: number): Guide =>
        last !== undefined ? { pace: last, source: 'last_time' } : { pace: daniels, source: 'daniels' }
    return {
        tempo: { outdoor: guide(lastTime.tempo?.outdoor, paces.T[0]), treadmill: guide(lastTime.tempo?.treadmill, paces.T[0]) },
        intervals: { outdoor: guide(lastTime.intervals?.outdoor, paces.I[0]), treadmill: guide(lastTime.intervals?.treadmill, paces.I[0]) },
    }
}

export function buildZones(vdot: number, hr: EffectiveHr, lastTime: LastTimePaces = {}): Zones {
    const paces = paceZones(vdot)
    return { hr: hrZones(hr), paces, guides: guidePaces(paces, lastTime) }
}

/** km/h for a pace, rounded to 0.1 (§6.4). */
export function beltSpeed(paceSPerKm: number): number {
    return Math.round((3600 / paceSPerKm) * 10) / 10
}
