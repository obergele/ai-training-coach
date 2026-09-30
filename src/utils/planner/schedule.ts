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

/**
 * Heaviness heuristic, computed from the `sessions.load` column (a training
 * load per session, where easy efforts land in the tens and hard efforts in
 * the low hundreds). An activity counts as "heavy" when its mean historical
 * load is both an absolute-meaningful effort (>= HEAVY_LOAD_FLOOR) and near the
 * top of the user's own activities (>= HEAVY_LOAD_RATIO × the heaviest
 * activity's mean). The ratio adapts to each user's range; the floor keeps an
 * all-easy user from getting spurious "heavy" days. Both values are heuristic
 * and safe to tune against the observed `load` distribution.
 */
const HEAVY_LOAD_RATIO = 0.75
const HEAVY_LOAD_FLOOR = 50

export type EffortRequest = {
    activityTypeId: string
    count: number
}

/** A busy time range (e.g. sourced from Google Calendar), in ISO 8601 datetime strings. */
export type BusyInterval = {
    start: string
    end: string
    /** The Google event behind this interval, when known. Lets the coach ignore its own events (Planner 2.0, deviation D7). */
    eventId?: string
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
    /** Session length in minutes; feeds the per-exercise duration estimate. */
    duration_minutes?: number | null
    /** Training load; feeds the heavy/light classification. */
    load?: number | null
}

/**
 * Display-only detail for a saved plan row (Planner 2.0 §9.2). The page sets
 * it from planned_sessions; the scheduler never does.
 */
export type PlanSlotDetails = {
    id: string
    title: string | null
    notes: string | null
    intensity: 'easy' | 'moderate' | 'hard' | null
    source: 'manual' | 'agent' | 'commitment'
}

