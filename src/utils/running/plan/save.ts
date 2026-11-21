import type { SupabaseClient } from '@supabase/supabase-js'
import { fromZonedTime } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { raceRowOf } from '@/utils/running/coach/reconcile'
import { applyManualHr } from './hr-inputs'
import { firstOpenWeek, raceDateProblem, resolveFitness, startWeekFor, unresolvedRaceProblem } from './lifecycle'
import { loadPlan, loadPredictor, loadWorkouts, regeneratePlan } from './persist'
import { shortPlanWarning } from './phases'
import { weekStartOf, weeksBetween } from './season'
import type { Fitness, ManualResult, PlanKind, RaceDistance, RunningPlanRow } from './types'

/**
 * The Running tab's saves against the database (running plan spec §9.2;
 * Wave 2b B5–B11). The Server Actions validate, then call these. Every write
 * names user_id and runs under the caller's session. A database error throws
 * Error('<table> <step>: <code>'); a PlanInvariantError from the generator
 * passes through. A refusal the owner can act on is returned, not thrown.
 */

export type SaveContext = { today: string; timezone: string; now?: () => Date }
export type SaveOutcome = { ok: true; warning?: string } | { error: string }
export type GoalInput = { distance: RaceDistance; goal_seconds: number; race_date: string; result: ManualResult | null }
export type MaintenanceInput = { result: ManualResult | null }
export type FitnessInput = { result: ManualResult | null; max_hr: number | null; rest_hr: number | null; lthr: number | null }

export const NEEDS_RESULT = "Enter a recent result: there's no Garmin race prediction to start from."
export const NO_PLAN = 'Save a goal or start a maintenance plan first.'

