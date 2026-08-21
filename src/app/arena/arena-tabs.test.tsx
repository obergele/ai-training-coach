import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeCompetition, makeWeekScore, makeYearGrid } from '@/test/arena-fixtures'
import { ArenaTabs, URL_SYNC_DEBOUNCE_MS } from './arena-tabs'

/**
 * ArenaTabs mounts feature 11's live-events hook, which calls `useRouter()` and
 * builds a browser Supabase client. Neither exists in a unit test: there is no
 * app-router context and the public Supabase env vars are absent, and the real
 * functions throw rather than degrade. Mocking the two modules is the house
 * pattern — page.test.tsx, bottom-nav.test.tsx and seed-activities.test.ts all
 * do exactly this — and it keeps the guard in the test rather than in the
 * render path of a shipped screen.
 */
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }) }))

vi.mock('@/utils/supabase/client', () => {
    type Chainable = { on: () => Chainable; subscribe: () => Chainable }

    const channel = {} as Chainable
    channel.on = () => channel
    channel.subscribe = () => channel

    return {
        createClient: () => ({ channel: () => channel, removeChannel: () => {} }),
    }
})

const competition = makeCompetition()
const week = makeWeekScore()
const grid = makeYearGrid()

/**
 * Every prop `ArenaTabs` takes except `initialTab`, which each test picks
 * explicitly. Spread it and override just the field a test cares about,
 * rather than repeating the full prop list per call site.
 */
const baseProps = {
    initialTab: 'this-week' as const,
    competition,
    thisWeek: week,
    lastWeek: week,
    yearGrid: grid,
    celebrate: null,
}

