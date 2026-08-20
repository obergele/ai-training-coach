import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { TugOfWarBar } from './tug-of-war-bar'

// Contract under test:
// `position` is VIEWER-RELATIVE: -1 means the left player (always the viewer)
// dominates, +1 the right player, 0 even. The fill grows outward from centre.
//
// It grows by scaling, not by resizing. The fill span is always mounted and
// always covers the whole bar; `scaleX` is the fraction of the bar it actually
// occupies, and the `translateX` pins its inner edge to the centre line. An
// even score is scaleX(0) — an invisible fill, not an absent one.

const base = { leftAccent: 'cyan' as const, rightAccent: 'lime' as const }

const realMatchMedia = window.matchMedia

function mockReducedMotion(reduced: boolean) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: reduced && query.includes('reduce'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    })) as never
}

// Without this, the last test to call mockReducedMotion leaks its preference
// into every test that runs after it.
afterEach(() => {
    window.matchMedia = realMatchMedia
})

describe('TugOfWarBar fill', () => {
    it('collapses the fill to nothing when the score is even', () => {
        render(<TugOfWarBar position={0} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({
            transform: 'translateX(0%) scaleX(0)',
        })
    })

    it('fills leftward when the left player dominates', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill).toHaveAttribute('data-side', 'left')
        expect(fill).toHaveStyle({ transform: 'translateX(-12.5%) scaleX(0.25)' })
    })

    it('fills rightward when the right player dominates', () => {
        render(<TugOfWarBar position={1} leftAccent="cyan" rightAccent="lime" />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill).toHaveAttribute('data-side', 'right')
        expect(fill).toHaveStyle({ transform: 'translateX(25%) scaleX(0.5)' })
    })

    it('carries the left accent when the left player dominates', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-accent', 'cyan')
    })

    it('carries the right accent when the right player dominates', () => {
        render(<TugOfWarBar position={0.5} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-accent', 'lime')
    })

    // The wave's constraint is transform and opacity only. This is the bar the
    // constraint was written for: the 500ms move is the feature's headline
    // animation, on a 360px phone, one frame after a navigation.
    it('never animates a layout property', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill.className).toContain('transition-transform')
        expect(fill.style.width).toBe('')
        expect(fill.style.left).toBe('')
        expect(fill.style.right).toBe('')
    })

    it('clamps a position below -1', () => {
        render(<TugOfWarBar position={-4} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({
            transform: 'translateX(-25%) scaleX(0.5)',
        })
    })

    it('clamps a position above 1', () => {
        render(<TugOfWarBar position={9} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({
            transform: 'translateX(25%) scaleX(0.5)',
        })
    })

    it('treats a non-finite position as even', () => {
        render(<TugOfWarBar position={Number.NaN} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({
            transform: 'translateX(0%) scaleX(0)',
        })
    })
})

describe('TugOfWarBar frozen and secured states', () => {
    it('shows no centre line while live', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.queryByTestId('tug-centre-line')).not.toBeInTheDocument()
    })

    it('shows the starting centre line when frozen', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" frozen />)

        expect(screen.getByTestId('tug-centre-line')).toBeInTheDocument()
        expect(screen.getByTestId('tug-bar')).toHaveAttribute('data-frozen', 'true')
    })

    it('disables the transition when frozen', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" frozen />)

        expect(screen.getByTestId('tug-fill').className).not.toContain('transition')
    })

    it('freezes at centre when the tie condition is secured', () => {
        render(<TugOfWarBar position={-1} leftAccent="cyan" rightAccent="lime" tieSecured />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({
            transform: 'translateX(0%) scaleX(0)',
        })
        expect(screen.getByTestId('tug-bar')).toHaveAttribute('data-tie-secured', 'true')
    })
})

describe('TugOfWarBar desaturation', () => {
    it('desaturates for the Last Week loser', () => {
        render(<TugOfWarBar position={0.4} leftAccent="cyan" rightAccent="lime" desaturated />)

        expect(screen.getByTestId('tug-bar')).toHaveAttribute('data-desaturated', 'true')
    })
})

