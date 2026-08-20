'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { cookies } from 'next/headers'
import { addDays, addMinutes, format, parseISO, startOfDay } from 'date-fns'
import { fromZonedTime, toZonedTime } from 'date-fns-tz'
import {
    DEFAULT_SESSION_DURATION_MINUTES,
    MAX_WEEKLY_EFFORTS,
    buildWeeklySchedule,
    validateRequests,
    type BusyInterval,
    type EffortRequest,
    type PlannedSlot,
    type Timeframe,
} from '@/utils/planner/schedule'
import { fetchBusyIntervals, insertCalendarEvent } from '@/utils/google/calendar'
import { refreshAccessToken } from '@/utils/google/oauth'
import { decryptToken, encryptToken } from '@/utils/google/token-crypto'
import { persistPlanRows } from './persist-plan'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>

/**
 * Returns a valid Google access token for the user, refreshing it (and
 * caching the refreshed token) if the cached one is missing or expired.
 * Returns null when the refresh token itself has been revoked, or when the
 * stored credential can't be decrypted (corrupted row, rotated encryption
 * key) — callers should treat both as "disconnected" and ask the user to
 * reconnect. `refresh_token`/`access_token` are encrypted at rest; this is
 * the single place that decrypts them for use and re-encrypts before caching
 * a refreshed token.
 */
async function getValidAccessToken(
    supabase: SupabaseClient,
    userId: string,
    credentials: { refresh_token: string; access_token: string | null; access_token_expires_at: string | null },
): Promise<string | null> {
    let refreshToken: string
    let cachedAccessToken: string | null = null
    try {
        refreshToken = decryptToken(credentials.refresh_token)
        if (credentials.access_token) cachedAccessToken = decryptToken(credentials.access_token)
    } catch (err) {
        console.error(
            'Failed to decrypt Google Calendar credentials:',
            err instanceof Error ? err.message : 'unknown error',
        )
        return null
    }

    const stillValid =
        cachedAccessToken &&
        credentials.access_token_expires_at &&
        parseISO(credentials.access_token_expires_at).getTime() > Date.now() + 60_000

    if (stillValid) return cachedAccessToken

    const refreshed = await refreshAccessToken(refreshToken)
    if ('error' in refreshed) return null

    await supabase
        .from('google_calendar_credentials')
        .update({
            access_token: encryptToken(refreshed.accessToken),
            access_token_expires_at: new Date(refreshed.expiresAt).toISOString(),
        })
        .eq('user_id', userId)

    return refreshed.accessToken
}

/**
 * The user's IANA timezone, set client-side (the server has no timezone of
 * its own to assume). Falls back to UTC on the rare first request before the
 * client has had a chance to set the cookie.
 */
async function getUserTimeZone(): Promise<string> {
    const cookieStore = await cookies()
    return cookieStore.get('tz')?.value || 'UTC'
}

/** Converts a real (absolute) Google Calendar interval into the naive local frame `schedule.ts` operates in. */
function toNaiveLocal(interval: BusyInterval, timeZone: string): BusyInterval {
    return {
        start: format(toZonedTime(parseISO(interval.start), timeZone), "yyyy-MM-dd'T'HH:mm:ss"),
        end: format(toZonedTime(parseISO(interval.end), timeZone), "yyyy-MM-dd'T'HH:mm:ss"),
    }
}

/** Fetches Google Calendar busy intervals in `[rangeStart, rangeEnd)`, in the naive local frame. */
async function fetchNaiveBusyIntervals(
    accessToken: string,
    rangeStart: Date,
    rangeEnd: Date,
    timeZone: string,
): Promise<BusyInterval[]> {
    const googleBusy = await fetchBusyIntervals(
        accessToken,
        fromZonedTime(rangeStart, timeZone).toISOString(),
        fromZonedTime(rangeEnd, timeZone).toISOString(),
    )
    return googleBusy.map(interval => toNaiveLocal(interval, timeZone))
}

/** Disconnects Google Calendar: deletes the stored refresh token. */
export async function disconnectGoogle() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const { error } = await supabase
        .from('google_calendar_credentials')
        .delete()
        .eq('user_id', userData.user.id)

    if (error) return { error: error.message }

    revalidatePath('/plan')
    return { success: true }
}

