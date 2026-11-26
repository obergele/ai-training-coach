import type { SupabaseClient } from '@supabase/supabase-js'
import { isTreadmillSport } from '@/utils/garmin/sports'
import type { CallResult } from '@/utils/planner/agent/call'
import type { ValidationResult } from '@/utils/planner/agent/types'
import { MAX_REVIEW_RUNS } from '@/utils/running/plan/constants'
import { isSoftenedSession } from '@/utils/running/plan/render'
import type { RunningPlanRow, WorkoutActual } from '@/utils/running/plan/types'
import { buildZones, effectiveHr } from '@/utils/running/plan/zones'
import { applyReviewOps, stampReviewed, writeRunSignals } from './apply-ops'
import type { ReviewRun } from './apply-reconcile'
import { buildReviewBrief, type ReviewBrief, type ReviewedRun } from './brief'
import { reviewTransport, reviewWithCoach } from './call'
import { historySessions, referenceFor } from './history'
import { planReviewOps, validateReviewOps, type AppliedOp, type ReviewContext } from './ops'
import type { ReviewOutput } from './ops-schema'
import { loadReviewData, loadUnreviewedMissedIds, type ReviewSession } from './review-load'
import { runSignals, type RunSignals } from './signals'

/**
 * The review (running plan spec §7.1, §7.3–§7.7, §11; Wave 3). It runs after
 * the reconcile's code steps. With something to review it does five things:
 * - computes each run's signals and writes them onto the workout (R10);
 * - builds the brief;
 * - makes one Claude call in its slice, when the slice and the Morning
 *   Coach's reserve fit (R17);
 * - applies the checked operations (R15, R16);
 * - stamps what it covered according to its status (R19).
 * A thrown read or write propagates; the stage records failed_retryable.
 */

/** §3.2: the review's slice, and what it must leave the Morning Coach (one full attempt plus one minimum retry). */
export const REVIEW_SLICE_MS = 60_000
export const COACH_RESERVE_MS = 140_000
/** Wave 4 W16: the part of the review's slice kept for the writes after the call (the operations and the stamps). */
export const REVIEW_WRITE_RESERVE_MS = 10_000
/** §7.7. */
export const REVIEW_FAILED_SUMMARY = "The review couldn't adjust the plan; it stands as it was."
/** M7: appended to the assessment when the R16 guard dropped the operations, so the card never claims changes that were not made. */
export const PLAN_CHANGED_SUMMARY = 'The plan changed while the review ran, so its changes were not applied.'

export type ReviewStatus = 'nothing_to_review' | 'skipped_budget' | 'done' | 'failed_retryable' | 'failed_final'

export type ReviewOutcome = {
    status: ReviewStatus
    summary: string | null
    applied: AppliedOp[]
    signals: { garmin_activity_id: number; signals: RunSignals }[] | null
    brief: ReviewBrief | null
    output: ReviewOutput | null
    violations: string[] | null
    model: string | null
    input_tokens: number | null
    output_tokens: number | null
    error: string | null
    warnings: string[]
}

export type ReviewArgs = {
    /** The plan as the reconcile left it. */
    plan: RunningPlanRow
    runs: readonly ReviewRun[]
    today: string
    timezone: string
    /** The Morning Coach's run deadline (ms). */
    deadline: number
    now: () => Date
}

export type ReviewDeps = {
    loadMissed: typeof loadUnreviewedMissedIds
    load: typeof loadReviewData
    call: (brief: ReviewBrief, validate: (output: ReviewOutput) => ValidationResult, deadline: number) => Promise<CallResult<ReviewOutput>>
    writeSignals: typeof writeRunSignals
    apply: typeof applyReviewOps
    stamp: typeof stampReviewed
}

export function defaultReviewDeps(): ReviewDeps {
    const transport = reviewTransport()
    return {
        loadMissed: loadUnreviewedMissedIds,
        load: loadReviewData,
        call: (brief, validate, deadline) => reviewWithCoach({ transport, brief, validate, deadline }),
        writeSignals: writeRunSignals,
        apply: applyReviewOps,
        stamp: stampReviewed,
    }
}

const NOTHING: Omit<ReviewOutcome, 'status'> = {
    summary: null, applied: [], signals: null, brief: null, output: null, violations: null,
    model: null, input_tokens: null, output_tokens: null, error: null, warnings: [],
}

/** R11: the session a run was placed in: the one on its day, else the latest. */
function sessionFor(sessions: readonly ReviewSession[], workoutId: string, date: string): ReviewSession | null {
    const linked = sessions.filter(s => s.running_workout_id === workoutId)
    return linked.find(s => s.planned_date === date) ?? [...linked].sort((a, b) => (a.planned_date < b.planned_date ? 1 : -1))[0] ?? null
}

/** R10: a run's facts on its workout's actual. */
export function withSignals(actual: WorkoutActual | null, signals: RunSignals): WorkoutActual {
    const base: WorkoutActual = actual ?? { distance_km: null, moving_seconds: null, pace_s_per_km: null, avg_hr: null, flags: [] }
    return { ...base, flags: [...signals.flags], pace_at_hr: signals.pace_at_hr, work_source: signals.work_source, softened: signals.softened }
}

