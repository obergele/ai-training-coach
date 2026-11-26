import type { SegmentLabel, StepKind } from '@/utils/running/plan/types'

/**
 * Treadmill belt speeds (docs/superpowers/specs/2026-11-26-treadmill-belt-speeds-design.md).
 * The form's range, km/h (§4). The lap column's CHECK holds the same range in m/s.
 */
export const BELT_SPEED_MIN_KMH = 3
export const BELT_SPEED_MAX_KMH = 25

/** One saved row: a workout step and the belt speed the owner ran it at (§5). */
export type BeltStep = { label: string; segment: SegmentLabel; kind: StepKind; speed_kmh: number }

/** A treadmill_belt_entries row as the app reads it. */
export type BeltEntryRow = {
    id: string
    running_workout_id: string
    steps: BeltStep[]
    garmin_activity_id: number | null
    applied_at: string | null
    apply_error: string | null
    updated_at: string
}

export type BeltStatus = 'saved' | 'applied' | 'error'

export type BeltApplyResult =
    | { status: 'saved' }
    | { status: 'applied'; garmin_activity_id: number }
    | { status: 'error'; error: string }

/** What `apply_error` holds (§6.2, §6.1, §6.3). The form shows it after "Couldn't match: ". */
export const BELT_ERRORS = {
    noSteps: "the run's laps carry no workout steps",
    moreSteps: 'the run has more steps than the workout',
    stepMismatch: (step: number) => `step ${step} does not match the run's laps`,
    twoRuns: 'two treadmill runs on that day',
    tooLong: 'the run is too long to store',
} as const
