'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { MAX_VISIBLE_TOASTS, type ArenaToast } from '@/components/arena/arena-toast'
import { createClient } from '@/utils/supabase/client'
import {
    buildNotificationCopy,
    type CompetitionEventType,
} from '@/utils/competition/notification-copy'
import type {
    CompetitionContext,
    PlayerSlot,
    WeekScore,
    WorkoutCategory,
} from '@/utils/competition/types'

export type UseCompetitionEventsResult = {
    /** Seeded from the prop, advanced by realtime events. */
    week: WeekScore
    toasts: ArenaToast[]
    dismiss: (id: string) => void
}

/**
 * Frozen seam between Wave 5's Track A and Track B, seeded before either
 * worktree existed — the same lever Waves 3 and 4 used to make their merges
 * zero-conflict.
 *
 * The hook owns the live week rather than arena-tabs holding the state. That
 * is what lets arena-tabs be frozen: the file this plugs into never moves.
 *
 * Realtime on `sessions` could not do this job. Realtime respects RLS, and the
 * sessions policies are owner-scoped, so an opponent's INSERT is invisible to
 * this client by design. `competition_events` exists precisely because it is
 * aggregate-only and therefore safe to send across that boundary.
 */

/** Module constant: a fresh [] each render would be a new identity every time. */
const NO_TOASTS: ArenaToast[] = []

/**
 * The event types whose copy describes something no event row carries.
 *
 * "juoksi kolmannen kerran tällä viikolla" is a claim about SafetyNetPips,
 * about TugOfWarBar's frozen-at-centre state and about WeekCountdown's tied
 * state; "treenasi jo toista kertaa tänään" is a claim about a box in
 * DailyShowdown. A row carries a points snapshot, a category and a week —
 * none of those four fields — so these two cannot be settled locally at all.
 *
 * `standard` and `lead_change` say only what the score now is, and the score
 * IS in the row.
 */
const PANEL_WIDE_EVENTS: ReadonlySet<CompetitionEventType> = new Set([
    'tie_secured',
    'double_day',
])

/**
 * The wire shape of a `public.competition_events` row, snake_case exactly as
 * Postgres broadcasts it. There is no session id and no user id to destructure
 * because the table holds neither — that is what makes this row safe to put on
 * the opponent's screen.
 */
type CompetitionEventRow = {
    id: string
    competition_id: string
    actor_slot: PlayerSlot
    event_type: CompetitionEventType
    category: WorkoutCategory | null
    p1_points: number
    p2_points: number
    iso_year: number
    iso_week: number
    created_at: string
}

