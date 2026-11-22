import { formatInTimeZone } from 'date-fns-tz'
import { agentPlanSchema, type StoredRunStatus } from './types'

/**
 * Today's planner_runs rows → what the Coach card says (spec §9.2). The words
 * come from the latest done run; the status line from the latest run that is
 * not bookkeeping. A run whose output does not parse contributes no words,
 * never a crash.
 */

export type CardRun = {
    id: string
    status: StoredRunStatus
    output: unknown
    started_at: string
    finished_at: string | null
    calendar_synced: boolean | null
    watch_synced?: boolean | null
}

export type CoachSummary = {
    headline: string | null
    guidance: string | null
    changes: string | null
    rationale: string | null
    statusLine: string
    tone: 'ok' | 'waiting' | 'problem'
}

const BOOKKEEPING: readonly StoredRunStatus[] = ['outside_window', 'already_planned', 'calendar_retry']
/** A failure after this morning's plan was made leaves that plan in force. */
const REPLAN_FAILED = "The latest re-plan failed — this morning's plan stands"

const newestFirstOf = (runs: CardRun[]) =>
    [...runs].sort((a, b) => (a.started_at < b.started_at ? 1 : a.started_at > b.started_at ? -1 : 0))

/** Remount key for WeeklyPlanner: changes only when the coach produces a new plan, never on a manual save. */
export function coachPlanKey(runs: CardRun[]): string {
    return newestFirstOf(runs).find(run => run.status === 'done')?.id ?? 'none'
}

export function summarizeToday(runs: CardRun[], timezone: string): CoachSummary | null {
    const newestFirst = newestFirstOf(runs)
    const statusRun = newestFirst.find(run => !BOOKKEEPING.includes(run.status))
    if (!statusRun) return null

    const latestDone = newestFirst.find(run => run.status === 'done')
    const parsed = latestDone ? agentPlanSchema.safeParse(latestDone.output) : null
    const plan = parsed?.success ? parsed.data : null
    const at = (iso: string | null) => (iso ? formatInTimeZone(new Date(iso), timezone, 'HH:mm') : '')

    let statusLine: string
    let tone: CoachSummary['tone']
    switch (statusRun.status) {
        case 'done': {
            // W9: each reconcile that did not follow says so.
            const behind = [statusRun.calendar_synced === false ? 'calendar' : null, statusRun.watch_synced === false ? 'watch' : null]
                .filter((what): what is string => what !== null)
            statusLine = `Planned ${at(statusRun.finished_at)} from this morning's data${behind.map(what => ` · ${what} not updated`).join('')}`
            tone = behind.length > 0 ? 'problem' : 'ok'
            break
        }
        case 'running':
            statusLine = 'Planning now…'
            tone = 'waiting'
            break
        case 'waiting_sync':
            statusLine = 'Waiting for Garmin sync'
            tone = 'waiting'
            break
        case 'no_data':
            statusLine = latestDone ? REPLAN_FAILED : "No Garmin data today — yesterday's plan stands"
            tone = 'problem'
            break
        case 'failed_final':
            statusLine = latestDone ? REPLAN_FAILED : "Planning failed — yesterday's plan stands"
            tone = 'problem'
            break
        case 'failed_retryable':
            statusLine = latestDone ? REPLAN_FAILED : 'Planning failed — will retry'
            tone = 'problem'
            break
        case 'garmin_disconnected':
            statusLine = 'Garmin connection expired'
            tone = 'problem'
            break
        default:
            statusLine = ''
            tone = 'ok'
    }

    return {
        headline: plan?.today.headline ?? null,
        guidance: plan?.today.guidance ?? null,
        changes: plan?.changes ?? null,
        rationale: plan?.rationale ?? null,
        statusLine,
        tone,
    }
}
