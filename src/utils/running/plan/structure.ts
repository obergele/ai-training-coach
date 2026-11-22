import {
    COOLDOWN_M, LONG_FINISH_MAX_SHARE, LONG_FINISH_STEPS_KM, RACE_DISTANCE_M, STRIDE_RECOVER_S, STRIDE_S, TIME_TRIAL_M,
    TREADMILL_INCLINE_PCT, WARMUP_M,
} from './constants'
import { MAIN_SETS, type MainSetId } from './catalogue'
import type { Environment, RaceDistance, Segment, Step, Structure } from './types'
import { easyMidPace, predictSeconds } from './vdot'
import { beltSpeed, type Zones } from './zones'

/**
 * Workout structures (running plan spec §6.8) and their size estimates. Pure.
 * How each session is steered follows §6.4's table: easy running by the HR
 * cap (plus the E range outdoors), the 3×10 family and 4×4 by their HR band
 * (plus a guide pace or a starting belt speed), and race pace, long finish
 * and the time trial by pace (belt speed on the treadmill).
 */

export type StructureContext = {
    zones: Zones
    environment: Environment
    vdot: number
    /** Goal pace in s/km; null for a maintenance plan. */
    goalPace: number | null
}

const treadmill = (ctx: StructureContext): Partial<Step> =>
    ctx.environment === 'treadmill' ? { incline_pct: TREADMILL_INCLINE_PCT } : {}

/** An easy step: the HR cap, or the E range when no HR is known. Outdoors the steady part of a run adds the E range. */
function easyStep(kind: Step['kind'], amount: Partial<Step>, ctx: StructureContext, withPace: boolean): Step {
    const cap = ctx.zones.hr.easy_cap
    const step: Step = { kind, ...amount, ...treadmill(ctx) }
    if (cap !== null) step.hr_max = cap
    if (ctx.environment === 'outdoor' && (withPace || cap === null)) step.pace_s_per_km = [...ctx.zones.paces.E]
    if (ctx.environment === 'treadmill' && cap === null) step.speed_kmh = beltSpeed(easyMidPace(ctx.zones.paces))
    return step
}

function warmup(ctx: StructureContext): Segment {
    return { label: 'Warm-up', steps: [easyStep('warmup', { distance_m: WARMUP_M }, ctx, false)] }
}

function cooldown(ctx: StructureContext): Segment {
    return { label: 'Cool-down', steps: [easyStep('cooldown', { distance_m: COOLDOWN_M }, ctx, false)] }
}

/** A jog between reps: nothing outdoors, the slow end of E as a belt speed on the treadmill. */
function jog(seconds: number, ctx: StructureContext): Step {
    return ctx.environment === 'treadmill'
        ? { kind: 'recover', seconds, speed_kmh: beltSpeed(ctx.zones.paces.E[1]), incline_pct: TREADMILL_INCLINE_PCT }
        : { kind: 'recover', seconds }
}

/** A step held at one pace: a pace target outdoors, a belt speed on the treadmill. */
function atPace(step: Step, pace: number, ctx: StructureContext): Step {
    return ctx.environment === 'treadmill'
        ? { ...step, speed_kmh: beltSpeed(pace), incline_pct: TREADMILL_INCLINE_PCT }
        : { ...step, pace_s_per_km: [pace, pace] }
}

function hrWork(set: MainSetId, ctx: StructureContext): Step {
    const main = MAIN_SETS[set]
    const family = main.kind === 'tempo' ? 'tempo' : 'intervals'
    const band = ctx.zones.hr[family]
    const step: Step = { kind: 'work', seconds: main.work_s, ...treadmill(ctx) }
    if (band === null && ctx.environment === 'treadmill') {
        // §6.4: the treadmill always steers by belt speed, HR known or not.
        step.speed_kmh = beltSpeed(ctx.zones.guides[family].treadmill.pace)
        return step
    }
    if (band === null) {
        step.pace_s_per_km = [...(family === 'tempo' ? ctx.zones.paces.T : ctx.zones.paces.I)]
        return step
    }
    step.hr_range = [...band]
    const guide = ctx.zones.guides[family][ctx.environment].pace
    if (ctx.environment === 'treadmill') step.speed_kmh = beltSpeed(guide)
    else step.pace_s_per_km = [guide, guide]
    return step
}

export function qualityStructure(set: MainSetId, ctx: StructureContext): Structure {
    const main = MAIN_SETS[set]
    let work: Step
    if (main.kind === 'race_pace') {
        if (ctx.goalPace === null) throw new Error(`race pace session ${set} needs a goal pace`)
        work = atPace({ kind: 'work', distance_m: main.work_m }, ctx.goalPace, ctx)
    } else {
        work = hrWork(set, ctx)
    }
    return {
        segments: [
            warmup(ctx),
            { label: 'Main', repeat: main.reps, steps: [work, jog(main.recover_s, ctx)] },
            cooldown(ctx),
        ],
    }
}

