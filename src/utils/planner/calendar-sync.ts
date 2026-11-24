import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, addMinutes, format, parseISO } from 'date-fns'
import { fromZonedTime } from 'date-fns-tz'
import { getGoogleAccess } from '@/utils/google/access-token'
import { deleteCalendarEvent, insertCalendarEvent, planOwnerTag, updateCalendarEvent, type CalendarEventInput } from '@/utils/google/calendar'
import { fetchNaiveBusyIntervals } from '@/utils/google/naive-time'
import { DEFAULT_SESSION_DURATION_MINUTES } from './schedule'
import { PLAN_ROW_COLUMNS, type PlanRow } from './agent/types'
import { sweepRetiredRows } from './plan-rows'
import { ORPHAN_LOOKBACK_DAYS, sweepOrphanEvents } from './calendar-orphans'

/**
 * Makes Google Calendar match planned_sessions (spec §7.2). It has no memory
 * of the diff that changed the rows: every decision comes from row state,
 * which is what makes it safe to run again after any failure, and what lets
 * the Plan page's "Add to Google Calendar" button be this same function.
 *
 *   A. every cancelled row with an event: delete the event (404/410 = already
 *      gone), then clear its id, compared on that event. Then the sweep
 *      (sweepRetiredRows; running plan Wave 6 U4) deletes every cancelled row
 *      that holds neither an event nor a watch workout, as the rows are now: a
 *      row still holding a workout waits for the watch reconcile (Wave 4 W3).
 *      Then every event the planner inserted for this account that no row
 *      holds is deleted, once it is old enough that no run can still be
 *      stamping it, looking back a week (Wave 7 T4; Wave 8 S2, S3). A sweep
 *      that fails is reported at the end, and B and C still run (S4);
 *   B. every planned manual/agent row from today with an event and
 *      updated_at > google_synced_at: PATCH the event (an event deleted by
 *      hand is re-inserted instead, deviation D15). Both writes compare on the
 *      event read, so a row another run has taken over is skipped (Wave 7 T2);
 *   C. every planned manual/agent row from today with no event: insert one,
 *      unless it collides with someone else's event on the live calendar.
 *
 * Deletes run first so a moved session never collides with the event it is
 * leaving. Commitments get no event: they are on the calendar already.
 *
 * google_synced_at is stamped with the row's own updated_at, the version
 * the event now matches, never the wall clock (deviation D11): the
 * comparison in B is then exact, and a row edited mid-run is caught next time.
 *
 * Failure stops the run and reports the counts so far. An insert whose stamp
 * matches no row is taken back off the calendar: its session was retired
 * meanwhile, or another run stamped its own event first (running plan Wave 6
 * U5, Wave 7 T3). An event whose withdrawal failed, or whose process died
 * before its stamp, is found later by its tag (Wave 7 T4).
 */

export type CalendarSyncCounts = { inserted: number; updated: number; deleted: number; skipped: number }

export type CalendarSyncResult =
    | ({ status: 'synced' } & CalendarSyncCounts)
    | { status: 'not_connected' }
    | { status: 'expired' }
    | ({ status: 'error'; message: string } & CalendarSyncCounts)

