import { DISTANCE_STEP_KM, INTENSITY_BY_KIND, MIN_SHORTEN_FRACTION } from '@/utils/running/plan/constants'
import { renderWorkout } from '@/utils/running/plan/render'
import { easyStructure, estimate, longStructure, type StructureContext } from '@/utils/running/plan/structure'
import type { Structure, WorkoutDraft, WorkoutKind } from '@/utils/running/plan/types'
import { easyMidPace } from '@/utils/running/plan/vdot'
import { floorHalf } from '@/utils/running/plan/volume'

/**
 * One ease_workout (running plan spec §7.6; Wave 3 R14). Pure. A hard run
 * eased to easy keeps its minutes and loses its intensity. An easy or long run
 * eased shorter is cut to the given distance. The race is never eased.
 */

export const EASE_TO_EASY_KINDS: readonly WorkoutKind[] = ['tempo', 'intervals', 'race_pace', 'time_trial', 'long_finish']
export const EASE_SHORTER_KINDS: readonly WorkoutKind[] = ['easy', 'easy_strides', 'long', 'long_finish', 'recovery']

export type EaseRequest = { to: 'easy' | 'shorter'; distance_km: number | null }

/** The distance a shorter ease asks for, to 0.1 km. */
export const easeKm = (km: number): number => Math.round(km * 10) / 10

/** Null when this ease is allowed on this workout; otherwise why not, in words the retry sends back. */
export function easeProblem(workout: Pick<WorkoutDraft, 'kind' | 'distance_km' | 'title'>, request: EaseRequest): string | null {
    if (workout.kind === 'race') return 'the race is never eased'
    if (request.to === 'easy') {
        return EASE_TO_EASY_KINDS.includes(workout.kind) ? null : `"${workout.title}" is already easy; use to "shorter"`
    }
    if (!EASE_SHORTER_KINDS.includes(workout.kind)) return `"${workout.title}" is a quality run; use to "easy"`
    if (request.distance_km === null) return 'to "shorter" needs distance_km'
    const km = easeKm(request.distance_km)
    const min = MIN_SHORTEN_FRACTION * workout.distance_km
    if (!(km < workout.distance_km) || km < min - 1e-9) {
        return `distance_km must be at least ${(Math.ceil(min * 10 - 1e-9) / 10).toFixed(1)} and below ${workout.distance_km} km`
    }
    return null
}

/** An all-easy long run that lasts no longer than `minutes`: the kilometres they cover at mid-E, in half kilometres. */
function easyLong(minutes: number, ctx: StructureContext): Structure {
    let km = floorHalf((minutes * 60) / easyMidPace(ctx.zones.paces))
    let structure = longStructure(km, 0, ctx)
    while (km > DISTANCE_STEP_KM && estimate(structure, ctx.zones).est_minutes > minutes) {
        km -= DISTANCE_STEP_KM
        structure = longStructure(km, 0, ctx)
    }
    return structure
}

/** The workout eased, rendered at `ctx`'s paces (after any adjust_fitness). Call it only when easeProblem is null. */
export function easeWorkout(workout: WorkoutDraft, request: EaseRequest, ctx: StructureContext): WorkoutDraft {
    let kind: WorkoutKind
    let structure: Structure
    if (request.to === 'easy') {
        kind = workout.slot === 2 ? 'long' : 'easy'
        structure = workout.slot === 2 ? easyLong(workout.est_minutes, ctx) : easyStructure({ minutes: workout.est_minutes }, 0, ctx)
    } else if (workout.kind === 'long' || workout.kind === 'long_finish') {
        kind = 'long'
        structure = longStructure(easeKm(request.distance_km!), 0, ctx)
    } else {
        kind = workout.kind
        const strides = workout.structure.segments.find(s => s.label === 'Strides')?.repeat ?? 0
        structure = easyStructure({ km: easeKm(request.distance_km!) }, strides, ctx)
    }
    const { distance_km, est_minutes } = estimate(structure, ctx.zones)
    const { title, notes } = renderWorkout({ kind, environment: workout.environment, structure }, ctx.zones)
    return { ...workout, kind, intensity: INTENSITY_BY_KIND[kind], structure, distance_km, est_minutes, title, notes }
}
