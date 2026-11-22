import {
    EVIDENCE_FLAGS, EVIDENCE_RUNS, HOLD_WEEKS_MAX, MAX_REVIEW_OPERATIONS, MIN_SHORTEN_FRACTION, RAISE_GAP_DAYS, TAPER_WEEKS,
    UPCOMING_DAYS, VDOT_DELTA_MAX, VDOT_DELTA_MIN, VDOT_MAX, VDOT_MIN,
} from '@/utils/running/plan/constants'
import { generatePlan, PlanInvariantError, structureContext } from '@/utils/running/plan/generate'
import { checkPlanInvariants } from '@/utils/running/plan/invariants'
import { addDays, addWeeks, daysBetween, nextMonday, weekStartOf } from '@/utils/running/plan/season'
import { rhythmRestarts, withRestart } from '@/utils/running/plan/phases'
import type {
    EffectiveHr, Fitness, HoldAdjustment, Phase, PlanAdjustments, PlanWorkout, RunningPlanRow, RunningWorkoutRow, VolumeInputs, WorkoutDraft, WorkoutKind,
} from '@/utils/running/plan/types'
import { roundVdot } from '@/utils/running/plan/vdot'
import { treadmillCapKm } from '@/utils/running/plan/volume'
import { buildZones, type LastTimePaces } from '@/utils/running/plan/zones'
import type { ValidationResult } from '@/utils/planner/agent/types'
import { easeKm, easeProblem, easeWorkout } from './ease'
import { REVIEW_OPS, type ReviewOutput } from './ops-schema'
import { raceRowOf } from './reconcile'

/**
 * The review's operations (running plan spec §7.6, §7.7). Pure. planReviewOps
 * checks every operation against its limits and applies the set to an
 * in-memory copy of the plan, in §7.6's order:
 *   1. adjust_fitness;
 *   2. hold_progression or cutback_next_week, then one regeneration from next
 *      Monday, through the real generator;
 *   3. each ease, by id, onto the regenerated rows.
 * The invariants are then checked as R5 says. What it returns is exactly what
 * applyReviewOps writes (R15).
 */

export type ReviewContext = {
    today: string
    /** The plan as the reconcile left it. */
    plan: RunningPlanRow
    hr: EffectiveHr
    volume: VolumeInputs
    lastTime: LastTimePaces
    /** The plan's workouts, with this review's signal flags already in their `actual` (R10). */
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly { planned_date: string; running_workout_id: string }[]
}

export type ReviewLimits = {
    max_operations: number
    min_shorten_fraction: number
    vdot_delta_min: number
    vdot_delta_max: number
    raise_allowed: boolean
    cut_allowed: boolean
    hold_weeks_max: number
    cutback_allowed: boolean
    taper_weeks: number | null
}

/** An operation as applied, for running_reviews.applied and the review card (R22). */
export type AppliedOp =
    | { step: 'op'; op: 'ease_workout'; workout_id: string; to: 'easy' | 'shorter'; from_title: string; distance_km: number | null; week_start: string; scheduled: string | null }
    | { step: 'op'; op: 'hold_progression'; weeks: number; until_week: string }
    | { step: 'op'; op: 'cutback_next_week'; week: string }
    | { step: 'op'; op: 'adjust_fitness'; vdot_from: number; vdot_to: number }

export type OpsPlan = {
    violations: string[]
    fitness: Fitness | null
    adjustments: PlanAdjustments | null
    regeneration: { fromWeek: string; drafts: WorkoutDraft[] } | null
    eases: { id: string; row: WorkoutDraft }[]
    applied: AppliedOp[]
}

const QUALITY_KINDS: readonly WorkoutKind[] = ['tempo', 'intervals', 'race_pace']
const NO_FITNESS_CHANGE: readonly Phase[] = ['taper', 'recovery']
const NO_HOLD: readonly Phase[] = ['taper', 'recovery']
const CUTBACK_PHASES: readonly Phase[] = ['base', 'build', 'maintenance_distance', 'maintenance_pace']

/** The plan's own weeks: rows before its start are an earlier goal's history (Wave 2b B5). */
const own = (ctx: ReviewContext) => ctx.workouts.filter(w => w.week_start >= ctx.plan.start_week)
const phaseOf = (rows: readonly RunningWorkoutRow[], week: string): Phase | null => rows.find(w => w.week_start === week)?.phase ?? null
const round2 = (n: number) => Math.round(n * 100) / 100