/**
 * Builds a Google Calendar-aware weekly schedule: reads the user's connected
 * calendar for the next 7 days, avoids all timed (non-all-day) conflicts, and
 * saves the resulting plan.
 */
export async function scheduleWithGoogle(
    efforts: EffortRequest[],
    start: 'today' | 'tomorrow' = 'today',
) {
    const timeZone = await getUserTimeZone()
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    const userId = userData.user.id

    const validation = validateRequests(efforts)
    if (!validation.ok) return { error: validation.error }

    const { data: credentials, error: credentialsError } = await supabase
        .from('google_calendar_credentials')
        .select('refresh_token, access_token, access_token_expires_at')
        .eq('user_id', userId)
        .maybeSingle()

    if (credentialsError) return { error: credentialsError.message }
    if (!credentials) return { error: 'Google Calendar is not connected.' }

    const accessToken = await getValidAccessToken(supabase, userId, credentials)
    if (!accessToken) {
        return { error: 'Google Calendar access has expired. Please reconnect.' }
    }

    const { data: settings, error: settingsError } = await supabase
        .from('planner_settings')
        .select('timeframe_start, timeframe_end, session_duration_minutes')
        .eq('user_id', userId)
        .maybeSingle()

    if (settingsError) return { error: settingsError.message }

    const timeframe: Timeframe = {
        startTime: (settings?.timeframe_start ?? '09:00:00').slice(0, 5),
        endTime: (settings?.timeframe_end ?? '22:00:00').slice(0, 5),
    }
    const sessionDurationMinutes = settings?.session_duration_minutes ?? DEFAULT_SESSION_DURATION_MINUTES

    // All scheduling math happens in the user's local calendar day/clock, not
    // the server's. `weekStart` is "today" (or "tomorrow", per the user's
    // choice) as seen in the user's timezone.
    const baseDay = startOfDay(toZonedTime(new Date(), timeZone))
    const weekStart = start === 'tomorrow' ? addDays(baseDay, 1) : baseDay

    let busyIntervals: BusyInterval[]
    try {
        busyIntervals = await fetchNaiveBusyIntervals(
            accessToken,
            weekStart,
            addDays(weekStart, 7),
            timeZone,
        )
    } catch (err) {
        console.error('Google Calendar fetch error:', err instanceof Error ? err.message : err)
        return { error: 'Failed to read Google Calendar events.' }
    }

    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)
    const { data: history, error: historyError } = await supabase
        .from('sessions')
        .select('activity_type_id, date, time, duration_minutes, load')
        .eq('user_id', userId)
        .gte('date', sixMonthsAgo.toISOString().split('T')[0])

    if (historyError) return { error: historyError.message }

    const slots = buildWeeklySchedule(efforts, history ?? [], weekStart, {
        timeframe,
        sessionDurationMinutes,
        busyIntervals,
    })

    const saveResult = await persistPlanRows(supabase, userId, slots)
    if (saveResult.error) return saveResult

    revalidatePath('/plan')
    return { success: true, slots }
}

/**
 * Pushes the user's saved plan to Google Calendar as events. Idempotent: a
 * `planned_sessions` row that already has a `google_event_id` is skipped, so
 * retrying after a partial failure never inserts duplicate events. Re-checks
 * each session against the calendar's *current* state before inserting, so a
 * plan approved a while ago (or built before Google was ever connected)
 * can't silently collide with an event that exists now.
 */
