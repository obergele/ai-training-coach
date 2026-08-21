import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { makeCompetition, makeDays, makePlayerWeek, makeWeekScore } from '@/test/arena-fixtures'
import type { CelebrateMode } from './celebrate-mode'
import { ThisWeekPanel, todayIndexIn } from './this-week-panel'

const TZ = 'Europe/Helsinki'
const MIDWEEK = new Date('2026-06-10T09:00:00.000Z')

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
    celebrate: CelebrateMode | null = null,
) {
    return render(
        <ThisWeekPanel
            competition={makeCompetition({ me })}
            thisWeek={makeWeekScore({ p1: ada, p2: linus, ...overrides })}
            celebrate={celebrate}
        />,
    )
}

describe('todayIndexIn', () => {
    // getDay() is Sunday-first; DayEntry.day is Monday-first.
    it('maps a Wednesday to index 2', () => {
        expect(todayIndexIn(TZ, MIDWEEK)).toBe(2)
    })

    it('maps a Sunday to index 6, not 0', () => {
        expect(todayIndexIn(TZ, new Date('2026-06-14T09:00:00.000Z'))).toBe(6)
    })
})

describe('ThisWeekPanel', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(MIDWEEK)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('renders the five blocks in the spec order', () => {
        renderPanel()

        const panel = screen.getByTestId('this-week-panel')
        const order = ['week-countdown', 'hero-left', 'safety-net', 'tug-bar', 'daily-showdown']
        const positions = order.map((id) =>
            Array.from(panel.querySelectorAll('[data-testid]')).findIndex(
                (node) => node.getAttribute('data-testid') === id,
            ),
        )

        expect(positions).toEqual([...positions].sort((a, b) => a - b))
        expect(positions.every((position) => position >= 0)).toBe(true)
    })

    it('shows the score with the viewer on the left', () => {
        renderPanel()

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('4')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('1')
    })

    // Every player sees themselves on the left, so p2's view is mirrored.
    it('puts the viewer on the left when the viewer is p2', () => {
        renderPanel({}, 'p2')

        expect(screen.getByTestId('hero-left-points')).toHaveTextContent('1')
        expect(screen.getByTestId('hero-right-points')).toHaveTextContent('4')
    })

    // tugOfWarPosition's sign is slot-absolute and the bar's is viewer-relative
    // AND inverted from it. Ada (p1) leads 4-1: she must see the bar pushed
    // toward her own side, the left, while Linus sees the same lead pushed
    // right. Getting this backwards shows each player losing when they are
    // winning, and no unit test of either function alone can catch it.
    it('pushes the bar toward whoever is ahead, from each viewer point of view', () => {
        const asAda = renderPanel({}, 'p1')
        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'left')
        asAda.unmount()

        renderPanel({}, 'p2')
        expect(screen.getByTestId('tug-fill')).toHaveAttribute('data-side', 'right')
    })

    // Three run slots and one gym slot, per player — until the floor is met,
    // at which point the pips become the locked shield instead.
    it('renders four pips for an unsecured player and the shield for a secured one', () => {
        renderPanel()

        const nets = screen.getAllByTestId('safety-net')
        expect(nets).toHaveLength(2)

        // Ada has 3 runs and a gym: secured.
        expect(nets[0]).toHaveAttribute('data-secured', 'true')
        expect(nets[0].querySelectorAll('[data-testid="safety-pip"]')).toHaveLength(0)

        // Linus has neither.
        expect(nets[1]).toHaveAttribute('data-secured', 'false')
        expect(nets[1].querySelectorAll('[data-testid="safety-pip"]')).toHaveLength(4)
    })

    it('freezes the bar at centre and announces the tie when both are secured', () => {
        renderPanel({ outcome: 'tie-condition' })

        expect(screen.getByTestId('countdown-text')).toHaveTextContent('WEEK TIED!')
        expect(screen.getByTestId('tug-bar')).toHaveAttribute('data-tie-secured', 'true')
    })

    it('shows ghost boxes, which Last Week does not', () => {
        renderPanel()

        expect(
            screen.getByTestId('showdown-right-0').querySelector('[data-testid="workout-box"]'),
        ).toHaveAttribute('data-variant', 'ghost')
    })

    // MIDWEEK is a Wednesday, index 2. The viewer has no workouts at all, so
    // the opponent's activity on both day 0 and today (day 2) renders as a
    // ghost on the viewer's side — only the effect-set todayIndex tells the
    // two ghosts apart, so this is what would catch a dropped or hardcoded
    // todayIndex prop that "shows ghost boxes" above cannot.
    it('pulses the ghost for today only, not for other days', async () => {
        const player = makePlayerWeek({ slot: 'p1', displayName: 'Ada', accent: 'cyan' })
        const opponent = makePlayerWeek({
            slot: 'p2',
            displayName: 'Linus',
            accent: 'lime',
            days: makeDays({ 0: ['RUN'], 2: ['RUN'] }),
        })

        renderPanel({ p1: player, p2: opponent })

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })

        expect(
            screen.getByTestId('showdown-left-2').querySelector('[data-testid="workout-box"]'),
        ).toHaveAttribute('data-pulse', 'true')

        expect(
            screen.getByTestId('showdown-left-0').querySelector('[data-testid="workout-box"]'),
        ).not.toHaveAttribute('data-pulse', 'true')
    })

    it('centres the bar and shows no ghosts at nil-nil', () => {
        const empty = makePlayerWeek({ slot: 'p1', displayName: 'Ada', accent: 'cyan' })
        const alsoEmpty = makePlayerWeek({ slot: 'p2', displayName: 'Linus', accent: 'lime' })

        renderPanel({ p1: empty, p2: alsoEmpty })

        // The fill span is always mounted; an even score scales it to nothing.
        expect(screen.getByTestId('tug-fill')).toHaveStyle({
            transform: 'translateX(0%) scaleX(0)',
        })
        for (const day of [0, 1, 2, 3, 4, 5, 6]) {
            expect(
                screen.getByTestId(`showdown-left-${day}`).querySelector('[data-testid="workout-box"]'),
            ).toHaveAttribute('data-variant', 'empty')
        }
    })
})

