'use client'

import { useCallback, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import type { ArenaToast } from '@/components/arena/arena-toast'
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
 * Three pills stack to about 200px, which is what the bottom-anchored stack
 * fits above the nav on a 360x640 screen without reaching the hero. Measured in
 * a browser, not assumed.
 */
const MAX_TOASTS = 3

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
    useEffect(() => {
        setWeek(thisWeek)
    }, [thisWeek])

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
            const context = contextRef.current
            const current = weekRef.current

            /**
             * One gate, covering both the score and the toast, for two
             * different reasons.
             *
             * The score: a back-dated log scores in its own week, so applying
             * it here would show a total that belongs to another month.
             *
             * The toast: every §6 line is unqualified present tense — "just
             * finished their 3rd RUN", "logged their second session today",
             * "The score is now 3-2" — so on a screen showing THIS week it
             * reads as a claim about this week, whichever week the row is
             * really about. A "Shield Activated" pill beside SafetyNetPips
             * showing 1 of 3 runs does not look like news from last month; it
             * looks like a bug.
             */
            if (row.iso_year !== current.isoYear || row.iso_week !== current.isoWeek) return

            /**
             * The live layer advances the SCORE and nothing else. An event
             * carries a points snapshot but no run/gym counts and no day
             * breakdown, so deriving `safetyNetSecured`, `outcome` or `days`
             * from it would mean inventing state out of a partial row. Those
             * resettle on the next navigation or router.refresh(); the score
             * and the toast are the parts that have to be instant.
             */
            setWeek((previous) => ({
                ...previous,
                p1: { ...previous.p1, points: row.p1_points },
                p2: { ...previous.p2, points: row.p2_points },
            }))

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
             * Oldest out, and the same event never twice. Realtime can redeliver
             * an INSERT after a reconnect, and the event id IS the toast id: a
             * second copy would put two React children under one key, and
             * `dismiss` would then remove both at once. The id check is what
             * prevents that — reusing the id alone never did.
             */
            setToasts((current) => {
                if (current.some((toast) => toast.id === row.id)) return current

                return [
                    ...current,
                    { id: row.id, title, body, accent: context[row.actor_slot].accent },
                ].slice(-MAX_TOASTS)
            })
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
