'use server'

import { createClient } from '@/utils/supabase/server'
import { revalidatePath } from 'next/cache'
import { addDays, format, startOfDay } from 'date-fns'
import { formatInTimeZone, toZonedTime } from 'date-fns-tz'
import {
    DEFAULT_SESSION_DURATION_MINUTES,
    buildWeeklySchedule,
    validateRequests,
    type BusyInterval,
    type EffortRequest,
    type Timeframe,
} from '@/utils/planner/schedule'
import { getValidAccessToken } from '@/utils/google/access-token'
import { fetchNaiveBusyIntervals } from '@/utils/google/naive-time'
import { getRequestTimeZone } from './request-timezone'
import { persistPlanRows } from './persist-plan'
import { syncPlanToCalendar, type CalendarSyncCounts } from '@/utils/planner/calendar-sync'
import type { ActionResult } from './action-types'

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
    revalidatePath('/settings')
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
    const timeZone = await getRequestTimeZone()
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

    const saveResult = await persistPlanRows(supabase, userId, slots, format(baseDay, 'yyyy-MM-dd'))
    if (saveResult.error) return saveResult

    revalidatePath('/plan')
    return { success: true, slots }
}

/**
 * "Add to Google Calendar": runs the same reconcile the Morning Coach runs
 * (spec §7.2) - inserts, updates and deletes until the calendar matches the
 * saved plan. Idempotent, so tapping it again after a failure is the retry.
 * Uses the browser's zone (the tz cookie), like the manual planner that
 * wrote the rows.
 */
export async function syncPlanWithGoogle(): Promise<ActionResult & Partial<CalendarSyncCounts>> {
    const timeZone = await getRequestTimeZone()
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const result = await syncPlanToCalendar(supabase, userData.user.id, {
        today: formatInTimeZone(new Date(), timeZone, 'yyyy-MM-dd'),
        timeZone,
    })

    revalidatePath('/plan')
    switch (result.status) {
        case 'not_connected':
            return { error: 'Google Calendar is not connected.' }
        case 'expired':
            return { error: 'Google Calendar access has expired. Please reconnect.' }
        case 'error':
            return {
                error: `Google Calendar sync stopped part-way (${result.message}). Changes already made are kept - tap again to finish.`,
                ...countsOf(result),
            }
        case 'synced':
            return { success: true, ...countsOf(result) }
    }
}

/**
 * Just the counts, without the sync's own status. Returning a full
 * CalendarSyncCounts makes a count added to that type a compile error here
 * rather than a field silently dropped.
 */
function countsOf({ inserted, updated, deleted, skipped }: CalendarSyncCounts): CalendarSyncCounts {
    return { inserted, updated, deleted, skipped }
}