export async function syncPlanToCalendar(
    supabase: SupabaseClient,
    userId: string,
    opts: { today: string; timeZone: string; now?: () => Date },
): Promise<CalendarSyncResult> {
    const access = await getGoogleAccess(supabase, userId)
    if (access.status === 'not_connected' || access.status === 'expired') return { status: access.status }

    const counts: CalendarSyncCounts = { inserted: 0, updated: 0, deleted: 0, skipped: 0 }
    // S4: a failed orphan sweep never stops B and C. It is reported at the end, before any later failure.
    let sweepError: string | null = null
    const fail = (message: string): CalendarSyncResult => ({ status: 'error', message: sweepError ? `${sweepError}; ${message}` : message, ...counts })
    if (access.status === 'error') return fail(access.message)
    const token = access.accessToken
    const owner = planOwnerTag(userId)

    try {
        // A. Cancelled rows: each event goes, then its id, compared on the event deleted. The sweep then deletes
        // every cancelled row holding neither an event nor a watch workout, deciding on the rows as they are (U4).
        const { data: cancelled, error: cancelledError } = await supabase
            .from('planned_sessions')
            .select('id, google_event_id')
            .eq('user_id', userId)
            .eq('status', 'cancelled')
            .not('google_event_id', 'is', null)
        if (cancelledError) return fail(`planned_sessions read: ${cancelledError.code}`)

        for (const row of cancelled ?? []) {
            const removed = await deleteCalendarEvent(token, row.google_event_id)
            if (!removed.ok) return fail(`calendar delete: ${removed.status}`)
            counts.deleted += 1
            const { error } = await supabase
                .from('planned_sessions')
                .update({ google_event_id: null, google_synced_at: null })
                .eq('id', row.id)
                .eq('user_id', userId)
                .eq('google_event_id', row.google_event_id)
            if (error) return fail(`planned_sessions stamp: ${error.code}`)
        }
        const swept = await sweepRetiredRows(supabase, userId)
        if (swept.error) return fail(swept.error)
        // T4, S3: an event the planner inserted that no row holds any more goes too, once no run can still be stamping
        // it, looking back a week. S4: a failure is remembered, and B and C still run.
        const sweepFrom = format(addDays(parseISO(opts.today), -ORPHAN_LOOKBACK_DAYS), 'yyyy-MM-dd')
        const orphans = await sweepOrphanEvents(supabase, userId, token, {
            timeMinISO: fromZonedTime(`${sweepFrom}T00:00:00`, opts.timeZone).toISOString(),
            now: (opts.now ?? (() => new Date()))(),
        })
        counts.deleted += orphans.deleted
        sweepError = orphans.error ?? null

        // The live plan, and what it takes to describe it.
        const [rowsResult, typesResult, settingsResult] = await Promise.all([
            supabase
                .from('planned_sessions')
                .select(PLAN_ROW_COLUMNS)
                .eq('user_id', userId)
                .eq('status', 'planned')
                .in('source', ['manual', 'agent'])
                .gte('planned_date', opts.today)
                .order('planned_date')
                .order('planned_time'),
            supabase.from('activity_types').select('id, name').eq('user_id', userId),
            supabase.from('planner_settings').select('session_duration_minutes').eq('user_id', userId).maybeSingle(),
        ])
        if (rowsResult.error) return fail(`planned_sessions read: ${rowsResult.error.code}`)
        if (typesResult.error) return fail(`activity_types read: ${typesResult.error.code}`)
        if (settingsResult.error) return fail(`planner_settings read: ${settingsResult.error.code}`)

        const rows = (rowsResult.data ?? []) as PlanRow[]
        const nameById = new Map((typesResult.data ?? []).map(t => [t.id as string, t.name as string]))
        const defaultDuration = (settingsResult.data?.session_duration_minutes as number | undefined) ?? DEFAULT_SESSION_DURATION_MINUTES

        const describeRow = (row: PlanRow & { planned_time: string }) => {
            const naiveStart = `${row.planned_date}T${row.planned_time}`
            const naiveEnd = format(addMinutes(parseISO(naiveStart), row.duration_minutes ?? defaultDuration), "yyyy-MM-dd'T'HH:mm:ss")
            const event: CalendarEventInput = {
                summary: row.title ?? nameById.get(row.activity_type_id) ?? 'Training session',
                description: row.notes ?? undefined,
                startISO: fromZonedTime(naiveStart, opts.timeZone).toISOString(),
                endISO: fromZonedTime(naiveEnd, opts.timeZone).toISOString(),
                timeZone: opts.timeZone,
            }
            return { naiveStart, naiveEnd, event }
        }

        /**
         * T2: a pass-B write lands only while the row still holds the event this run read. `landed: false` means
         * another run has taken the row over: re-inserted the event, or (the row now cancelled) removed it.
         */
        const stampHolding = async (
            row: PlanRow & { google_event_id: string },
            fields: { google_event_id?: null; google_synced_at: string | null },
        ): Promise<{ error: string } | { landed: boolean }> => {
            const { data, error } = await supabase
                .from('planned_sessions')
                .update(fields)
                .eq('id', row.id)
                .eq('user_id', userId)
                .eq('google_event_id', row.google_event_id)
                .select('id')
            if (error) return { error: `planned_sessions stamp: ${error.code}` }
            return { landed: (data ?? []).length > 0 }
        }

        // B. Updates. Rows with no event queue for C.
        const pending: (PlanRow & { planned_time: string })[] = []
        for (const row of rows) {
            if (row.planned_time === null) {
                counts.skipped += 1 // an unplaced manual slot has no time to put on a calendar
                continue
            }
            const timed = { ...row, planned_time: row.planned_time }
            if (row.google_event_id === null) {
                pending.push(timed)
                continue
            }
            const stale = row.google_synced_at === null || Date.parse(row.updated_at) > Date.parse(row.google_synced_at)
            if (!stale) continue

            const held = { ...row, google_event_id: row.google_event_id }
            const result = await updateCalendarEvent(token, row.google_event_id, describeRow(timed).event)
            if (result.ok) {
                const stamped = await stampHolding(held, { google_synced_at: row.updated_at })
                if ('error' in stamped) return fail(stamped.error)
                if (stamped.landed) counts.updated += 1
                else counts.skipped += 1
            } else if (result.status === 404 || result.status === 410) {
                const cleared = await stampHolding(held, { google_event_id: null, google_synced_at: null })
                if ('error' in cleared) return fail(cleared.error)
                if (!cleared.landed) {
                    counts.skipped += 1 // T2: another run has re-inserted it already
                    continue
                }
                pending.push({ ...timed, google_event_id: null })
            } else {
                return fail(`calendar update: ${result.status}`)
            }
        }

        // C. Inserts, checked against the live calendar minus the athlete's own events.
        if (pending.length > 0) {
            const own = new Set(rows.map(r => r.google_event_id).filter((id): id is string => id !== null))
            const dates = pending.map(r => r.planned_date).sort()
            const busy = (
                await fetchNaiveBusyIntervals(token, parseISO(dates[0]), addDays(parseISO(dates[dates.length - 1]), 1), opts.timeZone)
            ).filter(b => !(b.eventId !== undefined && own.has(b.eventId)))

            for (const row of pending) {
                if (!nameById.has(row.activity_type_id)) {
                    counts.skipped += 1
                    continue
                }
                const { naiveStart, naiveEnd, event } = describeRow(row)
                const start = parseISO(naiveStart)
                const end = parseISO(naiveEnd)
                if (busy.some(b => start < parseISO(b.end) && end > parseISO(b.start))) {
                    counts.skipped += 1
                    continue
                }
                const created = await insertCalendarEvent(token, event, owner)
                if ('error' in created) return fail('calendar insert')
                // U5, T3: the id is written only while the row is planned and holds no event. A write that matches no
                // row has lost it, and no row will ever find this event, so it goes again. An error keeps it: the write
                // may have landed, and if it did not, the orphan sweep finds the event later (T4).
                const { data: stamped, error: stampError } = await supabase
                    .from('planned_sessions')
                    .update({ google_event_id: created.id, google_synced_at: row.updated_at })
                    .eq('id', row.id)
                    .eq('user_id', userId)
                    .eq('status', 'planned')
                    .is('google_event_id', null)
                    .select('id')
                if (stampError) return fail(`planned_sessions stamp: ${stampError.code}`)
                if (!stamped || stamped.length === 0) {
                    const withdrawn = await deleteCalendarEvent(token, created.id)
                    if (!withdrawn.ok) return fail(`calendar delete: ${withdrawn.status}`)
                    counts.skipped += 1
                    continue
                }
                counts.inserted += 1
            }
        }

        // S4: a sweep that failed is reported now that B and C have run, so the morning's retry slots try again.
        return sweepError ? { status: 'error', message: sweepError, ...counts } : { status: 'synced', ...counts }
    } catch (err) {
        return fail(`calendar: ${err instanceof Error ? err.name : 'unknown error'}`)
    }
}
