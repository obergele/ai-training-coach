import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FormView, StatusView } from '@/utils/running/tab/view'
import { RUNNING_SAVE_FAILED } from './action-types'
import { StatusCard } from './status-card'

const TODAY = '2026-11-18'
const STATUS: StatusView = {
    title: 'Half marathon plan',
    goal: { status: 'stretch', label: 'Stretch', goal: '1:45:00', predicted_now: '1:47:30', predicted_race: '1:46:10' },
    fitness: 'VDOT 43.8 · Time trial, 4 Nov · high confidence',
    timeline: 'Build · 15 weeks to race day · Outdoor season until 29 Nov',
    warnings: ['No activity type in the Treadmill category: add one in Settings so the coach can schedule treadmill runs.'],
    sendToWatch: false,
}
const FORM: FormView = {
    needsResult: { '5k': false, '10k': false, half: false }, result: null,
    hr: { max: 188, rest: null, lthr: null },
    placeholders: { max: null, rest: 49, lthr: 171 },
}

function renderCard(status: StatusView = STATUS) {
    const onSaveFitnessAction = vi.fn().mockResolvedValue({ ok: true })
    const onSetSendToWatchAction = vi.fn().mockResolvedValue({ ok: true })
    render(<StatusCard status={status} form={FORM} today={TODAY} onSaveFitnessAction={onSaveFitnessAction} onSetSendToWatchAction={onSetSendToWatchAction} />)
    return { onSaveFitnessAction, onSetSendToWatchAction }
}

describe('StatusCard (§9.2 item 2)', () => {
    it('shows the goal, both predicted finishes and the badge, the fitness, the timeline and every warning', () => {
        renderCard()
        expect(screen.getByText('Half marathon plan')).toBeInTheDocument()
        expect(screen.getByText('1:45:00')).toBeInTheDocument()
        expect(screen.getByText('1:47:30')).toBeInTheDocument()
        expect(screen.getByText('1:46:10')).toBeInTheDocument()
        expect(screen.getByText('Stretch')).toBeInTheDocument()
        expect(screen.getByText(STATUS.fitness)).toBeInTheDocument()
        expect(screen.getByText(STATUS.timeline)).toBeInTheDocument()
        expect(within(screen.getByRole('list', { name: 'Warnings' })).getByText(STATUS.warnings[0])).toBeInTheDocument()
    })

    it('has no goal block on a maintenance plan', () => {
        renderCard({ ...STATUS, title: 'Maintenance plan', goal: null, warnings: [] })
        expect(screen.queryByText('Predicted today')).not.toBeInTheDocument()
        expect(screen.queryByRole('list', { name: 'Warnings' })).not.toBeInTheDocument()
    })

    it('shows Send runs to my watch under Edit fitness inputs, in its saved state (W11)', () => {
        renderCard({ ...STATUS, sendToWatch: true })
        const watch = screen.getByRole('switch', { name: 'Send runs to my watch' })
        expect(watch).toHaveAttribute('aria-checked', 'true')
        const edit = screen.getByRole('button', { name: 'Edit fitness inputs' })
        expect(edit.compareDocumentPosition(watch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
})

describe('FitnessDialog', () => {
    it("opens with the owner's values, Garmin's and the resting median as placeholders", async () => {
        renderCard()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        const dialog = screen.getByRole('dialog', { name: 'Fitness inputs' })
        expect(within(dialog).getByLabelText('Max HR')).toHaveValue('188')
        expect(within(dialog).getByLabelText('Resting HR')).toHaveAttribute('placeholder', '49 (last 7 days)')
        expect(within(dialog).getByLabelText('LTHR')).toHaveAttribute('placeholder', '171 from Garmin')
    })

    it('saves the HR values, closes, and says the plan is updated', async () => {
        const { onSaveFitnessAction } = renderCard()
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.clear(screen.getByLabelText('Max HR'))
        await user.type(screen.getByLabelText('Max HR'), '190')
        await user.type(screen.getByLabelText('LTHR'), '172')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(onSaveFitnessAction).toHaveBeenCalledWith({ result: null, max_hr: 190, rest_hr: null, lthr: 172 })
        // The switch's empty status region is on the card too (Wave 5 V7): find the line by its text.
        expect(await screen.findByText('Fitness inputs saved. Your plan is updated.')).toHaveAttribute('role', 'status')
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('refuses an LTHR above max HR without calling the action', async () => {
        const { onSaveFitnessAction } = renderCard()
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.type(screen.getByLabelText('LTHR'), '195')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(screen.getByText('LTHR must be below max HR.')).toBeInTheDocument()
        expect(onSaveFitnessAction).not.toHaveBeenCalled()
    })

    it("stays open and shows the action's error in the alert that was there all along (U10)", async () => {
        const { onSaveFitnessAction } = renderCard()
        onSaveFitnessAction.mockResolvedValueOnce({ error: 'Could not update your running plan. Try again.' })
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        const alert = within(screen.getByRole('dialog')).getByRole('alert')
        expect(alert).toBeEmptyDOMElement()

        await user.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(alert).toHaveTextContent('Could not update your running plan. Try again.'))
        // The same node, not a new one: a region mounted together with its text is often not announced.
        expect(within(screen.getByRole('dialog')).getByRole('alert')).toBe(alert)
        expect(screen.getByRole('dialog')).toBeInTheDocument()
    })

    it('says the save failed when the action throws, and stays open', async () => {
        const { onSaveFitnessAction } = renderCard()
        onSaveFitnessAction.mockRejectedValueOnce(new Error('Failed to fetch'))
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(RUNNING_SAVE_FAILED))
        expect(screen.getByRole('dialog')).toBeInTheDocument()
        // The failure commits a moment before the button leaves "Saving…": wait for it.
        expect(await screen.findByRole('button', { name: 'Save' })).toBeEnabled()
    })

    it('opens with the saved values again after a dismissed draft, without its errors', async () => {
        renderCard()
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.clear(screen.getByLabelText('Max HR'))
        await user.type(screen.getByLabelText('Max HR'), '300')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(screen.getByLabelText('Max HR')).toHaveAttribute('aria-invalid', 'true')
        await user.keyboard('{Escape}')
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()

        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        expect(screen.getByLabelText('Max HR')).toHaveValue('188')
        expect(screen.getByLabelText('Max HR')).not.toHaveAttribute('aria-invalid')
    })

    it("keeps the fitness dialog's regions mounted: the saved line on the card, the error inside the dialog (U10)", async () => {
        renderCard()
        // Two status regions on the card, both empty: the fitness line and the switch's (Wave 5 V7).
        const regions = screen.getAllByRole('status')
        expect(regions).toHaveLength(2)
        for (const region of regions) expect(region).toBeEmptyDOMElement()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeEmptyDOMElement()
    })
})
