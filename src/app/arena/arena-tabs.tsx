'use client'

import { useEffect, useState } from 'react'
import type { CompetitionContext, WeekScore, YearGrid } from '@/utils/competition/types'
import { AllTimePanel } from './all-time-panel'
import { ARENA_TABS, type ArenaTab } from './arena-tab'
import { LastWeekPanel } from './last-week-panel'
import { panelId, SegmentedTabs, tabId } from './segmented-tabs'
import { ThisWeekPanel } from './this-week-panel'
import { useSwipe } from './use-swipe'

/** Long enough that a burst of swipes writes the URL once, short enough to feel immediate. */
export const URL_SYNC_DEBOUNCE_MS = 150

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

export function ArenaTabs({ initialTab, competition, thisWeek, lastWeek, yearGrid }: ArenaTabsProps) {
    const [tab, setTab] = useState<ArenaTab>(initialTab)
    const index = ARENA_TABS.indexOf(tab)
    const swipe = useSwipe(index, ARENA_TABS.length, (next) => setTab(ARENA_TABS[next]))

    /**
     * The URL is an output, not an input, after first render — this component
     * never reads `useSearchParams()`, which would couple it to a value it just
     * wrote. `window.history.replaceState` rather than `router.replace`: the
     * router call is a real navigation and would refetch this route's RSC
     * payload, which the spec forbids. `replace` rather than `push` so a burst
     * of swipes does not fill the back stack.
     *
     * Built from the current `window.location.search` rather than a bare
     * `?tab=<value>` template, so any other parameter already on the URL — a
     * feature 12 push-notification deep link, say — survives the write
     * instead of being silently dropped 150ms after load.
     */
    useEffect(() => {
        const timer = window.setTimeout(() => {
            const params = new URLSearchParams(window.location.search)
            params.set('tab', tab)
            window.history.replaceState(null, '', `/arena?${params.toString()}`)
        }, URL_SYNC_DEBOUNCE_MS)

        return () => window.clearTimeout(timer)
    }, [tab])

    return (
        <div className="flex flex-col gap-4">
            <SegmentedTabs value={tab} onValueChange={setTab} />

            <div data-testid="arena-swipe" className="overflow-hidden touch-pan-y" {...swipe}>
                <div
                    data-testid="arena-track"
                    className="flex transition-transform duration-200 ease-out"
                    style={{ transform: `translateX(-${index * 100}%)` }}
                >
                    {ARENA_TABS.map((each) => (
                        <div
                            key={each}
                            id={panelId(each)}
                            role="tabpanel"
                            aria-labelledby={tabId(each)}
                            aria-hidden={each !== tab}
                            inert={each !== tab}
                            // Only the active panel gets a tab stop. Inactive
                            // panels are `inert`, which already removes them
                            // from the tab order — no tabIndex on those.
                            tabIndex={each === tab ? 0 : undefined}
                            className="w-full shrink-0"
                        >
                            {each === 'last-week' && (
                                <LastWeekPanel competition={competition} lastWeek={lastWeek} />
                            )}
                            {each === 'this-week' && (
                                <ThisWeekPanel competition={competition} thisWeek={thisWeek} />
                            )}
                            {each === 'all-time' && (
                                <AllTimePanel competition={competition} yearGrid={yearGrid} />
                            )}
                        </div>
                    ))}
                </div>
            </div>
        </div>
    )
}