export async function runReview(
    supabase: SupabaseClient,
    userId: string,
    args: ReviewArgs,
    deps: ReviewDeps = defaultReviewDeps(),
): Promise<ReviewOutcome> {
    const missedIds = await deps.loadMissed(supabase, userId, args.plan.id)
    if (args.runs.length === 0 && missedIds.length === 0) return { ...NOTHING, status: 'nothing_to_review' }

    const data = await deps.load(supabase, userId, {
        plan: args.plan, today: args.today, timezone: args.timezone, exclude: args.runs.map(r => r.garmin_activity_id),
    })
    const hr = effectiveHr(args.plan.hr, data.restingMedian)
    const zones = buildZones(args.plan.fitness.vdot, hr, data.lastTime)
    const references = historySessions(data.history)
    const byId = new Map(data.workouts.map(w => [w.id, w]))

    const reviewed: ReviewedRun[] = args.runs.map(run => {
        const workout = run.workout_id ? byId.get(run.workout_id) ?? null : null
        const session = workout ? sessionFor(data.sessions, workout.id, run.date) : null
        const softened = session !== null && isSoftenedSession(session)
        const kind = workout?.kind
        // §7.3: an uncorrected treadmill run is judged by HR, so Garmin's slow pace is not set against belt-pace sessions.
        const reference = !softened && (kind === 'tempo' || kind === 'intervals') && !(isTreadmillSport(run.sport) && run.corrected !== true)
            ? referenceFor(references, kind, isTreadmillSport(run.sport) ? 'treadmill' : 'outdoor', run.date)
            : null
        const signals = runSignals({
            laps: run.laps, sport: run.sport, distance_km: run.distance_km, workout,
            softened: softened ? { duration_minutes: session!.duration_minutes ?? workout!.est_minutes } : null,
            hr: zones.hr, paces: zones.paces, reference, corrected: run.corrected === true,
        })
        return { garmin_activity_id: run.garmin_activity_id, date: run.date, sport: run.sport, workout, softened, laps: run.laps, signals }
    })

    // R10: the facts go onto the workouts first, whatever the call does; the evidence (R12) reads them.
    const updates = reviewed
        .filter((r): r is ReviewedRun & { workout: NonNullable<ReviewedRun['workout']> } => r.workout !== null)
        .map(r => ({ workout_id: r.workout.id, actual: withSignals(r.workout.actual, r.signals) }))
    await deps.writeSignals(supabase, userId, updates, args.now().toISOString())
    const actualOf = new Map(updates.map(u => [u.workout_id, u.actual]))
    const workouts = data.workouts.map(w => (actualOf.has(w.id) ? { ...w, actual: actualOf.get(w.id)! } : w))

    const ctx: ReviewContext = {
        today: args.today, plan: args.plan, hr, volume: data.volume, lastTime: data.lastTime, workouts,
        sessions: data.sessions.map(s => ({ planned_date: s.planned_date, running_workout_id: s.running_workout_id })),
    }
    const missed = new Set(missedIds)
    const newest = [...reviewed]
        .sort((a, b) => (a.date === b.date ? b.garmin_activity_id - a.garmin_activity_id : a.date < b.date ? 1 : -1))
        .slice(0, MAX_REVIEW_RUNS)
    const brief = buildReviewBrief({ ctx, timezone: args.timezone, runs: newest, missed: workouts.filter(w => missed.has(w.id)), readiness: data.readiness })
    const base = { ...NOTHING, signals: reviewed.map(r => ({ garmin_activity_id: r.garmin_activity_id, signals: r.signals })), brief }

    const started = args.now().getTime()
    if (args.deadline - started < REVIEW_SLICE_MS + COACH_RESERVE_MS) return { ...base, status: 'skipped_budget' }

    // W16: the call ends early enough for the writes after it to fit inside the slice, so the Morning Coach's reserve holds.
    const result = await deps.call(brief, output => validateReviewOps(output, ctx), started + REVIEW_SLICE_MS - REVIEW_WRITE_RESERVE_MS)
    const usage = { model: result.model, input_tokens: result.inputTokens, output_tokens: result.outputTokens }
    const covered = { activities: args.runs.map(r => r.garmin_activity_id), missed: missedIds }
    if (result.kind === 'transient' || result.kind === 'error') return { ...base, ...usage, status: 'failed_retryable', error: result.error }
    if (result.kind === 'invalid') {
        await deps.stamp(supabase, userId, covered, args.now().toISOString())
        return { ...base, ...usage, status: 'failed_final', summary: REVIEW_FAILED_SUMMARY, violations: result.violations }
    }

    const done = await deps.apply(supabase, userId, ctx, planReviewOps(result.value, ctx), args.now().toISOString())
    await deps.stamp(supabase, userId, covered, args.now().toISOString())
    return {
        ...base,
        ...usage,
        status: 'done',
        summary: done.warning ? `${result.value.assessment} ${PLAN_CHANGED_SUMMARY}` : result.value.assessment,
        output: result.value,
        applied: done.applied,
        violations: result.firstViolations.length > 0 ? result.firstViolations : null,
        warnings: done.warning ? [done.warning] : [],
    }
}