/** 2 km easy, 5 km all-out, 1.5 km easy; the target is the 5K pace predicted at today's VDOT. */
export function timeTrialStructure(ctx: StructureContext): Structure {
    const pace = Math.round(predictSeconds(ctx.vdot, TIME_TRIAL_M) / (TIME_TRIAL_M / 1000))
    return {
        segments: [
            warmup(ctx),
            { label: 'Main', steps: [atPace({ kind: 'work', distance_m: TIME_TRIAL_M }, pace, ctx)] },
            cooldown(ctx),
        ],
    }
}

/** A steady easy run by distance or by minutes, with optional strides after it. */
export function easyStructure(amount: { km: number } | { minutes: number }, strides: number, ctx: StructureContext): Structure {
    const size = 'km' in amount ? { distance_m: Math.round(amount.km * 1000) } : { seconds: amount.minutes * 60 }
    const segments: Segment[] = [{ label: 'Main', steps: [easyStep('steady', size, ctx, true)] }]
    if (strides > 0) {
        segments.push({
            label: 'Strides',
            repeat: strides,
            steps: [{ kind: 'work', seconds: STRIDE_S, ...treadmill(ctx) }, { kind: 'recover', seconds: STRIDE_RECOVER_S, ...treadmill(ctx) }],
        })
    }
    return { segments }
}

/**
 * The goal-pace finish a long run of `longKm` carries (Wave 4 W12): the largest
 * catalogue step that is no more than `wantedKm` and no more than half the run.
 * 0 when none fits: the run is then a plain long run.
 */
export function longFinishKm(longKm: number, wantedKm: number): number {
    if (wantedKm <= 0) return 0
    const fits = LONG_FINISH_STEPS_KM.filter(step => step <= wantedKm && step <= longKm * LONG_FINISH_MAX_SHARE)
    return fits.length > 0 ? Math.max(...fits) : 0
}

/** A long run; a long finish runs its last `finishKm` at goal pace. Callers size the finish with longFinishKm. */
export function longStructure(km: number, finishKm: number, ctx: StructureContext): Structure {
    const total = Math.round(km * 1000)
    if (finishKm <= 0) return { segments: [{ label: 'Main', steps: [easyStep('steady', { distance_m: total }, ctx, true)] }] }
    if (ctx.goalPace === null) throw new Error('a long finish needs a goal pace')
    const finish = Math.round(finishKm * 1000)
    // W12: a finish that is not shorter than the run would leave a steady step of 0 m or less.
    if (finish >= total) throw new Error(`a long finish of ${finishKm} km does not fit a ${km} km long run`)
    return {
        segments: [{
            label: 'Main',
            steps: [
                easyStep('steady', { distance_m: total - finish }, ctx, true),
                atPace({ kind: 'work', distance_m: finish }, ctx.goalPace, ctx),
            ],
        }],
    }
}

/** The race: its distance at goal pace, always outdoors. */
export function raceStructure(distance: RaceDistance, goalPace: number): Structure {
    return { segments: [{ label: 'Main', steps: [{ kind: 'work', distance_m: RACE_DISTANCE_M[distance], pace_s_per_km: [goalPace, goalPace] }] }] }
}

/** The goal pace in whole seconds per km. */
export function goalPaceOf(distance: RaceDistance, goalSeconds: number): number {
    return Math.round(goalSeconds / (RACE_DISTANCE_M[distance] / 1000))
}

function stepPace(step: Step, easyPace: number): number {
    if (step.pace_s_per_km) return Math.round((step.pace_s_per_km[0] + step.pace_s_per_km[1]) / 2)
    if (step.speed_kmh) return 3600 / step.speed_kmh
    return easyPace
}

/**
 * Distance and duration of a structure (plan decision D7). Timed steps are
 * converted at the step's own pace, else at the middle of E. Strides add
 * time but no distance, so an easy run's distance is its steady part.
 */
export function estimate(structure: Structure, zones: Zones): { distance_km: number; est_minutes: number } {
    const easyPace = easyMidPace(zones.paces)
    let metres = 0
    let seconds = 0
    for (const segment of structure.segments) {
        const repeat = segment.repeat ?? 1
        for (const step of segment.steps) {
            const pace = stepPace(step, easyPace)
            const stepSeconds = step.seconds ?? ((step.distance_m ?? 0) / 1000) * pace
            const stepMetres = step.distance_m ?? (segment.label === 'Strides' ? 0 : ((step.seconds ?? 0) / pace) * 1000)
            seconds += stepSeconds * repeat
            metres += stepMetres * repeat
        }
    }
    return { distance_km: Math.round(metres / 10) / 100, est_minutes: Math.round(seconds / 60) }
}
