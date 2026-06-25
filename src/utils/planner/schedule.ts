import { addDays, format, getDay, parseISO } from 'date-fns'

/**
 * Pure scheduling logic for the Weekly Planner.
 *
 * No Supabase / React / `Date.now()` here — the planning window is derived
 * solely from the passed `weekStart`, so the functions are deterministic and
 * unit-testable.
 */

export const MAX_WEEKLY_EFFORTS = 7

const WINDOW_DAYS = 7

export type EffortRequest = {
    activityTypeId: string
    count: number
}

/** Mirrors a row from the `sessions` table (snake_case) so rows pass through unmapped. */
export type HistorySession = {
    activity_type_id: string
    date: string
    time?: string | null
}

export type PlannedSlot = {
    activityTypeId: string
    /** yyyy-MM-dd within the planning window. */
    date: string
    /** Suggested start time, or null when history offers no preference. */
    time: string | null
}

export type ValidationResult = { ok: true } | { ok: false; error: string }

/** Validates a request list against the 0 / >7 rules before scheduling. */
export function validateRequests(requests: EffortRequest[]): ValidationResult {
    const total = requests.reduce((sum, r) => sum + (r.count > 0 ? r.count : 0), 0)

    if (total <= 0) {
        return { ok: false, error: 'Add at least one training effort.' }
    }
    if (total > MAX_WEEKLY_EFFORTS) {
        return {
            ok: false,
            error: `You can plan at most ${MAX_WEEKLY_EFFORTS} sessions for the week.`,
        }
    }
    return { ok: true }
}

/** Frequency of each weekday (0-6) this activity was performed on in history. */
function weekdayScores(history: HistorySession[], activityTypeId: string): Map<number, number> {
    const scores = new Map<number, number>()
    for (const h of history) {
        if (h.activity_type_id !== activityTypeId) continue
        // parseISO treats a date-only string as local midnight, matching how the
        // planning window is built (startOfDay/addDays/format are all local).
        // Native `new Date('yyyy-MM-dd')` would parse as UTC and shift the
        // weekday for users behind UTC.
        const weekday = getDay(parseISO(h.date))
        scores.set(weekday, (scores.get(weekday) ?? 0) + 1)
    }
    return scores
}

/** Most common historical start time for an activity; earliest wins ties; null when none. */
function preferredTime(history: HistorySession[], activityTypeId: string): string | null {
    const times = history
        .filter(h => h.activity_type_id === activityTypeId)
        .map(h => h.time)
        .filter((t): t is string => typeof t === 'string' && t.length > 0)

    if (times.length === 0) return null

    const freq = new Map<string, number>()
    for (const t of times) {
        freq.set(t, (freq.get(t) ?? 0) + 1)
    }

    let best: string | null = null
    let bestCount = -1
    for (const [time, count] of freq) {
        if (count > bestCount || (count === bestCount && best !== null && time < best)) {
            best = time
            bestCount = count
        }
    }
    return best
}

/**
 * Builds an optimal 7-day schedule (weekStart .. weekStart+6) for the requested
 * efforts, biasing each activity toward the weekday/time it was historically
 * performed on. Never schedules the same activity twice on one day; different
 * activities may share a day. Deterministic for identical inputs.
 */
export function buildWeeklySchedule(
    requests: EffortRequest[],
    history: HistorySession[],
    weekStart: Date,
): PlannedSlot[] {
    const windowDays = Array.from({ length: WINDOW_DAYS }, (_, offset) => {
        const date = addDays(weekStart, offset)
        return { offset, date, weekday: getDay(date) }
    })

    const slots: PlannedSlot[] = []

    for (const request of requests) {
        const count = Math.min(Math.max(0, Math.floor(request.count)), windowDays.length)
        if (count === 0) continue

        const scores = weekdayScores(history, request.activityTypeId)
        const time = preferredTime(history, request.activityTypeId)

        // Rank days by historical weekday preference, then by earliest date for
        // a stable, deterministic ordering. Taking the first `count` guarantees
        // distinct days (count <= window length).
        const ranked = [...windowDays].sort((a, b) => {
            const diff = (scores.get(b.weekday) ?? 0) - (scores.get(a.weekday) ?? 0)
            if (diff !== 0) return diff
            return a.offset - b.offset
        })

        for (const day of ranked.slice(0, count)) {
            slots.push({
                activityTypeId: request.activityTypeId,
                date: format(day.date, 'yyyy-MM-dd'),
                time,
            })
        }
    }

    return slots
}
