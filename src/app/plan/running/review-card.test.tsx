import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { REPLAN_THREW } from '../use-replan'
import { NO_REVIEW_YET, ReviewCard } from './review-card'

const REVIEW = {
    when: 'Sat 21 Nov, 08:14',
    summary: 'A steady 3×10, a little hot on the second rep.',
    changes: ["Eased Thursday's 4×4 min to an easy run", 'Paces slowed by 1 VDOT point'],
    status: null,
}

describe('ReviewCard (§9.2 item 3, R21)', () => {
    it('shows when the review ran, its summary and what it changed', () => {
        render(<ReviewCard review={REVIEW} onReplanAction={vi.fn()} />)
        expect(screen.getByText('Latest review')).toBeInTheDocument()
        expect(screen.getByText('Sat 21 Nov, 08:14')).toBeInTheDocument()
        expect(screen.getByText(REVIEW.summary)).toBeInTheDocument()
        expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(REVIEW.changes)
    })

    it('says so before any review, and shows a skipped or failed run\'s status line', () => {
        const { rerender } = render(<ReviewCard review={null} onReplanAction={vi.fn()} />)
        expect(screen.getByText(NO_REVIEW_YET)).toBeInTheDocument()
        rerender(<ReviewCard review={{ when: null, summary: null, changes: [], status: "This morning's review couldn't finish." }} onReplanAction={vi.fn()} />)
        expect(screen.getByText("This morning's review couldn't finish.")).toBeInTheDocument()
        expect(screen.queryByText(NO_REVIEW_YET)).not.toBeInTheDocument()
    })

    it('runs Review my run with a pending state, then the outcome', async () => {
        let resolve: (value: { status: 'done'; message: string }) => void = () => {}
        const onReplanAction = vi.fn(() => new Promise<{ status: 'done'; message: string }>(r => { resolve = r }))
        render(<ReviewCard review={REVIEW} onReplanAction={onReplanAction} />)
        await userEvent.click(screen.getByRole('button', { name: 'Review my run' }))
        // The pending state renders on a transition, a render after the click: wait for it (flaky under load before).
        expect(await screen.findByRole('button', { name: 'Reviewing…' })).toBeDisabled()
        resolve({ status: 'done', message: 'Your plan is updated.' })
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Your plan is updated.'))
        expect(screen.getByRole('button', { name: 'Review my run' })).toHaveClass('h-11')
    })

    it('says the coach could not be reached when the action throws, and stays on the page', async () => {
        render(<ReviewCard review={REVIEW} onReplanAction={vi.fn().mockRejectedValue(new Error('Failed to fetch'))} />)
        await userEvent.click(screen.getByRole('button', { name: 'Review my run' }))
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(REPLAN_THREW))
        expect(screen.getByRole('button', { name: 'Review my run' })).toBeEnabled()
    })

    it('keeps its status region mounted, empty until Review my run answers (U10)', async () => {
        render(<ReviewCard review={REVIEW} onReplanAction={vi.fn().mockRejectedValue(new Error('Failed to fetch'))} />)
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        await userEvent.click(screen.getByRole('button', { name: 'Review my run' }))
        await waitFor(() => expect(status).toHaveTextContent(REPLAN_THREW))
        expect(screen.getByRole('status')).toBe(status)
    })
})
