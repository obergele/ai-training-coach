import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act } from 'react'
import { renderToString } from 'react-dom/server'
import { hydrateRoot, type Root } from 'react-dom/client'
import { makeCompetition, makeDays, makePlayerWeek, makeWeekScore } from '@/test/arena-fixtures'
import { ThisWeekPanel } from './this-week-panel'

/**
 * The gap that let Wave 6 ship a deep link that never animated.
 *
 * Every other celebration test renders with Testing Library's `render`, which
 * uses createRoot -- so the whole suite had never once exercised
 * useSyncExternalStore's SERVER snapshot. usePrefersReducedMotion deliberately
 * answers "reduced" there, so a hydrating render reads `reduced = true`, the
 * celebration gate returns null, and any latch that takes its value on the
 * first render is spent before React corrects the preference.
 *
 * Feature 10 never hit it: its celebration arrives by router.push from the log
 * form, a client-side navigation with no hydration in it. Feature 12's push
 * notification is a service worker opening or navigating a window, which is
 * always a full document load -- so the deep link takes exactly the path
 * nothing tested.
 *
 * These tests hydrate for real. If the celebration ever stops surviving SSR
 * again, this is what says so.
 */

const ada = makePlayerWeek({
    slot: 'p1',
    displayName: 'Ada',
    accent: 'cyan',
    days: makeDays({ 0: ['RUN'], 1: ['RUN'], 2: ['RUN'], 3: ['GYM'] }),
})

const linus = makePlayerWeek({
    slot: 'p2',
    displayName: 'Linus',
    accent: 'lime',
    // Three points, so the count-up start (2) is unmistakable.
    days: makeDays({ 0: ['TENNIS'], 1: ['TENNIS'], 2: ['TENNIS'] }),
})

let root: Root | null = null
let container: HTMLElement | null = null

function panel(celebrate: 'self' | 'opponent') {
    return (
        <ThisWeekPanel
            competition={makeCompetition({ me: 'p1' })}
            thisWeek={makeWeekScore({ p1: ada, p2: linus })}
            celebrate={celebrate}
        />
    )
}

/** Server-render, put the HTML in the document, then hydrate it -- the exact
 *  sequence a push notification's openWindow/navigate produces. */
async function serverRenderThenHydrate(celebrate: 'self' | 'opponent') {
    const html = renderToString(panel(celebrate))

    container = document.createElement('div')
    container.innerHTML = html
    document.body.appendChild(container)

    await act(async () => {
        root = hydrateRoot(container!, panel(celebrate))
    })

    return { html }
}

beforeEach(() => {
    // The user has NOT asked for reduced motion. Everything below is about the
    // server being unable to know that, not about the preference itself.
    window.matchMedia = vi.fn().mockImplementation((q: string) => ({
        matches: false,
        media: q,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    })) as never
})

afterEach(() => {
    if (root) act(() => root!.unmount())
    container?.remove()
    root = null
    container = null
    vi.restoreAllMocks()
})

describe('a celebration delivered by SSR', () => {
    // The Wave 5 guarantee that must NOT regress: the server paints the final
    // score, never the animation's start state, so a reduced-motion user is
    // never shown the change they opted out of.
    it('server-renders the final score, not the count-up start state', async () => {
        const { html } = await serverRenderThenHydrate('opponent')

        // Points are derived from `days`: Ada 4, Linus 3.
        expect(html).toContain('data-testid="hero-right-points"')
        expect(html).toMatch(/hero-right-points[^>]*>3</)
        expect(html).toMatch(/hero-left-points[^>]*>4</)
        expect(html).not.toContain('data-celebrating')
    })

    it('still plays the opponent celebration once hydrated', async () => {
        await serverRenderThenHydrate('opponent')

        const right = container!.querySelector('[data-testid="hero-right-points"]')
        expect(right).toHaveAttribute('data-celebrating', 'true')
    })

    it('counts the opponent digit up from one below after hydration', async () => {
        await serverRenderThenHydrate('opponent')

        const right = container!.querySelector('[data-testid="hero-right-points"]')
        // Linus is on 3; the count-up starts at 2 and lands on 3.
        expect(right).toHaveTextContent('2')
    })

    it('still plays the self celebration when the viewer scored', async () => {
        await serverRenderThenHydrate('self')

        const left = container!.querySelector('[data-testid="hero-left-points"]')
        expect(left).toHaveAttribute('data-celebrating', 'true')
    })
})
