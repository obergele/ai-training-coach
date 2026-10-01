import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GoogleCalendarCard } from './google-calendar-card'

// When disconnected: a "Connect Google Calendar" link to `/api/google/connect`
// is shown; timeframe inputs are not. When connected: timeframe start/end
// `type="time"` inputs are pre-filled from `timeframe` and committed via an
// explicit "Save timeframe" button, which shows an inline error and does not
// call the action when end <= start.

const baseProps = {
    googleConnected: false,
    timeframe: { startTime: '09:00', endTime: '22:00' },
    onSaveTimeframeAction: vi.fn().mockResolvedValue({ success: true }),
    onDisconnectGoogleAction: vi.fn().mockResolvedValue({ success: true }),
}

describe('GoogleCalendarCard - Google Calendar connection state', () => {
    it('shows a Connect Google Calendar affordance when not connected', () => {
        render(<GoogleCalendarCard {...baseProps} googleConnected={false} />)

        const connectLink = screen.getByRole('link', { name: /connect google calendar/i })
        expect(connectLink).toHaveAttribute('href', '/api/google/connect')
    })

    it('does not show timeframe controls when not connected', () => {
        render(<GoogleCalendarCard {...baseProps} googleConnected={false} />)

        expect(screen.queryByLabelText(/start time/i)).not.toBeInTheDocument()
        expect(screen.queryByLabelText(/end time/i)).not.toBeInTheDocument()
    })

    it('shows timeframe inputs pre-filled from props when connected', () => {
        render(<GoogleCalendarCard {...baseProps} googleConnected={true} />)

        expect(screen.getByLabelText(/start time/i)).toHaveValue('09:00')
        expect(screen.getByLabelText(/end time/i)).toHaveValue('22:00')
    })

    it('does not render the Connect Google Calendar link when already connected', () => {
        render(<GoogleCalendarCard {...baseProps} googleConnected={true} />)

        expect(screen.queryByRole('link', { name: /connect google calendar/i })).not.toBeInTheDocument()
    })
})

describe('GoogleCalendarCard - timeframe editing', () => {
    it('saves a valid timeframe change', async () => {
        const user = userEvent.setup()
        const onSaveTimeframeAction = vi.fn().mockResolvedValue({ success: true })
        render(
            <GoogleCalendarCard {...baseProps} googleConnected={true} onSaveTimeframeAction={onSaveTimeframeAction} />,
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
            <GoogleCalendarCard {...baseProps} googleConnected={true} onSaveTimeframeAction={onSaveTimeframeAction} />,
        )

        await user.clear(screen.getByLabelText(/end time/i))
        await user.type(screen.getByLabelText(/end time/i), '08:00')
        await user.click(screen.getByRole('button', { name: /save timeframe/i }))

        expect(await screen.findByText(/end time must be after start time/i)).toBeInTheDocument()
        expect(onSaveTimeframeAction).not.toHaveBeenCalled()
    })
})

