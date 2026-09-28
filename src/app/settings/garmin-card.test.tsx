import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GarminCard } from './garmin-card'

describe('GarminCard', () => {
    it('explains the login script when not connected, without a Disconnect button', () => {
        render(<GarminCard connection={{ status: 'not_connected', connectedLabel: 'never', lastSyncLabel: 'never', lastError: null }} onDisconnectAction={vi.fn()} />)
        expect(screen.getByText(/not connected/i)).toBeInTheDocument()
        expect(screen.getByText(/garmin-login\.py/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    })

    it('renders the server-formatted stamps and the last error verbatim when connected', () => {
        render(<GarminCard connection={{
            status: 'connected', connectedLabel: '29 Sep 2026, 09:00', lastSyncLabel: '30 Sep 2026, 08:31', lastError: 'hrv 2026-09-30: 500',
        }} onDisconnectAction={vi.fn()} />)
        expect(screen.getByText('Garmin connected')).toBeInTheDocument()
        expect(screen.getByText('Last sync')).toBeInTheDocument()
        expect(screen.getByText('29 Sep 2026, 09:00')).toBeInTheDocument()
        expect(screen.getByText('30 Sep 2026, 08:31')).toBeInTheDocument()
        expect(screen.getByText('hrv 2026-09-30: 500')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Disconnect' }).className).toMatch(/h-11/)
    })

    it('says the connection expired and calls the action on Disconnect', async () => {
        const onDisconnectAction = vi.fn().mockResolvedValue({ success: true })
        render(<GarminCard connection={{ status: 'invalid', connectedLabel: '29 Sep 2026, 09:00', lastSyncLabel: 'never', lastError: null }} onDisconnectAction={onDisconnectAction} />)
        expect(screen.getByText(/expired/i)).toBeInTheDocument()
        expect(screen.getByText('never')).toBeInTheDocument()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Disconnect' }))
        expect(onDisconnectAction).toHaveBeenCalledTimes(1)
    })
})
