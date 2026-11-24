import type { SupabaseClient } from '@supabase/supabase-js'
import { deleteCalendarEvent, listPlanEvents, planOwnerTag } from '@/utils/google/calendar'

/**
 * Older than any calendar run. Two entry points run the calendar reconcile, and each has maxDuration 300 s:
 * `/api/planner/run` (src/app/api/planner/run/route.ts) and the Plan page (src/app/plan/page.tsx, behind
 * syncPlanWithGoogle). Raise either and this must grow with it. A tagged event younger than this
 * may be another run's insert whose stamp has not landed yet (running plan Wave 7 T4).
 */
export const ORPHAN_GRACE_MINUTES = 10

/**
 * How far back the sweep looks, in days before today (running plan Wave 8 S3). Only sweepRetiredRows deletes a
 * row, and only one holding no event, so an event no row holds has lost its row whatever its date. Looking back
 * catches an orphan for today's session that no run swept after its grace period that day.
 */
export const ORPHAN_LOOKBACK_DAYS = 7

/**
 * Deletes every event the planner inserted, from `timeMinISO` on, that no row of the user holds, once it is
 * ORPHAN_GRACE_MINUTES old (running plan spec §10.2; Wave 7 T4). Such an event has lost its row for good: a
 * U5 withdrawal that failed, or a process that died between an insert and its stamp. Only this account's
 * events are listed, never a copy of one, and never an event inserted before Wave 8, whose tags are older (S2, S13). A 404 or 410 counts
 * as gone. Errors carry a step and a status or code, never an event.
 */
export async function sweepOrphanEvents(
    supabase: SupabaseClient,
    userId: string,
    accessToken: string,
    opts: { timeMinISO: string; now: Date },
): Promise<{ deleted: number; error?: string }> {
    const listed = await listPlanEvents(accessToken, planOwnerTag(userId), opts.timeMinISO)
    if (!listed.ok) return { deleted: 0, error: `calendar list: ${listed.status}` }
    const cutoff = opts.now.getTime() - ORPHAN_GRACE_MINUTES * 60_000
    const old = listed.events.filter(event => Date.parse(event.created) <= cutoff).map(event => event.id)
    if (old.length === 0) return { deleted: 0 }

    const { data, error } = await supabase
        .from('planned_sessions')
        .select('google_event_id')
        .eq('user_id', userId)
        .in('google_event_id', old)
    if (error) return { deleted: 0, error: `planned_sessions read: ${error.code}` }
    const held = new Set((data ?? []).map(row => row.google_event_id as string))

    let deleted = 0
    for (const id of old) {
        if (held.has(id)) continue
        const removed = await deleteCalendarEvent(accessToken, id)
        if (!removed.ok) return { deleted, error: `calendar delete: ${removed.status}` }
        deleted += 1
    }
    return { deleted }
}
