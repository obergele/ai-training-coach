import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { syncGarmin } from '@/utils/garmin/sync'
import { runRunningCoach } from '@/utils/running/coach/run'
import { syncPlanToCalendar, type CalendarSyncResult } from '@/utils/planner/calendar-sync'
import { syncWorkoutsToGarmin, type WatchSyncResult } from '@/utils/garmin/workout-sync'
import { readPlannerTimezone } from '@/utils/planner/settings'
import { applyPlanDiff } from './apply'
import { buildBrief } from './brief'
import { anthropicTransport, planWithCoach } from './call'
import { CALENDAR_LINE, PUSH_COPY } from './copy'
import { diffPlan } from './diff'
import { isFreshReadiness } from './freshness'
import { loadPlannerContext, type LoadResult } from './inputs'
import { sendPlannerPush } from './push'
import { stampGymSessions } from './gym-stamp'
import { stampRunSessions } from './running-stamp'
import { validateAgentPlan } from './validate'
import { commitmentSlots } from './window'
import {
    FINAL_STATUSES,
    type AgentPlan,
    type AppliedChanges,
    type Brief,
    type CoachResult,
    type PlannerClock,
    type RunResult,
    type RunTrigger,
    type StoredRunStatus,
} from './types'

/**
 * The Morning Coach (spec §3.4): one function behind the clock's route and
 * the Re-plan button. Runs as the user, under RLS, with whatever client the
 * caller authenticated (spec §2 decision 8).
 *
 * Every path out finalises the planner_runs row that is also the lock,
 * except 'busy', which by construction never got a row. A thrown error is
 * caught at the bottom, recorded as failed_retryable, and alerts.
 *
 * Nothing here logs more than a step and a code; the brief and the plan
 * live on the run row under RLS and nowhere else (spec §10.8).
 */

export const RUN_BUDGET_MS = 280_000
export const APPLY_RESERVE_MS = 20_000
export const STALE_LOCK_MS = 10 * 60_000
export const WINDOW_OPENS = '08:00'
export const WINDOW_CLOSES = '12:30'
export const LAST_CALL = '11:30'

export type PlannerDeps = {
    now: () => Date
    syncGarmin: typeof syncGarmin
    loadContext: (supabase: SupabaseClient, userId: string, clock: PlannerClock) => Promise<LoadResult>
    coach: (brief: Brief, deadline: number) => Promise<CoachResult>
    syncCalendar: typeof syncPlanToCalendar
    syncWatch: typeof syncWorkoutsToGarmin
    sendPush: typeof sendPlannerPush
    runningCoach: typeof runRunningCoach
}

export function defaultPlannerDeps(): PlannerDeps {
    const transport = anthropicTransport()
    return {
        now: () => new Date(),
        syncGarmin,
        loadContext: (supabase, userId, clock) => loadPlannerContext(supabase, userId, clock),
        coach: (brief, deadline) => planWithCoach({ transport, brief, validate: plan => validateAgentPlan(plan, brief), deadline }),
        syncCalendar: syncPlanToCalendar,
        syncWatch: syncWorkoutsToGarmin,
        sendPush: sendPlannerPush,
        runningCoach: runRunningCoach,
    }
}

type FinalStatus = Exclude<StoredRunStatus, 'running'>

type RunUpdate = {
    sync_error?: string | null
    brief?: Brief
    output?: AgentPlan
    violations?: string[] | null
    changes?: AppliedChanges
    message_title?: string | null
    message_body?: string | null
    calendar_synced?: boolean | null
    watch_synced?: boolean | null
    push_sent?: number
    model?: string
    input_tokens?: number
    output_tokens?: number
    error?: string | null
}

/** False when the row could not be written: the run then alerts, since its lock is stuck at 'running'. */
async function finalize(supabase: SupabaseClient, userId: string, runId: string, status: FinalStatus, fields: RunUpdate, finishedAt: Date): Promise<boolean> {
    const { error } = await supabase
        .from('planner_runs')
        .update({ status, finished_at: finishedAt.toISOString(), ...fields })
        .eq('id', runId)
        .eq('user_id', userId)
    if (error) console.error('planner_runs finalize failed:', error.code)
    return !error
}

