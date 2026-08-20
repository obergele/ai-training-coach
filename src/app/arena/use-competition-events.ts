'use client'

import type { ArenaToast } from '@/components/arena/arena-toast'
import type { CompetitionContext, WeekScore } from '@/utils/competition/types'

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
 * is what lets arena-tabs be frozen here: this stub returns the prop
 * unchanged, so the seed renders exactly what today's code renders, and when
 * Track B fills the body the file it plugs into never moves.
 */

/** Module constant: a fresh [] each render would be a new identity every time. */
const NO_TOASTS: ArenaToast[] = []

function noop() {}

export function useCompetitionEvents({
    competition,
    thisWeek,
}: {
    competition: CompetitionContext
    thisWeek: WeekScore
}): UseCompetitionEventsResult {
    void competition

    return { week: thisWeek, toasts: NO_TOASTS, dismiss: noop }
}
