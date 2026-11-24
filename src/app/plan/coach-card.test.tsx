import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CoachCard } from './coach-card'
import { REPLAN_THREW } from './use-replan'
import type { CoachSummary } from '@/utils/planner/agent/summary'

const summary: CoachSummary = {
    headline: 'Easy day',
    guidance: 'HRV is low; keep it light.',
    changes: 'Moved intervals to Friday.',
    rationale: 'HRV dipped overnight.',
    statusLine: "Planned 08:31 from this morning's data",
    tone: 'ok',
}

describe('CoachCard', () => {
    it('shows the headline, guidance, changes and status', () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn()} />)
        expect(screen.getByText('Easy day')).toBeInTheDocument()
        expect(screen.getByText('HRV is low; keep it light.')).toBeInTheDocument()
        expect(screen.getByText('Moved intervals to Friday.')).toBeInTheDocument()
        expect(screen.getByText("Planned 08:31 from this morning's data")).toBeInTheDocument()
        expect(screen.getByText('HRV dipped overnight.').closest('details')).not.toBeNull()
    })

    it('says so when there is no run yet, and still offers Re-plan', () => {
        render(<CoachCard summary={null} onReplanAction={vi.fn()} />)
        expect(screen.getByText('No plan from the coach yet today.')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /re-plan now/i })).toBeInTheDocument()
    })

    it('runs Re-plan, shows the pending state, then the outcome', async () => {
        let resolve: (value: { status: 'waiting_sync'; message: string }) => void = () => {}
        const onReplanAction = vi.fn(() => new Promise<{ status: 'waiting_sync'; message: string }>(r => { resolve = r }))
        render(<CoachCard summary={summary} onReplanAction={onReplanAction} />)

        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        // The pending state renders on a transition, a render after the click: wait for it (flaky under load before).
        expect(await screen.findByRole('button', { name: /re-planning/i })).toBeDisabled()

        resolve({ status: 'waiting_sync', message: "Your watch hasn't synced last night's sleep yet." })
        await waitFor(() => expect(screen.getByText("Your watch hasn't synced last night's sleep yet.")).toBeInTheDocument())
        expect(screen.getByRole('button', { name: /re-plan now/i })).toBeEnabled()
    })

    it('shows an action error', async () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn().mockResolvedValue({ error: 'Not authenticated' })} />)
        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        await waitFor(() => expect(screen.getByText('Not authenticated')).toBeInTheDocument())
    })

    it('keeps the button a 44 px touch target', () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn()} />)
        expect(screen.getByRole('button', { name: /re-plan now/i }).className).toContain('h-11')
    })

    it('says the coach could not be reached when Re-plan throws, instead of blanking the page (R21)', async () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn().mockRejectedValue(new Error('Failed to fetch'))} />)
        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        await waitFor(() => expect(screen.getByText(REPLAN_THREW)).toBeInTheDocument())
    })

    it('keeps its status region mounted, empty until Re-plan answers, so the outcome is announced (U10)', async () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn().mockResolvedValue({ error: 'Not authenticated' })} />)
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        await waitFor(() => expect(status).toHaveTextContent('Not authenticated'))
        expect(screen.getByRole('status')).toBe(status)
    })
})