export async function pushPlanToGoogle(slots: PlannedSlot[]) {
    const timeZone = await getUserTimeZone()
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    const userId = userData.user.id

    // `slots` (the client's current in-memory schedule) is only used as a
    // sanity cap — the persisted plan is the source of truth for what's
    // actually pushed, since it carries stable row ids for idempotency.
    if (slots.length > MAX_WEEKLY_EFFORTS) {
        return { error: `You can push at most ${MAX_WEEKLY_EFFORTS} sessions.` }
    }

    const { data: credentials, error: credentialsError } = await supabase
        .from('google_calendar_credentials')
        .select('refresh_token, access_token, access_token_expires_at')
        .eq('user_id', userId)
        .maybeSingle()

    if (credentialsError) return { error: credentialsError.message }
    if (!credentials) return { error: 'Google Calendar is not connected.' }

    const accessToken = await getValidAccessToken(supabase, userId, credentials)
    if (!accessToken) {
        return { error: 'Google Calendar access has expired. Please reconnect.' }
    }

    const weekStart = startOfDay(toZonedTime(new Date(), timeZone))
    const todayStr = format(weekStart, 'yyyy-MM-dd')

    const { data: rows, error: rowsError } = await supabase
        .from('planned_sessions')
        .select('id, activity_type_id, planned_date, planned_time, duration_minutes, google_event_id')
        .eq('user_id', userId)
        .gte('planned_date', todayStr)
        .order('planned_date')

    if (rowsError) return { error: rowsError.message }
    if (!rows || rows.length === 0) return { error: 'No plan to push.' }

    // Never trust the client payload: confirm every referenced activity type
    // belongs to this user before using its name in an event summary.
    const requestedIds = [...new Set(rows.map(r => r.activity_type_id as string))]
    const { data: ownedTypes, error: typesError } = await supabase
        .from('activity_types')
        .select('id, name')
        .eq('user_id', userId)
        .in('id', requestedIds)

    if (typesError) return { error: typesError.message }

    const nameById = new Map((ownedTypes ?? []).map(t => [t.id as string, t.name as string]))

    const { data: settings, error: settingsError } = await supabase
        .from('planner_settings')
        .select('session_duration_minutes')
        .eq('user_id', userId)
        .maybeSingle()

    if (settingsError) return { error: settingsError.message }

    const defaultDuration = settings?.session_duration_minutes ?? DEFAULT_SESSION_DURATION_MINUTES

    // Verify against the calendar over the plan's own date span (which may start
    // tomorrow), not a fixed 7-day window from today.
    const plannedDates = rows.map(row => row.planned_date as string).sort()
    const rangeStart = parseISO(plannedDates[0])
    const rangeEnd = addDays(parseISO(plannedDates[plannedDates.length - 1]), 1)

    let freshBusy: BusyInterval[]
    try {
        freshBusy = await fetchNaiveBusyIntervals(accessToken, rangeStart, rangeEnd, timeZone)
    } catch (err) {
        console.error('Google Calendar fetch error:', err instanceof Error ? err.message : err)
        return { error: 'Failed to verify Google Calendar events before adding your plan.' }
    }

    let pushedCount = 0
    let skippedCount = 0

    for (const row of rows) {
        if (row.google_event_id) continue // already pushed — idempotent retry
        if (!row.planned_time || !nameById.has(row.activity_type_id as string)) {
            skippedCount++
            continue
        }

        const rowDuration = (row.duration_minutes as number | null) ?? defaultDuration
        const naiveStart = `${row.planned_date}T${row.planned_time}`
        const naiveEnd = format(addMinutes(parseISO(naiveStart), rowDuration), "yyyy-MM-dd'T'HH:mm:ss")
        const candidateStart = parseISO(naiveStart)
        const candidateEnd = parseISO(naiveEnd)

        const collides = freshBusy.some(
            b => candidateStart < parseISO(b.end) && candidateEnd > parseISO(b.start),
        )
        if (collides) {
            skippedCount++
            continue
        }

        const activityName = nameById.get(row.activity_type_id as string) ?? 'Training session'
        const result = await insertCalendarEvent(accessToken, {
            summary: activityName,
            startISO: fromZonedTime(naiveStart, timeZone).toISOString(),
            endISO: fromZonedTime(naiveEnd, timeZone).toISOString(),
            timeZone,
        })

        if ('error' in result) {
            return {
                error: `Added ${pushedCount} event(s) before failing on "${activityName}" (${row.planned_date}): ${result.error}. Already-added events are safe — tap Add to Google Calendar again to retry the rest.`,
                pushedCount,
            }
        }

        // .eq('user_id', userId) as well as the id: AGENTS.md multi-user rule
        // 3. `rows` was already selected under this user's own id, so RLS and
        // the earlier filter both cover this — the filter is what keeps the
        // intent readable at the call site, and what stops a future refactor
        // that widens the SELECT from silently widening this UPDATE too.
        await supabase
            .from('planned_sessions')
            .update({ google_event_id: result.id })
            .eq('id', row.id)
            .eq('user_id', userId)

        pushedCount++
    }

    return { success: true, pushedCount, skippedCount }
}
