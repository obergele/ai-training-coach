import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { WeeklyPlanner } from './weekly-planner'

// Contract under test (not yet implemented):
// `WeeklyPlanner` gains four new props:
//   - `googleConnected: boolean`
//   - `timeframe: { startTime: string; endTime: string }`
//   - `onSaveTimeframeAction: (timeframe) => Promise<{ error?: string; success?: boolean }>`
//   - `onPushToGoogleAction: (slots) => Promise<{ error?: string; success?: boolean; pushedCount?: number }>`
// When disconnected: a "Connect Google Calendar" link to `/api/google/connect`
// is shown; timeframe inputs and the "Add to Google Calendar" action are not.
// When connected: timeframe start/end `type="time"` inputs are pre-filled
// from `timeframe` and committed via an explicit "Save timeframe" button,
// which is disabled and shows an inline error when end <= start. An
// "Add to Google Calendar" button appears once a schedule exists
// (`existingPlan`/built schedule non-empty), calls `onPushToGoogleAction`
// with the current slots, and reports success/error afterward.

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
}

describe('WeeklyPlanner - Google Calendar connection state', () => {
    it('shows a Connect Google Calendar affordance when not connected', () => {
        render(<WeeklyPlanner {...baseProps} googleConnected={false} />)

        const connectLink = screen.getByRole('link', { name: /connect google calendar/i })
        expect(connectLink).toHaveAttribute('href', '/api/google/connect')
    })

    it('does not show timeframe controls or the push action when not connected', () => {
        render(<WeeklyPlanner {...baseProps} googleConnected={false} />)

        expect(screen.queryByLabelText(/start time/i)).not.toBeInTheDocument()
        expect(screen.queryByLabelText(/end time/i)).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: /add to google calendar/i })).not.toBeInTheDocument()
    })

    it('shows timeframe inputs pre-filled from props when connected', () => {
        render(<WeeklyPlanner {...baseProps} googleConnected={true} />)

        expect(screen.getByLabelText(/start time/i)).toHaveValue('09:00')
        expect(screen.getByLabelText(/end time/i)).toHaveValue('22:00')
    })

    it('does not render the Connect Google Calendar link when already connected', () => {
        render(<WeeklyPlanner {...baseProps} googleConnected={true} />)

        expect(screen.queryByRole('link', { name: /connect google calendar/i })).not.toBeInTheDocument()
    })
})

describe('WeeklyPlanner - timeframe editing', () => {
    it('saves a valid timeframe change', async () => {
        const user = userEvent.setup()
        const onSaveTimeframeAction = vi.fn().mockResolvedValue({ success: true })
        render(
            <WeeklyPlanner {...baseProps} googleConnected={true} onSaveTimeframeAction={onSaveTimeframeAction} />,
        )

        await user.clear(screen.getByLabelText(/start time/i))
        await user.type(screen.getByLabelText(/start time/i), '08:00')
        await user.click(screen.getByRole('button', { name: /save timeframe/i }))

        await waitFor(() => {
            expect(onSaveTimeframeAction).toHaveBeenCalledWith({ startTime: '08:00', endTime: '22:00' })
        })
    })

    it('rejects an end time at or before the start time without calling the action', async () => {
        const user = userEvent.setup()
        const onSaveTimeframeAction = vi.fn().mockResolvedValue({ success: true })
        render(
            <WeeklyPlanner {...baseProps} googleConnected={true} onSaveTimeframeAction={onSaveTimeframeAction} />,
        )

        await user.clear(screen.getByLabelText(/end time/i))
        await user.type(screen.getByLabelText(/end time/i), '08:00')
        await user.click(screen.getByRole('button', { name: /save timeframe/i }))

        expect(await screen.findByText(/end time must be after start time/i)).toBeInTheDocument()
        expect(onSaveTimeframeAction).not.toHaveBeenCalled()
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
        const onPushToGoogleAction = vi.fn().mockResolvedValue({ success: true, pushedCount: 1 })
        render(
            <WeeklyPlanner
                {...baseProps}
                googleConnected={true}
                existingPlan={existingPlan}
                onPushToGoogleAction={onPushToGoogleAction}
            />,
        )

        await user.click(screen.getByRole('button', { name: /add to google calendar/i }))

        await waitFor(() => {
            expect(onPushToGoogleAction).toHaveBeenCalledWith(existingPlan)
        })
        expect(await screen.findByText(/added 1 event/i)).toBeInTheDocument()
    })

    it('shows an error message when the push fails', async () => {
        const user = userEvent.setup()
        const onPushToGoogleAction = vi.fn().mockResolvedValue({ error: 'Google Calendar sync failed' })
        render(
            <WeeklyPlanner
                {...baseProps}
                googleConnected={true}
                existingPlan={existingPlan}
                onPushToGoogleAction={onPushToGoogleAction}
            />,
        )

        await user.click(screen.getByRole('button', { name: /add to google calendar/i }))

        expect(await screen.findByText(/google calendar sync failed/i)).toBeInTheDocument()
    })
})
