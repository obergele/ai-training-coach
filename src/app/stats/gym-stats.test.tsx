import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { ComponentProps } from 'react'
import type { GymStatsChart } from './gym-stats-chart'
import { GymStats } from './gym-stats'

// The chart's own rendering is tested in gym-stats-chart.test.tsx; this
// component's contract is which series and labels it hands over.
vi.mock('./gym-stats-chart', () => ({
    GymStatsChart: (props: ComponentProps<typeof GymStatsChart>) => (
        <div
            data-testid="chart"
            data-view={props.view}
            data-bucket={props.view === 'volume' ? props.bucket : ''}
            data-metric={props.view === 'volume' ? props.metric : ''}
            data-values={JSON.stringify(
                props.view === 'repmax' ? props.points.map((p) => p.oneRepMax) : props.points.map((p) => p.value),
            )}
            data-empty={props.emptyMessage}
        />
    ),
}))

// Radix Select calls pointer-capture and scrollIntoView, which jsdom lacks.
beforeAll(() => {
    Element.prototype.hasPointerCapture ??= () => false
    Element.prototype.releasePointerCapture ??= () => {}
    Element.prototype.scrollIntoView ??= () => {}
})

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 31, 12)) // Saturday 2026-10-31
})

afterEach(() => {
    vi.useRealTimers()
})

const exercises = [
    { id: 'squat', name: 'Squats' },
    { id: 'curl', name: 'Leg Curls' },
    { id: 'press', name: 'Leg Press' },
]

function at(y: number, m: number, d: number) {
    return new Date(y, m - 1, d, 17).toISOString()
}

const logs = [
    { exercise_id: 'squat', completed_at: at(2025, 1, 10), sets: 3, reps: 6, weight_kg: 70 },
    { exercise_id: 'squat', completed_at: at(2026, 10, 5), sets: 3, reps: 6, weight_kg: 80 },
    { exercise_id: 'squat', completed_at: at(2026, 10, 12), sets: 3, reps: 6, weight_kg: 82.5 },
    { exercise_id: 'squat', completed_at: at(2026, 10, 26), sets: 3, reps: 6, weight_kg: 85 },
    { exercise_id: 'press', completed_at: at(2026, 9, 1), sets: 3, reps: 10, weight_kg: 120 },
    { exercise_id: 'press', completed_at: at(2026, 10, 28), sets: 3, reps: 10, weight_kg: 130 },
]

function chart() {
    const el = screen.getByTestId('chart')
    return {
        view: el.dataset.view,
        bucket: el.dataset.bucket,
        metric: el.dataset.metric,
        values: JSON.parse(el.dataset.values ?? '[]') as (number | null)[],
        empty: el.dataset.empty,
    }
}

function pressed(group: string) {
    return within(screen.getByRole('group', { name: group }))
        .getAllByRole('button')
        .filter((b) => b.getAttribute('aria-pressed') === 'true')
        .map((b) => b.textContent)
}

async function chooseExercise(name: string) {
    const user = userEvent.setup()
    await user.click(screen.getByRole('combobox', { name: 'Exercise' }))
    await user.click(screen.getByRole('option', { name }))
}

describe('GymStats', () => {
    it('opens on the most recently logged exercise, as rep max over three months', () => {
        render(<GymStats exercises={exercises} logs={logs} />)

        expect(screen.getByRole('combobox', { name: 'Exercise' })).toHaveTextContent('Leg Press')
        expect(pressed('View')).toEqual(['Rep max'])
        expect(pressed('Timeframe')).toEqual(['3M'])
        expect(chart().view).toBe('repmax')
        expect(chart().values).toHaveLength(2)
    })

    // Owner's call, 2026-10-31: alphabetical, not the gym's sort_order. The
    // fixture lists Squats before Leg Press, so this checks the sort too.
    it('lists only exercises that have been logged, alphabetically', async () => {
        render(<GymStats exercises={exercises} logs={logs} />)

        await userEvent.setup().click(screen.getByRole('combobox', { name: 'Exercise' }))

        expect(screen.getAllByRole('option').map((o) => o.textContent)).toEqual(['Leg Press', 'Squats'])
    })

    it('re-plots for the chosen exercise', async () => {
        render(<GymStats exercises={exercises} logs={logs} />)

        await chooseExercise('Squats')

        // Wathen 1RM of 3×6 at 80, 82.5 and 85 kg; the 2025 log is outside 3M.
        expect(chart().values).toEqual([96.3, 99.3, 102.3])
    })

    it('widens to every log on All', async () => {
        render(<GymStats exercises={exercises} logs={logs} />)
        await chooseExercise('Squats')

        await userEvent.setup().click(screen.getByRole('button', { name: 'All' }))

        expect(chart().values).toHaveLength(4)
    })

    it('shows grouping and metric only in the volume view, opening on daily total volume', async () => {
        render(<GymStats exercises={exercises} logs={logs} />)
        expect(screen.queryByRole('group', { name: 'Group by' })).not.toBeInTheDocument()
        expect(screen.queryByRole('group', { name: 'Metric' })).not.toBeInTheDocument()

        await userEvent.setup().click(screen.getByRole('button', { name: 'Volume' }))

        expect(pressed('Group by')).toEqual(['Day'])
        expect(pressed('Metric')).toEqual(['Total volume'])
        expect(chart()).toMatchObject({ view: 'volume', bucket: 'day', metric: 'volume' })
    })

    it('hands the chart the chosen grouping and metric', async () => {
        render(<GymStats exercises={exercises} logs={logs} />)
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Volume' }))

        await user.click(screen.getByRole('button', { name: 'Month' }))
        await user.click(screen.getByRole('button', { name: 'Rep count' }))

        // Leg Press, 3M by month: Jul to Oct, logs in Sep and Oct, 3×10 each.
        expect(chart()).toMatchObject({ bucket: 'month', metric: 'reps', values: [null, null, 30, 30] })
    })

    it('explains an empty chart in terms of what the view needs', async () => {
        render(<GymStats exercises={exercises} logs={logs} />)
        const user = userEvent.setup()
        expect(chart().empty).toBe('No weighted sets in this timeframe.')

        await user.click(screen.getByRole('button', { name: 'Volume' }))
        expect(chart().empty).toBe('Nothing logged in this timeframe.')

        await user.click(screen.getByRole('button', { name: 'Weight' }))
        expect(chart().empty).toBe('No weighted sets in this timeframe.')
    })

    it('points to the gym page before any weighted exercise is logged', () => {
        render(<GymStats exercises={exercises} logs={[]} />)

        expect(screen.queryByTestId('chart')).not.toBeInTheDocument()
        expect(screen.getByRole('link', { name: /gym/i })).toHaveAttribute('href', '/gym')
    })
})
