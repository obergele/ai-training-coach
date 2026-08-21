'use client'

import { useEffect, useState } from 'react'
import { ArenaToastStack } from '@/components/arena/arena-toast'
import type { CompetitionContext, WeekScore, YearGrid } from '@/utils/competition/types'
import { AllTimePanel } from './all-time-panel'
import { ARENA_TABS, type ArenaTab } from './arena-tab'
import type { CelebrateMode } from './celebrate-mode'
import { LastWeekPanel } from './last-week-panel'
import { panelId, SegmentedTabs, tabId } from './segmented-tabs'
import { ThisWeekPanel } from './this-week-panel'
import { useCompetitionEvents } from './use-competition-events'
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
    /**
     * Set when this page load followed the player's own win-condition action,
     * so This Week can run its celebration once on mount. Consumed at mount
     * from this server-rendered prop, not read back out of the URL -- see the
     * URL-sync effect below for why that direction only goes one way.
     */
    celebrate: CelebrateMode | null
}

export function ArenaTabs({
    initialTab,
    competition,
    thisWeek,
    lastWeek,
    yearGrid,
    celebrate,
}: ArenaTabsProps) {
    const [tab, setTab] = useState<ArenaTab>(initialTab)
    const index = ARENA_TABS.indexOf(tab)
    const swipe = useSwipe(index, ARENA_TABS.length, (next) => setTab(ARENA_TABS[next]))
    const { week: liveThisWeek, toasts, dismiss } = useCompetitionEvents({ competition, thisWeek })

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
            /**
             * This component is the ONLY writer of the Arena's query string, and
             * `celebrate` is stripped here rather than by feature 10's hook for
             * exactly that reason. Two components calling replaceState would race
             * on this 150ms timer: whether the flag survived a refresh would
             * depend on which fired first, which no unit test would catch.
             *
             * Stripping unconditionally is safe because the flag is consumed at
             * mount, from the server-rendered prop -- not read back out of the URL.
             */
            params.delete('celebrate')
            window.history.replaceState(null, '', `/arena?${params.toString()}`)
        }, URL_SYNC_DEBOUNCE_MS)

        return () => window.clearTimeout(timer)
    }, [tab])

    return (
        /**
         * The min-height and the `flex-1` below are load-bearing, not styling.
         *
         * The pointer handlers live on the swipe container, so that element IS
         * the gesture surface — a touch outside its box reaches no handler at
         * all. Sized to its content it was a 116px strip at the top of an 839px
         * phone screen, 14% of the viewport, and every swipe a thumb made
         * lower down landed on <main> and did nothing. Stretching it to the
         * space below the tab control is what makes the gesture reachable.
         *
         * `svh` rather than `vh`: on Android Chrome `vh` is the height with the
         * URL bar hidden, so a `vh` box is taller than the visible page until
         * the user scrolls. The subtracted 5rem is the page's top padding plus
         * the fixed bottom nav — everything else is ours.
         *
         * The nav clearance is `pb-24` on the swipe container rather than on the
         * page wrapper, so the 6rem of space above the nav sits INSIDE the
         * gesture surface. Padding is part of an element's hit area; on the
         * wrapper that strip was dead, and it is exactly where a thumb rests.
         *
         * `min-h` and `flex-1`, never a fixed height: a flex item keeps
         * `min-height: auto`, so when features 07-09 put real content in these
         * panels the surface grows with it instead of `overflow-hidden`
         * clipping it.
         */
        <div className="flex min-h-[calc(100svh-5rem)] flex-col gap-4">
            <ArenaToastStack toasts={toasts} onDismiss={dismiss} />

            <SegmentedTabs value={tab} onValueChange={setTab} />

            <div data-testid="arena-swipe" className="flex-1 overflow-hidden pb-24 touch-pan-y" {...swipe}>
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
                                <ThisWeekPanel
                                    competition={competition}
                                    thisWeek={liveThisWeek}
                                    celebrate={celebrate}
                                />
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
