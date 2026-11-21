import type { SupabaseClient } from '@supabase/supabase-js'
import { writeGenerated } from '@/utils/running/plan/persist'
import type { WorkoutActual } from '@/utils/running/plan/types'
import type { AppliedOp, OpsPlan, ReviewContext } from './ops'

/**
 * The review's writes (running plan spec §7.6, §7.7, §11; Wave 3 R10, R15,
 * R16, R19). Every write names user_id and runs under the caller's session. A
 * database error throws Error('<table> <step>: <code>'). Nothing here logs.
 */

export const PLAN_CHANGED_WARNING = 'review: the plan changed during the review; its operations were not applied'

/**
 * The plan fields a save writes: if any changed since the review read the plan, its operations no longer fit it (R16).
 * `hr` and `manual_result` are in: saveFitness writes `hr`, and the review's drafts render their HR targets from it.
 */
const GUARDED = ['kind', 'distance', 'goal_seconds', 'race_date', 'start_week', 'fitness', 'adjustments', 'hr', 'manual_result'] as const

/** JSON with every object's keys sorted, so jsonb's own key order never reads as a change. */
export function stableJson(value: unknown): string {
    return JSON.stringify(value, (_key, v: unknown) =>
        v !== null && typeof v === 'object' && !Array.isArray(v)
            ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
            : v,
    )
}

/** R10: each matched run's signals onto its completed workout, before the call and whatever its outcome. */
export async function writeRunSignals(
    supabase: SupabaseClient,
    userId: string,
    updates: readonly { workout_id: string; actual: WorkoutActual }[],
    now: string,
): Promise<void> {
    for (const update of updates) {
        const { error } = await supabase
            .from('running_workouts')
            .update({ actual: update.actual, updated_at: now })
            .eq('user_id', userId)
            .eq('id', update.workout_id)
            .eq('status', 'completed')
        if (error) throw new Error(`running_workouts signals: ${error.code}`)
    }
}

/** Writes exactly what planReviewOps checked (R15), unless the plan changed meanwhile (R16). */
export async function applyReviewOps(
    supabase: SupabaseClient,
    userId: string,
    ctx: ReviewContext,
    ops: OpsPlan,
    now: string,
): Promise<{ applied: AppliedOp[]; warning: string | null }> {
    if (ops.violations.length > 0 || ops.applied.length === 0) return { applied: [], warning: null }

    const current = await supabase.from('running_plans').select(GUARDED.join(', ')).eq('user_id', userId).eq('id', ctx.plan.id).maybeSingle()
    if (current.error) throw new Error(`running_plans read: ${current.error.code}`)
    const stored = current.data as Record<string, unknown> | null
    const reviewed = ctx.plan as unknown as Record<string, unknown>
    const valueOf = (row: Record<string, unknown>, key: (typeof GUARDED)[number]) => row[key] ?? (key === 'adjustments' ? {} : null)
    if (!stored || GUARDED.some(key => stableJson(valueOf(stored, key)) !== stableJson(valueOf(reviewed, key)))) {
        return { applied: [], warning: PLAN_CHANGED_WARNING }
    }

    if (ops.regeneration) {
        await writeGenerated(supabase, userId, ctx.plan, ctx.workouts, ops.regeneration.drafts, ops.regeneration.fromWeek, now)
    }
    for (const { id, row } of ops.eases) {
        const { error } = await supabase
            .from('running_workouts')
            .update({
                kind: row.kind, intensity: row.intensity, distance_km: row.distance_km, est_minutes: row.est_minutes,
                structure: row.structure, title: row.title, notes: row.notes, source: 'review', updated_at: now,
            })
            .eq('user_id', userId)
            .eq('id', id)
            .eq('status', 'planned')
        if (error) throw new Error(`running_workouts ease: ${error.code}`)
    }
    // M2: the plan's fitness and adjustments go LAST. Every earlier write is derived from the plan as it was read, so
    // if one fails the plan is unchanged, the retry recomputes from the same fitness, and adjust_fitness applies at most once.
    if (ops.fitness || ops.adjustments) {
        const { error } = await supabase
            .from('running_plans')
            .update({ ...(ops.fitness ? { fitness: ops.fitness } : {}), ...(ops.adjustments ? { adjustments: ops.adjustments } : {}), updated_at: now })
            .eq('user_id', userId)
            .eq('id', ctx.plan.id)
        if (error) throw new Error(`running_plans review: ${error.code}`)
    }
    return { applied: ops.applied, warning: null }
}

/** §11 (R19): what a done or failed_final review covered: its runs, and the missed workouts (R3). */
export async function stampReviewed(
    supabase: SupabaseClient,
    userId: string,
    covered: { activities: readonly number[]; missed: readonly string[] },
    now: string,
): Promise<void> {
    if (covered.activities.length > 0) {
        const { error } = await supabase.from('garmin_activities').update({ reviewed_at: now }).eq('user_id', userId).in('garmin_activity_id', covered.activities)
        if (error) throw new Error(`garmin_activities reviewed: ${error.code}`)
    }
    if (covered.missed.length > 0) {
        const { error } = await supabase.from('running_workouts').update({ reviewed_at: now }).eq('user_id', userId).eq('status', 'missed').in('id', covered.missed)
        if (error) throw new Error(`running_workouts reviewed: ${error.code}`)
    }
}
