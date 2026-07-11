import { describe, it, expect, vi, beforeAll } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addDays, format } from 'date-fns'
import { WeeklyPlanner } from './weekly-planner'

// Contract under test (not yet implemented):
//
// The Weekly Planner lets the user choose whether the plan starts **today** or
// **tomorrow**, via two toggle buttons labeled "Today" and "Tomorrow" that use
// `aria-pressed` to report selection. "Today" is selected by default.
//
// - The choice shifts the "Next 7 days" display window: choosing Tomorrow
//   drops today's day card and adds the day one week out.
// - When Google Calendar is connected, scheduling passes the choice as a
//   second argument to `onScheduleWithGoogleAction(efforts, 'today' | 'tomorrow')`.

// Radix Select renders via a portal and relies on pointer/scroll APIs jsdom
// doesn't implement. Shim them so the activity picker is drivable.
beforeAll(() => {
    Element.prototype.scrollIntoView = vi.fn()
    Element.prototype.hasPointerCapture = vi.fn()
    Element.prototype.setPointerCapture = vi.fn()
    Element.prototype.releasePointerCapture = vi.fn()
})

const activityTypes = [{ id: 'run', name: 'Run' }]

const baseProps = {
    activityTypes,
    history: [],
    existingPlan: [],
    onSaveAction: vi.fn().mockResolvedValue({ success: true }),
    onClearAction: vi.fn().mockResolvedValue({ success: true }),
    googleConnected: false,
    timeframe: { startTime: '09:00', endTime: '22:00' },
    onSaveTimeframeAction: vi.fn().mockResolvedValue({ success: true }),
    onPushToGoogleAction: vi.fn().mockResolvedValue({ success: true, pushedCount: 1 }),
    onScheduleWithGoogleAction: vi.fn().mockResolvedValue({ success: true, slots: [] }),
    onDisconnectGoogleAction: vi.fn().mockResolvedValue({ success: true }),
}

const dayLabel = (offset: number) => format(addDays(new Date(), offset), 'EEE, MMM d')

describe('WeeklyPlanner - start day choice', () => {
    it('offers Today and Tomorrow, with Today selected by default', () => {
        render(<WeeklyPlanner {...baseProps} />)

        expect(screen.getByRole('button', { name: /today/i })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: /tomorrow/i })).toHaveAttribute('aria-pressed', 'false')
    })

    it('marks Tomorrow as selected once chosen', async () => {
        const user = userEvent.setup()
        render(<WeeklyPlanner {...baseProps} />)

        await user.click(screen.getByRole('button', { name: /tomorrow/i }))

        expect(screen.getByRole('button', { name: /tomorrow/i })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByRole('button', { name: /today/i })).toHaveAttribute('aria-pressed', 'false')
    })

    it('shifts the 7-day display window forward when Tomorrow is chosen', async () => {
        const user = userEvent.setup()
        // A saved plan makes the day cards render.
        const existingPlan = [
            { activityTypeId: 'run', date: format(new Date(), 'yyyy-MM-dd'), time: '09:00' },
        ]
        render(<WeeklyPlanner {...baseProps} existingPlan={existingPlan} />)

        // Default window starts today.
        expect(screen.getByText(dayLabel(0))).toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: /tomorrow/i }))

        // Window now starts tomorrow: today's card is gone and the day one week
        // out has appeared.
        expect(screen.queryByText(dayLabel(0))).not.toBeInTheDocument()
        expect(screen.getByText(dayLabel(7))).toBeInTheDocument()
    })

    it('passes the chosen start to the Google scheduling action', async () => {
        const user = userEvent.setup()
        const onScheduleWithGoogleAction = vi.fn().mockResolvedValue({ success: true, slots: [] })
        render(
            <WeeklyPlanner
                {...baseProps}
                googleConnected={true}
                onScheduleWithGoogleAction={onScheduleWithGoogleAction}
            />,
        )

        // Add a "Run" effort via the activity picker.
        await user.click(screen.getByRole('combobox', { name: /activity/i }))
        await user.click(await screen.findByRole('option', { name: 'Run' }))
        await user.click(screen.getByRole('button', { name: /add effort/i }))

        // Choose Tomorrow, then schedule.
        await user.click(screen.getByRole('button', { name: /tomorrow/i }))
        await user.click(screen.getByRole('button', { name: /^schedule$/i }))

        await waitFor(() => {
            expect(onScheduleWithGoogleAction).toHaveBeenCalledWith(
                [{ activityTypeId: 'run', count: 1 }],
                'tomorrow',
            )
        })
    })
})
