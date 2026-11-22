import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RUNNING_SAVE_FAILED } from './action-types'
import { GoalBar } from './goal-bar'

const NONE = { '5k': false, '10k': false, half: false }
const ALL = { '5k': true, '10k': true, half: true }
const TODAY = '2026-11-18'
const RACE_PLAN = { kind: 'race' as const, distance: '10k' as const, goal_seconds: 2700, race_date: '2027-03-07' }

function renderBar(props: Partial<Parameters<typeof GoalBar>[0]> = {}) {
    const onSaveGoalAction = vi.fn().mockResolvedValue({ ok: true })
    const onStartMaintenanceAction = vi.fn().mockResolvedValue({ ok: true })
    render(<GoalBar today={TODAY} plan={null} needsResult={NONE} onSaveGoalAction={onSaveGoalAction} onStartMaintenanceAction={onStartMaintenanceAction} {...props} />)
    return { onSaveGoalAction, onStartMaintenanceAction }
}

describe('GoalBar (§9.2 item 1)', () => {
    it('shows the saved goal', () => {
        renderBar({ plan: RACE_PLAN })
        expect(screen.getByRole('button', { name: '10K' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByLabelText('Goal time, minutes')).toHaveValue('45')
        expect(screen.getByRole('button', { name: 'Race day: Sun 7 Mar 2027' })).toBeInTheDocument()
    })

    it('saves the goal with the time from its three boxes, and says so', async () => {
        const { onSaveGoalAction } = renderBar({ plan: RACE_PLAN })
        const user = userEvent.setup()
        await user.clear(screen.getByLabelText('Goal time, minutes'))
        await user.type(screen.getByLabelText('Goal time, minutes'), '42')
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(onSaveGoalAction).toHaveBeenCalledWith({ distance: '10k', goal_seconds: 2520, race_date: '2027-03-07', result: null })
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Goal saved. Your plan is updated.'))
    })

    it("shows the action's short-plan warning, or its error", async () => {
        const { onSaveGoalAction } = renderBar({ plan: RACE_PLAN })
        const user = userEvent.setup()
        onSaveGoalAction.mockResolvedValueOnce({ ok: true, warning: 'Only 8 weeks to race day.' })
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Only 8 weeks to race day.'))
        onSaveGoalAction.mockResolvedValueOnce({ error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.' })
        // The outcome commits a moment before the button leaves "Saving…": wait for it.
        await user.click(await screen.findByRole('button', { name: 'Save goal' }))
        expect(await screen.findByText('Pick a race day on or after Mon 23 Nov: the plan can only change from that week.')).toBeInTheDocument()
    })

    it('refuses a goal time out of range and a missing race day without calling the action', async () => {
        const { onSaveGoalAction } = renderBar()
        const user = userEvent.setup()
        await user.type(screen.getByLabelText('Goal time, minutes'), '5')
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(screen.getByText('A goal time is at least 10 minutes.')).toBeInTheDocument()
        expect(screen.getByText('Pick a date.')).toBeInTheDocument()
        expect(onSaveGoalAction).not.toHaveBeenCalled()
    })

    it('with no plan and no race prediction, asks for a result before starting anything', async () => {
        const { onStartMaintenanceAction } = renderBar({ needsResult: ALL })
        const user = userEvent.setup()
        expect(screen.getByRole('group', { name: 'Recent result' })).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Start maintenance plan' }))
        expect(screen.getByText("Enter a recent result: there's no Garmin race prediction to start from.")).toBeInTheDocument()
        await user.type(screen.getByLabelText('Result time, minutes'), '22')
        await user.type(screen.getByLabelText('Result time, seconds'), '20')
        await user.click(screen.getByRole('button', { name: 'Start maintenance plan' }))
        expect(screen.getByText('Pick a date.')).toBeInTheDocument()
        expect(onStartMaintenanceAction).not.toHaveBeenCalled()
    })

    it('shows every field error at once when the required result is missing too', async () => {
        const { onSaveGoalAction } = renderBar({ needsResult: ALL })
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save goal' }))
        expect(screen.getByText("Enter a recent result: there's no Garmin race prediction to start from.")).toBeInTheDocument()
        expect(screen.getByText('A goal time is at least 10 minutes.')).toBeInTheDocument()
        expect(screen.getByText('Pick a date.')).toBeInTheDocument()
        expect(onSaveGoalAction).not.toHaveBeenCalled()
    })

    it('says the save failed when an action throws, and stays on the page', async () => {
        const { onSaveGoalAction, onStartMaintenanceAction } = renderBar({ plan: RACE_PLAN })
        const user = userEvent.setup()
        onSaveGoalAction.mockRejectedValueOnce(new Error('Failed to fetch'))
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(RUNNING_SAVE_FAILED))
        // The outcome commits a moment before the buttons leave "Saving…": wait for them.
        expect(await screen.findByRole('button', { name: 'Save goal' })).toBeEnabled()
        onStartMaintenanceAction.mockRejectedValueOnce(new Error('Failed to find Server Action'))
        await user.click(screen.getByRole('button', { name: 'No race' }))
        expect(onStartMaintenanceAction).toHaveBeenCalledWith({ result: null })
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(RUNNING_SAVE_FAILED))
        expect(await screen.findByRole('button', { name: 'Save goal' })).toBeEnabled()
    })

    it('offers No race on a race plan, and starts maintenance with it', async () => {
        const { onStartMaintenanceAction } = renderBar({ plan: RACE_PLAN })
        await userEvent.setup().click(screen.getByRole('button', { name: 'No race' }))
        expect(onStartMaintenanceAction).toHaveBeenCalledWith({ result: null })
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Maintenance plan started.'))
    })

    it('offers neither No race nor Start maintenance plan on a maintenance plan', () => {
        renderBar({ plan: { kind: 'maintenance', distance: null, goal_seconds: null, race_date: null } })
        expect(screen.queryByRole('button', { name: 'No race' })).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Start maintenance plan' })).not.toBeInTheDocument()
    })

    it('gives every control a 44 px touch target', () => {
        renderBar({ plan: RACE_PLAN })
        for (const name of ['Save goal', 'No race', 'Race day: Sun 7 Mar 2027']) expect(screen.getByRole('button', { name })).toHaveClass('h-11')
        expect(screen.getByLabelText('Goal time, hours')).toHaveClass('h-11')
    })

    it('asks for a result for a distance Garmin has no prediction for, and requires it only there (R23)', async () => {
        const { onSaveGoalAction, onStartMaintenanceAction } = renderBar({ needsResult: { '5k': true, '10k': false, half: false } })
        const user = userEvent.setup()
        // Half is chosen and predicted: no result asked for yet.
        expect(screen.queryByRole('group', { name: 'Recent result' })).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: '5K' }))
        expect(screen.getByRole('group', { name: 'Recent result' })).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(screen.getByText("Enter a recent result: there's no Garmin race prediction to start from.")).toBeInTheDocument()
        expect(onSaveGoalAction).not.toHaveBeenCalled()
        // No race anchors on the half, which Garmin predicts: it needs no result.
        await user.click(screen.getByRole('button', { name: 'Start maintenance plan' }))
        expect(onStartMaintenanceAction).toHaveBeenCalledWith({ result: null })
    })

    it('keeps its status region mounted, empty until a save answers (U10)', async () => {
        renderBar({ plan: RACE_PLAN })
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save goal' }))
        await waitFor(() => expect(status).toHaveTextContent('Goal saved. Your plan is updated.'))
        expect(screen.getByRole('status')).toBe(status)
    })
})
