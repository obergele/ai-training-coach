import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeDays, makeDaysFromSessions, makePlayerWeek, makeSessionDetail } from '@/test/arena-fixtures'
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
    const monday = makeDaysFromSessions({
        0: [makeSessionDetail({ category: 'RUN', durationMinutes: 45, distanceKm: 8.2 })],
    })[0]

    const wednesday = makeDaysFromSessions({
        2: [
            makeSessionDetail({ category: 'RUN', durationMinutes: 45, distanceKm: 8.2 }),
            makeSessionDetail({ category: 'GYM', durationMinutes: 60, distanceKm: null }),
        ],
    })[2]

    // Neither session records a distance at all, unlike `wednesday` above
    // where RUN's 8.2 km masks GYM's null — this is the case that actually
    // exercises the "day has no distance" branch of cellLabel.
    const wednesdayNoDistance = makeDaysFromSessions({
        2: [
            makeSessionDetail({ category: 'GYM', durationMinutes: 60, distanceKm: null }),
            makeSessionDetail({ category: 'TENNIS', durationMinutes: 45, distanceKm: null }),
        ],
    })[2]

    it('names the day, the player, the categories and the totals', () => {
        expect(cellLabel(0, 'Ada', monday)).toBe('Monday, Ada: RUN, 45m, 8.2 km')
    })

    it('sums a double day and ignores a session with no distance', () => {
        expect(cellLabel(2, 'Ada', wednesday)).toBe('Wednesday, Ada: RUN, GYM, 1h 45m, 8.2 km')
    })

    it('omits the distance entirely when no session in the day has one', () => {
        expect(cellLabel(2, 'Ada', wednesdayNoDistance)).toBe('Wednesday, Ada: GYM, TENNIS, 1h 45m')
    })

    it('announces an empty day plainly, with no totals', () => {
        const empty = makeDaysFromSessions({})[3]

        expect(cellLabel(3, 'Ada', empty)).toBe('Thursday, Ada: no workout')
    })
})

