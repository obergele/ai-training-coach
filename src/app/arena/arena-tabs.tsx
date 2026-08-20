'use client'

import type { CompetitionContext, WeekScore, YearGrid } from '@/utils/competition/types'
import type { ArenaTab } from './arena-tab'

/**
 * The seam between Wave 3's two tracks. Frozen in the seed commit so the
 * server page can compile before the client implementation exists.
 *
 * Every field is plain JSON — no Date, no function, no class instance — because
 * this crosses the Server→Client boundary and React must serialise it into the
 * RSC payload. The 2026-08-19 outage came from putting a lucide forwardRef in
 * such a payload; vitest cannot catch that class of bug, so Wave 3's Track C
 * proves it with a real `next build` instead.
 *
 * `thisWeek` is non-nullable: the page renders an error card instead of this
 * component when the current week fails to load. `lastWeek` and `yearGrid` are
 * nullable and their panels handle it, so one failed RPC cannot blank the
 * screen people actually open.
 */
export type ArenaTabsProps = {
    initialTab: ArenaTab
    competition: CompetitionContext
    thisWeek: WeekScore
    lastWeek: WeekScore | null
    yearGrid: YearGrid | null
}

/** Stub. Wave 3 Track B replaces this body wholesale; the signature is frozen. */
export function ArenaTabs({ initialTab }: ArenaTabsProps) {
    return <div data-testid="arena-tabs" data-initial-tab={initialTab} />
}
