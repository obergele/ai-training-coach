import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { GoalsDashboard } from './goals-dashboard'

vi.mock('recharts', async (importOriginal) =>
    (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))

const weeklySummary = { total: 10, both: 5, either: 2, neither: 3, sick: 1 }

const compositionLogs = [
    { date: '2026-09-01', muscle_mass_kg: 44, body_fat_mass_kg: 23 },
    { date: '2026-10-01', muscle_mass_kg: 44.5, body_fat_mass_kg: 22.4 },
]

function renderDashboard(overrides: Partial<Parameters<typeof GoalsDashboard>[0]> = {}) {
    return render(
        <GoalsDashboard
            sessions={[{ date: '2026-10-01', duration_minutes: 60 }]}
            weightLogs={[{ date: '2026-10-01', weight_kg: 99 }]}
            weeklySummary={weeklySummary}
            compositionLogs={compositionLogs}
            {...overrides}
        />,
    )
}

function sectionTitles() {
    return Array.from(document.querySelectorAll('[data-slot="card-title"]')).map((el) => el.textContent)
}

describe('GoalsDashboard', () => {
    // Owner's layout, 2026-10-31: the YTD summary on top, body composition at
    // the bottom, the two weekly progress cards gone.
    it('shows the sections top to bottom in the owner-chosen order', () => {
        renderDashboard()

        expect(sectionTitles()).toEqual([
            'Year-to-Date Weekly Goals',
            'Cumulative Duration (Hours)',
            'Weight Goal',
            'Muscle Mass',
            'Body Fat',
        ])
    })

    it('no longer shows the weekly duration and load progress cards', () => {
        renderDashboard()

        expect(screen.queryByText('Weekly Duration Goal')).not.toBeInTheDocument()
        expect(screen.queryByText('Weekly Load Goal')).not.toBeInTheDocument()
    })

    it('reports the year-to-date counts', () => {
        renderDashboard()

        expect(screen.getByText('Based on 10 total weeks with recorded goals this year.')).toBeInTheDocument()
    })

    it('leaves out the YTD summary when no week has a goal yet', () => {
        renderDashboard({ weeklySummary: { total: 0, both: 0, either: 0, neither: 0, sick: 0 } })

        expect(sectionTitles()).not.toContain('Year-to-Date Weekly Goals')
    })

    it('leaves out a body composition chart that has no readings', () => {
        renderDashboard({
            compositionLogs: [{ date: '2026-10-01', muscle_mass_kg: 44, body_fat_mass_kg: null }],
        })

        expect(sectionTitles()).toContain('Muscle Mass')
        expect(sectionTitles()).not.toContain('Body Fat')
    })
})
