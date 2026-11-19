import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { syncLaps } from '@/utils/garmin/laps'

/**
 * The Running Coach stage of the morning job (running plan spec §3, §7, §11).
 *
 * Wave 1 is the skeleton: it syncs laps for new runs within its slice and
 * records one running_reviews row, always `no_plan`, because no running plan
 * can exist yet. Wave 2 adds the plan read, reconcile and summary; Wave 3 adds
 * the review. All of them extend this same function.
 *
 * It never throws (spec §3.3). Every failure is a warning or a status on its
 * row, and the Morning Coach runs after it regardless. Nothing logged carries
 * laps, HR or a payload: a step name and a code only.
 */

export const LAP_SYNC_SLICE_MS = 20_000

export const RUNNING_REVIEW_STATUSES = [
    'no_plan',
    'nothing_to_review',
    'skipped_budget',
    'done',
    'failed_retryable',
    'failed_final',
] as const
export type RunningReviewStatus = (typeof RUNNING_REVIEW_STATUSES)[number]

export type RunningCoachArgs = {
    /** The client syncGarmin built and refreshed; null when that sync did not complete. */
    client: GarminClient | null
    plannerRunId: string
    /** The local date of the morning run, yyyy-MM-dd. */
    today: string
    now: () => Date
}

export type RunningCoachResult = {
    status: RunningReviewStatus
    reviewId: string | null
    /** The review's assessment, for the Morning Coach brief. Always null in Wave 1. */
    summary: string | null
    warnings: string[]
}

export type RunningCoachDeps = { syncLaps: typeof syncLaps }

type ReviewRecord = {
    planner_run_id: string
    run_date: string
    status: RunningReviewStatus
    warnings: string[]
    error: string | null
    started_at: string
    finished_at: string
}

/** One running_reviews row. A failed insert is logged by code and returns null; it never throws. */
async function recordReview(supabase: SupabaseClient, userId: string, record: ReviewRecord): Promise<string | null> {
    try {
        const { data, error } = await supabase
            .from('running_reviews')
            .insert({ user_id: userId, ...record })
            .select('id')
            .single()
        if (error || !data) {
            console.error('running_reviews insert failed:', error?.code ?? 'no row')
            return null
        }
        return data.id as string
    } catch (err) {
        console.error('running_reviews insert failed:', err instanceof Error ? err.name : 'unknown')
        return null
    }
}

/** Reads the injected clock; falls back to the real one so the stage never throws (spec §3.3). */
function stageClock(now: () => Date): Date {
    try {
        const d = now()
        if (d instanceof Date && Number.isFinite(d.getTime())) return d
    } catch {
        // fall through to the real clock
    }
    return new Date()
}

export async function runRunningCoach(
    supabase: SupabaseClient,
    userId: string,
    args: RunningCoachArgs,
    deps: RunningCoachDeps = { syncLaps },
): Promise<RunningCoachResult> {
    const startedAt = stageClock(args.now)
    const warnings: string[] = []
    let status: RunningReviewStatus = 'no_plan'
    let error: string | null = null

    try {
        if (args.client) {
            const laps = await deps.syncLaps(supabase, userId, args.client, {
                deadline: startedAt.getTime() + LAP_SYNC_SLICE_MS,
                now: args.now,
            })
            warnings.push(...laps.warnings)
            if (laps.error) warnings.push(`laps: ${laps.error}`)
        } else {
            warnings.push('laps: skipped, the Garmin sync did not complete')
        }
    } catch (err) {
        status = 'failed_retryable'
        error = `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
        console.error('Running Coach stage failed:', error)
    }

    const reviewId = await recordReview(supabase, userId, {
        planner_run_id: args.plannerRunId,
        run_date: args.today,
        status,
        warnings,
        error,
        started_at: startedAt.toISOString(),
        finished_at: stageClock(args.now).toISOString(),
    })
    return { status, reviewId, summary: null, warnings }
}
