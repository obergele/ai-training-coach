import { ANCHOR_MAX_AGE_DAYS, RACE_DISTANCE_M, RACE_PREDICTOR_FACTOR } from './constants'
import { daysBetween } from './season'
import type { Confidence, Environment, Fitness, FitnessSource, RaceDistance } from './types'
import { roundVdot, vdotFromResult } from './vdot'

/**
 * The fitness anchor (running plan spec §6.2). Pure. The Running tab's save
 * actions (Wave 2b) call `chooseAnchor`; the reconcile re-anchors on a time
 * trial or race through `anchorFromResult`.
 */

export type ResultCandidate = {
    source: 'manual' | 'time_trial' | 'race'
    distance_m: number
    seconds: number
    /** Local date, yyyy-MM-dd. */
    date: string
    environment: Environment
}

/** The latest garmin_daily_metrics row that carries a prediction. */
export type PredictorRow = {
    date: string
    race_pred_5k_seconds: number | null
    race_pred_10k_seconds: number | null
    race_pred_half_seconds: number | null
}

export type Anchor = {
    vdot: number
    source: FitnessSource
    distance_m: number
    seconds: number
    date: string
    confidence: Confidence
}

const PREDICTOR_COLUMN = {
    '5k': 'race_pred_5k_seconds',
    '10k': 'race_pred_10k_seconds',
    half: 'race_pred_half_seconds',
} as const

/** High for a manual result and an outdoor result, medium on the treadmill. */
export function anchorFromResult(result: ResultCandidate): Anchor {
    const confidence: Confidence = result.source === 'manual' || result.environment === 'outdoor' ? 'high' : 'medium'
    return {
        vdot: roundVdot(vdotFromResult(result.distance_m, result.seconds)),
        source: result.source,
        distance_m: result.distance_m,
        seconds: result.seconds,
        date: result.date,
        confidence,
    }
}

/**
 * 1. The most recent result dated within the last 56 days; a manual result
 *    wins a tie (plan decision D6).
 * 2. Garmin's race predictor for the goal distance (the half for a
 *    maintenance plan), times 1.02, confidence low.
 * 3. Otherwise null: the tab asks for a manual result.
 */
export function chooseAnchor(input: {
    today: string
    distance: RaceDistance | null
    results: readonly ResultCandidate[]
    predictor: PredictorRow | null
}): Anchor | null {
    const recent = input.results
        .filter(r => {
            const age = daysBetween(r.date, input.today)
            return age >= 0 && age <= ANCHOR_MAX_AGE_DAYS
        })
        .sort((a, b) => (a.date === b.date ? (a.source === 'manual' ? -1 : b.source === 'manual' ? 1 : 0) : a.date < b.date ? 1 : -1))
    if (recent.length > 0) return anchorFromResult(recent[0])

    const distance = input.distance ?? 'half'
    const predicted = input.predictor?.[PREDICTOR_COLUMN[distance]] ?? null
    if (input.predictor && predicted !== null) {
        const seconds = Math.round(predicted * RACE_PREDICTOR_FACTOR)
        const distanceM = RACE_DISTANCE_M[distance]
        return {
            vdot: roundVdot(vdotFromResult(distanceM, seconds)),
            source: 'race_predictor',
            distance_m: distanceM,
            seconds,
            date: input.predictor.date,
            confidence: 'low',
        }
    }
    return null
}

/** A new anchor as the plan's fitness, keeping the earlier fitness's stamps. */
export function fitnessFromAnchor(anchor: Anchor, prior: Fitness | null): Fitness {
    return {
        ...anchor,
        last_raise_on: prior?.last_raise_on ?? null,
        last_reanchor_on: prior?.last_reanchor_on ?? null,
        last_detrain_on: prior?.last_detrain_on ?? null,
    }
}