/** §7.4's upcoming: every planned workout whose week overlaps today to today + 13. */
export function upcomingWorkouts(ctx: ReviewContext): RunningWorkoutRow[] {
    const last = addDays(ctx.today, UPCOMING_DAYS - 1)
    return ctx.workouts.filter(w => w.status === 'planned' && addDays(w.week_start, 6) >= ctx.today && w.week_start <= last)
}

/** The latest planned session's date for a workout, or null when the coach has not placed it. */
export function scheduledDate(ctx: ReviewContext, workoutId: string): string | null {
    return ctx.sessions.filter(s => s.running_workout_id === workoutId).map(s => s.planned_date).sort().at(-1) ?? null
}

/** R12: how many of the newest three completed quality runs carry `flag`. */
function evidence(workouts: readonly RunningWorkoutRow[], flag: string): number {
    return workouts
        .filter(w => w.status === 'completed' && QUALITY_KINDS.includes(w.kind))
        .sort((a, b) => (a.week_start === b.week_start ? b.slot - a.slot : a.week_start < b.week_start ? 1 : -1))
        .slice(0, EVIDENCE_RUNS)
        .filter(w => w.actual?.flags.includes(flag)).length
}

/**
 * The plan has not started: the reconcile moved start_week past this week (the morning after a race matched).
 * The regenerating operations are refused then (I1): a regeneration would rebuild the after-race block without
 * its long-run cap, so only ease_workout, which regenerates nothing, stays allowed.
 */
const notStarted = (ctx: ReviewContext) => weekStartOf(ctx.today) < ctx.plan.start_week

/** R13: how many weeks from next Monday a hold may cover. Phases come from every row, as reviewLimits' do. */
function holdWeeksMax(rows: readonly RunningWorkoutRow[], today: string): number {
    const thisWeek = weekStartOf(today)
    const phase = phaseOf(rows, thisWeek)
    const long = rows.some(w => w.week_start === thisWeek && w.slot === 2 && (w.kind === 'long' || w.kind === 'long_finish'))
    if (phase === null || NO_HOLD.includes(phase) || !long) return 0
    let weeks = 0
    for (let i = 0; i < HOLD_WEEKS_MAX; i++) {
        const next = phaseOf(rows, addWeeks(nextMonday(today), i))
        if (next === null || NO_HOLD.includes(next)) break
        weeks += 1
    }
    return weeks
}

/** What validation will accept (§7.4 limits), so the model knows before it answers. */
export function reviewLimits(ctx: ReviewContext): ReviewLimits {
    // After a race, the not-started guard (`idle`) is what refuses the regenerating operations (I1). Phases still come
    // from every row, not only the plan's own: this week's phase is its rows' phase wherever start_week sits. Today
    // that changes no limit (a week before start_week is always idle), but if the guard is ever relaxed, the
    // race's recovery week still refuses raise, cut and hold.
    const phases = [phaseOf(ctx.workouts, weekStartOf(ctx.today)), phaseOf(ctx.workouts, nextMonday(ctx.today))]
    const idle = notStarted(ctx)
    const taper = phases.some(p => p !== null && NO_FITNESS_CHANGE.includes(p))
    const { last_raise_on, last_reanchor_on } = ctx.plan.fitness
    const recent = [last_raise_on, last_reanchor_on].some(d => d !== null && d !== undefined && daysBetween(d, ctx.today) < RAISE_GAP_DAYS)
    const next = phases[1]
    return {
        max_operations: MAX_REVIEW_OPERATIONS,
        min_shorten_fraction: MIN_SHORTEN_FRACTION,
        vdot_delta_min: VDOT_DELTA_MIN,
        vdot_delta_max: VDOT_DELTA_MAX,
        raise_allowed: !idle && !taper && !recent && evidence(ctx.workouts, 'quality_strong') >= EVIDENCE_FLAGS,
        cut_allowed: !idle && !taper && evidence(ctx.workouts, 'quality_short') >= EVIDENCE_FLAGS,
        hold_weeks_max: idle ? 0 : holdWeeksMax(ctx.workouts, ctx.today),
        cutback_allowed: !idle && next !== null && CUTBACK_PHASES.includes(next),
        taper_weeks: ctx.plan.kind === 'race' && ctx.plan.distance ? TAPER_WEEKS[ctx.plan.distance] : null,
    }
}

