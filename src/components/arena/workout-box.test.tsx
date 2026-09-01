import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { WorkoutBox } from './workout-box'

// Contract under test:
// A dumb box for one player's one day. Variants are props, never separate
// components. Assertions target data-* attributes and text, never class
// strings, so a styling tweak does not break the suite.

describe('WorkoutBox variants', () => {
    it('renders a single box with its category as text', () => {
        render(<WorkoutBox variant="single" categories={['RUN']} accent="cyan" />)

        const box = screen.getByTestId('workout-box')
        expect(box).toHaveAttribute('data-variant', 'single')
        expect(box).toHaveAttribute('data-accent', 'cyan')
        expect(box).toHaveTextContent('RUN')
    })

    it('renders a double box with two stacked labels', () => {
        render(<WorkoutBox variant="double" categories={['RUN', 'GYM']} accent="lime" />)

        const box = screen.getByTestId('workout-box')
        expect(box).toHaveAttribute('data-variant', 'double')
        expect(box).toHaveTextContent('RUN')
        expect(box).toHaveTextContent('GYM')
    })

    it('renders two boxes of the same category without a duplicate key warning', () => {
        const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {})

        render(<WorkoutBox variant="double" categories={['GYM', 'GYM']} accent="cyan" />)

        const box = screen.getByTestId('workout-box')
        expect(box.textContent?.match(/GYM/g)).toHaveLength(2)

        for (const call of consoleError.mock.calls) {
            expect(call.join(' ')).not.toMatch(/same key/)
        }

        consoleError.mockRestore()
    })

    it('renders at most two categories and drops the rest', () => {
        render(<WorkoutBox variant="double" categories={['RUN', 'GYM', 'SWIM']} accent="cyan" />)

        expect(screen.getByTestId('workout-box')).not.toHaveTextContent('SWIM')
    })

    it('falls back to empty when a single box has no categories', () => {
        render(<WorkoutBox variant="single" categories={[]} accent="cyan" />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-variant', 'empty')
    })

    it('renders a ghost box', () => {
        render(<WorkoutBox variant="ghost" accent="lime" />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-variant', 'ghost')
    })

    it('renders an empty box', () => {
        render(<WorkoutBox variant="empty" accent="cyan" />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-variant', 'empty')
    })

    it('renders a locked box for a settled week', () => {
        render(<WorkoutBox variant="locked" accent="cyan" />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-variant', 'locked')
    })
})

describe('WorkoutBox ghost pulse', () => {
    it('does not pulse by default', () => {
        render(<WorkoutBox variant="ghost" accent="cyan" />)

        expect(screen.getByTestId('workout-box')).not.toHaveAttribute('data-pulse')
    })

    it('pulses when pulse is set, for today only', () => {
        render(<WorkoutBox variant="ghost" accent="cyan" pulse />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-pulse', 'true')
    })

    it('never pulses a non-ghost variant', () => {
        render(<WorkoutBox variant="empty" accent="cyan" pulse />)

        expect(screen.getByTestId('workout-box')).not.toHaveAttribute('data-pulse')
    })

    it('opts out of animation under reduced motion', () => {
        render(<WorkoutBox variant="ghost" accent="cyan" pulse />)

        // The only practical unit assertion for a media query: the opt-out
        // utility must be present whenever the animation is.
        expect(screen.getByTestId('workout-box').className).toContain('motion-reduce:animate-none')
    })
})

describe('WorkoutBox desaturation', () => {
    it('is not desaturated by default', () => {
        render(<WorkoutBox variant="single" categories={['GYM']} accent="cyan" />)

        expect(screen.getByTestId('workout-box')).not.toHaveAttribute('data-desaturated')
    })

    it('desaturates for the Last Week loser', () => {
        render(<WorkoutBox variant="single" categories={['GYM']} accent="cyan" desaturated />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-desaturated', 'true')
    })
})

describe('WorkoutBox dopamine hook', () => {
    it('exposes data-animate for feature 10 to drive', () => {
        render(<WorkoutBox variant="single" categories={['RUN']} accent="cyan" animate />)

        expect(screen.getByTestId('workout-box')).toHaveAttribute('data-animate', 'true')
    })

    it('animates in only when animate is set', () => {
        const { rerender } = render(<WorkoutBox variant="single" categories={['RUN']} accent="cyan" />)
        expect(screen.getByTestId('workout-box').className).not.toMatch(/animate-in/)
        rerender(<WorkoutBox variant="single" categories={['RUN']} accent="cyan" animate />)
        expect(screen.getByTestId('workout-box').className).toMatch(/animate-in/)
    })
})

describe('WorkoutBox totals', () => {
    it('renders the duration under the category', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['RUN']}
                accent="cyan"
                totalDurationMinutes={45}
                totalDistanceKm={null}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('45m')
    })

    it('renders the distance beside the duration when the day has one', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['RUN']}
                accent="cyan"
                totalDurationMinutes={45}
                totalDistanceKm={8.2}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('45m · 8.2 km')
    })

    // A gym day has no distance. Printing '0 km' would state something false.
    //
    // Deviation from the brief: 60 minutes formats as '1h' (formatDuration
    // renders whole hours without a stray minutes suffix — see
    // format.test.ts's 'renders whole hours without a stray zero'), not
    // '60m'. The brief's literal expectation could never pass against the
    // already-shipped Task 1 formatter, so the assertion is corrected to
    // match it rather than the input changed.
    it('omits the distance entirely when the day recorded none', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['GYM']}
                accent="cyan"
                totalDurationMinutes={60}
                totalDistanceKm={null}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('1h')
        expect(screen.getByTestId('workout-totals')).not.toHaveTextContent('km')
    })

    it('renders the summed totals on a double box', () => {
        render(
            <WorkoutBox
                variant="double"
                categories={['RUN', 'GYM']}
                accent="cyan"
                totalDurationMinutes={105}
                totalDistanceKm={8.2}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('1h 45m · 8.2 km')
    })

    it('renders an em dash when the duration is null but the day has workouts', () => {
        render(
            <WorkoutBox
                variant="single"
                categories={['RUN']}
                accent="cyan"
                totalDurationMinutes={null}
                totalDistanceKm={null}
            />,
        )

        expect(screen.getByTestId('workout-totals')).toHaveTextContent('—')
    })

    // The ghost is the viewer's ABSENCE. Numbers there would read as a workout.
    it.each(['ghost', 'empty', 'locked'] as const)('renders no totals on a %s box', (variant) => {
        render(
            <WorkoutBox
                variant={variant}
                accent="cyan"
                totalDurationMinutes={45}
                totalDistanceKm={8.2}
            />,
        )

        expect(screen.queryByTestId('workout-totals')).toBeNull()
    })
})
