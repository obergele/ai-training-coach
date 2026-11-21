import {
    HALF_RACE_PACE_RECOVER_S, INTERVAL_REP_S, INTERVALS_RECOVER_S, LONG_FINISH_STEPS_KM, RACE_PACE_REP_M,
    SHORT_RACE_PACE_RECOVER_S, TEMPO_RECOVER_S, TIME_TRIAL_ANCHOR_AGE_DAYS,
} from './constants'
import { daysBetween, isSlot3Return } from './season'
import type { PlanWeek, RaceDistance } from './types'

/**
 * The quality catalogue and the weekly choice of sessions (running plan spec
 * §6.6, §6.9). Pure. Sizes are fixed once a session reaches full size;
 * progress shows as pace at the same HR, never as more reps.
 */

export type MainSetId =
    | 'tempo_3x6' | 'tempo_3x8' | 'tempo_3x10' | 'tempo_2x10'
    | 'intervals_3x4' | 'intervals_4x4'
    | 'rp_half_2x3k' | 'rp_half_3x3k'
    | 'rp_10k_5x1500' | 'rp_10k_4x2k'
    | 'rp_5k_6x800' | 'rp_5k_5x1k'
    | 'rp_taper_3x1k'

export type MainSet = {
    kind: 'tempo' | 'intervals' | 'race_pace'
    reps: number
    /** A rep is timed (tempo, intervals) or measured (race pace). */
    work_s?: number
    work_m?: number
    recover_s: number
}

const tempo = (reps: number, minutes: number): MainSet => ({ kind: 'tempo', reps, work_s: minutes * 60, recover_s: TEMPO_RECOVER_S })
const intervals = (reps: number): MainSet => ({ kind: 'intervals', reps, work_s: INTERVAL_REP_S, recover_s: INTERVALS_RECOVER_S })
const racePace = (reps: number, metres: number, recoverS: number): MainSet => ({ kind: 'race_pace', reps, work_m: metres, recover_s: recoverS })

export const MAIN_SETS: Record<MainSetId, MainSet> = {
    tempo_3x6: tempo(3, 6),
    tempo_3x8: tempo(3, 8),
    tempo_3x10: tempo(3, 10),
    tempo_2x10: tempo(2, 10),
    intervals_3x4: intervals(3),
    intervals_4x4: intervals(4),
    rp_half_2x3k: racePace(2, RACE_PACE_REP_M.half3k, HALF_RACE_PACE_RECOVER_S),
    rp_half_3x3k: racePace(3, RACE_PACE_REP_M.half3k, HALF_RACE_PACE_RECOVER_S),
    rp_10k_5x1500: racePace(5, RACE_PACE_REP_M.tenK1500, SHORT_RACE_PACE_RECOVER_S),
    rp_10k_4x2k: racePace(4, RACE_PACE_REP_M.tenK2k, SHORT_RACE_PACE_RECOVER_S),
    rp_5k_6x800: racePace(6, RACE_PACE_REP_M.fiveK800, SHORT_RACE_PACE_RECOVER_S),
    rp_5k_5x1k: racePace(5, RACE_PACE_REP_M.fiveK1k, SHORT_RACE_PACE_RECOVER_S),
    rp_taper_3x1k: racePace(3, RACE_PACE_REP_M.taper1k, SHORT_RACE_PACE_RECOVER_S),
}

export const BASE_TEMPO_STEPS: readonly MainSetId[] = ['tempo_3x6', 'tempo_3x8', 'tempo_3x10']
export const BASE_INTERVALS_STEPS: readonly MainSetId[] = ['intervals_3x4', 'intervals_4x4']
/**
 * Peak alternates race pace with another session, so its four weeks hold two
 * race-pace weeks: each progression has two steps. The half's stops at 3×3 km
 * (owner decision 2026-11-20: no 2×5 km step, and no third race-pace week).
 */
export const PEAK_RACE_PACE_STEPS: Record<RaceDistance, readonly MainSetId[]> = {
    half: ['rp_half_2x3k', 'rp_half_3x3k'],
    '10k': ['rp_10k_5x1500', 'rp_10k_4x2k'],
    '5k': ['rp_5k_6x800', 'rp_5k_5x1k'],
}
/** What race pace alternates with in peak. */
export const PEAK_ALTERNATE: Record<RaceDistance, MainSetId> = { half: 'tempo_3x10', '10k': 'intervals_4x4', '5k': 'intervals_4x4' }
/** A cutback falls back one step; the fixed sessions fall to 2×10 and 3×4; the first steps are the floor. */
export const CUTBACK_FALLBACK: Partial<Record<MainSetId, MainSetId>> = {
    tempo_3x6: 'tempo_3x6',
    tempo_3x8: 'tempo_3x6',
    tempo_3x10: 'tempo_2x10',
    tempo_2x10: 'tempo_2x10',
    intervals_3x4: 'intervals_3x4',
    intervals_4x4: 'intervals_3x4',
}
/** Maintenance blocks (§6.9): a distance block's lighter sessions, a pace block's full ones. */
export const MAINTENANCE_SETS = {
    distance: ['tempo_2x10', 'intervals_3x4'],
    pace: ['tempo_3x10', 'intervals_4x4'],
} as const

