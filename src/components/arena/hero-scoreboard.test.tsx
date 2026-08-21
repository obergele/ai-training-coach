import { describe, it, expect, afterEach, vi } from 'vitest'
import { act, render, screen, waitFor } from '@testing-library/react'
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

        expect(screen.getByRole('img')).toHaveAccessibleName('OTTO 4, RIVAL 3')
    })

    // Last Week renders this same component for a week that ended days ago
    // (last-week-panel.tsx). An unconditional role="status" made that static
    // historical board a polite live region too, so a screen reader announced
    // a score nobody had just scored.
    it('is not a live region when nothing is animating', () => {
        renderBoard()

        expect(screen.queryByRole('status')).not.toBeInTheDocument()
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
        renderBoard({ leftPoints: 4, animate: 'left' })
        // The count-up is decoration; a screen reader hears the real score at once.
        expect(screen.getByRole('status')).toHaveTextContent('4')
    })

    it('marks the celebrating side only when animate is set', () => {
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
                animate="left"
            />,
        )
        expect(screen.getByTestId('hero-left-points')).toHaveAttribute('data-celebrating', 'true')
    })

    it('animates the side it is told to, and only that side', () => {
        renderBoard({ animate: 'left' })
        expect(screen.getByTestId('hero-left-points')).toHaveAttribute('data-celebrating', 'true')
        expect(screen.getByTestId('hero-right-points')).not.toHaveAttribute('data-celebrating')
    })

    // Feature 12's taunt. Wave 5 hardcoded the count-up to the left side, which
    // was correct while `celebrate` only ever meant "you just scored" -- the
    // viewer is always on the left. A push is only ever about the OPPONENT, so
    // the animation has to be able to play on the right.
    it('animates the right side when told to, for an opponent celebration', () => {
        renderBoard({ animate: 'right' })
        expect(screen.getByTestId('hero-right-points')).toHaveAttribute('data-celebrating', 'true')
        expect(screen.getByTestId('hero-left-points')).not.toHaveAttribute('data-celebrating')
    })

    it('animates neither side when animate is null', () => {
        renderBoard({ animate: null })
        expect(screen.getByTestId('hero-left-points')).not.toHaveAttribute('data-celebrating')
        expect(screen.getByTestId('hero-right-points')).not.toHaveAttribute('data-celebrating')
    })

    // The right-hand digit counting up from one below IS the taunt. This pins
    // the direction, not just the marker attribute.
    it('counts the right side up from one below on mount', () => {
        renderBoard({ rightPoints: 4, animate: 'right' })
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('3')
    })


    // The class used to be inert: `transition-transform` on a component that
    // never set a transform, so the count-up was a bare digit swap 80ms in and
    // the 500ms was never spent. The digit now starts below its resting place
    // and slides up as the new number lands.
    it('actually moves the digit it promises to transition', () => {
        renderBoard({ leftPoints: 4, animate: 'left' })

        const digit = screen.getByTestId('hero-left-points')
        expect(digit.className).toContain('transition-transform')
        expect(digit.style.transform).toBe('translateY(0.35em)')
    })

    it('leaves a static board with no inline transform to animate', () => {
        renderBoard({ leftPoints: 4 })

        expect(screen.getByTestId('hero-left-points').style.transform).toBe('')
    })
})

// Regression guard for the freeze this component shipped with. The rendered
// digit was a useState copy of `value` that only re-synced inside the `animate`
// branch, so every non-celebrating render returned early and the digits stayed
// pinned at their mount value — permanently on the right (opponent) side,
// which is never passed `animate`. New points reach this component as a PROP
// change and never as a remount: arena-tabs keeps all three panels mounted and
// feeds This Week from the realtime hook, so an opponent's workout raised a
// toast reading "The score is now 3-2" over digits that still said 2-2.
describe('HeroScoreboard follows its props', () => {
    it('follows an opponent score change', () => {
        const { rerender } = render(
            <HeroScoreboard
                leftPoints={2}
                rightPoints={2}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
            />,
        )
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('2')

        rerender(
            <HeroScoreboard
                leftPoints={2}
                rightPoints={3}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
            />,
        )

        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('3')
    })

    it('follows a viewer score change on a mount that never celebrated', () => {
        const { rerender } = render(
            <HeroScoreboard
                leftPoints={2}
                rightPoints={2}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
            />,
        )
        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('2')

        rerender(
            <HeroScoreboard
                leftPoints={3}
                rightPoints={2}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
            />,
        )

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('3')
    })

    // The celebrating side is the one that holds animation state, so it is the
    // one most likely to strand a stale value once the count-up is over.
    it('lands on the real value after a celebration, then follows a later change', async () => {
        const { rerender } = render(
            <HeroScoreboard
                leftPoints={3}
                rightPoints={2}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
                animate="left"
            />,
        )
        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('2')
        await waitFor(() => expect(screen.getByTestId('hero-left-points')).toHaveTextContent('3'))

        rerender(
            <HeroScoreboard
                leftPoints={4}
                rightPoints={2}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
                animate="left"
            />,
        )

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('4')
    })
})

/**
 * M4. `animate` traces back to `celebrating`, which this-week-panel latches
 * into state on mount and never clears — deliberately, so the choreography
 * survives the later render that resolves `todayIndex`. Tying the live region
 * straight to that prop therefore left the hero a `role="status"` carrying an
 * sr-only score for the rest of the session, long after the last thing on it
 * had stopped moving.
 */
describe('HeroScoreboard live region', () => {
    afterEach(() => {
        vi.useRealTimers()
    })

    async function settle() {
        await act(async () => {
            await vi.advanceTimersByTimeAsync(2000)
        })
    }

    it('stops being a live region once the celebration is over', async () => {
        vi.useFakeTimers()
        renderBoard({ leftPoints: 4, animate: 'left' })

        expect(screen.getByRole('status')).toHaveTextContent('4')

        await settle()

        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        // Back to the static board, named the way it always was.
        expect(screen.getByRole('img')).toHaveAccessibleName('OTTO 4, RIVAL 3')
    })

    // The consequence that reaches a user: ArenaToastStack is already a polite
    // live region announcing "The score is now 3-2". A hero still live from a
    // celebration minutes ago makes a screen reader say it twice.
    it('does not announce a later opponent score change a second time', async () => {
        vi.useFakeTimers()
        const { rerender } = renderBoard({ leftPoints: 4, animate: 'left' })

        await settle()

        rerender(
            <HeroScoreboard
                leftPoints={4}
                rightPoints={4}
                leftAccent="cyan"
                rightAccent="lime"
                leftName="OTTO"
                rightName="RIVAL"
                animate="left"
            />,
        )

        expect(screen.queryByRole('status')).not.toBeInTheDocument()
        expect(screen.getByRole('img')).toHaveAccessibleName('OTTO 4, RIVAL 4')
    })
})