export function useCompetitionEvents({
    competition,
    thisWeek,
}: {
    competition: CompetitionContext
    thisWeek: WeekScore
}): UseCompetitionEventsResult {
    const [week, setWeek] = useState<WeekScore>(thisWeek)
    const [toasts, setToasts] = useState<ArenaToast[]>(NO_TOASTS)
    /**
     * Bare, and unguarded on purpose. This is the house pattern
     * (activity-form.tsx:57), the Arena is a client component under the app
     * router so the context always exists, and a deploy that somehow lost it
     * should fail loudly here rather than quietly dropping the reconnect
     * refresh. Unit tests that render an Arena component outside a router mock
     * `next/navigation`, exactly as page.test.tsx and bottom-nav.test.tsx do.
     */
    const router = useRouter()

    /**
     * Read from inside the subscription callback, which is built once per
     * competition. Without these, every re-render that changed a display name
     * or a point would tear the channel down and open a new one.
     */
    const contextRef = useRef(competition)
    const weekRef = useRef(week)
    useEffect(() => {
        contextRef.current = competition
        weekRef.current = week
    })

    // The prop is the server's truth. A navigation or a router.refresh() gives
    // us a fresh one, and it must win over whatever the live layer accumulated.
    // Adjusted during render rather than in an effect, React's documented
    // pattern for state derived from a changed prop: an effect would commit
    // one frame of the stale week first (react-hooks/set-state-in-effect).
    const [seededFrom, setSeededFrom] = useState<WeekScore>(thisWeek)
    if (seededFrom !== thisWeek) {
        setSeededFrom(thisWeek)
        setWeek(thisWeek)
    }

    const dismiss = useCallback((id: string) => {
        setToasts((current) => current.filter((toast) => toast.id !== id))
    }, [])

    const competitionId = competition.competitionId

    useEffect(() => {
        // Nobody to hear from. Opening a channel here would burn a realtime
        // connection on every non-competing user in the app.
        if (!competitionId) return

        type BrowserClient = ReturnType<typeof createClient>

        let supabase: BrowserClient | null = null
        let channel: ReturnType<BrowserClient['channel']> | null = null

        function apply(row: CompetitionEventRow) {
            /**
             * The handler is guarded end to end, for the same reason the
             * client construction below is, and it was the one link in this
             * chain that was not. It runs inside a websocket callback: a throw
             * here escapes into the realtime client rather than into an error
             * boundary, so no React tree catches it, nothing is logged where a
             * user would look, and the live layer simply stops.
             *
             * What could throw is not hypothetical. `event_type` and
             * `actor_slot` are Postgres columns, so their values are policed by
             * the database — the CHECK at 20260820000000:21 — and not by
             * TypeScript. A row outside those constraints arrives here fully
             * typed and entirely wrong.
             *
             * Same trade the trigger makes in SQL and the subscribe below makes
             * in JS: a missing toast beats a blank screen.
             */
            try {
                const context = contextRef.current
                const current = weekRef.current

                /**
                 * One gate, covering both the update and the toast, for two
                 * different reasons.
                 *
                 * The update: a back-dated log scores in its own week, so writing
                 * its points in here would show a total that belongs to another
                 * month, and refreshing for it would spend a round trip re-reading
                 * the week the row is not about.
                 *
                 * The toast: every line is unqualified present tense — "juoksi
                 * kolmannen kerran tällä viikolla", "treenasi jo toista kertaa
                 * tänään", "Tilanne on nyt 3-2" — so on a screen showing THIS
                 * week it reads as a claim about this week, whichever week the
                 * row is really about. A "Viikkotavoite suoritettu" pill beside
                 * SafetyNetPips showing 1 of 3 runs does not look like news from
                 * last month; it looks like a bug.
                 *
                 * The rule underneath both halves is that a toast must never
                 * contradict the panel beside it. For an event in THIS week the
                 * panel can be brought into line — that is what the refresh below
                 * does. For an event in any other week nothing can, because this
                 * panel only ever renders the current one. Same principle, which
                 * is why it drops the toast here and resettles the panel there.
                 */
                if (row.iso_year !== current.isoYear || row.iso_week !== current.isoWeek) return

                /**
                 * Two shapes of update, chosen by what the toast about to appear
                 * actually claims — see PANEL_WIDE_EVENTS above.
                 *
                 * Score-only events take the fast path: the row carries the score,
                 * so the number moves in the same frame as the pill that announces
                 * it, with no round trip.
                 *
                 * The other two ask the server for the whole week instead. The row
                 * cannot settle `safetyNetSecured`, `outcome` or `days`, and
                 * deriving them from a partial row would be inventing state; but
                 * advancing `points` alone and leaving the rest is worse than
                 * either, because it pairs a "Viikkotavoite suoritettu" pill with
                 * pips still at 2 of 3, a bar still off-centre and an empty box in
                 * today's column, and it stays that way until the viewer
                 * navigates. One refresh moves all of it at once, a beat later.
                 *
                 * Deliberately no optimistic `points` write alongside the refresh:
                 * that would put the score ahead of the pips beside it for the
                 * length of the round trip, which is the same disagreement in
                 * miniature.
                 */
                if (PANEL_WIDE_EVENTS.has(row.event_type)) {
                    router.refresh()
                } else {
                    setWeek((previous) => ({
                        ...previous,
                        p1: { ...previous.p1, points: row.p1_points },
                        p2: { ...previous.p2, points: row.p2_points },
                    }))
                }

                // The viewer's own workout already got feature 10's celebration on
                // the way in. Toasting it again would tell them what they just did.
                if (row.actor_slot === context.me) return

                const { title, body } = buildNotificationCopy(
                    {
                        id: row.id,
                        competitionId: row.competition_id,
                        actorSlot: row.actor_slot,
                        eventType: row.event_type,
                        category: row.category,
                        p1Points: row.p1_points,
                        p2Points: row.p2_points,
                        isoYear: row.iso_year,
                        isoWeek: row.iso_week,
                        createdAt: row.created_at,
                    },
                    { p1: context.p1.displayName, p2: context.p2.displayName },
                )

                /**
                 * Read here and not inside the updater below. React can invoke
                 * a state updater more than once and calls it on its own stack,
                 * outside this try — so a malformed `actor_slot`, which is a
                 * database value exactly as `event_type` is, threw straight
                 * past the guard from in there. An updater that closes over an
                 * already-finished value cannot.
                 */
                const accent = context[row.actor_slot].accent

                /**
                 * Oldest out, and the same event never twice. Realtime can redeliver
                 * an INSERT after a reconnect, and the event id IS the toast id: a
                 * second copy would put two React children under one key, and
                 * `dismiss` would then remove both at once. The id check is what
                 * prevents that — reusing the id alone never did.
                 */
                setToasts((current) => {
                    if (current.some((toast) => toast.id === row.id)) return current

                    return [...current, { id: row.id, title, body, accent }].slice(
                        -MAX_VISIBLE_TOASTS,
                    )
                })
            } catch {
                // Nothing to report and nothing to retry: the server-rendered
                // score is still on screen, and the next event still arrives.
            }
        }

        // Realtime does not backfill, so a drop means events may have been
        // missed entirely rather than merely delayed.
        let missedSomething = false

        /**
         * Setting the channel up is allowed to fail. A browser client that
         * cannot be constructed, or a websocket that will not open, costs the
         * live updates — it must not cost the Arena, which has already been
         * rendered from server data by the time this runs. Same trade as the
         * event trigger: a missing toast beats a blank screen.
         */
        try {
            supabase = createClient()
            /**
             * Assigned before the chain, not after it. `.channel()` registers
             * with the client the moment it is called; if `.on()` or
             * `.subscribe()` then threw, a `channel` still holding null would
             * leave that registration with nothing to remove it on unmount.
             */
            channel = supabase.channel(`competition_events:${competitionId}`)
            channel
                .on(
                    'postgres_changes',
                    {
                        event: 'INSERT',
                        schema: 'public',
                        table: 'competition_events',
                        // Server-side. Filtering in the callback instead would
                        // ship every competition's events to every client and
                        // call it privacy.
                        filter: `competition_id=eq.${competitionId}`,
                    },
                    (payload: { new: CompetitionEventRow }) => apply(payload.new),
                )
                .subscribe((status: string) => {
                    if (
                        status === 'CHANNEL_ERROR' ||
                        status === 'TIMED_OUT' ||
                        status === 'CLOSED'
                    ) {
                        missedSomething = true
                        return
                    }

                    /**
                     * Re-read the week from the server rather than replaying
                     * what was missed. The FR is explicit that missed toasts
                     * are not backfilled — a burst of stale celebrations on
                     * reconnect is worse than none, and the score is what
                     * actually matters.
                     */
                    if (status === 'SUBSCRIBED' && missedSomething) {
                        missedSomething = false
                        router.refresh()
                    }
                })
        } catch {
            // Deliberately falls through to the cleanup below rather than
            // returning: whatever was registered before the throw still has to
            // come off the client on unmount.
        }

        return () => {
            if (supabase && channel) supabase.removeChannel(channel)
        }
    }, [competitionId, router])

    return { week, toasts, dismiss }
}