describe('ThisWeekPanel celebration', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(MIDWEEK)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    // MIDWEEK is a Wednesday, index 2 — the day todayIndex resolves to once
    // its mount effect flushes, which happens strictly after useCelebration's
    // one true render. This is the regression this test guards: without
    // latching the celebration decision for the panel's whole lifetime, that
    // later render would flip animate/animateFrom back off before the hero's
    // count-up timer or the bar's requestAnimationFrame ever get to fire, and
    // before today's box (only knowable as "today" after that same render)
    // ever gets a chance to animate at all.
    it('animates the hero and the bar, and — once today resolves — today\'s box', async () => {
        renderPanel({}, 'p1', 'self')

        expect(screen.getByTestId('hero-left-points')).toHaveAttribute('data-celebrating', 'true')

        const fill = screen.getByTestId('tug-fill')
        const initialTransform = fill.style.transform

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500)
        })

        // animateFrom reached the bar: Ada leads either way with this fixture,
        // so the pre-log position the bar started at differs from the final
        // one it transitions to.
        expect(fill.style.transform).not.toBe(initialTransform)

        expect(
            screen.getByTestId('showdown-left-2').querySelector('[data-testid="workout-box"]'),
        ).toHaveAttribute('data-animate', 'true')
    })

    it('counts the opponent up and leaves the viewer alone in opponent mode', () => {
        renderPanel({}, 'p1', 'opponent')

        expect(screen.getByTestId('hero-right-points')).toHaveAttribute('data-celebrating', 'true')
        expect(screen.getByTestId('hero-left-points')).not.toHaveAttribute('data-celebrating')
    })

    /**
     * The bug this whole task exists to prevent, pinned as arithmetic.
     *
     * animateFrom reconstructs where the bar stood before the workout by
     * removing one point from whoever scored. The fixture is Ada 4 - Linus 3
     * with Ada (p1) viewing, so 'self' reconstructs 3-3 (dead centre) and
     * 'opponent' reconstructs 4-2 (further toward Ada). Take the point off
     * the wrong player and the bar starts on the wrong side of centre and
     * swings the wrong way -- exactly what the feature request's celebrate=1
     * deep link would have done for every push notification.
     */
    it('takes the point off the scorer slot, not always off the viewer', () => {
        const asSelf = renderPanel({}, 'p1', 'self')
        const selfStart = screen.getByTestId('tug-fill').style.transform
        asSelf.unmount()

        renderPanel({}, 'p1', 'opponent')
        const opponentStart = screen.getByTestId('tug-fill').style.transform

        expect(opponentStart).not.toBe(selfStart)
    })

    // Whoever scored, the week is 4-3 and the bar must LAND in the same
    // place. Only the journey differs -- a mode that changed the destination
    // would be rewriting the score rather than animating it.
    it('settles both modes on the same final position', async () => {
        const asOpponent = renderPanel({}, 'p1', 'opponent')
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500)
        })
        const opponentEnd = screen.getByTestId('tug-fill').style.transform
        asOpponent.unmount()

        renderPanel({}, 'p1', 'self')
        await act(async () => {
            await vi.advanceTimersByTimeAsync(500)
        })

        expect(screen.getByTestId('tug-fill').style.transform).toBe(opponentEnd)
    })

    // Scoped out deliberately: the day box means "your workout landed here",
    // and the opponent's did not. daily-showdown hardcodes animate={false}
    // for the right column, so rather than widen a third Wave 4 component
    // this mode simply pops no box. Asserted so nobody "fixes" it by
    // accident and starts animating the viewer's own square.
    it('does not pop a day box for an opponent celebration', () => {
        renderPanel({}, 'p1', 'opponent')

        expect(document.querySelectorAll('[data-animate="true"]')).toHaveLength(0)
    })

    it('renders the identical final state without celebrating', async () => {
        renderPanel({}, 'p1', null)

        expect(screen.getByTestId('hero-left-points')).not.toHaveAttribute('data-celebrating')

        await act(async () => {
            await vi.advanceTimersByTimeAsync(500)
        })

        expect(
            screen.getByTestId('showdown-left-2').querySelector('[data-testid="workout-box"]'),
        ).not.toHaveAttribute('data-animate')
    })

    it('does not shift layout: the daily grid renders seven columns either way', () => {
        const plain = renderPanel({}, 'p1', null)
        const boxes = plain.container.querySelectorAll('[data-testid="workout-box"]').length
        plain.unmount()

        const party = renderPanel({}, 'p1', 'self')
        expect(party.container.querySelectorAll('[data-testid="workout-box"]').length).toBe(boxes)
    })
})