/** A thrown step as something safe to log: '<table> <step>: <code>', or the error's name. */
export function saveErrorCode(err: unknown): string {
    if (err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z_]+$/.test(err.message)) return err.message
    return `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
}

type PlanFields = Pick<RunningPlanRow, 'kind' | 'distance' | 'goal_seconds' | 'race_date' | 'start_week' | 'fitness' | 'manual_result' | 'adjustments'>

/** The fields writePlan writes, as the plan holds them: what a failed save restores. */
const planFieldsOf = (p: RunningPlanRow): PlanFields => ({
    kind: p.kind, distance: p.distance, goal_seconds: p.goal_seconds, race_date: p.race_date, start_week: p.start_week, fitness: p.fitness, manual_result: p.manual_result, adjustments: p.adjustments ?? {},
})

/**
 * A write that undoes a save whose regeneration failed (final review FIX 1,
 * FIX 7). Its own failure is logged by code only and never hides the original
 * error, which the caller rethrows.
 */
async function undo(step: string, write: PromiseLike<{ error: { code: string } | null }>): Promise<void> {
    const { error } = await write
    if (error) console.error(`${step} failed:`, error.code)
}

async function upsertPlan(supabase: SupabaseClient, userId: string, fields: PlanFields, stamp: string): Promise<RunningPlanRow> {
    const { data, error } = await supabase
        .from('running_plans')
        .upsert({ user_id: userId, ...fields, updated_at: stamp }, { onConflict: 'user_id' })
        .select('*')
        .single()
    if (error || !data) throw new Error(`running_plans upsert: ${error?.code ?? 'no_row'}`)
    return data as RunningPlanRow
}

/** B11: a new plan starts with no backlog. Every running activity before the start week (local midnight) is stamped reviewed. */
async function stampHistoryReviewed(supabase: SupabaseClient, userId: string, startWeek: string, timezone: string, stamp: string) {
    const before = fromZonedTime(`${startWeek}T00:00:00`, timezone).toISOString()
    const { error } = await supabase
        .from('garmin_activities')
        .update({ reviewed_at: stamp })
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .is('reviewed_at', null)
        .lt('started_at', before)
    if (error) throw new Error(`garmin_activities stamp: ${error.code}`)
}

/** B6: a change of kind replaces the old plan's future. Its planned workouts from the new start go first; completed and missed rows stay. */
async function clearPlannedFrom(supabase: SupabaseClient, userId: string, planId: string, week: string) {
    const { error } = await supabase
        .from('running_workouts')
        .delete()
        .eq('user_id', userId)
        .eq('plan_id', planId)
        .eq('status', 'planned')
        .gte('week_start', week)
    if (error) throw new Error(`running_workouts clear: ${error.code}`)
}

/** The fitness and result a new plan starts from (B8), or null when there is no anchor. */
async function initialFitness(supabase: SupabaseClient, userId: string, today: string, distance: RaceDistance | null, result: ManualResult | null) {
    const fitness = resolveFitness({ today, distance, prior: null, priorManual: null, manual: result, predictor: await loadPredictor(supabase, userId) })
    return fitness ? { fitness, manual_result: result } : null
}

async function writePlan(
    supabase: SupabaseClient,
    userId: string,
    kind: PlanKind,
    goal: Pick<RunningPlanRow, 'distance' | 'goal_seconds' | 'race_date'>,
    result: ManualResult | null,
    ctx: SaveContext,
): Promise<{ error: string } | { ok: true; plan: RunningPlanRow }> {
    const stamp = (ctx.now ?? (() => new Date()))()
    const current = await loadPlan(supabase, userId)
    const workouts = current ? await loadWorkouts(supabase, userId, current.id) : []
    const start = startWeekFor(current, kind, workouts, ctx.today)
    const from = firstOpenWeek(workouts, ctx.today, start)
    const unresolved = unresolvedRaceProblem({
        current, raceRow: current ? raceRowOf(workouts, current) : undefined, today: ctx.today, from, changingRace: kind === 'race',
    })
    if (unresolved) return { error: unresolved }
    if (goal.race_date) {
        const problem = raceDateProblem(goal.race_date, from)
        if (problem) return { error: problem }
    }

    // A goal change keeps the stored fitness (B8); only a new plan chooses an anchor.
    const anchor: { fitness: Fitness; manual_result: ManualResult | null } | null = current
        ? { fitness: current.fitness, manual_result: current.manual_result }
        : await initialFitness(supabase, userId, ctx.today, goal.distance, result)
    if (!anchor) return { error: NEEDS_RESULT }

    // Creation stamps the backlog first and removes the plan row again if the first generation
    // fails, so a retry starts from scratch instead of finding a half-made plan. A change to an
    // existing plan puts its row back instead, so the next save sees the old kind and goal; the
    // planned rows a change of kind cleared stay gone, and that next save regenerates them.
    if (!current) await stampHistoryReviewed(supabase, userId, start, ctx.timezone, stamp.toISOString())
    // R2: a review's hold and rhythm belong to this kind of plan; a change of kind starts without them.
    const adjustments = current && current.kind === kind ? (current.adjustments ?? {}) : {}
    const plan = await upsertPlan(supabase, userId, { kind, ...goal, start_week: start, ...anchor, adjustments }, stamp.toISOString())
    try {
        if (current && current.kind !== kind) await clearPlannedFrom(supabase, userId, plan.id, start)
        await regeneratePlan(supabase, userId, plan, { fromWeek: from, today: ctx.today, timezone: ctx.timezone, now: () => stamp })
    } catch (err) {
        if (current) {
            await undo('running_plans restore', supabase.from('running_plans').update(planFieldsOf(current)).eq('user_id', userId).eq('id', current.id))
        } else {
            // Its workouts cascade.
            await undo('running_plans cleanup', supabase.from('running_plans').delete().eq('user_id', userId).eq('id', plan.id))
        }
        throw err
    }
    return { ok: true, plan }
}

/**
 * Save goal (§9.2): a race plan for this distance, goal time and race day.
 * `input.result` is read only when the plan is created; afterwards the
 * fitness inputs own it (B8).
 */
export async function saveGoal(supabase: SupabaseClient, userId: string, input: GoalInput, ctx: SaveContext): Promise<SaveOutcome> {
    const out = await writePlan(supabase, userId, 'race', { distance: input.distance, goal_seconds: input.goal_seconds, race_date: input.race_date }, input.result, ctx)
    if ('error' in out) return out
    const warning = shortPlanWarning(input.distance, weeksBetween(out.plan.start_week, weekStartOf(input.race_date)) + 1)
    return warning ? { ok: true, warning } : { ok: true }
}

/** No race / Start maintenance plan (§9.2). Already a maintenance plan: nothing to do. */
export async function startMaintenancePlan(supabase: SupabaseClient, userId: string, input: MaintenanceInput, ctx: SaveContext): Promise<SaveOutcome> {
    const current = await loadPlan(supabase, userId)
    if (current?.kind === 'maintenance') return { ok: true }
    const out = await writePlan(supabase, userId, 'maintenance', { distance: null, goal_seconds: null, race_date: null }, input.result, ctx)
    return 'error' in out ? out : { ok: true }
}

/** Edit fitness inputs (§9.2): the result and the three HR values, then a regeneration from the first open week (B7–B9). */
export async function saveFitness(supabase: SupabaseClient, userId: string, input: FitnessInput, ctx: SaveContext): Promise<SaveOutcome> {
    const stamp = (ctx.now ?? (() => new Date()))()
    const current = await loadPlan(supabase, userId)
    if (!current) return { error: NO_PLAN }
    const fitness = resolveFitness({
        today: ctx.today,
        distance: current.distance,
        prior: current.fitness,
        priorManual: current.manual_result,
        manual: input.result,
        predictor: await loadPredictor(supabase, userId),
    })
    if (!fitness) return { error: NEEDS_RESULT }
    const hr = applyManualHr(current.hr, { max: input.max_hr, rest: input.rest_hr, lthr: input.lthr })
    const workouts = await loadWorkouts(supabase, userId, current.id)
    const { error } = await supabase
        .from('running_plans')
        .update({ fitness, manual_result: input.result, hr, updated_at: stamp.toISOString() })
        .eq('user_id', userId)
        .eq('id', current.id)
    if (error) throw new Error(`running_plans update: ${error.code}`)
    const plan: RunningPlanRow = { ...current, fitness, manual_result: input.result, hr }
    try {
        await regeneratePlan(supabase, userId, plan, {
            fromWeek: firstOpenWeek(workouts, ctx.today, current.start_week), today: ctx.today, timezone: ctx.timezone, now: () => stamp,
        })
    } catch (err) {
        // The inputs go back to the ones the plan's workouts were generated from.
        const restored = { fitness: current.fitness, manual_result: current.manual_result, hr: current.hr }
        await undo('running_plans restore', supabase.from('running_plans').update(restored).eq('user_id', userId).eq('id', current.id))
        throw err
    }
    return { ok: true }
}
