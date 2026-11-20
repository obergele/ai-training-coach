import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { WeekDistance } from '@/utils/running/tab/chart'
import { chartData, winterRuns, WeeklyDistanceChart } from './weekly-distance-chart'

vi.mock('recharts', async importOriginal => (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))

const week = (week_start: string, over: Partial<WeekDistance> = {}): WeekDistance => ({
    week_start, actual_km: null, planned_km: null, remaining_km: null, season: 'summer', phase: 'base', marker: null, ...over,
})
const SERIES = [
    week('2026-11-16', { actual_km: 18 }),
    week('2026-11-23', { actual_km: 7, planned_km: 24, remaining_km: 17 }),
    week('2026-11-30', { planned_km: 20.5, season: 'winter' }),
    week('2026-12-07', { planned_km: 22, season: 'winter' }),
    week('2026-12-14', { planned_km: 30, marker: 'race' }),
]

describe('chartData and winterRuns', () => {
    it('stacks done under ahead: past weeks all done, this week both, future weeks all ahead', () => {
        expect(chartData(SERIES).map(d => [d.done, d.ahead])).toEqual([[18, 0], [7, 17], [0, 20.5], [0, 22], [0, 30]])
    })

    it('joins consecutive winter weeks into one band', () => {
        expect(winterRuns(SERIES)).toEqual([{ from: '2026-11-30', to: '2026-12-07' }])
    })
})

describe('WeeklyDistanceChart (§9.3)', () => {
    it('carries every week in a table for screen readers, race week named, and a legend', () => {
        const { container } = render(<WeeklyDistanceChart series={SERIES} onSelectWeek={() => {}} />)
        const table = screen.getByRole('table', { name: 'Weekly running distance' })
        const rows = within(table).getAllByRole('row')
        expect(rows).toHaveLength(6)
        expect(within(rows[2]).getByRole('rowheader')).toHaveTextContent('23–29 Nov')
        expect(within(rows[2]).getAllByRole('cell').map(c => c.textContent)).toEqual(['7 km', '24 km'])
        expect(within(rows[5]).getByRole('rowheader')).toHaveTextContent('14–20 Dec (race week)')
        // The table's own headers also read Done and Planned, so the legend is checked where it lives.
        const legend = container.querySelector('figcaption')!
        expect(legend).toHaveTextContent('Done')
        expect(legend).toHaveTextContent('Planned')
        expect(legend).toHaveTextContent('Treadmill season')
    })

    it('names the unit once in a visible line and keeps it off the y-axis tick labels, so they fit a 32 px axis', () => {
        const { container } = render(<WeeklyDistanceChart series={SERIES} onSelectWeek={() => {}} />)
        expect(screen.getByText('Kilometres per week').closest('[aria-hidden="true"]')).toBeNull()
        const ticks = [...container.querySelectorAll('.recharts-yAxis-tick-labels text')].map(t => t.textContent)
        expect(ticks.length).toBeGreaterThan(0)
        expect(ticks.every(t => /^\d+$/.test(t ?? ''))).toBe(true)
    })

    it('draws nothing for an empty series', () => {
        const { container } = render(<WeeklyDistanceChart series={[]} onSelectWeek={() => {}} />)
        expect(container).toBeEmptyDOMElement()
    })
})
