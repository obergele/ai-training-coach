import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeCompetition, makeYearGrid, makeYearWeek } from '@/test/arena-fixtures'
import { AllTimePanel } from './all-time-panel'

function renderPanel(weeks = [makeYearWeek({ isoWeek: 10, outcome: 'p1', p1Points: 4, p2Points: 2 })]) {
    return render(
        <AllTimePanel
            competition={makeCompetition()}
            yearGrid={makeYearGrid({ isoYear: 2026, weeks })}
        />,
    )
}

describe('AllTimePanel', () => {
    it('says so when the year grid is missing', () => {
        render(<AllTimePanel competition={makeCompetition()} yearGrid={null} />)

        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('NO SEASON DATA')
        expect(screen.queryAllByTestId('week-box')).toHaveLength(0)
    })

    it('renders twelve labelled month rows', () => {
        renderPanel()

        expect(screen.getAllByTestId('month-row')).toHaveLength(12)
        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('JAN')
        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('DEC')
    })

    it('renders 53 boxes for a long ISO year', () => {
        renderPanel()

        expect(screen.getAllByTestId('week-box')).toHaveLength(53)
    })

    it('colours the played week and leaves the rest out of range', () => {
        renderPanel()

        expect(screen.getByLabelText('Week 10, Ada won')).toHaveAttribute('data-state', 'p1')
        expect(screen.getByLabelText('Week 11, not played')).toHaveAttribute(
            'data-state',
            'out-of-range',
        )
    })

    // A year with no data at all is an entirely charcoal grid, not an error.
    it('renders an all-charcoal grid for a year with no weeks', () => {
        renderPanel([])

        const boxes = screen.getAllByTestId('week-box')
        expect(boxes).toHaveLength(53)
        for (const box of boxes) {
            expect(box).toHaveAttribute('data-state', 'out-of-range')
        }
    })
})
