import { DEFAULT_SESSION_DURATION_MINUTES } from '@/utils/planner/schedule'
import { gymViolations } from './gym-rules'
import { runViolations } from './running-rules'
import { commitmentSlots, fromMinutes, overlaps, toMinutes, windowDates } from './window'
import {
    FREEZE_MINUTES,
    MAX_HARD_PER_DAY,
    MAX_SESSION_MINUTES,
    MAX_SESSIONS_PER_DAY,
    MAX_SESSIONS_PER_WINDOW,
    MIN_SESSION_MINUTES,
    TEXT_LIMITS,
    type AgentPlan,
    type Brief,
    type ValidationResult,
} from './types'

/**
 * The hard rules (spec §6.4), in code because code rules are testable and
 * prompt rules are not. Every violation is a sentence the model can act on
 * in its one corrected attempt.
 *
 * Whether the week meets the targets is deliberately not a rule: a sick week
 * may legitimately hold nothing, and that judgement is the coach's.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

type Block = { date: string; start: number; end: number; what: string }

export function validateAgentPlan(plan: AgentPlan, brief: Brief): ValidationResult {
    const violations: string[] = []
    const dates = windowDates(brief.today.date)
    const inWindow = new Set(dates)
    const owned = new Set(brief.activity_types.map(type => type.id))
    const { start: tfStart, end: tfEnd } = brief.profile.timeframe
    const earliestToday = toMinutes(brief.today.local_time) + FREEZE_MINUTES
    const commitments = commitmentSlots(brief.profile.commitments, brief.today.date)
    const started = brief.current_plan.filter(row => row.started && row.start_time !== null)

    const fixed: Block[] = [
        ...brief.calendar_busy.map(busy => ({
            date: busy.date,
            start: toMinutes(busy.start_time),
            end: toMinutes(busy.end_time),
            what: `a calendar event ${busy.start_time}–${busy.end_time}`,
        })),
        ...commitments.map(slot => ({
            date: slot.date,
            start: toMinutes(slot.start_time),
            end: toMinutes(slot.start_time) + slot.duration_minutes,
            what: `the commitment "${slot.label}" at ${slot.start_time}`,
        })),
        ...started
            .filter(row => !row.locked)
            .map(row => ({
                date: row.date,
                start: toMinutes(row.start_time!),
                end: toMinutes(row.start_time!) + (row.duration_minutes ?? DEFAULT_SESSION_DURATION_MINUTES),
                what: `the session at ${row.start_time} that has started or starts within ${FREEZE_MINUTES} minutes`,
            })),
    ]

    const accepted: Block[] = []
    const perDay = new Map<string, { sessions: number; hard: number }>()
    const tally = (date: string, hard: boolean) => {
        const day = perDay.get(date) ?? { sessions: 0, hard: 0 }
        day.sessions += 1
        if (hard) day.hard += 1
        perDay.set(date, day)
    }
    for (const slot of commitments) tally(slot.date, false)
    for (const row of started.filter(row => !row.locked)) tally(row.date, row.intensity === 'hard')

    plan.plan.forEach((session, index) => {
        const label = `plan[${index}] (${session.date} ${session.start_time})`
        if (!DATE.test(session.date) || !inWindow.has(session.date)) {
            violations.push(`${label}: date must be between ${dates[0]} and ${dates[dates.length - 1]}.`)
            return
        }
        tally(session.date, session.intensity === 'hard')

        if (!owned.has(session.activity_type_id)) {
            violations.push(`${label}: activity_type_id is not one of activity_types.`)
        }
        const duration = session.duration_minutes
        if (!Number.isInteger(duration) || duration < MIN_SESSION_MINUTES || duration > MAX_SESSION_MINUTES) {
            violations.push(`${label}: duration_minutes must be a whole number from ${MIN_SESSION_MINUTES} to ${MAX_SESSION_MINUTES}.`)
        }
        if (!TIME.test(session.start_time)) {
            violations.push(`${label}: start_time must be HH:mm.`)
            return
        }

        const start = toMinutes(session.start_time)
        const end = start + duration
        if (start < toMinutes(tfStart) || end > toMinutes(tfEnd)) {
            violations.push(`${label}: must start at or after ${tfStart} and end by ${tfEnd}.`)
        }
        if (session.date === brief.today.date && start < earliestToday) {
            violations.push(`${label}: today's sessions must start at ${fromMinutes(earliestToday)} or later.`)
        }
        for (const block of [...fixed, ...accepted]) {
            if (block.date === session.date && overlaps(start, end, block.start, block.end)) {
                violations.push(`${label}: overlaps ${block.what}.`)
            }
        }
        accepted.push({ date: session.date, start, end, what: `plan[${index}] at ${session.start_time}` })
    })

    let total = 0
    for (const date of dates) {
        const day = perDay.get(date)
        if (!day) continue
        total += day.sessions
        if (day.sessions > MAX_SESSIONS_PER_DAY) {
            violations.push(`${date} holds ${day.sessions} sessions; the most is ${MAX_SESSIONS_PER_DAY}.`)
        }
        if (day.hard > MAX_HARD_PER_DAY) {
            violations.push(`${date} holds ${day.hard} hard sessions; the most is ${MAX_HARD_PER_DAY}.`)
        }
    }
    if (total > MAX_SESSIONS_PER_WINDOW) {
        violations.push(`The window holds ${total} sessions; the most is ${MAX_SESSIONS_PER_WINDOW}.`)
    }

    // Runs (running plan spec §8): rules 1–6 on top of the ones above.
    violations.push(...runViolations(plan, brief))
    // Gym sessions: 60 minutes, today's eased to 45 or 30 by readiness.
    violations.push(...gymViolations(plan, brief))

    return violations.length === 0 ? { ok: true } : { ok: false, violations }
}

/**
 * At most `limit` characters, counted by code point so an emoji is never
 * split: a lone surrogate is invalid JSON to Postgres and would fail the
 * write.
 */
function cut(text: string, limit: number): string {
    const chars = Array.from(text)
    return chars.length <= limit ? text : `${chars.slice(0, limit - 1).join('').trimEnd()}…`
}

/** Deviation D9: text caps are enforced by cutting, never by failing the plan. */
export function clampAgentPlan(plan: AgentPlan): AgentPlan {
    return {
        plan: plan.plan.map(session => ({
            ...session,
            title: cut(session.title, TEXT_LIMITS.title),
            notes: cut(session.notes, TEXT_LIMITS.notes),
        })),
        today: {
            headline: cut(plan.today.headline, TEXT_LIMITS.headline),
            guidance: cut(plan.today.guidance, TEXT_LIMITS.guidance),
        },
        push: {
            title: cut(plan.push.title, TEXT_LIMITS.pushTitle),
            body: cut(plan.push.body, TEXT_LIMITS.pushBody),
        },
        changes: cut(plan.changes, TEXT_LIMITS.changes),
        rationale: cut(plan.rationale, TEXT_LIMITS.rationale),
    }
}
