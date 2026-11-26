import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { RunningView } from '@/utils/running/tab/view'
import { RunningTab } from './running-tab'

vi.mock('recharts', async importOriginal => (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))

const actions = {
    onSaveGoalAction: vi.fn().mockResolvedValue({ ok: true }),
    onStartMaintenanceAction: vi.fn().mockResolvedValue({ ok: true }),
    onSaveFitnessAction: vi.fn().mockResolvedValue({ ok: true }),
    onSetSendToWatchAction: vi.fn().mockResolvedValue({ ok: true }),
    onReplanAction: vi.fn().mockResolvedValue({ status: 'done', message: 'Done.' }),
    onSaveBeltSpeedsAction: vi.fn().mockResolvedValue({ ok: true, status: 'saved', message: null }),
}
const FORM = { needsResult: { '5k': false, '10k': false, half: false }, result: null, hr: { max: null, rest: null, lthr: null }, placeholders: { max: null, rest: null, lthr: null } }
const EMPTY: RunningView = { today: '2026-11-25', plan: null, status: null, startsOn: null, thisWeek: [], weeks: [], chart: [], form: FORM, review: null }
const FULL: RunningView = {
    ...EMPTY,
    plan: { kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-03-14' },
    status: { title: 'Half marathon plan', goal: null, fitness: 'VDOT 43.8 · Time trial, 4 Nov · high confidence', timeline: 'Build', warnings: [], sendToWatch: false },
}

describe('RunningTab (§9.2)', () => {
    it('says the plan could not load, and nothing else, when the read failed', () => {
        render(<RunningTab view={null} {...actions} />)
        expect(screen.getByRole('alert')).toHaveTextContent('Could not load your running plan')
        expect(screen.queryByText('Goal')).not.toBeInTheDocument()
    })

    it('with no plan, offers the goal bar and Start maintenance plan, and explains', () => {
        render(<RunningTab view={EMPTY} {...actions} />)
        expect(screen.getByRole('button', { name: 'Start maintenance plan' })).toBeInTheDocument()
        expect(screen.getByText(/No running plan yet/)).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'This week' })).not.toBeInTheDocument()
    })

    it('with a plan, shows the status card, the latest review, this week and the plan overview, in that order', () => {
        render(<RunningTab view={FULL} {...actions} />)
        const headings = screen.getAllByRole('heading').map(h => h.textContent)
        expect(headings).toEqual(['This week', 'Plan overview'])
        // The review card sits between the status card and This week (§9.2 order).
        const status = screen.getByText('Half marathon plan')
        const review = screen.getByText('Latest review')
        expect(status.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(review.compareDocumentPosition(screen.getByRole('heading', { name: 'This week' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Review my run' })).toBeInTheDocument()
        expect(screen.getByText('Half marathon plan')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Edit fitness inputs' })).toBeInTheDocument()
    })

    it('remounts the goal bar when the plan changes kind, so a stale race goal is not shown (controller ruling, Task 14)', () => {
        const race: RunningView = {
            ...FULL,
            plan: { kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-03-07' },
        }
        const { rerender } = render(<RunningTab view={race} {...actions} />)
        expect(screen.getByRole('textbox', { name: 'Goal time, minutes' })).toHaveValue('45')
        expect(screen.getByRole('button', { name: 'No race' })).toBeInTheDocument()
        const maintenance: RunningView = {
            ...race,
            plan: { kind: 'maintenance', distance: null, goal_seconds: null, race_date: null },
            status: { ...FULL.status!, title: 'Maintenance plan' },
        }
        rerender(<RunningTab view={maintenance} {...actions} />)
        expect(screen.getByRole('textbox', { name: 'Goal time, minutes' })).toHaveValue('')
        expect(screen.queryByRole('button', { name: 'No race' })).not.toBeInTheDocument()
    })
})
