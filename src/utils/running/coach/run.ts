import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { fetchHrInputs } from '@/utils/garmin/hr'
import { syncLaps } from '@/utils/garmin/laps'
import { applyPendingBeltEntries } from '@/utils/running/belt/morning'
import { saveIfRefreshed } from '@/utils/garmin/token-persist'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { mergeGarminHr } from '@/utils/running/plan/hr-inputs'
import type { GarminHrValues } from '@/utils/garmin/mapping'
import type { HrInputs, RunningPlanRow } from '@/utils/running/plan/types'
import { applyReconcile } from './apply-reconcile'
import type { ReviewBrief } from './brief'
import type { AppliedOp } from './ops'
import type { ReviewOutput } from './ops-schema'
import type { AppliedStep } from './reconcile'
import { COACH_RESERVE_MS, runReview, type ReviewOutcome } from './review'

/**
 * The Running Coach stage of the morning job (running plan spec §3, §7, §11).
 *
 * It syncs laps, reads the plan, fetches Garmin's HR inputs into it, applies the owner's treadmill belt speeds (treadmill belt speeds §6.5), applies
 * the reconcile's code steps (§7.2) and runs the review (§7.3–§7.7). Its row
 * records the review's status, or `no_plan`. Its slices end COACH_RESERVE_MS
 * before the Morning Coach's deadline (§3.2, Wave 3 R17).
 *
 * Tokens: the stage owns their persistence. It makes more than one Garmin
 * call (laps, then HR), and a refresh during any of them can rotate the
 * refresh token, so one save in a `finally` covers every call it makes.
 *
 * It never throws (spec §3.3). Every failure is a warning or a status on its
 * row, and the Morning Coach runs after it regardless. Nothing logged carries
 * laps, HR or a payload: a step name and a code only.
 */

export const LAP_SYNC_SLICE_MS = 20_000
/** The HR fetch's slice, after the lap sync's (plan decision D4). */
export const HR_FETCH_SLICE_MS = 5_000
/** Treadmill belt speeds §6.5: the belt step's slice, after the HR fetch's. */
export const BELT_SLICE_MS = 5_000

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
    /** The planner's IANA timezone: runs are matched by their local date. */
    timezone: string
    now: () => Date
    /** The Morning Coach's run deadline (ms): the stage's slices end COACH_RESERVE_MS before it (R17). */
    deadline: number
}

export type RunningCoachResult = {
    status: RunningReviewStatus
    reviewId: string | null
    /** The review's summary (§7.7), or null. */
    summary: string | null
    warnings: string[]
}

export type RunningCoachDeps = {
    syncLaps: typeof syncLaps
    fetchHrInputs: typeof fetchHrInputs
    applyBelt: typeof applyPendingBeltEntries
    applyReconcile: typeof applyReconcile
    review: typeof runReview
}

const DEFAULT_DEPS: RunningCoachDeps = { syncLaps, fetchHrInputs, applyBelt: applyPendingBeltEntries, applyReconcile, review: (supabase, userId, args) => runReview(supabase, userId, args) }

