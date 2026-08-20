import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { HeroScoreboard } from './hero-scoreboard'

// Contract under test:
// Two massive accent-coloured numbers. Sides are VIEWER-RELATIVE — the viewer is
// always `left` — while accent stays bound to the person.

function renderBoard(overrides: Partial<Parameters<typeof HeroScoreboard>[0]> = {}) {
    return render(
        <HeroScoreboard
            leftPoints={4}
            rightPoints={3}
            leftAccent="cyan"
            rightAccent="lime"
            leftName="OTTO"
            rightName="RIVAL"
            {...overrides}
        />,
    )
}

describe('HeroScoreboard', () => {
    it('renders both scores', () => {
        renderBoard()

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('4')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('3')
    })

    it('renders both names', () => {
        renderBoard()

        expect(screen.getByText('OTTO')).toBeInTheDocument()
        expect(screen.getByText('RIVAL')).toBeInTheDocument()
    })

    it('carries each side its own accent', () => {
        renderBoard()

        expect(screen.getByTestId('hero-left')).toHaveAttribute('data-accent', 'cyan')
        expect(screen.getByTestId('hero-right')).toHaveAttribute('data-accent', 'lime')
    })

    it('reads the score out for screen readers', () => {
        renderBoard()

        expect(screen.getByRole('status')).toHaveAccessibleName('OTTO 4, RIVAL 3')
    })

    it('renders a nil-nil week', () => {
        renderBoard({ leftPoints: 0, rightPoints: 0 })

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('0')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('0')
    })

    it('desaturates neither side while the week is live', () => {
        renderBoard()

        expect(screen.getByTestId('hero-left')).not.toHaveAttribute('data-desaturated')
        expect(screen.getByTestId('hero-right')).not.toHaveAttribute('data-desaturated')
    })

    it('desaturates only the losing side', () => {
        renderBoard({ loser: 'right' })

        expect(screen.getByTestId('hero-left')).not.toHaveAttribute('data-desaturated')
        expect(screen.getByTestId('hero-right')).toHaveAttribute('data-desaturated', 'true')
    })

    it('desaturates the left side when the viewer lost', () => {
        renderBoard({ loser: 'left' })

        expect(screen.getByTestId('hero-left')).toHaveAttribute('data-desaturated', 'true')
        expect(screen.getByTestId('hero-right')).not.toHaveAttribute('data-desaturated')
    })
})

describe('HeroScoreboard dopamine hook', () => {
    it('renders the final value in the accessible label from the first frame', () => {
        renderBoard({ leftPoints: 4, animate: true })
        // The count-up is decoration; a screen reader hears the real score at once.
        expect(screen.getByRole('status')).toHaveTextContent('4')
    })

    it('counts up only when animate is set', () => {
        const { rerender } = renderBoard({ leftPoints: 4 })
        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('4')
        rerender(
            <HeroScoreboard
                leftPoints={4}
                rightPoints={3}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
                animate
            />,
        )
        expect(screen.getByTestId('hero-left-points')).toHaveAttribute('data-counting', 'true')
    })

    it('never animates the right (opponent) side', () => {
        renderBoard({ animate: true })
        expect(screen.getByTestId('hero-right-points')).not.toHaveAttribute('data-counting')
    })
})
