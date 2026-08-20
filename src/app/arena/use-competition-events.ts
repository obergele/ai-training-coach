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

/** Three is what fits above the hero on a 360px screen without covering it. */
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

/**
 * `useRouter()` throws rather than returning null when no app-router context is
 * mounted. Every consumer of this hook is inside the real Arena, where one
 * always is — but a reconnect refresh is a nice-to-have, and the same trade the
 * event trigger was approved on applies here: the live layer must never be the
 * reason the Arena fails to render. A missed refresh is recoverable; a screen
 * that throws on mount is not.
 *
 * `useContext` has already run by the time the invariant throws, so this calls
 * exactly one hook on every render and the hook order never varies.
 */
function useOptionalRouter(): { refresh: () => void } | null {
    try {
        return useRouter()
    } catch {
        return null
    }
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
    const router = useOptionalRouter()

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
             * One gate, covering both the score and the toast. A back-dated log
             * scores in its own week: rewriting the visible score with it would
             * show a total that belongs to another month, and the copy quotes
             * that score out loud ("The score is now 3-2"), so a toast for
             * another week would state a number that is false on this screen.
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

            // Oldest out. The event id is the toast id, so a duplicate delivery
            // cannot stack the same celebration twice under a different key.
            setToasts((current) =>
                [
                    ...current,
                    { id: row.id, title, body, accent: context[row.actor_slot].accent },
                ].slice(-MAX_TOASTS),
            )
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
            channel = supabase
                .channel(`competition_events:${competitionId}`)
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
                        router?.refresh()
                    }
                })
        } catch {
            return
        }

        return () => {
            if (supabase && channel) supabase.removeChannel(channel)
        }
    }, [competitionId, router])

    return { week, toasts, dismiss }
}
