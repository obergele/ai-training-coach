import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import ArenaError from './error'

// F8/F9: no route under src/app/ had an error boundary, so a throw during
// render (an invalid competitions.timezone making toZonedTime throw, for
// instance) took the whole route to a raw Next error page instead of the
// designed ArenaErrorState card. This boundary is what catches that.
describe('ArenaError', () => {
    beforeEach(() => {
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    afterEach(() => {
        vi.restoreAllMocks()
    })

    it('renders a card consistent with the designed error state', () => {
        render(<ArenaError error={new Error('boom')} reset={vi.fn()} />)

        expect(screen.getByTestId('arena-error-state')).toBeInTheDocument()
        expect(screen.getByText(/arena unavailable/i)).toBeInTheDocument()
    })

    it('calls reset when the retry button is pressed', async () => {
        const reset = vi.fn()
        render(<ArenaError error={new Error('boom')} reset={reset} />)

        await userEvent.click(screen.getByRole('button', { name: /try again/i }))

        expect(reset).toHaveBeenCalledTimes(1)
    })
})
