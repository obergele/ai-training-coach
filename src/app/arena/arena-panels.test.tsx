import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { CompetitionContext, WeekScore, YearGrid } from '@/utils/competition/types'
import { AllTimePanel } from './all-time-panel'
import { LastWeekPanel } from './last-week-panel'
import { ThisWeekPanel } from './this-week-panel'

const competition = {
    competitionId: 'comp-1',
    timezone: 'Europe/Helsinki',
    startedOn: '2026-01-05',
    me: 'p1',
    p1: { displayName: 'Ada', accent: 'cyan' },
    p2: { displayName: 'Linus', accent: 'lime' },
} as CompetitionContext

const week = { isoYear: 2026, isoWeek: 24 } as WeekScore
const grid = { isoYear: 2026, weeks: [] } as unknown as YearGrid

describe('placeholder panels', () => {
    it('renders this week', () => {
        render(<ThisWeekPanel competition={competition} thisWeek={week} />)

        expect(screen.getByTestId('this-week-panel')).toHaveTextContent('THIS WEEK')
        expect(screen.getByTestId('this-week-panel')).toHaveTextContent('Ada')
        expect(screen.getByTestId('this-week-panel')).toHaveTextContent('Linus')
    })

    it('renders last week', () => {
        render(<LastWeekPanel competition={competition} lastWeek={week} />)

        expect(screen.getByTestId('last-week-panel')).toHaveTextContent('LAST WEEK')
    })

    // lastWeek is null both before the rivalry's first full week and when that
    // one RPC failed. The shell does not distinguish them; feature 08 may.
    it('says so when there is no previous week', () => {
        render(<LastWeekPanel competition={competition} lastWeek={null} />)

        expect(screen.getByTestId('last-week-panel')).toHaveTextContent('NO PREVIOUS WEEK')
    })

    it('renders all-time', () => {
        render(<AllTimePanel competition={competition} yearGrid={grid} />)

        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('ALL-TIME')
    })

    it('says so when the year grid is missing', () => {
        render(<AllTimePanel competition={competition} yearGrid={null} />)

        expect(screen.getByTestId('all-time-panel')).toHaveTextContent('NO SEASON DATA')
    })
})