async function acquireLock(
    supabase: SupabaseClient,
    userId: string,
    clock: PlannerClock,
    trigger: RunTrigger,
    startedAt: Date,
): Promise<{ runId: string } | { result: RunResult }> {
    // A running row older than STALE_LOCK_MS is a function that died (spec §3.4 step 1).
    const staleBefore = new Date(startedAt.getTime() - STALE_LOCK_MS).toISOString()
    const { error: sweepError } = await supabase
        .from('planner_runs')
        .update({ status: 'failed_retryable', error: 'stale lock: the run holding it never finished', finished_at: startedAt.toISOString() })
        .eq('user_id', userId)
        .eq('run_date', clock.today)
        .eq('status', 'running')
        .lt('started_at', staleBefore)
    if (sweepError) console.error('planner_runs stale-lock sweep failed:', sweepError.code)

    const { data, error } = await supabase
        .from('planner_runs')
        .insert({ user_id: userId, run_date: clock.today, trigger, status: 'running', local_time: clock.localTime, started_at: startedAt.toISOString() })
        .select('id')
        .single()
    if (error?.code === '23505') return { result: { status: 'busy' } }
    if (error || !data) {
        console.error('planner_runs insert failed:', error?.code)
        return { result: { status: 'failed_retryable', alert: true, message: `planner_runs insert: ${error?.code ?? 'no row'}` } }
    }
    return { runId: data.id as string }
}

type FinalRun = { id: string; status: StoredRunStatus; calendar_synced: boolean | null; watch_synced: boolean | null }

async function finalRunsToday(supabase: SupabaseClient, userId: string, today: string, currentRunId: string): Promise<{ runs: FinalRun[] } | { error: string }> {
    const { data, error } = await supabase
        .from('planner_runs')
        .select('id, status, calendar_synced, watch_synced')
        .eq('user_id', userId)
        .eq('run_date', today)
        .in('status', [...FINAL_STATUSES])
        .neq('id', currentRunId)
        .order('started_at', { ascending: false })
    if (error) return { error: `planner_runs read: ${error.code}` }
    return { runs: (data ?? []) as FinalRun[] }
}

async function readFreshness(supabase: SupabaseClient, userId: string, clock: PlannerClock): Promise<{ fresh: boolean } | { error: string }> {
    const { data, error } = await supabase
        .from('garmin_daily_metrics')
        .select('sleep_end')
        .eq('user_id', userId)
        .eq('date', clock.today)
        .maybeSingle()
    if (error) return { error: `garmin_daily_metrics read: ${error.code}` }
    return { fresh: isFreshReadiness((data?.sleep_end as string | null | undefined) ?? null, clock) }
}

function withCalendarLine(body: string, calendar: CalendarSyncResult | null): string {
    if (calendar?.status === 'expired') return `${body} ${CALENDAR_LINE.reconnect}`
    if (calendar?.status === 'error') return `${body} ${CALENDAR_LINE.retry}`
    return body
}

/** W9: planner_runs.watch_synced. NULL when there was nothing to send (or no Garmin to send to), false when it failed. */
export function watchFlag(watch: WatchSyncResult): boolean | null {
    return watch.status === 'synced' ? true : watch.status === 'error' ? false : null
}

const ZERO = { created: 0, recreated: 0, removed: 0, skipped: 0 }
/** W9: a rejected watch reconcile is a failed one; it never fails a run whose plan is already applied. */
const watchFailure = (err: unknown): WatchSyncResult => ({ status: 'error', message: `watch: ${err instanceof Error ? err.name : 'unknown'}`, ...ZERO })

