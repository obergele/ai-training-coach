import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeCompetition, makeWeekScore } from '@/test/arena-fixtures'
import { ThisWeekPanel } from './this-week-panel'

describe('this week panel', () => {
    it('renders the panel with both players', () => {
        render(<ThisWeekPanel competition={makeCompetition()} thisWeek={makeWeekScore()} />)

        expect(screen.getByTestId('this-week-panel')).toHaveTextContent('THIS WEEK')
        expect(screen.getByTestId('this-week-panel')).toHaveTextContent('Ada')
        expect(screen.getByTestId('this-week-panel')).toHaveTextContent('Linus')
    })
})
