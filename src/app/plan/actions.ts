'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { type PlannedSlot, type Timeframe } from '@/utils/planner/schedule'
import { retirePlanFrom } from '@/utils/planner/plan-rows'
import { refreshWatchQuietly } from '@/utils/garmin/watch-refresh'
import { persistPlanRows } from './persist-plan'
import { getRequestToday } from './request-timezone'
import { getMyTier } from '@/utils/profile/get-tier'
import { runMorningPlanner } from '@/utils/planner/agent/run'
import { replanMessage } from '@/utils/planner/agent/copy'
import type { ReplanResult } from './action-types'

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

/**
 * Clears the user's plan from today on. Commitments and past rows stay; see retirePlanFrom. The
 * watch then follows at once, quietly (running plan Wave 6 U6).
 */
export async function clearPlan() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    const userId = userData.user.id
    const today = await getRequestToday()

    const retired = await retirePlanFrom(supabase, userId, today)
    if (retired.error) return { error: 'Could not clear your plan. Try again.' }
    await refreshWatchQuietly(supabase, userId, today)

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

    revalidatePath('/settings')
    return { success: true }
}

/**
 * Re-plan now (spec §3.3): the Morning Coach on demand, including the
 * Garmin fetch, for the mornings the watch syncs late. Skips the window and
 * already-planned gates; still refuses stale readiness. Runs inside this
 * page's function, whose maxDuration is set on page.tsx.
 */
export async function replanNow(): Promise<ReplanResult> {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    // The middleware already keeps competitors off /plan; this keeps the action honest on its own.
    if ((await getMyTier()) !== 'full') return { error: 'The coach is not available on this account.' }

    const result = await runMorningPlanner(supabase, userData.user.id, { trigger: 'manual' })
    revalidatePath('/plan')
    return { status: result.status, message: replanMessage(result) }
}
