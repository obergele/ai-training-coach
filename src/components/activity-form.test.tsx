import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { ActivityForm, type ActivityType } from './activity-form'

// Contract under test:
// ActivityForm navigates to whatever redirectTo the submit action supplies,
// falling back to /history when it supplies none — the session edit page's
// action returns no redirectTo, so it must keep landing on /history.

const { mockPush } = vi.hoisted(() => ({ mockPush: vi.fn() }))

vi.mock('next/navigation', () => ({
    useRouter: () => ({ push: mockPush }),
}))

const runType: ActivityType = { id: 'run-1', name: 'Run', has_distance: true }

// Pre-filling every required field through initialData means the Radix
// Select never has to be driven through jsdom — the click below submits the
// form's default values directly, which is what a real "resubmit unchanged"
// or a fast tap-through actually does.
const validInitialData = {
    activity_type_id: runType.id,
    date: '2026-08-19',
    time: '08:00',
    duration_minutes: 30,
    load: 5,
}

async function submitValidForm() {
    const user = userEvent.setup()
    await user.click(screen.getByRole('button', { name: /save session/i }))
}

beforeEach(() => {
    mockPush.mockClear()
})

describe('ActivityForm redirect', () => {
    it('follows redirectTo when the action supplies one', async () => {
        const action = vi
            .fn()
            .mockResolvedValue({ success: true, redirectTo: '/arena?tab=this-week&celebrate=1' })

        render(
            <ActivityForm
                activityTypes={[runType]}
                initialData={validInitialData}
                onSubmitAction={action}
            />,
        )
        await submitValidForm()

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/arena?tab=this-week&celebrate=1'))
    })

    it('falls back to /history when the action supplies none', async () => {
        const action = vi.fn().mockResolvedValue({ success: true })

        render(
            <ActivityForm
                activityTypes={[runType]}
                initialData={validInitialData}
                onSubmitAction={action}
            />,
        )
        await submitValidForm()

        await waitFor(() => expect(mockPush).toHaveBeenCalledWith('/history'))
    })
})
