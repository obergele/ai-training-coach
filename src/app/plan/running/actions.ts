'use server'

import { revalidatePath } from 'next/cache'
import { formatInTimeZone } from 'date-fns-tz'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/utils/supabase/server'
import { getMyTier } from '@/utils/profile/get-tier'
import { readPlannerTimezone } from '@/utils/planner/settings'
import {
    saveErrorCode, saveFitness, saveGoal, startMaintenancePlan, type SaveContext, type SaveOutcome,
} from '@/utils/running/plan/save'
import { saveSendToWatch } from '@/utils/running/plan/send-to-watch'
import { saveBeltEntry } from '@/utils/running/belt/save'
import { beltSpeedsSchema, firstIssue, fitnessSchema, goalSchema, maintenanceSchema, watchSchema } from './schemas'
import { BELT_SAVE_FAILED, RUNNING_SAVE_FAILED, type BeltActionResult, type RunningActionResult } from './action-types'

/**
 * The Running tab's Server Actions (running plan spec §9.2, §12.2). Each one
 * takes the user from the session, never from the payload; refuses any tier
 * but full, as Re-plan does; validates with the same schema the form used,
 * on the planner's today (B15); and hands the work to plan/save.ts.
 */

type Session = { supabase: SupabaseClient; userId: string; ctx: SaveContext }

async function session(): Promise<Session | { error: string }> {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    if (!data?.user) return { error: 'Not authenticated' }
    if ((await getMyTier()) !== 'full') return { error: 'The running plan is not available on this account.' }
    const tz = await readPlannerTimezone(supabase, data.user.id)
    if (!tz.ok) return { error: 'Could not read your timezone. Try again.' }
    return { supabase, userId: data.user.id, ctx: { today: formatInTimeZone(new Date(), tz.timezone, 'yyyy-MM-dd'), timezone: tz.timezone } }
}

async function run(step: string, save: () => Promise<SaveOutcome>): Promise<RunningActionResult> {
    try {
        const outcome = await save()
        if ('ok' in outcome) revalidatePath('/plan')
        return outcome
    } catch (err) {
        console.error(`${step} failed:`, saveErrorCode(err))
        return { error: RUNNING_SAVE_FAILED }
    }
}

export async function saveRunningGoal(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = goalSchema(s.ctx.today).safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('saveRunningGoal', () => saveGoal(s.supabase, s.userId, parsed.data, s.ctx))
}

export async function startMaintenance(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = maintenanceSchema(s.ctx.today).safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('startMaintenance', () => startMaintenancePlan(s.supabase, s.userId, parsed.data, s.ctx))
}

export async function saveFitnessInputs(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = fitnessSchema(s.ctx.today).safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('saveFitnessInputs', () => saveFitness(s.supabase, s.userId, parsed.data, s.ctx))
}

/** Running plan spec §10.4 (W10): the status card's "Send runs to my watch". */
export async function setSendToWatch(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = watchSchema.safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('setSendToWatch', () => saveSendToWatch(s.supabase, s.userId, parsed.data.on, s.ctx))
}

/** Treadmill belt speeds §6.5: the This week row's Belt speeds form. */
export async function saveBeltSpeeds(payload: unknown): Promise<BeltActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = beltSpeedsSchema.safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    try {
        const outcome = await saveBeltEntry(s.supabase, s.userId, parsed.data, { ...s.ctx, now: () => new Date() })
        if ('ok' in outcome) revalidatePath('/plan')
        return outcome
    } catch (err) {
        console.error('saveBeltSpeeds failed:', saveErrorCode(err))
        // The upsert may have run before the throw: the row must not keep a stale "Applied".
        revalidatePath('/plan')
        return { error: BELT_SAVE_FAILED }
    }
}
