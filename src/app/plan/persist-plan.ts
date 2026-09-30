import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_WEEKLY_EFFORTS, type PlannedSlot } from '@/utils/planner/schedule'
import { retirePlanRows } from '@/utils/planner/plan-rows'
import type { ActionResult } from './action-types'

/**
 * Replaces the user's plan from `today` on with `slots`. Shared by
 * `savePlan` and `scheduleWithGoogle` so the latter doesn't have to
 * re-authenticate just to reuse this logic — callers already hold an
 * authenticated `supabase` + `userId`. Not a Server Action itself (no
 * `'use server'`): it takes a Supabase client instance, which isn't a valid
 * Server Action argument.
 *
 * Planner 2.0 (spec §5.3): rows are retired, not deleted, so their calendar
 * events can be removed by the reconcile; commitments and past rows are
 * left alone; new rows are marked source = 'manual'.
 */
export async function persistPlanRows(
    supabase: SupabaseClient,
    userId: string,
    slots: PlannedSlot[],
    today: string,
): Promise<ActionResult> {
    // Never trust the client payload: cap the count and confirm every referenced
    // activity type belongs to this user (the FK only checks existence).
    if (slots.length > MAX_WEEKLY_EFFORTS) {
        return { error: `You can plan at most ${MAX_WEEKLY_EFFORTS} sessions for the week.` }
    }

    if (slots.length > 0) {
        const requestedIds = [...new Set(slots.map(s => s.activityTypeId))]
        const { data: ownedTypes, error: typesError } = await supabase
            .from('activity_types')
            .select('id')
            .eq('user_id', userId)
            .in('id', requestedIds)

        if (typesError) return { error: typesError.message }

        const ownedIds = new Set((ownedTypes ?? []).map(t => t.id))
        if (!requestedIds.every(id => ownedIds.has(id))) {
            return { error: 'Invalid activity selection.' }
        }
    }

    const { data: current, error: readError } = await supabase
        .from('planned_sessions')
        .select('id, google_event_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', today)

    if (readError) return { error: readError.message }

    const retired = await retirePlanRows(supabase, userId, current ?? [])
    if (retired.error) return { error: 'Could not replace your saved plan. Try again.' }

    if (slots.length === 0) {
        return { success: true }
    }

    const rows = slots.map(slot => ({
        user_id: userId,
        activity_type_id: slot.activityTypeId,
        planned_date: slot.date,
        planned_time: slot.time,
        duration_minutes: slot.durationMinutes ?? null,
        source: 'manual',
    }))

    const { error: insertError } = await supabase.from('planned_sessions').insert(rows)
    if (insertError) return { error: insertError.message }

    return { success: true }
}
