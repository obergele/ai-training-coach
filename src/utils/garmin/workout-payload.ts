import { EASY_HR_RANGE_BPM, PACE_TARGET_TOLERANCE_S } from '@/utils/running/plan/constants'
import { formatPace, isSoftenedSession, softenedStep } from '@/utils/running/plan/render'
import type { Environment, SegmentLabel, Step, StepKind, Structure, WorkoutKind } from '@/utils/running/plan/types'

/**
 * A planned run as Garmin's structured-workout JSON (running plan spec §10.3;
 * Wave 4 plan decisions W5–W7). Pure. The shapes and codes are the ones the
 * spike saw Garmin accept and echo unchanged
 * (`__fixtures__/workout-accepted.json`, spike §6).
 */

export const WORKOUT_NAME_PREFIX = 'ST · '

const RUNNING = { sportTypeId: 1, sportTypeKey: 'running' } as const
const STEP_TYPE = {
    warmup: { stepTypeId: 1, stepTypeKey: 'warmup' },
    cooldown: { stepTypeId: 2, stepTypeKey: 'cooldown' },
    interval: { stepTypeId: 3, stepTypeKey: 'interval' },
    recovery: { stepTypeId: 4, stepTypeKey: 'recovery' },
    repeat: { stepTypeId: 6, stepTypeKey: 'repeat' },
} as const
const END = {
    time: { conditionTypeId: 2, conditionTypeKey: 'time' },
    distance: { conditionTypeId: 3, conditionTypeKey: 'distance' },
} as const
const TARGET = {
    none: { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' },
    hr: { workoutTargetTypeId: 4, workoutTargetTypeKey: 'heart.rate.zone' },
    pace: { workoutTargetTypeId: 6, workoutTargetTypeKey: 'pace.zone' },
} as const

/** W5: steady running is an interval step ("Run" on Garmin Connect), so its laps read ACTIVE like a rep's. */
const STEP_OF: Record<StepKind, Exclude<keyof typeof STEP_TYPE, 'repeat'>> = {
    warmup: 'warmup', cooldown: 'cooldown', work: 'interval', steady: 'interval', recover: 'recovery',
}

export type GarminExecutableStep = {
    type: 'ExecutableStepDTO'
    stepOrder: number
    stepType: (typeof STEP_TYPE)[Exclude<keyof typeof STEP_TYPE, 'repeat'>]
    endCondition: (typeof END)[keyof typeof END]
    endConditionValue: number
    targetType: (typeof TARGET)[keyof typeof TARGET]
    targetValueOne?: number
    targetValueTwo?: number
    description?: string
}
export type GarminRepeatGroup = {
    type: 'RepeatGroupDTO'
    stepOrder: number
    stepType: (typeof STEP_TYPE)['repeat']
    numberOfIterations: number
    smartRepeat: false
    workoutSteps: GarminExecutableStep[]
}
export type GarminWorkout = {
    workoutName: string
    description?: string
    sportType: typeof RUNNING
    workoutSegments: { segmentOrder: 1; sportType: typeof RUNNING; workoutSteps: (GarminExecutableStep | GarminRepeatGroup)[] }[]
}

export type PayloadWorkout = { id: string; kind: WorkoutKind; environment: Environment; structure: Structure; title: string; est_minutes: number }
export type PayloadSession = { title: string | null; notes: string | null; intensity: string | null; duration_minutes: number | null }

type Target = Pick<GarminExecutableStep, 'targetType' | 'targetValueOne' | 'targetValueTwo' | 'description'>

/** A pace in s/km as Garmin's speed bound, m/s to three decimals. */
const speed = (paceSPerKm: number) => Math.round((1000 / paceSPerKm) * 1000) / 1000
const belt = (step: Step) => (step.speed_kmh !== undefined ? `Belt ${step.speed_kmh.toFixed(1)} km/h` : undefined)
const noted = (description: string | undefined) => (description ? { description } : {})
const hrTarget = (low: number, high: number): Target => ({ targetType: TARGET.hr, targetValueOne: low, targetValueTwo: high })
const easyTarget = (cap: number): Target => hrTarget(cap - EASY_HR_RANGE_BPM, cap)
const paceTarget = ([fast, slow]: [number, number]): Target => ({ targetType: TARGET.pace, targetValueOne: speed(fast), targetValueTwo: speed(slow) })

/** W5: a single pace (or a belt speed) widens by the tolerance either side; a range keeps its bounds. */
function workPace(step: Step): [number, number] | null {
    if (step.pace_s_per_km) {
        const [fast, slow] = step.pace_s_per_km
        return fast === slow ? [fast - PACE_TARGET_TOLERANCE_S, slow + PACE_TARGET_TOLERANCE_S] : [fast, slow]
    }
    if (step.speed_kmh !== undefined) {
        const pace = 3600 / step.speed_kmh
        return [pace - PACE_TARGET_TOLERANCE_S, pace + PACE_TARGET_TOLERANCE_S]
    }
    return null
}

/** W5: the structure's own easy cap, the first warm-up, cool-down or steady step's hr_max. */
function easyCapOf(structure: Structure): number | null {
    const easy = structure.segments
        .flatMap(segment => segment.steps)
        .find(step => (step.kind === 'warmup' || step.kind === 'cooldown' || step.kind === 'steady') && step.hr_max !== undefined)
    return easy?.hr_max ?? null
}

/** W5's table, row by row. */
function targetOf(step: Step, segment: SegmentLabel, kind: WorkoutKind, easyCap: number | null): Target {
    if (segment === 'Strides') return { targetType: TARGET.none }
    if (step.hr_range) {
        const description = step.speed_kmh !== undefined ? `Start at ${step.speed_kmh.toFixed(1)} km/h, adjust to HR`
            : step.pace_s_per_km ? `Guide pace ${formatPace(step.pace_s_per_km[0])}/km`
            : undefined
        return { ...hrTarget(step.hr_range[0], step.hr_range[1]), ...noted(description) }
    }
    if (step.kind === 'work') {
        const range = workPace(step)
        return range ? { ...paceTarget(range), ...noted(belt(step)) } : { targetType: TARGET.none }
    }
    if (step.kind === 'recover') {
        const cap = kind === 'intervals' ? easyCap : null
        return { ...(cap !== null ? easyTarget(cap) : { targetType: TARGET.none }), ...noted(belt(step)) }
    }
    if (step.hr_max !== undefined) return { ...easyTarget(step.hr_max), ...noted(belt(step)) }
    if (step.pace_s_per_km) return paceTarget(step.pace_s_per_km)
    return { targetType: TARGET.none, ...noted(belt(step)) }
}

/** W7: a step with no positive distance or time has nothing to run. */
function endOf(step: Step): Pick<GarminExecutableStep, 'endCondition' | 'endConditionValue'> | null {
    if (step.distance_m !== undefined && step.distance_m > 0) return { endCondition: END.distance, endConditionValue: step.distance_m }
    if (step.seconds !== undefined && step.seconds > 0) return { endCondition: END.time, endConditionValue: step.seconds }
    return null
}

export function toGarminWorkout(workout: PayloadWorkout, session: PayloadSession): GarminWorkout {
    // W6: a softened session runs its easy variant, one step of its minutes.
    const softened = isSoftenedSession(session)
    const structure: Structure = softened
        ? { segments: [{ label: 'Main', steps: [softenedStep(workout.structure, session.duration_minutes ?? workout.est_minutes)] }] }
        : workout.structure
    const kind: WorkoutKind = softened ? 'easy' : workout.kind
    const easyCap = easyCapOf(workout.structure)

    let order = 0
    const executable = (step: Step, segment: SegmentLabel): GarminExecutableStep => ({
        type: 'ExecutableStepDTO',
        stepOrder: ++order,
        stepType: STEP_TYPE[STEP_OF[step.kind]],
        ...endOf(step)!,
        ...targetOf(step, segment, kind, easyCap),
    })

    const steps: (GarminExecutableStep | GarminRepeatGroup)[] = []
    for (const segment of structure.segments) {
        const runnable = segment.steps.filter(step => endOf(step) !== null)
        if (runnable.length === 0) continue
        if ((segment.repeat ?? 1) > 1) {
            // The group takes its number before its steps, as in the accepted payload.
            const stepOrder = ++order
            steps.push({
                type: 'RepeatGroupDTO', stepOrder, stepType: STEP_TYPE.repeat, numberOfIterations: segment.repeat!, smartRepeat: false,
                workoutSteps: runnable.map(step => executable(step, segment.label)),
            })
        } else {
            steps.push(...runnable.map(step => executable(step, segment.label)))
        }
    }
    if (steps.length === 0) throw new Error(`workout ${workout.id}: no step to run`)

    return {
        workoutName: `${WORKOUT_NAME_PREFIX}${session.title ?? workout.title}`,
        ...(session.notes ? { description: session.notes } : {}),
        sportType: RUNNING,
        workoutSegments: [{ segmentOrder: 1, sportType: RUNNING, workoutSteps: steps }],
    }
}
