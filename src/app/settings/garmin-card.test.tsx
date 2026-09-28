import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GarminCard } from './garmin-card'

describe('GarminCard', () => {
    it('explains the login script when not connected, without a Disconnect button', () => {
        render(<GarminCard connection={{ status: 'not_connected', connectedAt: null, lastSyncedAt: null, lastError: null }} onDisconnectAction={vi.fn()} />)
        expect(screen.getByText(/not connected/i)).toBeInTheDocument()
        expect(screen.getByText(/garmin-login\.py/)).toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Disconnect' })).not.toBeInTheDocument()
    })

    it('shows the sync stamps and the last error when connected', () => {
        render(<GarminCard connection={{
            status: 'connected', connectedAt: '2026-09-29T06:00:00Z', lastSyncedAt: '2026-09-30T05:31:00Z', lastError: 'hrv 2026-09-30: 500',
        }} onDisconnectAction={vi.fn()} />)
        expect(screen.getByText('Garmin connected')).toBeInTheDocument()
        expect(screen.getByText('Last sync')).toBeInTheDocument()
        expect(screen.getByText('hrv 2026-09-30: 500')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Disconnect' }).className).toMatch(/h-11/)
    })

    it('says the connection expired and calls the action on Disconnect', async () => {
        const onDisconnectAction = vi.fn().mockResolvedValue({ success: true })
        render(<GarminCard connection={{ status: 'invalid', connectedAt: '2026-09-29T06:00:00Z', lastSyncedAt: null, lastError: null }} onDisconnectAction={onDisconnectAction} />)
        expect(screen.getByText(/expired/i)).toBeInTheDocument()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Disconnect' }))
        expect(onDisconnectAction).toHaveBeenCalledTimes(1)
    })
})