export type PlannedSlot = {
    activityTypeId: string
    /** yyyy-MM-dd within the planning window. */
    date: string
    /** Suggested start time, or null when history offers no preference. */
    time: string | null
    /** Planned session length in minutes, when it could be derived/defaulted. */
    durationMinutes?: number
    /** True when calendar-aware scheduling could not find a conflict-free slot for this session. */
    unplaceable?: boolean
    /** Present only for rows read back from planned_sessions. */
    details?: PlanSlotDetails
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
 * The activity's typical session length, derived from history: the mean of its
 * historical `duration_minutes`, rounded to the nearest 30-minute interval and
 * floored at 30. Halfway values round up. Entries without a duration are
 * ignored. Returns null when the activity has no history with a duration, so
 * the caller can fall back to a global default.
 */
export function preferredDurationMinutes(
    history: HistorySession[],
    activityTypeId: string,
): number | null {
    const durations = history
        .filter(h => h.activity_type_id === activityTypeId)
        .map(h => h.duration_minutes)
        .filter((d): d is number => typeof d === 'number' && d > 0)

    if (durations.length === 0) return null

    const avg = durations.reduce((sum, d) => sum + d, 0) / durations.length
    return Math.max(30, Math.round(avg / 30) * 30)
}

/** Mean historical training load for an activity, or null when it has no load history. */
function meanLoad(history: HistorySession[], activityTypeId: string): number | null {
    const loads = history
        .filter(h => h.activity_type_id === activityTypeId)
        .map(h => h.load)
        .filter((l): l is number => typeof l === 'number')

    if (loads.length === 0) return null
    return loads.reduce((sum, l) => sum + l, 0) / loads.length
}

/** Applies a 'HH:mm' time-of-day onto the given day (local), returning a new Date. */
function parseTimeOfDay(day: Date, time: string): Date {
    const [hours, minutes] = time.split(':').map(Number)
    return setMinutes(setHours(day, hours), minutes)
}

/**
 * Finds a free start time (HH:mm) within `timeframe` on `date` whose session of
 * `durationMinutes` does not overlap any interval in `busy`. Candidates are
 * checked every `SLOT_STEP_MINUTES`. When `preferredTime` is given, the free
 * candidate closest to it is returned (ties resolve to the earlier start),
 * anchoring the session near the time the activity is usually performed;
 * otherwise the earliest free candidate is returned. Returns null when no free
 * slot exists (including when the timeframe is too short for the duration).
 */
export function findFreeStart(
    date: Date,
    timeframe: Timeframe,
    durationMinutes: number,
    busy: BusyInterval[],
    preferredTime?: string | null,
): string | null {
    const windowStart = parseTimeOfDay(date, timeframe.startTime)
    const windowEnd = parseTimeOfDay(date, timeframe.endTime)
    const busyRanges = busy.map(b => ({ start: parseISO(b.start), end: parseISO(b.end) }))

    const free: Date[] = []
    for (
        let candidate = windowStart;
        addMinutes(candidate, durationMinutes) <= windowEnd;
        candidate = addMinutes(candidate, SLOT_STEP_MINUTES)
    ) {
        const candidateEnd = addMinutes(candidate, durationMinutes)
        const overlaps = busyRanges.some(b => candidate < b.end && candidateEnd > b.start)
        if (!overlaps) free.push(candidate)
    }

    if (free.length === 0) return null
    if (!preferredTime) return format(free[0], 'HH:mm')

    // Pick the free candidate nearest the preferred time. `free` is earliest-
    // first and we replace only on a strictly smaller distance, so equidistant
    // candidates resolve to the earlier start.
    const anchor = parseTimeOfDay(date, preferredTime).getTime()
    let best = free[0]
    let bestDist = Math.abs(best.getTime() - anchor)
    for (const candidate of free) {
        const dist = Math.abs(candidate.getTime() - anchor)
        if (dist < bestDist) {
            best = candidate
            bestDist = dist
        }
    }
    return format(best, 'HH:mm')
}

/**
 * Builds an optimal 7-day schedule (weekStart .. weekStart+6) for the requested
 * efforts. Each activity is biased toward the weekday it was historically
 * performed on and placed at (or nearest to) its most common historical time.
 * The same activity is never scheduled twice on one day; different activities
 * are spread across empty days before any day is reused (an empty day outranks
 * even a preferred weekday), and only share a day once every day already holds a
 * session or no emptier day has a free slot. Activities are classified heavy/light from their historical
 * `load`: two heavy activities are never scheduled on the same day, and heavy
 * days are spaced apart across the week when the window allows. Deterministic
 * for identical inputs.
 *
 * When `calendarOptions` is provided, every slot is assigned a concrete,
 * conflict-free start time within `calendarOptions.timeframe`, honoring
 * `calendarOptions.busyIntervals` *and* slots already placed earlier in this
 * same call. Each slot's length is the activity's history-derived duration
 * (falling back to `calendarOptions.sessionDurationMinutes`). If the top-ranked
 * day for an effort has no free slot, the next-ranked day is tried; a session
 * is marked `unplaceable` (with `time: null`) only when no day in the window
 * has room.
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
    type WindowDay = (typeof windowDays)[number]

    // Heaviness is a stable property of each activity: it's ranked against the
    // user's full activity history, not just the activities in this request, so
    // an activity is classified the same way regardless of its companions.
    const means = new Map<string, number>()
    for (const id of new Set(history.map(h => h.activity_type_id))) {
        const m = meanLoad(history, id)
        if (m !== null) means.set(id, m)
    }
    const maxMean = means.size > 0 ? Math.max(...means.values()) : 0
    const isHeavy = (id: string): boolean => {
        const m = means.get(id)
        return m !== undefined && m >= HEAVY_LOAD_FLOOR && m >= HEAVY_LOAD_RATIO * maxMean
    }

    const slots: PlannedSlot[] = []
    // Shared across all requests so calendar-aware placement never double-books
    // two different activities into overlapping times on the same day.
    const busy: BusyInterval[] = calendarOptions ? [...calendarOptions.busyIntervals] : []
    // Days that already hold a heavy session, so no two heavy activities share a
    // day and heavy days can be spaced apart.
    const heavyDays = new Set<string>()
    // How many sessions (any activity) are already placed on each day. Ranking
    // prefers the emptiest day so different activities spread across empty days
    // before doubling up. This is the top sort key: it outranks the weekday
    // bias, so an empty day is filled before a busy weekday is reused — but it
    // stays soft (calendar placement still falls through to a fuller day when no
    // emptier one has a free slot).
    const dayLoad = new Map<string, number>()

    // A day is penalized for heavy placement when it's immediately adjacent
    // (±1 day) to an existing heavy day, spacing hard sessions out. This is a
    // soft preference (see the ranking below), so with many heavy sessions in a
    // short window some clustering can still occur.
    const adjacentToHeavy = (day: WindowDay): boolean => {
        const prev = windowDays[day.offset - 1]?.dateStr
        const next = windowDays[day.offset + 1]?.dateStr
        return (prev !== undefined && heavyDays.has(prev)) || (next !== undefined && heavyDays.has(next))
    }

    // Place heavy (more constrained) activities first; stable sort preserves the
    // caller's order among activities of equal weight for determinism.
    const ordered = [...requests].sort(
        (a, b) => (isHeavy(b.activityTypeId) ? 1 : 0) - (isHeavy(a.activityTypeId) ? 1 : 0),
    )

    for (const request of ordered) {
        const count = Math.min(Math.max(0, Math.floor(request.count)), windowDays.length)
        if (count === 0) continue

        const heavy = isHeavy(request.activityTypeId)
        const scores = weekdayScores(history, request.activityTypeId)
        const historyTime = preferredTime(history, request.activityTypeId)
        // History-derived length, normalized to undefined when the activity has
        // no duration history; calendar placement then falls back to the default.
        const historyDuration = preferredDurationMinutes(history, request.activityTypeId) ?? undefined
        const duration = calendarOptions
            ? historyDuration ?? calendarOptions.sessionDurationMinutes
            : historyDuration

        const usedDays = new Set<string>()

        for (let i = 0; i < count; i++) {
            // Candidate days: never the same activity twice on a day, and — for
            // a heavy activity — never a day that already holds another heavy
            // session. Relax the heavy rule only if it would leave no day at all.
            let pool = windowDays.filter(
                d => !usedDays.has(d.dateStr) && !(heavy && heavyDays.has(d.dateStr)),
            )
            // Relax the heavy-exclusion only if it would otherwise leave no day.
            // (Unreachable for validated input, where total efforts <= 7 days.)
            if (pool.length === 0) pool = windowDays.filter(d => !usedDays.has(d.dateStr))
            if (pool.length === 0) break

            const ranked = [...pool].sort((a, b) => {
                // Prefer the emptiest day so different activities fill empty days
                // before stacking onto one already-used day.
                const loadDiff = (dayLoad.get(a.dateStr) ?? 0) - (dayLoad.get(b.dateStr) ?? 0)
                if (loadDiff !== 0) return loadDiff
                const scoreDiff = (scores.get(b.weekday) ?? 0) - (scores.get(a.weekday) ?? 0)
                if (scoreDiff !== 0) return scoreDiff
                if (heavy) {
                    const penalty = (adjacentToHeavy(a) ? 1 : 0) - (adjacentToHeavy(b) ? 1 : 0)
                    if (penalty !== 0) return penalty
                }
                return a.offset - b.offset
            })

            if (!calendarOptions) {
                const day = ranked[0]
                usedDays.add(day.dateStr)
                if (heavy) heavyDays.add(day.dateStr)
                dayLoad.set(day.dateStr, (dayLoad.get(day.dateStr) ?? 0) + 1)
                slots.push({
                    activityTypeId: request.activityTypeId,
                    date: day.dateStr,
                    time: historyTime,
                    durationMinutes: duration,
                })
                continue
            }

            const { timeframe } = calendarOptions
            const availableDay = ranked.find(
                d => findFreeStart(d.date, timeframe, duration!, busy, historyTime) !== null,
            )
            const chosenDay = availableDay ?? ranked[0]
            usedDays.add(chosenDay.dateStr)

            if (!availableDay) {
                slots.push({
                    activityTypeId: request.activityTypeId,
                    date: chosenDay.dateStr,
                    time: null,
                    durationMinutes: duration,
                    unplaceable: true,
                })
                continue
            }

            if (heavy) heavyDays.add(chosenDay.dateStr)
            dayLoad.set(chosenDay.dateStr, (dayLoad.get(chosenDay.dateStr) ?? 0) + 1)
            const time = findFreeStart(chosenDay.date, timeframe, duration!, busy, historyTime)!
            slots.push({
                activityTypeId: request.activityTypeId,
                date: chosenDay.dateStr,
                time,
                durationMinutes: duration,
            })
            busy.push({
                start: `${chosenDay.dateStr}T${time}:00`,
                end: format(
                    addMinutes(parseTimeOfDay(chosenDay.date, time), duration!),
                    "yyyy-MM-dd'T'HH:mm:ss",
                ),
            })
        }
    }

    return slots
}
