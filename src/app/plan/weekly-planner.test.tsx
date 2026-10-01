import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WeeklyPlanner } from './weekly-planner'

// The planner shows the coach's (or a saved) plan for the next 7 days. Manual
// effort scheduling is gone, and Google Calendar connection and timeframe
// settings live on /settings (see settings/google-calendar-card.test.tsx).
// What stays here: the "Add to Google Calendar" push once a plan exists.

const activityTypes = [{ id: 'run', name: 'Run' }]

const baseProps = {
    activityTypes,
    existingPlan: [],
    onClearAction: vi.fn().mockResolvedValue({ success: true }),
    googleConnected: false,
    onSyncCalendarAction: vi.fn().mockResolvedValue({ success: true, inserted: 1 }),
}

describe('WeeklyPlanner - layout', () => {
    it('has no manual effort builder or Google Calendar settings', () => {
        render(<WeeklyPlanner {...baseProps} />)

        expect(screen.queryByText(/training efforts/i)).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /add effort/i })).not.toBeInTheDocument()
        expect(screen.queryByRole('link', { name: /connect google calendar/i })).not.toBeInTheDocument()
        expect(screen.queryByLabelText(/start time/i)).not.toBeInTheDocument()
    })

    it('does not show the push action when Google Calendar is not connected', () => {
        const existingPlan = [{ activityTypeId: 'run', date: '2026-07-13', time: '09:00' }]
        render(<WeeklyPlanner {...baseProps} googleConnected={false} existingPlan={existingPlan} />)

        expect(screen.queryByRole('button', { name: /add to google calendar/i })).not.toBeInTheDocument()
    })
})

describe('WeeklyPlanner - pushing the plan to Google Calendar', () => {
    const existingPlan = [{ activityTypeId: 'run', date: '2026-07-13', time: '09:00' }]

    it('does not show the push action when there is no schedule yet', () => {
        render(<WeeklyPlanner {...baseProps} googleConnected={true} existingPlan={[]} />)

        expect(screen.queryByRole('button', { name: /add to google calendar/i })).not.toBeInTheDocument()
    })

    it('pushes the current schedule to Google Calendar and reports success', async () => {
        const user = userEvent.setup()
        const onSyncCalendarAction = vi.fn().mockResolvedValue({ success: true, inserted: 1 })
        render(
            <WeeklyPlanner
                {...baseProps}
                googleConnected={true}
                existingPlan={existingPlan}
                onSyncCalendarAction={onSyncCalendarAction}
            />,
        )

        await user.click(screen.getByRole('button', { name: /add to google calendar/i }))

        await waitFor(() => {
            expect(onSyncCalendarAction).toHaveBeenCalledWith()
        })
        expect(await screen.findByText(/1 event added/i)).toBeInTheDocument()
    })

    it('shows an error message when the push fails', async () => {
        const user = userEvent.setup()
        const onSyncCalendarAction = vi.fn().mockResolvedValue({ error: 'Google Calendar sync failed' })
        render(
            <WeeklyPlanner
                {...baseProps}
                googleConnected={true}
                existingPlan={existingPlan}
                onSyncCalendarAction={onSyncCalendarAction}
            />,
        )

        await user.click(screen.getByRole('button', { name: /add to google calendar/i }))

        expect(await screen.findByText(/google calendar sync failed/i)).toBeInTheDocument()
    })
})
