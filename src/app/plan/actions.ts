'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { type PlannedSlot, type Timeframe } from '@/utils/planner/schedule'
import { retirePlanRows } from '@/utils/planner/plan-rows'
import { persistPlanRows } from './persist-plan'
import { getRequestToday } from './request-timezone'

const TIME_FORMAT = /^\d{2}:\d{2}$/

/**
 * Replaces the user's saved plan (from today on) with a freshly generated
 * schedule. Existing rows are retired, not deleted, so their calendar
 * events can follow.
 */
export async function savePlan(slots: PlannedSlot[]) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const result = await persistPlanRows(supabase, userData.user.id, slots, await getRequestToday())
    if (result.error) return result

    revalidatePath('/plan')
    return result
}

/** Clears the user's plan from today on. Commitments stay; see retirePlanRows. */
export async function clearPlan() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    const userId = userData.user.id

    const { data: current, error } = await supabase
        .from('planned_sessions')
        .select('id, google_event_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', await getRequestToday())

    if (error) return { error: error.message }

    const retired = await retirePlanRows(supabase, userId, current ?? [])
    if (retired.error) return { error: 'Could not clear your plan. Try again.' }

    revalidatePath('/plan')
    return { success: true }
}

/** Persists the user's daily scheduling timeframe for Google Calendar-aware planning. */
export async function saveTimeframe(timeframe: Timeframe) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    if (!TIME_FORMAT.test(timeframe.startTime) || !TIME_FORMAT.test(timeframe.endTime)) {
        return { error: 'Enter a valid time (HH:mm).' }
    }
    if (timeframe.endTime <= timeframe.startTime) {
        return { error: 'End time must be after start time.' }
    }

    const { error } = await supabase.from('planner_settings').upsert(
        {
            user_id: userData.user.id,
            timeframe_start: `${timeframe.startTime}:00`,
            timeframe_end: `${timeframe.endTime}:00`,
        },
        { onConflict: 'user_id' },
    )

    if (error) return { error: error.message }

    revalidatePath('/plan')
    return { success: true }
}