export async function runMorningPlanner(
    supabase: SupabaseClient,
    userId: string,
    opts: { trigger: RunTrigger },
    deps: PlannerDeps = defaultPlannerDeps(),
): Promise<RunResult> {
    const startedAt = deps.now()
    const deadline = startedAt.getTime() + RUN_BUDGET_MS - APPLY_RESERVE_MS
    // §10.4: the watch reconcile may use the whole run budget; push and finalise fit in what maxDuration leaves.
    const watchDeadline = startedAt.getTime() + RUN_BUDGET_MS
    // A failed read must not become 'UTC': the wrong timezone plans the wrong
    // day. No lock yet, so no row: there is no clock to date one with.
    const settings = await readPlannerTimezone(supabase, userId)
    if (!settings.ok) {
        console.error('planner timezone read failed:', settings.error)
        return { status: 'failed_retryable', alert: true, message: settings.error }
    }
    const { timezone } = settings
    const clock: PlannerClock = {
        today: formatInTimeZone(startedAt, timezone, 'yyyy-MM-dd'),
        localTime: formatInTimeZone(startedAt, timezone, 'HH:mm'),
        timezone,
    }
    const scheduled = opts.trigger === 'schedule'

    const lock = await acquireLock(supabase, userId, clock, opts.trigger, startedAt)
    if ('result' in lock) return lock.result
    const { runId } = lock

    const finish = async (status: FinalStatus, fields: RunUpdate = {}, extra: Pick<RunResult, 'message' | 'alert'> = {}): Promise<RunResult> => {
        const saved = await finalize(supabase, userId, runId, status, fields, deps.now())
        return { status, runId, ...extra, ...(saved ? {} : { alert: true }) }
    }
    // Deviation D5: the person who tapped Re-plan is looking at the answer.
    const push = async (message: { title: string; body: string }): Promise<{ delivered: number; error: string | null }> => {
        if (!scheduled) return { delivered: 0, error: null }
        const sent = await deps.sendPush(supabase, userId, message)
        return { delivered: sent.delivered, error: sent.error ?? null }
    }

    try {
        // 2. Window (scheduled only).
        if (scheduled && (clock.localTime < WINDOW_OPENS || clock.localTime > WINDOW_CLOSES)) {
            return await finish('outside_window')
        }

        // 3. Final for the day (scheduled only; deviation D4).
        if (scheduled) {
            const final = await finalRunsToday(supabase, userId, clock.today, runId)
            if ('error' in final) return await finish('failed_retryable', { error: final.error })
            if (final.runs.length > 0) {
                const latestDone = final.runs.find(run => run.status === 'done')
                // Deviation D4, widened by running plan spec §10.4 (W9): a done run that left the calendar or the
                // watch behind has that reconcile retried, and nothing else.
                if (latestDone && (latestDone.calendar_synced === false || latestDone.watch_synced === false)) {
                    const fields: RunUpdate = {}
                    const fixed: { calendar_synced?: boolean; watch_synced?: boolean | null } = {}
                    const errors: string[] = []
                    if (latestDone.calendar_synced === false) {
                        const calendar = await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
                        if (calendar.status === 'synced') fixed.calendar_synced = fields.calendar_synced = true
                        else if (calendar.status === 'error') {
                            fields.calendar_synced = false
                            errors.push(calendar.message)
                        }
                        // not_connected / expired: nothing a retry can fix this morning.
                    }
                    if (latestDone.watch_synced === false) {
                        const watch = await deps.syncWatch(supabase, userId, { today: clock.today, client: null, deadline: watchDeadline, check: true }).catch(watchFailure)
                        if (watch.status === 'error') {
                            fields.watch_synced = false
                            errors.push(watch.message)
                        } else if (watch.status !== 'disconnected') {
                            // synced, or off (sending was switched off and nothing is left on Garmin).
                            fixed.watch_synced = fields.watch_synced = watchFlag(watch)
                        }
                        // disconnected: nothing a retry can fix this morning.
                    }
                    if (Object.keys(fixed).length > 0) {
                        const { error } = await supabase.from('planner_runs').update(fixed).eq('id', latestDone.id).eq('user_id', userId)
                        if (error) console.error('planner_runs sync flags failed:', error.code)
                    }
                    if (Object.keys(fields).length > 0) {
                        return await finish('calendar_retry', { ...fields, error: errors.length > 0 ? errors.join('; ') : null })
                    }
                }
                return await finish('already_planned')
            }
        }

        // 4. Garmin.
        const sync = await deps.syncGarmin(supabase, userId, { today: clock.today, now: startedAt })
        if (sync.status === 'disconnected') {
            const sent = await push(PUSH_COPY.garminDisconnected)
            return await finish('garmin_disconnected', {
                error: [`garmin ${sync.reason}`, sent.error].filter(Boolean).join('; '),
                message_title: PUSH_COPY.garminDisconnected.title,
                message_body: PUSH_COPY.garminDisconnected.body,
                push_sent: sent.delivered,
            })
        }
        const syncError = sync.status === 'error' ? sync.message : sync.warnings.length > 0 ? sync.warnings.join('; ') : null

        // 5. Freshness.
        const fresh = await readFreshness(supabase, userId, clock)
        if ('error' in fresh) return await finish('failed_retryable', { sync_error: syncError, error: fresh.error })
        if (!fresh.fresh) {
            if (scheduled && clock.localTime >= LAST_CALL) {
                const sent = await push(PUSH_COPY.noData)
                return await finish('no_data', {
                    sync_error: syncError,
                    message_title: PUSH_COPY.noData.title,
                    message_body: PUSH_COPY.noData.body,
                    push_sent: sent.delivered,
                    error: sent.error,
                })
            }
            return await finish('waiting_sync', { sync_error: syncError })
        }

        // 5b. The Running Coach stage (running plan spec §3). It syncs laps, reconciles the plan
        // and reviews runs. It never fails this run: the stage catches its own
        // errors, and a rejection is logged by name and ignored here (spec §3.3). Its summary
        // reaches the brief through running_reviews, which the loader reads (plan decision C12).
        await deps
            .runningCoach(supabase, userId, {
                client: sync.status === 'synced' ? sync.client : null,
                plannerRunId: runId,
                today: clock.today,
                timezone,
                now: deps.now,
                deadline,
            })
            .catch((err: unknown) => {
                console.error('Running Coach stage rejected:', err instanceof Error ? err.name : 'unknown')
                return null
            })

        // 6. Plan.
        const loaded = await deps.loadContext(supabase, userId, clock)
        if (!loaded.ok) return await finish('failed_retryable', { sync_error: syncError, error: loaded.error })
        const { inputs, google, warnings, earlierRunRows } = loaded.context
        const brief = buildBrief(inputs)

        const coach = await deps.coach(brief, deadline)
        const usage = { model: coach.model, input_tokens: coach.inputTokens, output_tokens: coach.outputTokens }
        if (coach.kind === 'transient' || coach.kind === 'error') {
            return await finish('failed_retryable', { sync_error: syncError, brief, error: coach.error, ...usage }, coach.kind === 'error' ? { alert: true } : {})
        }
        if (coach.kind === 'invalid') {
            const sent = await push(PUSH_COPY.planningFailed)
            return await finish('failed_final', {
                sync_error: syncError,
                brief,
                violations: coach.violations,
                message_title: PUSH_COPY.planningFailed.title,
                message_body: PUSH_COPY.planningFailed.body,
                push_sent: sent.delivered,
                error: sent.error,
                ...usage,
            }, { alert: true })
        }

        // 7. Apply.
        const violations = coach.firstViolations.length > 0 ? coach.firstViolations : null
        // Code holds the pen on runs: their title, notes and length come from the workout, after
        // validation (running plan spec §8, plan decision C10). Gym sessions are titled after their
        // activity type and carry no exercises. `output` keeps the coach's words.
        const proposal = stampGymSessions(
            stampRunSessions(coach.plan.plan, inputs.running?.workouts ?? [], inputs.running?.lthr ?? null),
            inputs.activityTypes,
        )
        const diff = diffPlan({
            saved: inputs.planRows,
            earlier: earlierRunRows,
            proposal,
            commitments: commitmentSlots(inputs.profile.commitments, clock.today),
            clock,
        })
        const applied = await applyPlanDiff(supabase, userId, diff)
        if (!applied.ok) {
            return await finish('failed_retryable', { sync_error: syncError, brief, output: coach.plan, violations, error: applied.error, ...usage }, { alert: true })
        }

        // 8. Calendar, watch, push, done. The watch also checks Garmin's calendar (running plan Wave 8 S6). Google and Garmin write failures never fail the run (spec §8, running plan §10.5).
        const calendar = google === 'not_connected' ? null : await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
        const watch = await deps
            .syncWatch(supabase, userId, { today: clock.today, client: sync.status === 'synced' ? sync.client : null, deadline: watchDeadline, check: true })
            .catch(watchFailure)
        const body = withCalendarLine(coach.plan.push.body, calendar)
        const sent = await push({ title: coach.plan.push.title, body })
        // On a done run, `error` carries the non-fatal notes: a calendar
        // failure and any loader warning (e.g. an unparseable profile, spec §5.2).
        const notes = [calendar?.status === 'error' ? calendar.message : null,
            watch.status === 'error' ? watch.message : null, sent.error, ...warnings].filter((note): note is string => note !== null)

        return await finish('done', {
            sync_error: syncError,
            brief,
            output: coach.plan,
            violations,
            changes: applied.changes,
            message_title: coach.plan.push.title,
            message_body: body,
            calendar_synced: calendar === null ? null : calendar.status === 'synced',
            watch_synced: watchFlag(watch),
            push_sent: sent.delivered,
            error: notes.length > 0 ? notes.join('; ') : null,
            ...usage,
        }, { message: coach.plan.today.headline })
    } catch (err) {
        const message = `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
        console.error('Morning planner run failed:', message)
        await finalize(supabase, userId, runId, 'failed_retryable', { error: message }, deps.now())
        return { status: 'failed_retryable', runId, alert: true }
    }
}
