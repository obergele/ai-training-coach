import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { TrainingProfileForm } from './training-profile-form'
import { DEFAULT_TRAINING_PROFILE } from '@/utils/planner/profile'

const RUN = '11111111-1111-4111-8111-111111111111'
const GYM = '22222222-2222-4222-8222-222222222222'
const types = [{ id: RUN, name: 'Run' }, { id: GYM, name: 'Gym' }]

describe('TrainingProfileForm', () => {
    it('renders the saved targets and commitments', () => {
        render(
            <TrainingProfileForm
                activityTypes={types}
                initial={{
                    timezone: 'Europe/Helsinki',
                    coach_notes: 'Keep Sundays long.',
                    weekly_targets: [{ activity_type_id: RUN, per_week: 3 }],
                    commitments: [{ activity_type_id: RUN, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
                }}
                onSubmitAction={vi.fn()}
            />,
        )
        expect(screen.getByLabelText('Coach notes')).toHaveValue('Keep Sundays long.')
        expect(screen.getByLabelText('Timezone')).toHaveValue('Europe/Helsinki')
        expect(within(screen.getByTestId('targets')).getAllByRole('row')).toHaveLength(1)
        expect(within(screen.getByTestId('commitments')).getByDisplayValue('Tennis practice')).toBeInTheDocument()
    })

    it('adds and removes rows, and submits both lists as JSON', async () => {
        const user = userEvent.setup()
        const onSubmitAction = vi.fn().mockResolvedValue({ success: true })
        render(<TrainingProfileForm activityTypes={types} initial={DEFAULT_TRAINING_PROFILE} onSubmitAction={onSubmitAction} />)

        await user.click(screen.getByRole('button', { name: 'Add target' }))
        await user.selectOptions(within(screen.getByTestId('targets')).getByLabelText('Activity'), GYM)
        await user.clear(within(screen.getByTestId('targets')).getByLabelText('Per week'))
        await user.type(within(screen.getByTestId('targets')).getByLabelText('Per week'), '2')

        await user.click(screen.getByRole('button', { name: 'Add commitment' }))
        await user.click(screen.getByRole('button', { name: 'Remove commitment' }))
        expect(within(screen.getByTestId('commitments')).queryAllByRole('row')).toHaveLength(0)

        await user.click(screen.getByRole('button', { name: 'Save profile' }))

        const formData = onSubmitAction.mock.calls[0][1] as FormData
        expect(JSON.parse(String(formData.get('weekly_targets')))).toEqual([{ activity_type_id: GYM, per_week: 2 }])
        expect(JSON.parse(String(formData.get('commitments')))).toEqual([])
    })

    it('every control is at least 44px tall', () => {
        render(<TrainingProfileForm activityTypes={types} initial={DEFAULT_TRAINING_PROFILE} onSubmitAction={vi.fn()} />)
        for (const button of screen.getAllByRole('button')) expect(button.className).toMatch(/h-11/)
    })

    it('disables the Add buttons and explains why when there are no activity types', () => {
        render(<TrainingProfileForm activityTypes={[]} initial={DEFAULT_TRAINING_PROFILE} onSubmitAction={vi.fn()} />)
        expect(screen.getByRole('button', { name: 'Add target' })).toBeDisabled()
        expect(screen.getByRole('button', { name: 'Add commitment' })).toBeDisabled()
        expect(screen.getByText('Add an activity type on the Log page first.')).toBeInTheDocument()
    })
})
