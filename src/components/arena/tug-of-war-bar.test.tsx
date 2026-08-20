import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import { TugOfWarBar } from './tug-of-war-bar'

// Contract under test:
// `position` is VIEWER-RELATIVE: -1 means the left player (always the viewer)
// dominates, +1 the right player, 0 even. The fill grows outward from centre.

const base = { leftAccent: 'cyan' as const, rightAccent: 'lime' as const }

function mockReducedMotion(reduced: boolean) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: reduced && query.includes('reduce'),
        media: query,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
    })) as never
}

describe('TugOfWarBar fill', () => {
    it('renders no fill when the score is even', () => {
        render(<TugOfWarBar position={0} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.queryByTestId('tug-fill')).not.toBeInTheDocument()
    })

    it('fills leftward when the left player dominates', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill).toHaveAttribute('data-side', 'left')
        expect(fill).toHaveStyle({ width: '25%' })
    })

    it('fills rightward when the right player dominates', () => {
        render(<TugOfWarBar position={1} leftAccent="cyan" rightAccent="lime" />)

        const fill = screen.getByTestId('tug-fill')
        expect(fill).toHaveAttribute('data-side', 'right')
        expect(fill).toHaveStyle({ width: '50%' })
    })

    it('carries the left accent when the left player dominates', () => {
        render(<TugOfWarBar position={-0.5} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-accent', 'cyan')
    })

    it('carries the right accent when the right player dominates', () => {
        render(<TugOfWarBar position={0.5} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-accent', 'lime')
    })

    it('clamps a position below -1', () => {
        render(<TugOfWarBar position={-4} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({ width: '50%' })
    })

    it('clamps a position above 1', () => {
        render(<TugOfWarBar position={9} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.getByTestId('tug-fill')).toHaveStyle({ width: '50%' })
    })

    it('treats a non-finite position as even', () => {
        render(<TugOfWarBar position={Number.NaN} leftAccent="cyan" rightAccent="lime" />)

        expect(screen.queryByTestId('tug-fill')).not.toBeInTheDocument()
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

        expect(screen.queryByTestId('tug-fill')).not.toBeInTheDocument()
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
        const initial = fill.style.width
        await waitFor(() => expect(fill.style.width).not.toBe(initial))
        // Unmount before the comparison render: RTL's default queries search
        // the whole document.body, so two live renders would make 'tug-fill'
        // ambiguous.
        first.unmount()

        // Settles exactly where a plain render would have painted it.
        const { getByTestId } = render(<TugOfWarBar {...base} position={0.4} />)
        expect(fill.style.width).toBe(getByTestId('tug-fill').style.width)
    })

    it('paints the final position immediately when animateFrom is absent', () => {
        render(<TugOfWarBar {...base} position={0.4} />)
        expect(screen.getByTestId('tug-fill').style.width).not.toBe('')
    })

    it('ignores animateFrom under reduced motion, painting the final position at once', () => {
        mockReducedMotion(true)
        const first = render(<TugOfWarBar {...base} position={0.4} animateFrom={0.2} />)
        const fillWidth = screen.getByTestId('tug-fill').style.width
        first.unmount()

        const { getByTestId } = render(<TugOfWarBar {...base} position={0.4} />)
        expect(fillWidth).toBe(getByTestId('tug-fill').style.width)
    })
})
