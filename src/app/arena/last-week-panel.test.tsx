import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { makeCompetition, makeDays, makePlayerWeek, makeWeekScore } from '@/test/arena-fixtures'
import { LastWeekPanel, loserSide } from './last-week-panel'

const ada = makePlayerWeek({
    slot: 'p1',
    displayName: 'Ada',
    accent: 'cyan',
    days: makeDays({ 0: ['RUN'], 1: ['RUN'], 2: ['RUN'], 3: ['GYM'] }),
})

const linus = makePlayerWeek({
    slot: 'p2',
    displayName: 'Linus',
    accent: 'lime',
    days: makeDays({ 2: ['TENNIS'] }),
})

function renderPanel(
    overrides: Parameters<typeof makeWeekScore>[0] = {},
    me: 'p1' | 'p2' = 'p1',
    competitionOverrides: Parameters<typeof makeCompetition>[0] = {},
) {
    return render(
        <LastWeekPanel
            competition={makeCompetition({ me, ...competitionOverrides })}
            lastWeek={makeWeekScore({ p1: ada, p2: linus, outcome: 'p1', ...overrides })}
        />,
    )
}

describe('loserSide', () => {
    it('desaturates the opponent when the viewer won', () => {
        expect(loserSide('p1', 'p1')).toBe('right')
        expect(loserSide('p2', 'p2')).toBe('right')
    })

    it('desaturates the viewer when the opponent won', () => {
        expect(loserSide('p1', 'p2')).toBe('left')
        expect(loserSide('p2', 'p1')).toBe('left')
    })

    it('desaturates nobody on a draw, a tie or a no contest', () => {
        expect(loserSide('draw', 'p1')).toBeNull()
        expect(loserSide('tie-condition', 'p1')).toBeNull()
        expect(loserSide('empty', 'p1')).toBeNull()
    })
})

describe('LastWeekPanel', () => {
    it('renders nothing but the empty state when there is no previous week', () => {
        render(<LastWeekPanel competition={makeCompetition()} lastWeek={null} />)

        expect(screen.getByTestId('last-week-panel')).toHaveTextContent('NO PREVIOUS WEEK')
        expect(screen.queryByTestId('glory-banner')).not.toBeInTheDocument()
        expect(screen.queryByTestId('daily-showdown')).not.toBeInTheDocument()
    })

    /**
     * The regression guard for db0b2ee. started_on is Wednesday 2026-06-03 and
     * the week began Monday 2026-06-01 — before the competition, but it ended
     * after it started, so the loader counted it and handed it over.
     *
     * The panel must render it rather than re-deciding. It used to apply a
     * stricter containment test here and show NO PREVIOUS WEEK for a week the
     * All-Time grid displayed as won. Re-introduce that check and this test
     * fails; without it, nothing does.
     */
    it('renders a week that began before a mid-week start date', () => {
        renderPanel({ weekStart: '2026-06-01' }, 'p1', { startedOn: '2026-06-03' })

        expect(screen.getByTestId('glory-banner')).toHaveAccessibleName('ADA WINS WEEK 24')
        expect(screen.getByTestId('last-week-panel')).not.toHaveTextContent('NO PREVIOUS WEEK')
        expect(screen.getByTestId('daily-showdown')).toBeInTheDocument()
    })

    it('declares the winner in the countdown slot', () => {
        renderPanel()

        expect(screen.getByTestId('glory-banner')).toHaveAccessibleName('ADA WINS WEEK 24')
        expect(screen.queryByTestId('week-countdown')).not.toBeInTheDocument()
    })

    it('drops the loser to half opacity and leaves the winner bright', () => {
        renderPanel()

        expect(screen.getByTestId('hero-right')).toHaveAttribute('data-desaturated', 'true')
        expect(screen.getByTestId('hero-left')).not.toHaveAttribute('data-desaturated')
    })

    it('desaturates neither side on a draw', () => {
        renderPanel({ outcome: 'draw' })

        expect(screen.getByTestId('hero-left')).not.toHaveAttribute('data-desaturated')
        expect(screen.getByTestId('hero-right')).not.toHaveAttribute('data-desaturated')
    })

    // Ada (p1) leads 4-1. The viewer is always drawn on the left, so a p1
    // viewer must see the fill on their own (left) side and a p2 viewer must
    // see it on their opponent's (right) side — the sign is slot-absolute and
    // the panel negates it only for a p1 viewer. Asserting on the p1 case
    // alone can't tell a correct flip from a broken one, since "always left"
    // would also pass it; the p2 case is what actually exercises the sign.
    it('mirrors the scoreboard and tug-of-war for a p2 viewer instead of always favouring p1', () => {
        const p1View = renderPanel()

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('4')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('1')
        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'left')

        p1View.unmount()

        renderPanel({}, 'p2')

        // Linus (p2, the viewer) is on the left with his real total; Ada, who
        // is actually leading, is on the right, and the tug fill follows her.
        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('1')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('4')
        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'right')
    })

    // The tie condition outranks points, so the totals stay unequal on screen
    // while the banner says the week was tied.
    it('shows the real totals under a tie banner', () => {
        renderPanel({ outcome: 'tie-condition' })

        expect(screen.getByTestId('glory-banner')).toHaveAccessibleName('WEEK TIED')
        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('4')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('1')
        expect(screen.getByTestId('tug-bar')).toHaveAttribute('data-tie-secured', 'true')
    })

    // The headline supersession of feature 08: 0-0 is not a contested draw,
    // it's an unplayed week. resolveOutcome() maps it to 'empty' before the
    // draw branch is even reached, and neither player did anything to lose.
    it('renders NO CONTEST with nobody desaturated when the week was never played', () => {
        renderPanel({
            outcome: 'empty',
            p1: makePlayerWeek({ slot: 'p1', displayName: 'Ada', accent: 'cyan' }),
            p2: makePlayerWeek({ slot: 'p2', displayName: 'Linus', accent: 'lime' }),
        })

        expect(screen.getByTestId('glory-banner')).toHaveAccessibleName('NO CONTEST')
        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('0')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('0')
        expect(screen.getByTestId('hero-left')).not.toHaveAttribute('data-desaturated')
        expect(screen.getByTestId('hero-right')).not.toHaveAttribute('data-desaturated')
    })

    it('freezes the bar and marks the starting centre', () => {
        renderPanel()

        expect(screen.getByTestId('tug-bar')).toHaveAttribute('data-frozen', 'true')
        expect(screen.getByTestId('tug-centre-line')).toBeInTheDocument()
    })

    it('renders no ghost boxes anywhere', () => {
        renderPanel()

        for (const side of ['left', 'right'] as const) {
            for (const day of [0, 1, 2, 3, 4, 5, 6]) {
                expect(
                    screen.getByTestId(`showdown-${side}-${day}`).querySelector('[data-testid="workout-box"]'),
                ).not.toHaveAttribute('data-variant', 'ghost')
            }
        }
    })

    it('runs no animation at all', () => {
        renderPanel()

        expect(
            screen.getByTestId('last-week-panel').querySelectorAll('[data-pulse="true"]'),
        ).toHaveLength(0)
    })
})
