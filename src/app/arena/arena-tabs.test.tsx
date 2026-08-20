import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { CompetitionContext, WeekScore, YearGrid } from '@/utils/competition/types'
import { ArenaTabs, URL_SYNC_DEBOUNCE_MS } from './arena-tabs'

const competition = {
    competitionId: 'comp-1',
    timezone: 'Europe/Helsinki',
    startedOn: '2026-01-05',
    me: 'p1',
    p1: { displayName: 'Ada', accent: 'cyan' },
    p2: { displayName: 'Linus', accent: 'lime' },
} as CompetitionContext

const week = { isoYear: 2026, isoWeek: 24 } as WeekScore
const grid = { isoYear: 2026, weeks: [] } as unknown as YearGrid

function renderTabs(initialTab: 'last-week' | 'this-week' | 'all-time' = 'this-week') {
    return render(
        <ArenaTabs
            initialTab={initialTab}
            competition={competition}
            thisWeek={week}
            lastWeek={week}
            yearGrid={grid}
        />,
    )
}

function swipe(dx: number, dy = 0) {
    const track = screen.getByTestId('arena-swipe')

    fireEvent.pointerDown(track, { clientX: 200, clientY: 300 })
    fireEvent.pointerUp(track, { clientX: 200 + dx, clientY: 300 + dy })
}

let replaceState: ReturnType<typeof vi.spyOn>

beforeEach(() => {
    replaceState = vi.spyOn(window.history, 'replaceState').mockImplementation(() => {})
})

afterEach(() => {
    vi.restoreAllMocks()
    vi.useRealTimers()
})

describe('ArenaTabs', () => {
    it('opens on the initial tab', () => {
        renderTabs('all-time')

        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute('aria-selected', 'true')
    })

    // The whole point of the shell: all three panels are already here, so a
    // tab change needs no fetch and no render from the server.
    it('mounts all three panels at once', () => {
        renderTabs()

        expect(screen.getByTestId('last-week-panel')).toBeInTheDocument()
        expect(screen.getByTestId('this-week-panel')).toBeInTheDocument()
        expect(screen.getByTestId('all-time-panel')).toBeInTheDocument()
    })

    it('hides the inactive panels from assistive tech', () => {
        renderTabs()

        const panels = screen.getAllByRole('tabpanel', { hidden: true })
        const hidden = panels.filter((panel) => panel.getAttribute('aria-hidden') === 'true')

        expect(hidden).toHaveLength(2)
    })

    it('switches tabs on a tap', async () => {
        renderTabs()

        await userEvent.click(screen.getByRole('tab', { name: 'ALL-TIME' }))

        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute('aria-selected', 'true')
        expect(screen.getByRole('tab', { name: 'THIS WEEK' })).toHaveAttribute('aria-selected', 'false')
    })

    it('moves one tab forward on a left swipe', () => {
        renderTabs()

        swipe(-80)

        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute('aria-selected', 'true')
    })

    it('moves one tab back on a right swipe', () => {
        renderTabs()

        swipe(80)

        expect(screen.getByRole('tab', { name: 'LAST WEEK' })).toHaveAttribute('aria-selected', 'true')
    })

    it('does nothing when swiping past the last tab', () => {
        renderTabs('all-time')

        swipe(-80)

        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute('aria-selected', 'true')
    })

    it('ignores a vertical drag', () => {
        renderTabs()

        swipe(-80, 200)

        expect(screen.getByRole('tab', { name: 'THIS WEEK' })).toHaveAttribute('aria-selected', 'true')
    })

    it('translates the track by one panel width per tab', () => {
        renderTabs('all-time')

        expect(screen.getByTestId('arena-track')).toHaveStyle({ transform: 'translateX(-200%)' })
    })

    // F3: without touch-action: pan-y, a real touch browser arbitrates a
    // vertically-drifting swipe to the page scroller and fires pointercancel,
    // silently discarding the gesture. jsdom cannot exercise that arbitration
    // itself, so this only proves the class that tells the browser to leave
    // vertical panning to the page while horizontal gestures reach us.
    it('sets touch-action so vertical scroll survives while horizontal swipes reach the handlers', () => {
        renderTabs()

        expect(screen.getByTestId('arena-swipe')).toHaveClass('touch-pan-y')
    })

    // replaceState, not pushState, and not router.replace: the first would
    // make every swipe a back-button step, the last would refetch the route's
    // RSC payload and break "no network request on tab change".
    it('writes the tab into the URL without a history entry', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        renderTabs()

        await user.click(screen.getByRole('tab', { name: 'ALL-TIME' }))
        await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)

        expect(replaceState).toHaveBeenCalledWith(null, '', '/arena?tab=all-time')
    })

    it('writes the URL once for a burst of tab changes', async () => {
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        renderTabs()
        replaceState.mockClear()

        await user.click(screen.getByRole('tab', { name: 'ALL-TIME' }))
        await user.click(screen.getByRole('tab', { name: 'LAST WEEK' }))
        await user.click(screen.getByRole('tab', { name: 'THIS WEEK' }))
        await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)

        expect(replaceState).toHaveBeenCalledTimes(1)
        expect(replaceState).toHaveBeenCalledWith(null, '', '/arena?tab=this-week')
    })
})
