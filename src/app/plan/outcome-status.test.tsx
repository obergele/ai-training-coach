import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { OutcomeStatus } from './outcome-status'

describe('OutcomeStatus (U10)', () => {
    it('is mounted and empty before there is an outcome, and drops its top margin while empty', () => {
        render(<OutcomeStatus outcome={null} className="mt-3" />)
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        expect(status).toHaveClass('mt-3', 'empty:mt-0')
    })

    it('shows the text in the same node: muted when it went well, red when it did not', () => {
        const { rerender } = render(<OutcomeStatus outcome={null} />)
        const status = screen.getByRole('status')
        rerender(<OutcomeStatus outcome={{ ok: true, text: 'Plan updated.' }} />)
        expect(screen.getByRole('status')).toBe(status)
        expect(status).toHaveTextContent('Plan updated.')
        expect(status).toHaveClass('text-muted-foreground')
        rerender(<OutcomeStatus outcome={{ ok: false, text: 'Not authenticated' }} />)
        expect(screen.getByRole('status')).toBe(status)
        expect(status).toHaveClass('font-medium', 'text-destructive')
        expect(status).not.toHaveClass('text-muted-foreground')
    })
})