/** Long-finish goal-pace distances in peak, half only: 3 km, then 5 km. */
export const LONG_FINISH_KM: readonly number[] = LONG_FINISH_STEPS_KM

export type QualityChoice =
    | { kind: 'tempo' | 'intervals' | 'race_pace'; set: MainSetId }
    | { kind: 'time_trial' }
    | { kind: 'race' }
export type LongChoice = { kind: 'long' } | { kind: 'long_finish'; finish_km: number }
export type WeekChoice = { quality: QualityChoice | null; long: LongChoice }

function fallback(set: MainSetId, cutback: boolean): MainSetId {
    return cutback ? (CUTBACK_FALLBACK[set] ?? set) : set
}

function choose(set: MainSetId): QualityChoice {
    return { kind: MAIN_SETS[set].kind, set }
}

/**
 * Slot 1 and slot 2's kind for every week of a race plan, in order.
 * - Main sets alternate week to week within a phase: tempo first in base and
 *   build, race pace first in peak (plan decision D8).
 * - A ramp grows one step each time its kind recurs, cutback weeks excluded.
 * - A 5K time trial replaces the quality run in an outdoor base or build week
 *   that is the first after winter, or whose anchor is more than 8 weeks
 *   old; a trial counts as the new anchor for the weeks after it.
 * - A cutback the review asked for (week.restart, Wave 3 R2) holds no trial; the rule places it in the next eligible week.
 * - `past`: a week before `past.before` already happened. It is a time trial
 *   exactly when `past.trials` lists it, whatever the rule would say with
 *   today's anchor, so a re-anchor never rewrites the ramps after it.
 */
export function raceWeekChoices(
    weeks: readonly PlanWeek[],
    distance: RaceDistance,
    anchorDate: string,
    past?: { before: string; trials: ReadonlySet<string> },
): WeekChoice[] {
    const raceWeek = weeks.filter(w => w.phase === 'taper').at(-1)?.week_start
    let anchor = anchorDate
    let phase: PlanWeek['phase'] | null = null
    let position = 0
    let tempoCount = 0
    let intervalsCount = 0
    let racePaceCount = 0
    let finishCount = 0

    return weeks.map(week => {
        if (week.phase !== phase) {
            phase = week.phase
            position = 0
            tempoCount = 0
            intervalsCount = 0
            racePaceCount = 0
            finishCount = 0
        }
        const even = position % 2 === 0
        position += 1

        if (week.phase === 'recovery') return { quality: null, long: { kind: 'long' } }
        if (week.phase === 'taper') {
            return { quality: week.week_start === raceWeek ? { kind: 'race' } : choose('rp_taper_3x1k'), long: { kind: 'long' } }
        }

        const trial = past !== undefined && week.week_start < past.before
            ? past.trials.has(week.week_start)
            : !week.restart && (week.phase === 'base' || week.phase === 'build') && week.season === 'summer'
                && (isSlot3Return(week.week_start) || daysBetween(anchor, week.week_start) > TIME_TRIAL_ANCHOR_AGE_DAYS)
        if (trial) {
            if (week.week_start > anchor) anchor = week.week_start
            return { quality: { kind: 'time_trial' }, long: { kind: 'long' } }
        }

        if (week.phase === 'base') {
            if (even) {
                const set = BASE_TEMPO_STEPS[Math.min(tempoCount, BASE_TEMPO_STEPS.length - 1)]
                if (!week.cutback) tempoCount += 1
                return { quality: choose(fallback(set, week.cutback)), long: { kind: 'long' } }
            }
            const set = BASE_INTERVALS_STEPS[Math.min(intervalsCount, BASE_INTERVALS_STEPS.length - 1)]
            if (!week.cutback) intervalsCount += 1
            return { quality: choose(fallback(set, week.cutback)), long: { kind: 'long' } }
        }

        if (week.phase === 'build') {
            return { quality: choose(fallback(even ? 'tempo_3x10' : 'intervals_4x4', week.cutback)), long: { kind: 'long' } }
        }

        // Peak: race pace on even weeks, long_finish on odd weeks (half only).
        if (even) {
            const steps = PEAK_RACE_PACE_STEPS[distance]
            const set = steps[Math.min(racePaceCount, steps.length - 1)]
            racePaceCount += 1
            return { quality: choose(set), long: { kind: 'long' } }
        }
        if (distance === 'half') {
            const finish_km = LONG_FINISH_KM[Math.min(finishCount, LONG_FINISH_KM.length - 1)]
            finishCount += 1
            return { quality: choose(PEAK_ALTERNATE[distance]), long: { kind: 'long_finish', finish_km } }
        }
        return { quality: choose(PEAK_ALTERNATE[distance]), long: { kind: 'long' } }
    })
}

/**
 * A maintenance week's quality run: positions 0 and 2 tempo, 1 intervals;
 * position 3 is the cutback. A pace block's cutback is a time trial, unless
 * the review asked for the cutback (Wave 3 R2): a tired athlete is not sent
 * on an all-out 5K.
 */
export function maintenanceChoice(block: 'distance' | 'pace', position: number, restart = false): QualityChoice {
    if (block === 'pace' && position === 3 && !restart) return { kind: 'time_trial' }
    const sets = MAINTENANCE_SETS[block]
    const set = sets[position % 2]
    return choose(fallback(set, position === 3))
}
