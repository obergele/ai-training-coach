import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RUNNING_SAVE_FAILED } from './action-types'
import { WatchSwitch } from './watch-switch'

const toggle = () => screen.getByRole('switch', { name: 'Send runs to my watch' })

describe('WatchSwitch (W11)', () => {
    it('turns on at once and asks the action to send the runs', async () => {
        const onSetAction = vi.fn().mockResolvedValue({ ok: true })
        render(<WatchSwitch on={false} onSetAction={onSetAction} />)
        await userEvent.click(toggle())
        expect(onSetAction).toHaveBeenCalledWith({ on: true })
        expect(toggle()).toHaveAttribute('aria-checked', 'true')
        expect(screen.getByRole('alert')).toBeEmptyDOMElement()
    })

    it('keeps both live regions mounted and empty until there is something to say, so a screen reader announces it (Wave 5 V7)', async () => {
        const warning = "Saved, but Garmin isn't connected, so no runs were sent to your watch."
        render(<WatchSwitch on={false} onSetAction={vi.fn().mockResolvedValue({ ok: true, warning })} />)
        const status = screen.getByRole('status')
        const alert = screen.getByRole('alert')
        expect(status).toBeEmptyDOMElement()
        expect(alert).toBeEmptyDOMElement()

        await userEvent.click(toggle())
        await waitFor(() => expect(status).toHaveTextContent(warning))
        // The same nodes, not new ones: a region mounted together with its text is often not announced.
        expect(screen.getByRole('status')).toBe(status)
        expect(screen.getByRole('alert')).toBe(alert)
    })

    it('toggles from a tap anywhere on its row, which is at least 44 px tall', async () => {
        const onSetAction = vi.fn().mockResolvedValue({ ok: true })
        render(<WatchSwitch on={true} onSetAction={onSetAction} />)
        const row = screen.getByText('Send runs to my watch').closest('label')!
        expect(row).toHaveClass('min-h-11')
        await userEvent.click(screen.getByText('Send runs to my watch'))
        expect(onSetAction).toHaveBeenCalledWith({ on: false })
        expect(onSetAction).toHaveBeenCalledTimes(1)
    })

    it('keeps the new state and shows the warning when the save stands but Garmin did not follow', async () => {
        const warning = "Saved, but Garmin isn't connected, so no runs were sent to your watch."
        render(<WatchSwitch on={false} onSetAction={vi.fn().mockResolvedValue({ ok: true, warning })} />)
        await userEvent.click(toggle())
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(warning))
        expect(toggle()).toHaveAttribute('aria-checked', 'true')
    })

    it('reverts and says why when the save is refused or throws', async () => {
        const onSetAction = vi.fn()
            .mockResolvedValueOnce({ error: 'Save a goal or start a maintenance plan first.' })
            .mockRejectedValueOnce(new Error('network'))
        render(<WatchSwitch on={false} onSetAction={onSetAction} />)

        await userEvent.click(toggle())
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Save a goal or start a maintenance plan first.'))
        expect(toggle()).toHaveAttribute('aria-checked', 'false')
        // The switch is disabled while the save runs; the transition can end a tick after the alert renders.
        await waitFor(() => expect(toggle()).toBeEnabled())

        await userEvent.click(toggle())
        await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(RUNNING_SAVE_FAILED))
        expect(toggle()).toHaveAttribute('aria-checked', 'false')
    })
})
