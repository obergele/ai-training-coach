import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { WeekView } from '@/utils/running/tab/view'
import { PlanOverview } from './plan-overview'

// The chart is covered on its own; here it is a button that picks a week, as a tap on a bar does.
vi.mock('./weekly-distance-chart', () => ({
    WeeklyDistanceChart: ({ onSelectWeek }: { onSelectWeek: (week: string) => void }) => (
        <button type="button" onClick={() => onSelectWeek('2026-11-02')}>bar of 2 Nov</button>
    ),
}))

const WEEKS: WeekView[] = [
    {
        week_start: '2026-11-02', label: '2–8 Nov', summary: 'Base · Outdoor · 22.5 km · long 10 km', markers: ['time_trial'], current: false,
        workouts: [{ id: 't1', title: 'Time trial 5K', distance: '8.5 km' }],
    },
    {
        week_start: '2026-11-23', label: '23–29 Nov', summary: 'Base · Outdoor · 21 km · long 9 km', markers: ['cutback'], current: true,
        workouts: [{ id: 'c1', title: '2×10 min', distance: '8 km' }],
    },
]

describe('PlanOverview (§9.2 item 5)', () => {
    it('lists every week with its markers, this week marked and open', () => {
        render(<PlanOverview weeks={WEEKS} chart={[]} />)
        expect(screen.getByRole('button', { name: /2–8 Nov/ })).toHaveAttribute('aria-expanded', 'false')
        expect(screen.getByRole('button', { name: /23–29 Nov · This week/ })).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByText('Time trial')).toBeInTheDocument()
        expect(screen.getByText('Cutback')).toBeInTheDocument()
        expect(screen.getByText('2×10 min')).toBeInTheDocument()
        expect(screen.queryByText('Time trial 5K')).not.toBeInTheDocument()
    })

    it('opens a week from its row, and from a tap on its bar', async () => {
        const user = userEvent.setup()
        render(<PlanOverview weeks={WEEKS} chart={[]} />)
        await user.click(screen.getByRole('button', { name: /2–8 Nov/ }))
        expect(screen.getByText('Time trial 5K')).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: /2–8 Nov/ }))
        expect(screen.queryByText('Time trial 5K')).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'bar of 2 Nov' }))
        expect(screen.getByText('Time trial 5K')).toBeInTheDocument()
    })

    it('gives each week row a 44 px touch target', () => {
        render(<PlanOverview weeks={WEEKS} chart={[]} />)
        expect(screen.getByRole('button', { name: /2–8 Nov/ })).toHaveClass('min-h-11')
    })
})
