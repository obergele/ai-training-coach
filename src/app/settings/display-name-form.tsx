'use client'

import { useActionState } from 'react'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SubmitButton } from '@/components/submit-button'

export type UpdateDisplayNameState = { error?: string; success?: boolean } | null

interface DisplayNameFormProps {
    initialDisplayName: string
    onSubmitAction: (state: UpdateDisplayNameState, formData: FormData) => Promise<UpdateDisplayNameState>
}

export function DisplayNameForm({ initialDisplayName, onSubmitAction }: DisplayNameFormProps) {
    const [state, formAction] = useActionState(onSubmitAction, null)

    return (
        <form action={formAction} className="grid gap-4">
            <div className="grid gap-2">
                <Label htmlFor="display_name">Display name</Label>
                <Input
                    id="display_name"
                    name="display_name"
                    type="text"
                    maxLength={40}
                    defaultValue={initialDisplayName}
                    placeholder="PLAYER"
                    autoComplete="nickname"
                    className="h-11"
                />
                <p className="text-sm text-muted-foreground">
                    This is the only thing your opponent can see about you.
                </p>
            </div>

            {state?.error && <p className="text-sm font-medium text-red-500">{state.error}</p>}
            {state?.success && <p className="text-sm font-medium text-green-500">Saved</p>}

            <SubmitButton className="h-11 w-full" pendingText="Saving...">
                Save
            </SubmitButton>
        </form>
    )
}
