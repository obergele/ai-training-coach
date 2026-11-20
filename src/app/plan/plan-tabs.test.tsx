import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlanTabs } from './plan-tabs'

afterEach(() => {
    vi.restoreAllMocks()
})

function renderTabs(initialTab: 'overall' | 'running' = 'overall') {
    return render(<PlanTabs initialTab={initialTab} overall={<p>overall content</p>} running={<p>running content</p>} />)
}

describe('PlanTabs (§9.1)', () => {
    it('is a labelled tablist of Overall and Running, Overall selected by default', () => {
        renderTabs()
        expect(screen.getByRole('tablist', { name: 'Plan view' })).toBeInTheDocument()
        expect(screen.getByRole('tab', { name: 'Overall' })).toHaveAttribute('aria-selected', 'true')
        expect(screen.getByRole('tab', { name: 'Running' })).toHaveAttribute('aria-selected', 'false')
    })

    it('starts on the tab the URL named', () => {
        renderTabs('running')
        expect(screen.getByRole('tab', { name: 'Running' })).toHaveAttribute('aria-selected', 'true')
    })

    it('switches tab, keeps both panels mounted, and writes ?tab= keeping every other parameter and the #hash', async () => {
        window.history.replaceState(null, '', '/plan?from=push#week-2026-11-23')
        const replace = vi.spyOn(window.history, 'replaceState')
        renderTabs()

        await userEvent.click(screen.getByRole('tab', { name: 'Running' }))

        expect(screen.getByRole('tab', { name: 'Running' })).toHaveAttribute('aria-selected', 'true')
        expect(replace).toHaveBeenLastCalledWith(null, '', '/plan?from=push&tab=running#week-2026-11-23')
        expect(screen.getByText('overall content').closest('[role="tabpanel"]')).toHaveAttribute('data-state', 'inactive')
        expect(screen.getByText('running content').closest('[role="tabpanel"]')).toHaveAttribute('data-state', 'active')
    })

    it('gives each tab a 44 px touch target', () => {
        renderTabs()
        for (const tab of screen.getAllByRole('tab')) expect(tab).toHaveClass('min-h-11')
    })
})
