import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BeltView } from '@/utils/running/belt/view'
import { BELT_SAVE_FAILED } from './action-types'
import { BeltSpeedsDialog } from './belt-speeds-dialog'

const ID = '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10'
const BELT: BeltView = {
    rows: [{ label: 'Warm-up', amount: '2 km', speed: '' }, { label: 'Rep 1', amount: '10 min', speed: '12.0' }],
    status: 'none', statusText: null, note: null,
}

function open(belt = BELT, action = vi.fn().mockResolvedValue({ ok: true, status: 'applied', message: null })) {
    const user = userEvent.setup()
    render(<BeltSpeedsDialog workoutId={ID} title="3×10 min" belt={belt} onSaveBeltSpeedsAction={action} />)
    return { user, action, click: () => user.click(screen.getByRole('button', { name: 'Belt speeds' })) }
}

describe('BeltSpeedsDialog (treadmill belt speeds §4)', () => {
    it('opens on one row per step, pre-filled, with the pace beside a filled one', async () => {
        const { click } = open()
        await click()
        expect(screen.getByLabelText(/Rep 1/)).toHaveValue('12.0')
        expect(screen.getByLabelText(/Warm-up/)).toHaveValue('')
        expect(screen.getByText('km/h · 5:00/km')).toBeInTheDocument()
    })

    it('blocks saving with an empty row and names it', async () => {
        const { user, action, click } = open()
        await click()
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(screen.getByText('Enter a speed.')).toBeInTheDocument()
        expect(action).not.toHaveBeenCalled()
    })

    it('saves the typed speeds, a comma working as the point, and shows the outcome', async () => {
        const { user, action, click } = open()
        await click()
        await user.type(screen.getByLabelText(/Warm-up/), '9,5')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(action).toHaveBeenCalledWith({ workout_id: ID, speeds: [9.5, 12] })
        expect(await screen.findByText('Applied to the run.')).toBeInTheDocument()
    })

    it("shows a matching error as Couldn't match, and a failed save as an error", async () => {
        const action = vi.fn()
            .mockResolvedValueOnce({ ok: true, status: 'error', message: "the run's laps carry no workout steps" })
            .mockRejectedValueOnce(new Error('network'))
        const { user, click } = open({ ...BELT, rows: [BELT.rows[1]] }, action)
        await click()
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByText("Couldn't match: the run's laps carry no workout steps.")).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByText(BELT_SAVE_FAILED)).toBeInTheDocument()
    })

    it("shows the saved entry's status on reopening, so the sheet does not hide a reason", async () => {
        const text = "Couldn't match: two treadmill runs on that day."
        const { click } = open({ ...BELT, status: 'error', statusText: text })
        await click()
        expect(screen.getByText(text)).toBeInTheDocument()
    })

    it("shows a time trial's note", async () => {
        const { click } = open({ ...BELT, note: "Fitness was already set from Garmin's numbers. Adjust it under Fitness if needed." })
        await click()
        expect(screen.getByText(/Fitness was already set/)).toBeInTheDocument()
    })
})
