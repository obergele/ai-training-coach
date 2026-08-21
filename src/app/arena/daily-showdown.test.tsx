import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeDays, makePlayerWeek } from '@/test/arena-fixtures'
import { DailyShowdown, cellLabel, variantFor } from './daily-showdown'

const ada = makePlayerWeek({
    slot: 'p1',
    displayName: 'Ada',
    accent: 'cyan',
    days: makeDays({ 0: ['RUN'], 2: ['RUN', 'GYM'], 4: ['RUN', 'GYM', 'SWIM'] }),
})

const linus = makePlayerWeek({
    slot: 'p2',
    displayName: 'Linus',
    accent: 'lime',
    days: makeDays({ 2: ['TENNIS'] }),
})

function cells(side: 'left' | 'right') {
    return [0, 1, 2, 3, 4, 5, 6].map((day) => screen.getByTestId(`showdown-${side}-${day}`))
}

function variantOf(cell: HTMLElement) {
    return cell.querySelector('[data-testid="workout-box"]')?.getAttribute('data-variant')
}

describe('variantFor', () => {
    it('renders one workout as a solid box', () => {
        expect(variantFor(['RUN'], [], true)).toBe('single')
    })

    it('renders two or more workouts as a double box', () => {
        expect(variantFor(['RUN', 'GYM'], [], true)).toBe('double')
        expect(variantFor(['RUN', 'GYM', 'SWIM'], [], true)).toBe('double')
    })

    // The taunt is per-day and per-player: only when the OTHER player trained
    // and this one did not.
    it('renders a ghost only when the other side trained and ghosts are on', () => {
        expect(variantFor([], ['RUN'], true)).toBe('ghost')
        expect(variantFor([], [], true)).toBe('empty')
        expect(variantFor([], ['RUN'], false)).toBe('empty')
    })
})

describe('cellLabel', () => {
    it('names the day, the player and the categories', () => {
        expect(cellLabel(0, 'Ada', ['RUN'])).toBe('Monday, Ada: RUN')
        expect(cellLabel(2, 'Ada', ['RUN', 'GYM'])).toBe('Wednesday, Ada: RUN, GYM')
    })

    it('announces an empty day plainly', () => {
        expect(cellLabel(3, 'Ada', [])).toBe('Thursday, Ada: no workout')
    })
})

describe('DailyShowdown', () => {
    it('renders seven rows of two players and a day spine', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        expect(cells('left')).toHaveLength(7)
        expect(cells('right')).toHaveLength(7)
        expect(screen.getAllByTestId('day-spine').map((node) => node.textContent)).toEqual([
            'M', 'T', 'W', 'T', 'F', 'S', 'S',
        ])
    })

    it('picks the variant per day and per player', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts />)

        const left = cells('left')
        expect(variantOf(left[0])).toBe('single')
        expect(variantOf(left[2])).toBe('double')
        expect(variantOf(left[4])).toBe('double')
        expect(variantOf(left[1])).toBe('empty')

        // Linus trained on Wednesday only, so Ada taunts him the other six
        // days and he taunts her never — she trained on Wednesday too.
        const right = cells('right')
        expect(variantOf(right[0])).toBe('ghost')
        expect(variantOf(right[2])).toBe('single')
    })

    // Three or more workouts still show only two categories, but every one of
    // them scored — the point total is not this component's business.
    it('shows only the first two categories of a triple day', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        expect(cells('left')[4]).toHaveTextContent('RUNGYM')
        expect(cells('left')[4]).not.toHaveTextContent('SWIM')
    })

    it('renders no ghosts at all when ghosts are off', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts={false} />)

        for (const cell of [...cells('left'), ...cells('right')]) {
            expect(variantOf(cell)).not.toBe('ghost')
        }
    })

    // Deviation from the brief's literal todayIndex={3}: with these fixtures
    // Ada trains 0/2/4 and Linus trains 2 only, so the right side's only ghost
    // days are 0 and 4 (per the sibling "picks the variant" test above and per
    // variantFor's own rule, both pinned elsewhere in this file). Day 3 is
    // empty for both players, so it can never be 'ghost' and the pulse
    // assertion at todayIndex=3 is unsatisfiable by any correct
    // implementation. todayIndex=4 makes right[4] (today's ghost) pulse and
    // right[0] (the already-established past ghost) stay static, which is
    // exactly the "past taunt stays static" contrast the test name promises.
    it('pulses only today ghost, so a past taunt stays static', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts todayIndex={4} />)

        const right = cells('right')
        expect(right[4].querySelector('[data-testid="workout-box"]')).toHaveAttribute('data-pulse', 'true')
        expect(right[0].querySelector('[data-testid="workout-box"]')).not.toHaveAttribute('data-pulse')
    })

    it('desaturates only the losing side', () => {
        render(<DailyShowdown left={ada} right={linus} loser="right" />)

        expect(cells('left')[0].querySelector('[data-testid="workout-box"]')).not.toHaveAttribute('data-desaturated')
        expect(cells('right')[2].querySelector('[data-testid="workout-box"]')).toHaveAttribute('data-desaturated', 'true')
    })

    // The ghost is a taunt, not information. role="img" with a label makes the
    // box's own contents presentational, so a screen reader hears the plain
    // empty state and never the decoration.
    it('announces the empty state under a ghost box', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts />)

        expect(screen.getByLabelText('Monday, Linus: no workout')).toBeInTheDocument()
        expect(screen.getByLabelText('Monday, Ada: RUN')).toBeInTheDocument()
    })

    // Feature 10's dopamine hook: only the viewer's box for the given day
    // zooms in — the opponent's box for that day did not just change.
    it('animates only the viewer\'s box for animateDay', () => {
        render(<DailyShowdown left={ada} right={linus} animateDay={0} />)

        expect(cells('left')[0].querySelector('[data-testid="workout-box"]')).toHaveAttribute(
            'data-animate',
            'true',
        )
        expect(cells('left')[2].querySelector('[data-testid="workout-box"]')).not.toHaveAttribute(
            'data-animate',
        )
        expect(cells('right')[0].querySelector('[data-testid="workout-box"]')).not.toHaveAttribute(
            'data-animate',
        )
    })

    it('animates no box when animateDay is absent', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        for (const cell of [...cells('left'), ...cells('right')]) {
            expect(cell.querySelector('[data-testid="workout-box"]')).not.toHaveAttribute('data-animate')
        }
    })
})
