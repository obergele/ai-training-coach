import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeCompetition, makeWeekScore } from '@/test/arena-fixtures'
import { LastWeekPanel } from './last-week-panel'

describe('last week panel', () => {
    it('renders last week', () => {
        render(<LastWeekPanel competition={makeCompetition()} lastWeek={makeWeekScore()} />)

        expect(screen.getByTestId('last-week-panel')).toHaveTextContent('LAST WEEK')
    })

    // lastWeek is null both before the rivalry's first full week and when that
    // one RPC failed. The shell does not distinguish them; feature 08 does not
    // either.
    it('says so when there is no previous week', () => {
        render(<LastWeekPanel competition={makeCompetition()} lastWeek={null} />)

        expect(screen.getByTestId('last-week-panel')).toHaveTextContent('NO PREVIOUS WEEK')
    })
})
