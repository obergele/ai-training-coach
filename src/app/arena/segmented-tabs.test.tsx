import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { SegmentedTabs, panelId, tabId } from './segmented-tabs'

const onValueChange = vi.fn()

beforeEach(() => {
    onValueChange.mockReset()
})

describe('SegmentedTabs', () => {
    it('renders the three labels in spec order', () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)

        expect(screen.getAllByRole('tab').map((tab) => tab.textContent)).toEqual([
            'LAST WEEK',
            'THIS WEEK',
            'ALL-TIME',
        ])
    })

    it('marks only the active tab selected', () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)

        expect(screen.getByRole('tab', { name: 'THIS WEEK' })).toHaveAttribute('aria-selected', 'true')
        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute('aria-selected', 'false')
    })

    it('sits inside a labelled tablist', () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)

        expect(screen.getByRole('tablist')).toHaveAccessibleName()
    })

    it('points each tab at its panel', () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)

        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute(
            'aria-controls',
            panelId('all-time'),
        )
        expect(screen.getByRole('tab', { name: 'ALL-TIME' })).toHaveAttribute('id', tabId('all-time'))
    })

    it('reports a tap', async () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)

        await userEvent.click(screen.getByRole('tab', { name: 'ALL-TIME' }))

        expect(onValueChange).toHaveBeenCalledWith('all-time')
    })

    // Roving tabindex: only the selected tab is in the page's tab order.
    it('keeps one tab stop', () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)

        expect(screen.getByRole('tab', { name: 'THIS WEEK' })).toHaveAttribute('tabindex', '0')
        expect(screen.getByRole('tab', { name: 'LAST WEEK' })).toHaveAttribute('tabindex', '-1')
    })

    it('moves with the arrow keys', async () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)
        screen.getByRole('tab', { name: 'THIS WEEK' }).focus()

        await userEvent.keyboard('{ArrowRight}')
        expect(onValueChange).toHaveBeenCalledWith('all-time')

        onValueChange.mockReset()
        await userEvent.keyboard('{ArrowLeft}')
        expect(onValueChange).toHaveBeenCalledWith('last-week')
    })

    it('jumps to the ends with Home and End', async () => {
        render(<SegmentedTabs value="this-week" onValueChange={onValueChange} />)
        screen.getByRole('tab', { name: 'THIS WEEK' }).focus()

        await userEvent.keyboard('{Home}')
        expect(onValueChange).toHaveBeenCalledWith('last-week')

        onValueChange.mockReset()
        await userEvent.keyboard('{End}')
        expect(onValueChange).toHaveBeenCalledWith('all-time')
    })

    it('does not run off either end', async () => {
        render(<SegmentedTabs value="last-week" onValueChange={onValueChange} />)
        screen.getByRole('tab', { name: 'LAST WEEK' }).focus()

        await userEvent.keyboard('{ArrowLeft}')

        expect(onValueChange).toHaveBeenCalledWith('last-week')
    })
})
