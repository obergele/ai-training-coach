import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeCompetition, makeYearGrid } from '@/test/arena-fixtures'
import { AllTimePanel } from './all-time-panel'

describe('all-time panel', () => {
    it('renders all-time', () => {
        render(<AllTimePanel competition={makeCompetition()} yearGrid={makeYearGrid()} />)

        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('ALL-TIME')
    })

    it('says so when the year grid is missing', () => {
        render(<AllTimePanel competition={makeCompetition()} yearGrid={null} />)

        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('NO SEASON DATA')
    })
})
