import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { axisNumber, GymStatsChart, RepMaxTooltipContent, VolumeTooltipContent } from './gym-stats-chart'

vi.mock('recharts', async (importOriginal) =>
    (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))

const day = (d: number) => new Date(2026, 9, d).getTime()

describe('GymStatsChart', () => {
    it('draws rep max as a line with a dot per day', () => {
        const { container } = render(
            <GymStatsChart
                view="repmax"
                points={[
                    { ts: day(5), oneRepMax: 96.3, sets: 3, reps: 6, weightKg: 80 },
                    { ts: day(12), oneRepMax: 99.3, sets: 3, reps: 6, weightKg: 82.5 },
                ]}
                start={new Date(2026, 9, 1)}
                now={new Date(2026, 9, 31)}
                emptyMessage="No weighted sets in this timeframe."
            />,
        )

        expect(container.querySelector('.recharts-line')).toBeInTheDocument()
        expect(container.querySelectorAll('.recharts-line-dot')).toHaveLength(2)
    })

    it('draws volume as a bar per period that has a value', () => {
        const { container } = render(
            <GymStatsChart
                view="volume"
                points={[
                    { ts: day(5), value: 1500 },
                    { ts: day(12), value: null },
                    { ts: day(19), value: 1620 },
                ]}
                bucket="week"
                metric="volume"
                emptyMessage="Nothing logged in this timeframe."
            />,
        )

        // One group per bar; its path stays empty until the entry animation,
        // which jsdom never runs. A null period gets no group at all.
        expect(container.querySelectorAll('.recharts-bar-rectangle')).toHaveLength(2)
    })

    it('says why there is no chart instead of drawing an empty one', () => {
        const { container } = render(
            <GymStatsChart
                view="volume"
                points={[]}
                bucket="week"
                metric="volume"
                emptyMessage="Nothing logged in this timeframe."
            />,
        )

        expect(screen.getByText('Nothing logged in this timeframe.')).toBeInTheDocument()
        expect(container.querySelector('svg.recharts-surface')).not.toBeInTheDocument()
    })
})

// roborev 217: compact notation alone labelled the 1,350 tick "1.4K", between
// 900 and 1.8K. Below 10,000 the label is written in full.
describe('axisNumber', () => {
    it('writes values below 10,000 in full', () => {
        expect(axisNumber(0)).toBe('0')
        expect(axisNumber(450)).toBe('450')
        expect(axisNumber(1350)).toBe('1,350')
        expect(axisNumber(9999)).toBe('9,999')
    })

    it('shortens values from 10,000 up', () => {
        expect(axisNumber(10000)).toBe('10K')
        expect(axisNumber(12500)).toBe('12.5K')
        expect(axisNumber(1250000)).toBe('1.3M')
    })
})

describe('RepMaxTooltipContent', () => {
    it('gives the day, the estimate and the set it came from', () => {
        render(<RepMaxTooltipContent point={{ ts: day(26), oneRepMax: 102.3, sets: 3, reps: 6, weightKg: 85 }} />)

        expect(screen.getByText('Oct 26, 2026')).toBeInTheDocument()
        expect(screen.getByText('Est. 1RM: 102.3 kg')).toBeInTheDocument()
        expect(screen.getByText('3 × 6 @ 85 kg')).toBeInTheDocument()
    })
})

describe('VolumeTooltipContent', () => {
    it('names the period and gives total volume in kg', () => {
        render(<VolumeTooltipContent point={{ ts: day(26), value: 12450 }} bucket="week" metric="volume" />)

        expect(screen.getByText('Week 44, 2026')).toBeInTheDocument()
        expect(screen.getByText('Total volume: 12,450 kg')).toBeInTheDocument()
    })

    it('gives rep count in reps', () => {
        render(<VolumeTooltipContent point={{ ts: day(1), value: 1240 }} bucket="month" metric="reps" />)

        expect(screen.getByText('Oct 2026')).toBeInTheDocument()
        expect(screen.getByText('Rep count: 1,240 reps')).toBeInTheDocument()
    })

    it('gives weight as an average in kg', () => {
        render(<VolumeTooltipContent point={{ ts: day(5), value: 52.6 }} bucket="day" metric="weight" />)

        expect(screen.getByText('Avg weight: 52.6 kg')).toBeInTheDocument()
    })
})
