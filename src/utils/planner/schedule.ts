import { addDays, addMinutes, format, getDay, parseISO, setHours, setMinutes } from 'date-fns'

/**
 * Pure scheduling logic for the Weekly Planner.
 *
 * No Supabase / React / `Date.now()` here — the planning window is derived
 * solely from the passed `weekStart`, so the functions are deterministic and
 * unit-testable.
 */

export const MAX_WEEKLY_EFFORTS = 7

/** Default length assumed for a planned session when placing it against Google Calendar. */
export const DEFAULT_SESSION_DURATION_MINUTES = 60

const WINDOW_DAYS = 7

/** Candidate start times are checked at this granularity when placing a slot. */
const SLOT_STEP_MINUTES = 15

export type EffortRequest = {
    activityTypeId: string
    count: number
}

/** A busy time range (e.g. sourced from Google Calendar), in ISO 8601 datetime strings. */
export type BusyInterval = {
    start: string
    end: string
}

/** Daily window within which sessions may be scheduled. 24h `HH:mm`. */
export type Timeframe = {
    startTime: string
    endTime: string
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
    /** True when calendar-aware scheduling could not find a conflict-free slot for this session. */
    unplaceable?: boolean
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

/** Applies a 'HH:mm' time-of-day onto the given day (local), returning a new Date. */
function parseTimeOfDay(day: Date, time: string): Date {
    const [hours, minutes] = time.split(':').map(Number)
    return setMinutes(setHours(day, hours), minutes)
}

/**
 * Finds the earliest start time (HH:mm) within `timeframe` on `date` whose
 * session of `durationMinutes` does not overlap any interval in `busy`.
 * Candidates are checked every `SLOT_STEP_MINUTES`. Returns null when no such
 * slot exists (including when the timeframe is too short for the duration).
 */
export function findFreeStart(
    date: Date,
    timeframe: Timeframe,
    durationMinutes: number,
    busy: BusyInterval[],
): string | null {
    const windowStart = parseTimeOfDay(date, timeframe.startTime)
    const windowEnd = parseTimeOfDay(date, timeframe.endTime)
    const busyRanges = busy.map(b => ({ start: parseISO(b.start), end: parseISO(b.end) }))

    for (
        let candidate = windowStart;
        addMinutes(candidate, durationMinutes) <= windowEnd;
        candidate = addMinutes(candidate, SLOT_STEP_MINUTES)
    ) {
        const candidateEnd = addMinutes(candidate, durationMinutes)
        const overlaps = busyRanges.some(b => candidate < b.end && candidateEnd > b.start)
        if (!overlaps) return format(candidate, 'HH:mm')
    }
    return null
}

/**
 * Builds an optimal 7-day schedule (weekStart .. weekStart+6) for the requested
 * efforts, biasing each activity toward the weekday/time it was historically
 * performed on. Never schedules the same activity twice on one day; different
 * activities may share a day. Deterministic for identical inputs.
 *
 * When `calendarOptions` is provided, every slot is assigned a concrete,
 * conflict-free start time within `calendarOptions.timeframe` instead of the
 * history-derived time, honoring `calendarOptions.busyIntervals` *and* slots
 * already placed earlier in this same call (so two different activities can
 * never end up overlapping each other either). If the top-ranked day for an
 * effort has no free slot, the next-ranked day is tried; a session is marked
 * `unplaceable` (with `time: null`) only when no day in the window has room.
 */
export function buildWeeklySchedule(
    requests: EffortRequest[],
    history: HistorySession[],
    weekStart: Date,
    calendarOptions?: {
        timeframe: Timeframe
        sessionDurationMinutes: number
        busyIntervals: BusyInterval[]
    },
): PlannedSlot[] {
    const windowDays = Array.from({ length: WINDOW_DAYS }, (_, offset) => {
        const date = addDays(weekStart, offset)
        return { offset, date, weekday: getDay(date), dateStr: format(date, 'yyyy-MM-dd') }
    })

    const slots: PlannedSlot[] = []
    // Shared across all requests so calendar-aware placement never double-books
    // two different activities into overlapping times on the same day.
    const busy: BusyInterval[] = calendarOptions ? [...calendarOptions.busyIntervals] : []

    for (const request of requests) {
        const count = Math.min(Math.max(0, Math.floor(request.count)), windowDays.length)
        if (count === 0) continue

        const scores = weekdayScores(history, request.activityTypeId)
        const historyTime = preferredTime(history, request.activityTypeId)

        // Rank days by historical weekday preference, then by earliest date for
        // a stable, deterministic ordering.
        const ranked = [...windowDays].sort((a, b) => {
            const diff = (scores.get(b.weekday) ?? 0) - (scores.get(a.weekday) ?? 0)
            if (diff !== 0) return diff
            return a.offset - b.offset
        })

        if (!calendarOptions) {
            for (const day of ranked.slice(0, count)) {
                slots.push({
                    activityTypeId: request.activityTypeId,
                    date: day.dateStr,
                    time: historyTime,
                })
            }
            continue
        }

        const { timeframe, sessionDurationMinutes } = calendarOptions
        const usedDays = new Set<string>()

        for (let i = 0; i < count; i++) {
            const remainingDays = ranked.filter(d => !usedDays.has(d.dateStr))
            const availableDay = remainingDays.find(
                d => findFreeStart(d.date, timeframe, sessionDurationMinutes, busy) !== null,
            )
            const chosenDay = availableDay ?? remainingDays[0]
            usedDays.add(chosenDay.dateStr)

            if (!availableDay) {
                slots.push({
                    activityTypeId: request.activityTypeId,
                    date: chosenDay.dateStr,
                    time: null,
                    unplaceable: true,
                })
                continue
            }

            const time = findFreeStart(chosenDay.date, timeframe, sessionDurationMinutes, busy)!
            slots.push({ activityTypeId: request.activityTypeId, date: chosenDay.dateStr, time })
            busy.push({
                start: `${chosenDay.dateStr}T${time}:00`,
                end: format(
                    addMinutes(parseTimeOfDay(chosenDay.date, time), sessionDurationMinutes),
                    "yyyy-MM-dd'T'HH:mm:ss",
                ),
            })
        }
    }

    return slots
}