/** The plan's rows after a regeneration: planned rows from fromWeek on replaced by the drafts, keeping ids. */
function withDrafts(workouts: readonly RunningWorkoutRow[], drafts: readonly WorkoutDraft[], fromWeek: string): RunningWorkoutRow[] {
    const idOf = new Map(workouts.map(w => [`${w.week_start}:${w.slot}`, w.id]))
    const kept = workouts.filter(w => !(w.status === 'planned' && w.week_start >= fromWeek))
    const fresh = drafts.map(d => ({
        ...d, id: idOf.get(`${d.week_start}:${d.slot}`) ?? `new:${d.week_start}:${d.slot}`, user_id: '', plan_id: '',
        status: 'planned' as const, garmin_activity_id: null, actual: null, source: 'generator' as const,
    }))
    return [...kept, ...fresh]
}

export function planReviewOps(output: ReviewOutput, ctx: ReviewContext): OpsPlan {
    const violations: string[] = []
    const applied: AppliedOp[] = []
    const limits = reviewLimits(ctx)
    const ops = output.operations
    const next = nextMonday(ctx.today)

    if (ops.length > MAX_REVIEW_OPERATIONS) violations.push(`operations: at most ${MAX_REVIEW_OPERATIONS}, got ${ops.length}.`)
    for (const name of REVIEW_OPS) if (ops.filter(o => o.op === name).length > 1) violations.push(`operations: ${name} appears more than once.`)
    const adjust = ops.find(o => o.op === 'adjust_fitness')
    const hold = ops.find(o => o.op === 'hold_progression')
    const cutback = ops.find(o => o.op === 'cutback_next_week')
    if (hold && cutback) violations.push('operations: hold_progression and cutback_next_week cannot both apply; choose one.')

    let plan = ctx.plan
    let fitness: Fitness | null = null
    let adjustments: PlanAdjustments | null = null

    // 1. adjust_fitness (§7.6; R15: the anchor's source, date and confidence stay).
    if (adjust) {
        const delta = adjust.vdot_delta
        if (delta === null || !Number.isFinite(delta) || delta === 0 || delta < VDOT_DELTA_MIN || delta > VDOT_DELTA_MAX) {
            violations.push(`adjust_fitness: vdot_delta must be from ${VDOT_DELTA_MIN} to ${VDOT_DELTA_MAX}, and not 0.`)
        } else if (delta > 0 && !limits.raise_allowed) {
            violations.push('adjust_fitness: raising is not allowed now (limits.raise_allowed is false).')
        } else if (delta < 0 && !limits.cut_allowed) {
            violations.push('adjust_fitness: cutting is not allowed now (limits.cut_allowed is false).')
        } else {
            const vdot = Math.min(VDOT_MAX, Math.max(VDOT_MIN, roundVdot(plan.fitness.vdot + delta)))
            if (vdot === plan.fitness.vdot) {
                violations.push('adjust_fitness: vdot_delta changes nothing after rounding.')
            } else {
                fitness = { ...plan.fitness, vdot, last_raise_on: delta > 0 ? ctx.today : plan.fitness.last_raise_on }
                applied.push({ step: 'op', op: 'adjust_fitness', vdot_from: plan.fitness.vdot, vdot_to: vdot })
                plan = { ...plan, fitness }
            }
        }
    }

    // 2. hold_progression or cutback_next_week (R2, R13).
    if (hold) {
        const weeks = hold.weeks
        if (weeks === null || !Number.isInteger(weeks) || weeks < 1 || weeks > HOLD_WEEKS_MAX) {
            violations.push(`hold_progression: weeks must be 1 or ${HOLD_WEEKS_MAX}.`)
        } else if (weeks > limits.hold_weeks_max) {
            violations.push(`hold_progression: at most ${limits.hold_weeks_max} week(s) can be held now (limits.hold_weeks_max).`)
        } else {
            const thisWeek = own(ctx).filter(w => w.week_start === weekStartOf(ctx.today))
            const held: HoldAdjustment = {
                from_week: next,
                until_week: addWeeks(next, weeks - 1),
                km: round2(thisWeek.reduce((sum, w) => sum + w.distance_km, 0)),
                long_km: thisWeek.find(w => w.slot === 2)!.distance_km,
            }
            adjustments = { ...(plan.adjustments ?? {}), hold: held }
            applied.push({ step: 'op', op: 'hold_progression', weeks, until_week: held.until_week })
        }
    }
    if (cutback) {
        if (!limits.cutback_allowed) {
            violations.push('cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).')
        } else {
            adjustments = withRestart(adjustments ?? plan.adjustments, next)
            applied.push({ step: 'op', op: 'cutback_next_week', week: next })
        }
    }
    if (adjustments) plan = { ...plan, adjustments }

    // One regeneration from next Monday; the generator checks the whole plan and a violation is the operations' (R5).
    // The after-race lead-in is never checked (Wave 6 U7), so no violation of its own can land here.
    // Not when hold and cutback both came: the set is already refused, and their adjustments contradict each other.
    let rows: RunningWorkoutRow[] = [...ctx.workouts]
    let regeneration: OpsPlan['regeneration'] = null
    if ((fitness || adjustments) && !(hold && cutback)) {
        const fromWeek = next < plan.start_week ? plan.start_week : next
        try {
            const { drafts } = generatePlan({ plan, hr: ctx.hr, fromWeek, volume: ctx.volume, existing: [...ctx.workouts], lastTime: ctx.lastTime })
            regeneration = { fromWeek, drafts }
            rows = withDrafts(ctx.workouts, drafts, fromWeek)
        } catch (err) {
            if (!(err instanceof PlanInvariantError)) throw err
            violations.push(...err.violations.map(v => `the operations break invariant ${v}`))
        }
    }

    // 3. Each ease, by id, onto the regenerated rows, at the paces after any adjust_fitness.
    const upcoming = new Set(upcomingWorkouts(ctx).map(w => w.id))
    const byId = new Map(rows.map(r => [r.id, r]))
    const eases: OpsPlan['eases'] = []
    for (const ease of ops.filter(o => o.op === 'ease_workout')) {
        const id = ease.workout_id
        const target = id ? byId.get(id) : undefined
        if (!id || !upcoming.has(id) || !target || target.status !== 'planned') {
            violations.push(`ease_workout: workout_id must be the id of a planned run in upcoming; got ${id ?? 'null'}.`)
            continue
        }
        if (ease.to === null) {
            violations.push('ease_workout: to must be "easy" or "shorter".')
            continue
        }
        const request = { to: ease.to, distance_km: ease.distance_km }
        const problem = easeProblem(target, request)
        if (problem) {
            violations.push(`ease_workout ${id}: ${problem}.`)
            continue
        }
        eases.push({ id, row: easeWorkout(target, request, structureContext(plan, ctx.hr, ctx.lastTime, target.environment)) })
        applied.push({
            step: 'op', op: 'ease_workout', workout_id: id, to: ease.to, from_title: target.title,
            distance_km: ease.to === 'shorter' ? easeKm(ease.distance_km!) : null, week_start: target.week_start, scheduled: scheduledDate(ctx, id),
        })
    }

    // R5: the eased plan, chain off. Invariant 4's "unchanged" only when nothing regenerated.
    if (violations.length === 0) {
        const eased = new Map(eases.map(e => [e.id, e.row]))
        const final: PlanWorkout[] = rows.map(r => (eased.has(r.id) ? { ...r, ...eased.get(r.id)! } : r))
        const lastWeek = final.map(r => r.week_start).sort().at(-1) ?? next
        violations.push(...checkPlanInvariants(final, {
            plan: { kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week, restarts: rhythmRestarts(plan.adjustments) },
            fromWeek: addWeeks(lastWeek, 1),
            volume: ctx.volume,
            treadmillCapKm: treadmillCapKm(buildZones(plan.fitness.vdot, ctx.hr, ctx.lastTime).paces),
            previous: [...ctx.workouts],
            previousRace: regeneration ? null : (raceRowOf(ctx.workouts, plan) ?? null),
        }).map(v => `the operations break invariant ${v}`))
    }

    const valid = violations.length === 0
    return {
        violations,
        fitness: valid ? fitness : null,
        adjustments: valid ? adjustments : null,
        regeneration: valid ? regeneration : null,
        eases: valid ? eases : [],
        applied: valid ? applied : [],
    }
}

/** The call's validator (§7.7): the same check, as the retry loop reads it. */
export function validateReviewOps(output: ReviewOutput, ctx: ReviewContext): ValidationResult {
    const { violations } = planReviewOps(output, ctx)
    return violations.length === 0 ? { ok: true } : { ok: false, violations }
}
