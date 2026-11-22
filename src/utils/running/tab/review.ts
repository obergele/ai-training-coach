import { format, parseISO } from 'date-fns'
import { formatInTimeZone } from 'date-fns-tz'
import type { AppliedOp } from '@/utils/running/coach/ops'
import type { AppliedStep } from '@/utils/running/coach/reconcile'
import { addDays } from '@/utils/running/plan/season'
import { dayLabel, formatKm } from './format'

/**
 * The review card's words (running plan spec §9.2 item 3; Wave 3 R21, R22).
 * Pure. The card shows the latest review that ran (done or failed_final):
 * when it ran, its summary, and what changed in plain words. A status line
 * appears when a later run was skipped or failed.
 */

export type ReviewRow = { status: string; summary: string | null; applied: (AppliedStep | AppliedOp)[]; started_at: string }
export type ReviewView = { when: string | null; summary: string | null; changes: string[]; status: string | null } | null
type WorkoutRef = { id: string; title: string; week_start: string }

/** W17: the status line names the day the review ran: "Today's", "Yesterday's" or the weekday's. */
export const REVIEW_STATUS_LINE = {
    skipped_budget: (day: string) => `${day} review ran out of time. It runs again when the coach next plans, or when you tap Review my run.`,
    failed_retryable: (day: string) => `${day} review couldn't finish. It runs again when the coach next plans, or when you tap Review my run.`,
} as const

export function reviewDay(startedAt: string, today: string, timezone: string): string {
    const date = formatInTimeZone(startedAt, timezone, 'yyyy-MM-dd')
    if (date === today) return "Today's"
    if (date === addDays(today, -1)) return "Yesterday's"
    return `${formatInTimeZone(startedAt, timezone, 'EEEE')}'s`
}

const REANCHOR_SKIPPED: Record<Extract<AppliedStep, { step: 'reanchor_skipped' }>['reason'], string | null> = {
    'no 5 km of laps': "Your time trial didn't change your fitness: its laps hold no 5 km stretch",
    'implausibly slow': "Your time trial didn't change your fitness: it was far slower than your current fitness",
    'no result': "Your result didn't change your fitness: it couldn't be read",
    'newer anchor': "Your result didn't change your fitness: a newer one already sets it",
    'already anchored': null,
}

const weekOf = (week: string) => `week of ${format(parseISO(week), 'd MMM')}`
const vdot = (v: number) => String(Math.round(v * 10) / 10)
const points = (delta: number) => `${vdot(delta)} VDOT point${delta === 1 ? '' : 's'}`

function opWords(op: AppliedOp): string {
    switch (op.op) {
        case 'ease_workout': {
            const run = op.scheduled ? `${format(parseISO(op.scheduled), 'EEEE')}'s ${op.from_title}` : `${op.from_title} (${weekOf(op.week_start)})`
            return op.to === 'easy' ? `Eased ${run} to an easy run` : `Shortened ${run} to ${formatKm(op.distance_km ?? 0)}`
        }
        case 'hold_progression':
            return `Held your volume and long run for ${op.weeks === 1 ? 'a week' : `${op.weeks} weeks`}`
        case 'cutback_next_week':
            return `Made the ${weekOf(op.week)} a cutback week`
        case 'adjust_fitness': {
            const delta = Math.round((op.vdot_to - op.vdot_from) * 10) / 10
            return delta < 0 ? `Paces slowed by ${points(-delta)}` : `Paces sped up by ${points(delta)}`
        }
    }
}

/** R22: one applied step in plain words; null for the steps the card leaves out. */
export function stepWords(step: AppliedStep | AppliedOp, workoutOf: (id: string) => WorkoutRef | null): string | null {
    switch (step.step) {
        case 'op':
            return opWords(step)
        case 'reanchor':
            return `New fitness from your ${step.source === 'race' ? 'race' : 'time trial'}: VDOT ${vdot(step.vdot_from)} → ${vdot(step.vdot_to)}`
        case 'reanchor_skipped':
            return REANCHOR_SKIPPED[step.reason]
        case 'detraining':
            return `Paces eased after ${step.gap_days} days without running: VDOT ${vdot(step.vdot_from)} → ${vdot(step.vdot_to)}`
        case 'missed': {
            const workout = workoutOf(step.workout_id)
            return workout ? `Missed: ${workout.title} (${weekOf(workout.week_start)})` : 'Missed a run'
        }
        case 'held':
            return 'Waiting for the day after the race to record your race-day runs'
        case 'maintenance':
            return `${step.reason === 'race_completed' ? 'Race recorded.' : "Your race wasn't recorded."} Your maintenance plan starts ${dayLabel(step.start_week)}`
        default:
            return null
    }
}

/** `rows` newest first: the stage's rows that reviewed, failed or were skipped (the loader leaves out no_plan and nothing_to_review). */
export function reviewView(rows: readonly ReviewRow[], workouts: readonly WorkoutRef[], timezone: string, today: string): ReviewView {
    const latest = rows.find(r => r.status === 'done' || r.status === 'failed_final') ?? null
    const newest = rows[0]
    const pending = newest && (newest.status === 'skipped_budget' || newest.status === 'failed_retryable') && (!latest || newest.started_at > latest.started_at)
        ? newest
        : null
    if (!latest && !pending) return null
    const byId = new Map(workouts.map(w => [w.id, w]))
    const changes = latest ? [...new Set(latest.applied.map(s => stepWords(s, id => byId.get(id) ?? null)).filter((w): w is string => w !== null))] : []
    return {
        when: latest ? formatInTimeZone(latest.started_at, timezone, 'EEE d MMM, HH:mm') : null,
        summary: latest?.summary ?? null,
        changes,
        status: pending ? REVIEW_STATUS_LINE[pending.status as 'skipped_budget' | 'failed_retryable'](reviewDay(pending.started_at, today, timezone)) : null,
    }
}