describe('DailyShowdown totals', () => {
    it('renders each player day totals on their own box', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        expect(screen.getByTestId('showdown-left-0')).toHaveTextContent('45m')
        expect(screen.getByTestId('showdown-right-2')).toHaveTextContent('45m')
    })

    // Holds makeDays' DISTANCE_CATEGORIES rule to an observable consequence.
    // Without it the fixture hands every category makeSessionDetail's default
    // 8.2 km, and this suite plus three panel suites render a distance on a
    // box whose activity does not record one.
    //
    // TREADMILL is here because it is the trap: it reads like a running
    // category but seedActivities gives it has_distance: false, and a set
    // written from intuition rather than from that file gets it wrong.
    // The two tables together cover all nine WorkoutCategory values, so a
    // category added later without a decision here fails neither — check that
    // the union still matches the type when one is added.
    it.each(['GYM', 'TENNIS', 'TREADMILL', 'OTHER'] as const)(
        'renders no distance for a %s-only day',
        (category) => {
            const noDistance = makePlayerWeek({ days: makeDays({ 0: [category] }) })

            render(<DailyShowdown left={noDistance} right={linus} />)

            expect(screen.getByTestId('showdown-left-0')).toHaveTextContent('45m')
            expect(screen.getByTestId('showdown-left-0')).not.toHaveTextContent('km')
        },
    )

    it.each(['RUN', 'CYCLING', 'SWIM', 'SKATING', 'SKIING'] as const)(
        'renders a distance for a %s-only day',
        (category) => {
            const withDistance = makePlayerWeek({ days: makeDays({ 0: [category] }) })

            render(<DailyShowdown left={withDistance} right={linus} />)

            expect(screen.getByTestId('showdown-left-0')).toHaveTextContent('8.2 km')
        },
    )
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
    //
    // Deviation from pre-existing text: cellLabel's format changed under this
    // task to include the day's totals, so Ada's Monday (RUN at the fixture's
    // default 45m / 8.2 km) now reads with them appended.
    it('announces the empty state under a ghost box', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts />)

        expect(screen.getByLabelText('Monday, Linus: no workout')).toBeInTheDocument()
        expect(screen.getByLabelText('Monday, Ada: RUN, 45m, 8.2 km')).toBeInTheDocument()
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

describe('DailyShowdown tap targets', () => {
    it('makes a day with workouts a button', () => {
        render(<DailyShowdown left={ada} right={linus} />)

        expect(screen.getByTestId('showdown-left-0').tagName).toBe('BUTTON')
        expect(screen.getByTestId('showdown-left-0')).toHaveAttribute('aria-haspopup', 'dialog')
        // Nothing is open yet, so no cell claims to own a sheet.
        expect(screen.getByTestId('showdown-left-0')).toHaveAttribute('aria-expanded', 'false')
    })

    // aria-expanded has to name the ONE cell whose sheet is open, not just
    // "a sheet is open somewhere" — a screen reader on left-2 (also tappable,
    // also left closed) must not be told it owns the dialog left-0 opened.
    it('sets aria-expanded only on the cell whose sheet is open', async () => {
        render(<DailyShowdown left={ada} right={linus} />)

        await userEvent.click(screen.getByTestId('showdown-left-0'))

        expect(screen.getByTestId('showdown-left-0')).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByTestId('showdown-left-2')).toHaveAttribute('aria-expanded', 'false')
    })

    // The ghost is the viewer's absence and the rival's numbers are already on
    // the same row one column over. A tappable ghost would be a second door to
    // data already on screen, in a column that is not its owner's.
    //
    // right-0, NOT left-0 or left-1. With this file's fixtures ada trained days
    // 0/2/4 and linus only day 2, so no LEFT column ghost exists at all —
    // left-1 is empty for both players and would exercise the empty path twice
    // while never touching the ghost path. right-0 is the real ghost: linus
    // has no day 0, ada has RUN there.
    it('leaves a ghost day inert', () => {
        render(<DailyShowdown left={ada} right={linus} showGhosts />)
        const ghost = screen.getByTestId('showdown-right-0')

        // Guard against the test silently becoming an empty-box test again if
        // the fixtures change: assert it really is a ghost before asserting it
        // is inert. Reuses the file's own `variantOf` helper (already used
        // elsewhere in this suite) rather than re-implementing the lookup.
        expect(variantOf(ghost)).toBe('ghost')
        expect(ghost.tagName).not.toBe('BUTTON')
        expect(ghost).toHaveAttribute('role', 'img')
    })

    it('leaves an empty day inert', () => {
        render(<DailyShowdown left={ada} right={linus} />)
        const empty = screen.getByTestId('showdown-left-3')

        expect(empty.tagName).not.toBe('BUTTON')
        expect(empty).toHaveAttribute('role', 'img')
    })

    it('opens the sheet for the tapped player and day', async () => {
        render(<DailyShowdown left={ada} right={linus} />)

        await userEvent.click(screen.getByTestId('showdown-right-2'))

        const sheet = screen.getByTestId('session-detail-sheet')
        expect(sheet).toHaveTextContent('Linus')
        // makeSessionDetail's default activityName, which makeDays gives every
        // fixture session — proves a card rendered, not just the header.
        expect(sheet).toHaveTextContent('Morning Run')
    })

    it('shows the second day data after closing the first', async () => {
        render(<DailyShowdown left={ada} right={linus} />)

        await userEvent.click(screen.getByTestId('showdown-left-0'))
        expect(screen.getByTestId('session-detail-sheet')).toHaveTextContent('Ada')

        await userEvent.keyboard('{Escape}')
        await userEvent.click(screen.getByTestId('showdown-right-2'))

        expect(screen.getByTestId('session-detail-sheet')).toHaveTextContent('Linus')
    })
})
