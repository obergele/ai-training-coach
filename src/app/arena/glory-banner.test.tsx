import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GloryBanner, bannerText } from './glory-banner'

describe('bannerText', () => {
    it('declares the winner by name and week', () => {
        expect(bannerText('p1', 33, 'Ada')).toBe('ADA WINS WEEK 33')
        expect(bannerText('p2', 33, 'Linus')).toBe('LINUS WINS WEEK 33')
    })

    it('renders a points draw as DRAW', () => {
        expect(bannerText('draw', 33, null)).toBe('DRAW')
    })

    // The tie condition is not a draw: it outranks points entirely, and the
    // scoreboard beneath it still shows the real, unequal totals.
    it('distinguishes the tie condition from a draw', () => {
        expect(bannerText('tie-condition', 33, null)).toBe('WEEK TIED')
    })

    // Supersedes FR 08's "DRAW". WeekOutcome gained 'empty' so that 0-0 could
    // stop being reported as a contested result; the year grid blacks the same
    // week out. Owner confirmed 2026-08-20.
    it('calls a week nobody played a no contest, not a draw', () => {
        expect(bannerText('empty', 33, null)).toBe('NO CONTEST')
    })

    it('falls back to the bare week number for an unfinished week', () => {
        expect(bannerText('in-progress', 33, null)).toBe('WEEK 33')
    })
})

describe('GloryBanner', () => {
    it('announces the outcome in words, since desaturation is colour-only', () => {
        render(<GloryBanner outcome="p1" isoWeek={33} winnerName="Ada" />)

        expect(screen.getByTestId('glory-banner')).toHaveAccessibleName('ADA WINS WEEK 33')
    })

    // A very long name must not push "WINS WEEK 33" onto a third line, so the
    // name gets its own truncating line and the verdict keeps its own.
    it('truncates a long name instead of wrapping', () => {
        render(
            <GloryBanner
                outcome="p2"
                isoWeek={33}
                winnerName="Bartholomew Fitzgerald-Montgomery"
            />,
        )

        expect(screen.getByTestId('glory-name')).toHaveClass('truncate')
        expect(screen.getByTestId('glory-banner')).toHaveTextContent('WINS WEEK 33')
    })

    it('renders a single line when there is no winner', () => {
        render(<GloryBanner outcome="draw" isoWeek={33} winnerName={null} />)

        expect(screen.queryByTestId('glory-name')).not.toBeInTheDocument()
        expect(screen.getByTestId('glory-banner')).toHaveTextContent('DRAW')
    })
})