type ReviewRecord = {
    planner_run_id: string
    run_date: string
    status: RunningReviewStatus
    activities: number[]
    applied: (AppliedStep | AppliedOp)[]
    warnings: string[]
    error: string | null
    started_at: string
    finished_at: string
    summary: string | null
    signals: ReviewOutcome['signals']
    brief: ReviewBrief | null
    output: ReviewOutput | null
    violations: string[] | null
    model: string | null
    input_tokens: number | null
    output_tokens: number | null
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

/** A thrown database step carries "<table> <step>: <code>"; anything else is reported by name only. */
function stageError(err: unknown): string {
    if (err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z]+$/.test(err.message)) return err.message
    return `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
}

async function readPlan(supabase: SupabaseClient, userId: string): Promise<RunningPlanRow | null> {
    const { data, error } = await supabase.from('running_plans').select('*').eq('user_id', userId).maybeSingle()
    if (error) throw new Error(`running_plans read: ${error.code}`)
    return (data as RunningPlanRow | null) ?? null
}

export async function runRunningCoach(
    supabase: SupabaseClient,
    userId: string,
    args: RunningCoachArgs,
    deps: RunningCoachDeps = DEFAULT_DEPS,
): Promise<RunningCoachResult> {
    const startedAt = stageClock(args.now)
    const now = () => stageClock(args.now)
    // R17: no slice of the stage runs into the Morning Coach's reserve.
    const slice = (ms: number) => Math.min(startedAt.getTime() + ms, args.deadline - COACH_RESERVE_MS)
    const warnings: string[] = []
    let status: RunningReviewStatus = 'no_plan'
    let error: string | null = null
    let activities: number[] = []
    let review: ReviewOutcome | null = null
    // R20: the reconcile's decided steps, recorded even when it throws.
    const progress: { applied: AppliedStep[] } = { applied: [] }

    try {
        try {
            // a. Laps. The stage saves the tokens itself, below.
            if (args.client) {
                const laps = await deps.syncLaps(supabase, userId, args.client, { deadline: slice(LAP_SYNC_SLICE_MS), now, persistTokens: false })
                warnings.push(...laps.warnings)
                if (laps.error) warnings.push(`laps: ${laps.error}`)
            } else {
                warnings.push('laps: skipped, the Garmin sync did not complete')
            }

            // b. The plan. Without one only the laps sync (§7.1).
            let plan = await readPlan(supabase, userId)
            if (plan) {
                // HR inputs (§4.4): a manual value is never overwritten; a failure is a warning.
                // A change is applied in memory here and stored after the reconcile.
                let hrChanged = false
                let fetchedHr: GarminHrValues | null = null
                if (args.client) {
                    const hr = await deps.fetchHrInputs(args.client, { deadline: slice(LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS), now })
                    warnings.push(...hr.warnings)
                    const merged = mergeGarminHr(plan.hr, hr.values)
                    if (merged.changed) {
                        plan = { ...plan, hr: merged.hr }
                        hrChanged = true
                        fetchedHr = hr.values
                    }
                }

                // b2. Belt speeds (treadmill belt speeds §6.5): before the reconcile, so it reads corrected laps.
                // A failure is a warning; the reconcile runs on Garmin's numbers and the entry is retried tomorrow.
                try {
                    const belt = await deps.applyBelt(supabase, userId, {
                        today: args.today, timezone: args.timezone, now,
                        deadline: slice(LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS + BELT_SLICE_MS),
                    })
                    warnings.push(...belt.warnings)
                } catch (err) {
                    warnings.push(`belt: ${stageError(err)}`)
                }

                // c. The code steps (§7.2).
                const outcome = await deps.applyReconcile(supabase, userId, {
                    plan, today: args.today, timezone: args.timezone, hrChanged, now, progress,
                })
                progress.applied = outcome.applied
                activities = outcome.activities

                // d. The HR is stored only after the reconcile, so a throw before it re-detects the change next
                // morning. It is merged onto a fresh read: the Running tab's fitness save also writes
                // running_plans.hr, and a manual value saved meanwhile must survive (Wave 2b B9).
                if (fetchedHr) {
                    const current = await supabase.from('running_plans').select('hr').eq('user_id', userId).eq('id', plan.id).maybeSingle()
                    if (current.error) {
                        warnings.push(`hr: running_plans read: ${current.error.code}`)
                    } else if (current.data) {
                        const merged = mergeGarminHr((current.data.hr ?? {}) as HrInputs, fetchedHr)
                        if (merged.changed) {
                            const { error: hrError } = await supabase
                                .from('running_plans')
                                .update({ hr: merged.hr, updated_at: now().toISOString() })
                                .eq('user_id', userId)
                                .eq('id', plan.id)
                            if (hrError) warnings.push(`hr: running_plans update: ${hrError.code}`)
                        }
                    }
                }

                // e. The review (§7.1, §7.3–§7.7). It stamps what it covered by its own status (§11, R19).
                review = await deps.review(supabase, userId, {
                    plan: outcome.plan, runs: outcome.runs, today: args.today, timezone: args.timezone, deadline: args.deadline, now,
                })
                status = review.status
                warnings.push(...review.warnings)
            }
        } finally {
            if (args.client) {
                try {
                    await saveIfRefreshed(new SupabaseTokenStore(supabase, userId), args.client)
                } catch (err) {
                    const message = err instanceof Error && err.message.startsWith('garmin_credentials') ? err.message : 'save failed'
                    warnings.push(`tokens: ${message}`)
                }
            }
        }
    } catch (err) {
        status = 'failed_retryable'
        error = stageError(err)
        console.error('Running Coach stage failed:', error)
    }

    const reviewId = await recordReview(supabase, userId, {
        planner_run_id: args.plannerRunId,
        run_date: args.today,
        status,
        activities,
        applied: [...progress.applied, ...(review?.applied ?? [])],
        warnings,
        error: error ?? review?.error ?? null,
        started_at: startedAt.toISOString(),
        finished_at: now().toISOString(),
        summary: review?.summary ?? null,
        signals: review?.signals ?? null,
        brief: review?.brief ?? null,
        output: review?.output ?? null,
        violations: review?.violations ?? null,
        model: review?.model ?? null,
        input_tokens: review?.input_tokens ?? null,
        output_tokens: review?.output_tokens ?? null,
    })
    return { status, reviewId, summary: review?.summary ?? null, warnings }
}