function renderTabs(initialTab: 'last-week' | 'this-week' | 'all-time' = 'this-week') {
    return render(<ArenaTabs {...baseProps} initialTab={initialTab} />)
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
    // A couple of tests navigate the jsdom window via the real pushState to
    // set up window.location.search; put it back so it can't leak into a
    // later test in this file.
    window.history.pushState(null, '', '/arena')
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

    // F6: without a tab stop, a keyboard user who switches tabs has no way to
    // reach the panel's own content. Inactive panels stay out of the tab
    // order entirely -- `inert` already handles that.
    it('makes the active tabpanel a keyboard tab stop and leaves inactive panels out of the tab order', () => {
        renderTabs()

        const panels = screen.getAllByRole('tabpanel', { hidden: true })
        const active = panels.find((panel) => panel.getAttribute('aria-hidden') !== 'true')
        const inactive = panels.filter((panel) => panel !== active)

        expect(active).toHaveAttribute('tabindex', '0')
        for (const panel of inactive) {
            expect(panel).not.toHaveAttribute('tabindex')
        }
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

    // Regression for the 2026-08-20 Android report. The gesture logic was fine
    // and touch-action was correct — but the element carrying the pointer
    // handlers hugged its content, so on a 412x839 phone it was a 116px strip
    // at the top of the screen, 14% of the viewport. A touch anywhere else
    // landed on <main>, where no handler exists, and nothing happened.
    // Measured: elementFromPoint at the screen's centre returned MAIN, and a
    // real touch swipe there delivered zero events to the container.
    //
    // jsdom has no layout engine, so this asserts the CSS that produces the
    // geometry rather than the geometry itself. It cannot prove the surface is
    // big enough; it only stops the sizing being dropped silently again.
    it('sizes the swipe surface to fill the screen rather than the panel content', () => {
        renderTabs()

        const swipe = screen.getByTestId('arena-swipe')

        expect(swipe.className).toContain('flex-1')
        expect(swipe.parentElement?.className).toMatch(/min-h-/)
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

    // F5: a deep link like /arena?tab=this-week&notif=abc must keep `notif`
    // after the debounced write, not just `tab` -- feature 12 sends links
    // exactly like this.
    it('preserves other query parameters when writing the tab into the URL', async () => {
        window.history.pushState(null, '', '/arena?notif=abc&tab=last-week')
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        renderTabs('last-week')

        await user.click(screen.getByRole('tab', { name: 'ALL-TIME' }))
        await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)

        expect(replaceState).toHaveBeenCalledWith(null, '', '/arena?notif=abc&tab=all-time')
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

    // F7/AC10: "no new history entry per swipe" is only proven if something
    // asserts the wrong call never happens, not just that the right one does.
    // A pushState (or a router.replace, which is exercised implicitly since
    // this component never calls the router) would make every tab change a
    // back-button step and defeat the "zero network requests" requirement.
    it('never calls pushState across a burst of tab changes and swipes', async () => {
        const pushState = vi.spyOn(window.history, 'pushState').mockImplementation(() => {})
        vi.useFakeTimers({ shouldAdvanceTime: true })
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        renderTabs()

        await user.click(screen.getByRole('tab', { name: 'ALL-TIME' }))
        await user.click(screen.getByRole('tab', { name: 'LAST WEEK' }))
        swipe(-80)
        swipe(80)
        await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)

        expect(pushState).not.toHaveBeenCalled()
        expect(replaceState).toHaveBeenCalled()
    })

    // The suite's beforeEach mocks replaceState to a no-op so the other tests
    // can assert on calls without touching real navigation. These two need the
    // opposite: the actual URL, produced by the actual write, is the thing
    // under test -- so each restores the real implementation first.
    /**
     * Fake timers, and the advance wrapped in act(). Rendering with `celebrate`
     * starts This Week's celebration, which settles through a
     * requestAnimationFrame and an 80ms timeout — both call setState after this
     * render has returned, so under real timers they land outside act() and
     * React warns. Advancing them here asserts against a settled component
     * instead of one mid-animation. The URL debounce is the longer of the two
     * waits, so one advance covers both.
     */
    it('strips celebrate from the URL on the first sync, so a refresh cannot replay it', async () => {
        replaceState.mockRestore()
        window.history.replaceState(null, '', '/arena?tab=this-week&celebrate=1')
        vi.useFakeTimers({ shouldAdvanceTime: true })

        render(<ArenaTabs {...baseProps} celebrate="self" />)
        await act(async () => {
            await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)
        })

        expect(window.location.search).not.toContain('celebrate')
        expect(window.location.search).toContain('tab=this-week')
    })

    // Feature 12's deep link carries celebrate=opponent, not celebrate=1.
    // params.delete() removes by KEY, so it already handles both -- this
    // pins that rather than leaving it to inference.
    it('strips celebrate=opponent as readily as celebrate=1', async () => {
        replaceState.mockRestore()
        window.history.replaceState(null, '', '/arena?tab=this-week&celebrate=opponent')
        vi.useFakeTimers({ shouldAdvanceTime: true })

        render(<ArenaTabs {...baseProps} celebrate="opponent" />)
        await act(async () => {
            await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)
        })

        expect(window.location.search).not.toContain('celebrate')
        expect(window.location.search).toContain('tab=this-week')
    })

    it('still preserves unknown parameters, so a feature 12 deep link survives', async () => {
        replaceState.mockRestore()
        window.history.replaceState(null, '', '/arena?tab=this-week&utm_source=push')

        render(<ArenaTabs {...baseProps} />)

        await waitFor(() => {
            expect(window.location.search).toContain('utm_source=push')
        })
    })

    // The two tests above each prove one half of the same write; neither
    // proves both happen together. This is the property the seed actually
    // guarantees: celebrate stripped AND an unrelated parameter kept, in the
    // one settled URL from the one debounced write.
    it('strips celebrate while preserving an unrelated parameter in the same write', async () => {
        replaceState.mockRestore()
        window.history.replaceState(null, '', '/arena?tab=this-week&celebrate=1&utm_source=push')
        vi.useFakeTimers({ shouldAdvanceTime: true })

        render(<ArenaTabs {...baseProps} celebrate="self" />)
        // act(), for the celebration's rAF and 80ms settle -- see above.
        await act(async () => {
            await vi.advanceTimersByTimeAsync(URL_SYNC_DEBOUNCE_MS)
        })

        expect(window.location.search).toContain('utm_source=push')
        expect(window.location.search).not.toContain('celebrate')
    })
})
