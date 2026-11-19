import { GOAL_GAIN_CAP, OUTDOOR_WEEK_GAIN, RACE_DISTANCE_M, STRETCH_FACTOR, TREADMILL_WEEK_GAIN } from './constants'
import type { PlanWeek, RaceDistance } from './types'
import { predictSeconds, roundVdot } from './vdot'

/**
 * The goal check (running plan spec §6.3). Pure. The goal is checked, not
 * trusted (spec decision 5): training paces never come from it.
 */

export type GoalStatus = 'on_track' | 'stretch' | 'unrealistic'
export type GoalCheck = {
    status: GoalStatus
    expected_vdot: number
    predicted_seconds: number
    predicted_now_seconds: number
    outdoor_weeks: number
    treadmill_weeks: number
}

export type GoalCheckInput = {
    vdot: number
    distance: RaceDistance
    goal_seconds: number
    weeks: readonly PlanWeek[]
    /** Count training weeks from this Monday on (the start week at save time, this week on the tab). */
    fromWeek: string
}

/** Training weeks are the base, build and peak weeks still ahead, cutbacks excluded. */
export function goalCheck(input: GoalCheckInput): GoalCheck {
    const training = input.weeks.filter(w =>
        w.week_start >= input.fromWeek && !w.cutback && (w.phase === 'base' || w.phase === 'build' || w.phase === 'peak'))
    const outdoor = training.filter(w => w.season === 'summer').length
    const treadmill = training.length - outdoor
    const expected = input.vdot + Math.min(GOAL_GAIN_CAP, OUTDOOR_WEEK_GAIN * outdoor + TREADMILL_WEEK_GAIN * treadmill)
    const distanceM = RACE_DISTANCE_M[input.distance]
    const predicted = predictSeconds(expected, distanceM)
    const status: GoalStatus = input.goal_seconds >= predicted ? 'on_track'
        : input.goal_seconds >= predicted * STRETCH_FACTOR ? 'stretch'
        : 'unrealistic'
    return {
        status,
        expected_vdot: roundVdot(expected),
        predicted_seconds: predicted,
        predicted_now_seconds: predictSeconds(input.vdot, distanceM),
        outdoor_weeks: outdoor,
        treadmill_weeks: treadmill,
    }
}
