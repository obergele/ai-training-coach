import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_WEEKLY_EFFORTS, type PlannedSlot } from '@/utils/planner/schedule'
import { retirePlanFrom } from '@/utils/planner/plan-rows'
import { refreshWatchQuietly } from '@/utils/garmin/watch-refresh'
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
 * The watch follows once the new rows are written, quietly (running plan Wave 6 U6).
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

        if (typesError) {
            // T9: the user gets plain words; the log gets a step and a code, never the database's text.
            console.error('Plan save failed:', `activity_types read: ${typesError.code}`)
            return { error: 'Could not check your activities. Try again.' }
        }

        const ownedIds = new Set((ownedTypes ?? []).map(t => t.id))
        if (!requestedIds.every(id => ownedIds.has(id))) {
            return { error: 'Invalid activity selection.' }
        }
    }

    const retired = await retirePlanFrom(supabase, userId, today)
    if (retired.error) return { error: 'Could not replace your saved plan. Try again.' }

    let result: ActionResult = { success: true }
    if (slots.length > 0) {
        const rows = slots.map(slot => ({
            user_id: userId,
            activity_type_id: slot.activityTypeId,
            planned_date: slot.date,
            planned_time: slot.time,
            duration_minutes: slot.durationMinutes ?? null,
            source: 'manual',
        }))

        const { error: insertError } = await supabase.from('planned_sessions').insert(rows)
        if (insertError) {
            console.error('Plan save failed:', `planned_sessions insert: ${insertError.code}`)
            result = { error: 'Could not save your new plan. Try again.' }
        }
    }
    // Running plan Wave 6 U6 (final review): the watch follows the retire once the new rows are written, or the
    // insert has failed, so a slow Garmin call can never sit between the retire and the insert.
    await refreshWatchQuietly(supabase, userId, today)
    return result
}
