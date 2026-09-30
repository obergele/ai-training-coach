import type { SupabaseClient } from '@supabase/supabase-js'
import { sendToSubscriptions } from '@/utils/push/send'

/**
 * The coach's notification (spec §7.3): the user's own push_subscriptions,
 * read under their session - no service role, no RPC, because the
 * recipient is the caller. The service worker renders whatever tag and url
 * the payload carries, so public/sw.js does not change.
 *
 * Never throws. A misconfigured VAPID key or an unreadable table means no
 * push, recorded on the run; the same message is on the Plan page anyway.
 */

export const PLANNER_PUSH_TAG = 'planner-brief'
export const PLANNER_PUSH_URL = '/plan'

export async function sendPlannerPush(
    supabase: SupabaseClient,
    userId: string,
    message: { title: string; body: string },
): Promise<{ delivered: number; error?: string }> {
    const { data, error } = await supabase
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('user_id', userId)
    if (error) return { delivered: 0, error: `push_subscriptions read: ${error.code}` }
    if (!data || data.length === 0) return { delivered: 0 }

    let outcomes
    try {
        outcomes = await sendToSubscriptions(data, { ...message, url: PLANNER_PUSH_URL, tag: PLANNER_PUSH_TAG })
    } catch (err) {
        // configureVapid's message names missing variables, never values.
        return { delivered: 0, error: err instanceof Error ? err.message : 'push failed' }
    }

    const gone = outcomes.filter(outcome => outcome.gone).map(outcome => outcome.subscriptionId)
    if (gone.length > 0) {
        const { error: pruneError } = await supabase.from('push_subscriptions').delete().in('id', gone).eq('user_id', userId)
        if (pruneError) console.error('Failed to prune dead push subscriptions, code:', pruneError.code)
    }

    return { delivered: outcomes.filter(outcome => outcome.delivered).length }
}