describe('TugOfWarBar dopamine hook', () => {
    it('starts at the pre-log position, then settles on the real one', async () => {
        mockReducedMotion(false)
        const first = render(<TugOfWarBar {...base} position={0.4} animateFrom={0.2} />)
        const fill = screen.getByTestId('tug-fill')
        const initial = fill.style.transform
        expect(initial).toBe('translateX(5%) scaleX(0.1)')
        await waitFor(() => expect(fill.style.transform).not.toBe(initial))
        // Unmount before the comparison render: RTL's default queries search
        // the whole document.body, so two live renders would make 'tug-fill'
        // ambiguous.
        first.unmount()

        // Settles exactly where a plain render would have painted it.
        const { getByTestId } = render(<TugOfWarBar {...base} position={0.4} />)
        expect(fill.style.transform).toBe(getByTestId('tug-fill').style.transform)
    })

    // The two celebrations that matter most both touch dead centre: the week's
    // first workout (0-0 to 1-0) starts there and a tie (2-3 to 3-3) ends
    // there. The fill used to be rendered only when it had some width, so the
    // first case had no span on its opening frame — and a freshly inserted
    // element has no previous computed value to interpolate from, so the bar
    // popped rather than sliding — while the second removed the span outright
    // instead of shrinking it back to centre.
    it('keeps the fill mounted through a celebration that starts at centre', async () => {
        mockReducedMotion(false)
        render(<TugOfWarBar {...base} position={-1} animateFrom={0} />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill.style.transform).toBe('translateX(0%) scaleX(0)')

        await waitFor(() => expect(fill.style.transform).toBe('translateX(-25%) scaleX(0.5)'))
        expect(fill).toBeInTheDocument()
    })

    it('keeps the fill mounted through a celebration that ends at centre', async () => {
        mockReducedMotion(false)
        render(<TugOfWarBar {...base} position={0} animateFrom={-1} />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill.style.transform).toBe('translateX(-25%) scaleX(0.5)')

        await waitFor(() => expect(fill.style.transform).toBe('translateX(0%) scaleX(0)'))
        expect(fill).toBeInTheDocument()
    })

    it('paints the final position immediately when animateFrom is absent', () => {
        render(<TugOfWarBar {...base} position={0.4} />)

        expect(screen.getByTestId('tug-fill').style.transform).toBe('translateX(10%) scaleX(0.2)')
    })

    it('ignores animateFrom under reduced motion, painting the final position at once', () => {
        mockReducedMotion(true)
        const first = render(<TugOfWarBar {...base} position={0.4} animateFrom={0.2} />)
        const transform = screen.getByTestId('tug-fill').style.transform
        first.unmount()

        const { getByTestId } = render(<TugOfWarBar {...base} position={0.4} />)
        expect(transform).toBe(getByTestId('tug-fill').style.transform)
    })
})

// Regression guard for the freeze this bar shipped with. The rendered position
// was a useState copy of `position` that only re-synced inside the animating
// branch, so an ordinary render (animateFrom undefined) and every
// reduced-motion render pinned the bar at its mount position for the whole
// session. New points reach this component as a PROP change and never as a
// remount — arena-tabs keeps all three panels mounted and feeds This Week from
// the realtime hook — so an opponent's workout moved the toast and left the
// bar behind it.
describe('TugOfWarBar follows its props', () => {
    it('follows a position change on a mount that never animated', () => {
        mockReducedMotion(false)
        const { rerender } = render(<TugOfWarBar {...base} position={-0.5} />)
        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'left')

        rerender(<TugOfWarBar {...base} position={0.5} />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill).toHaveAttribute('data-side', 'right')
        expect(fill).toHaveAttribute('data-accent', 'lime')
        expect(fill).toHaveStyle({ transform: 'translateX(12.5%) scaleX(0.25)' })
    })

    it('follows a position change under reduced motion', () => {
        mockReducedMotion(true)
        const { rerender } = render(<TugOfWarBar {...base} position={-0.5} />)
        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'left')

        rerender(<TugOfWarBar {...base} position={0.5} />)

        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'right')
    })

    it('follows a position change that lands after the celebration settled', async () => {
        mockReducedMotion(false)
        const { rerender } = render(<TugOfWarBar {...base} position={0.4} animateFrom={0.2} />)
        const fill = screen.getByTestId('tug-fill')
        await waitFor(() => expect(fill.style.transform).toBe('translateX(10%) scaleX(0.2)'))

        rerender(<TugOfWarBar {...base} position={-0.4} animateFrom={0.2} />)

        expect(fill).toHaveStyle({ transform: 'translateX(-10%) scaleX(0.2)' })
    })
})
