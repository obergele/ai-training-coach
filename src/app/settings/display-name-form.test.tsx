import { describe, it, expect } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { DisplayNameForm, type UpdateDisplayNameState } from './display-name-form'

// Contract under test:
// DisplayNameForm renders one labelled text input prefilled with
// `initialDisplayName`, and a submit control. On submit it calls
// `onSubmitAction` with a FormData carrying `display_name`. It renders the
// action's `error` string when present, and a confirmation when `success`.

// A hand-rolled spy rather than vi.fn(): it keeps the two-argument Server Action
// signature, so `submitted[0]` is typed FormData instead of never. `_state` is
// unused but sits before a used parameter, which no-unused-vars allows.
function makeAction(result: UpdateDisplayNameState) {
    const submitted: FormData[] = []
    const action = async (_state: UpdateDisplayNameState, formData: FormData) => {
        submitted.push(formData)
        return result
    }
    return { action, submitted }
}

describe('DisplayNameForm', () => {
    it('renders a labelled input prefilled with the current name', () => {
        render(<DisplayNameForm initialDisplayName="OTTO" onSubmitAction={makeAction(null).action} />)

        expect(screen.getByLabelText(/display name/i)).toHaveValue('OTTO')
    })

    it('renders an empty input when no name is set yet', () => {
        render(<DisplayNameForm initialDisplayName="" onSubmitAction={makeAction(null).action} />)

        expect(screen.getByLabelText(/display name/i)).toHaveValue('')
    })

    it('submits the entered display name to the action', async () => {
        const { action, submitted } = makeAction({ success: true })
        const user = userEvent.setup()
        render(<DisplayNameForm initialDisplayName="" onSubmitAction={action} />)

        await user.type(screen.getByLabelText(/display name/i), 'Rival')
        await user.click(screen.getByRole('button', { name: /save/i }))

        await waitFor(() => expect(submitted).toHaveLength(1))
        expect(submitted[0].get('display_name')).toBe('Rival')
    })

    it('renders the error returned by the action', async () => {
        const user = userEvent.setup()
        render(
            <DisplayNameForm
                initialDisplayName=""
                onSubmitAction={makeAction({ error: 'Enter a display name' }).action}
            />,
        )

        await user.click(screen.getByRole('button', { name: /save/i }))

        expect(await screen.findByText(/enter a display name/i)).toBeInTheDocument()
    })

    it('confirms a successful save', async () => {
        const user = userEvent.setup()
        render(
            <DisplayNameForm initialDisplayName="" onSubmitAction={makeAction({ success: true }).action} />,
        )

        await user.click(screen.getByRole('button', { name: /save/i }))

        expect(await screen.findByText(/saved/i)).toBeInTheDocument()
    })
})
