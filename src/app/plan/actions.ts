'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { MAX_WEEKLY_EFFORTS, type PlannedSlot } from '@/utils/planner/schedule'

/**
 * Replaces the user's saved plan with a freshly generated schedule.
 * Deletes the existing plan rows first so re-scheduling never duplicates.
 */
export async function savePlan(slots: PlannedSlot[]) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const userId = userData.user.id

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

    const { error: deleteError } = await supabase
        .from('planned_sessions')
        .delete()
        .eq('user_id', userId)

    if (deleteError) return { error: deleteError.message }

    if (slots.length === 0) {
        revalidatePath('/plan')
        return { success: true }
    }

    const rows = slots.map(slot => ({
        user_id: userId,
        activity_type_id: slot.activityTypeId,
        planned_date: slot.date,
        planned_time: slot.time,
    }))

    const { error: insertError } = await supabase.from('planned_sessions').insert(rows)

    if (insertError) return { error: insertError.message }

    revalidatePath('/plan')
    return { success: true }
}

/** Clears the user's saved plan. */
export async function clearPlan() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const { error } = await supabase
        .from('planned_sessions')
        .delete()
        .eq('user_id', userData.user.id)

    if (error) return { error: error.message }

    revalidatePath('/plan')
    return { success: true }
}
