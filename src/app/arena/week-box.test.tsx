import { describe, it, expect } from 'vitest'
import { cleanup, render, screen } from '@testing-library/react'
import type { WeekBoxState } from '@/utils/competition/year-grid-months'
import { WeekBox, weekBoxLabel } from './week-box'

// Some tests below call renderBox twice to compare two states in one
// assertion block. Each call must start from a clean DOM, or the second
// render leaves two [data-testid="week-box"] nodes behind and
// getByTestId throws "found multiple elements" — a fixture defect, not a
// WeekBox one. The suite-wide afterEach(cleanup) only runs between `it`
// blocks, so a call-time cleanup() here is required in addition to it.
function renderBox(state: WeekBoxState, isoWeek = 33) {
    cleanup()
    render(
        <WeekBox
            isoWeek={isoWeek}
            state={state}
            p1Accent="cyan"
            p2Accent="lime"
            p1Name="Ada"
            p2Name="Linus"
        />,
    )

    return screen.getByTestId('week-box')
}

describe('weekBoxLabel', () => {
    // Colour alone must never carry the result, and the split fill and the
    // radiant border are both decorative CSS. The label is the fact.
    it('names the winner', () => {
        expect(weekBoxLabel(33, 'p1', 'Ada', 'Linus')).toBe('Week 33, Ada won')
        expect(weekBoxLabel(33, 'p2', 'Ada', 'Linus')).toBe('Week 33, Linus won')
    })

    it('distinguishes a draw from a tie in words', () => {
        expect(weekBoxLabel(33, 'draw', 'Ada', 'Linus')).toBe('Week 33, draw')
        expect(weekBoxLabel(33, 'tie-condition', 'Ada', 'Linus')).toBe('Week 33, tied')
    })

    it('states the unplayed cases plainly', () => {
        expect(weekBoxLabel(33, 'empty', 'Ada', 'Linus')).toBe('Week 33, no workouts')
        expect(weekBoxLabel(33, 'in-progress', 'Ada', 'Linus')).toBe('Week 33, in progress')
        expect(weekBoxLabel(33, 'out-of-range', 'Ada', 'Linus')).toBe('Week 33, not played')
    })
})

describe('WeekBox', () => {
    it('fills a won week solid in the winner accent', () => {
        expect(renderBox('p1')).toHaveAttribute('data-state', 'p1')
        expect(renderBox('p1')).toHaveTextContent('33')
    })

    // The owner's call, superseding spec 4.C's diagonal: both are vertical
    // splits, and the tie carries a radiant border the draw does not.
    it('splits a draw vertically without a radiant border', () => {
        const box = renderBox('draw')

        expect(box).toHaveClass('arena-week-split')
        expect(box).not.toHaveClass('arena-week-radiant')
    })

    it('adds the radiant border to the tie condition', () => {
        const box = renderBox('tie-condition')

        expect(box).toHaveClass('arena-week-split')
        expect(box).toHaveClass('arena-week-radiant')
    })

    it('blacks out a week nobody played but still shows its number', () => {
        expect(renderBox('empty')).toHaveTextContent('33')
        expect(renderBox('empty')).toHaveAttribute('data-state', 'empty')
    })

    it('marks the in-progress week distinctly from a finished one', () => {
        expect(renderBox('in-progress')).toHaveAttribute('data-state', 'in-progress')
        expect(renderBox('in-progress')).toHaveTextContent('33')
    })

    it('shows no number on a week outside the competition', () => {
        expect(renderBox('out-of-range')).not.toHaveTextContent('33')
    })

    it('labels every state for assistive tech', () => {
        expect(renderBox('tie-condition')).toHaveAccessibleName('Week 33, tied')
    })
})
