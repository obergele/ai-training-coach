import type { SupabaseClient } from '@supabase/supabase-js'
import { syncWorkoutsToGarmin } from '@/utils/garmin/workout-sync'
import { NO_PLAN, type SaveContext, type SaveOutcome } from './save'

/**
 * "Send runs to my watch" (running plan spec §10.4; Wave 4 W10): save the
 * switch on the user's own plan, then reconcile at once, with the stored
 * tokens. The save always stands. When Garmin is not connected or does not
 * follow, the answer carries a warning, and the next Morning Coach run tries
 * again: it runs the reconcile whenever sending is on or a workout is stored.
 */

export const WATCH_COPY = {
    noPlan: NO_PLAN,
    disconnectedOn: "Saved, but Garmin isn't connected, so no runs were sent to your watch.",
    disconnectedOff: "Saved, but Garmin isn't connected, so the runs already sent stay on your watch for now.",
    failedOn: "Saved, but some runs didn't reach Garmin. The coach sends them again when it next plans.",
    failedOff: "Saved, but some runs couldn't be removed from Garmin. The coach tries again when it next plans.",
} as const

export async function saveSendToWatch(supabase: SupabaseClient, userId: string, on: boolean, ctx: SaveContext): Promise<SaveOutcome> {
    const now = (ctx.now ?? (() => new Date()))().toISOString()
    const { data, error } = await supabase
        .from('running_plans')
        .update({ send_to_watch: on, updated_at: now })
        .eq('user_id', userId)
        .select('id')
    if (error) throw new Error(`running_plans update: ${error.code}`)
    if (!data || data.length === 0) return { error: WATCH_COPY.noPlan }

    let watch: Awaited<ReturnType<typeof syncWorkoutsToGarmin>>
    try {
        watch = await syncWorkoutsToGarmin(supabase, userId, { today: ctx.today, client: null })
    } catch (err) {
        // The save stands (W10): a throw is a failed reconcile.
        console.error('Send to watch reconcile failed:', err instanceof Error ? err.name : 'unknown')
        return { ok: true, warning: on ? WATCH_COPY.failedOn : WATCH_COPY.failedOff }
    }
    if (watch.status === 'disconnected') return { ok: true, warning: on ? WATCH_COPY.disconnectedOn : WATCH_COPY.disconnectedOff }
    if (watch.status === 'error') {
        console.error('Send to watch reconcile failed:', watch.message)
        return { ok: true, warning: on ? WATCH_COPY.failedOn : WATCH_COPY.failedOff }
    }
    return { ok: true }
}
