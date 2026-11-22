import type { SupabaseClient } from '@supabase/supabase-js'
import { retirePlanRows } from '@/utils/planner/plan-rows'
import type { AppliedChanges, PlanDiff, PlanRow } from './types'

/**
 * Performs diffPlan's verdict (spec §7.1). Cancels first, so a moved session
 * never briefly coexists with the row it replaces; then updates, each of
 * which bumps updated_at through the Wave 1 trigger (that bump is how the
 * calendar reconcile finds it); then inserts.
 *
 * Not atomic: a failure part-way leaves a partly applied plan, and the run
 * records failed_retryable. The next run diffs against whatever is there,
 * so it converges; nothing is lost that a re-plan cannot rebuild.
 */
export async function applyPlanDiff(
    supabase: SupabaseClient,
    userId: string,
    diff: PlanDiff,
    saved: PlanRow[],
): Promise<{ ok: true; changes: AppliedChanges } | { ok: false; error: string }> {
    const byId = new Map(saved.map(row => [row.id, row]))

    const retired = await retirePlanRows(
        supabase,
        userId,
        diff.cancel.map(id => ({
            id,
            google_event_id: byId.get(id)?.google_event_id ?? null,
            garmin_workout_id: byId.get(id)?.garmin_workout_id ?? null,
        })),
    )
    if (retired.error) return { ok: false, error: retired.error }

    for (const { id, patch } of diff.update) {
        const { error } = await supabase.from('planned_sessions').update(patch).eq('id', id).eq('user_id', userId)
        if (error) return { ok: false, error: `planned_sessions update: ${error.code}` }
    }

    let inserted: string[] = []
    if (diff.insert.length > 0) {
        const { data, error } = await supabase
            .from('planned_sessions')
            .insert(diff.insert.map(row => ({ user_id: userId, status: 'planned', ...row })))
            .select('id')
        if (error) return { ok: false, error: `planned_sessions insert: ${error.code}` }
        inserted = (data ?? []).map(row => row.id as string)
    }

    return {
        ok: true,
        changes: {
            kept: diff.keep,
            updated: diff.update.map(u => u.id),
            cancelled: diff.cancel,
            inserted,
        },
    }
}
