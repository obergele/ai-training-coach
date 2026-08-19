import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { SafetyNetPips } from './safety-net-pips'

// Contract under test:
// Tracks the "3 runs + 1 gym" tie condition for ONE player. Hollow pips fill as
// counts rise, and the whole thing becomes a locked shield once secured. The
// rule is a floor: a 4th run does not un-secure it.

function renderPips(overrides: Partial<Parameters<typeof SafetyNetPips>[0]> = {}) {
    return render(
        <SafetyNetPips
            runCount={0}
            gymCount={0}
            runTarget={3}
            gymTarget={1}
            secured={false}
            accent="cyan"
            {...overrides}
        />,
    )
}

describe('SafetyNetPips progress', () => {
    it('renders one pip per target', () => {
        renderPips()

        expect(screen.getAllByTestId('safety-pip')).toHaveLength(4)
    })

    it('leaves every pip hollow at zero', () => {
        renderPips()

        for (const pip of screen.getAllByTestId('safety-pip')) {
            expect(pip).toHaveAttribute('data-filled', 'false')
        }
    })

    it('fills pips as counts rise', () => {
        renderPips({ runCount: 2, gymCount: 1 })

        const filled = screen.getAllByTestId('safety-pip').filter(
            (pip) => pip.getAttribute('data-filled') === 'true',
        )
        expect(filled).toHaveLength(3)
    })

    it('does not overfill when a count exceeds its target', () => {
        renderPips({ runCount: 9, gymCount: 4 })

        const filled = screen.getAllByTestId('safety-pip').filter(
            (pip) => pip.getAttribute('data-filled') === 'true',
        )
        expect(filled).toHaveLength(4)
    })

    it('describes progress for screen readers', () => {
        renderPips({ runCount: 2, gymCount: 0 })

        expect(screen.getByRole('img')).toHaveAccessibleName('2 of 3 runs, 0 of 1 gym')
    })
})

describe('SafetyNetPips secured state', () => {
    it('replaces the pips with a locked shield once secured', () => {
        renderPips({ runCount: 3, gymCount: 1, secured: true })

        expect(screen.getByTestId('safety-shield')).toBeInTheDocument()
        expect(screen.queryAllByTestId('safety-pip')).toHaveLength(0)
    })

    it('stays secured when a fourth run is logged', () => {
        renderPips({ runCount: 4, gymCount: 2, secured: true })

        expect(screen.getByTestId('safety-shield')).toBeInTheDocument()
    })

    it('names the secured state for screen readers', () => {
        renderPips({ runCount: 3, gymCount: 1, secured: true })

        expect(screen.getByRole('img')).toHaveAccessibleName('Tie secured')
    })
})

describe('SafetyNetPips desaturation', () => {
    it('desaturates for the Last Week loser', () => {
        renderPips({ desaturated: true })

        expect(screen.getByTestId('safety-net')).toHaveAttribute('data-desaturated', 'true')
    })
})
