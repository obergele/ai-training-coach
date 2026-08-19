'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { displayNameSchema } from '@/utils/profile/profile'
import type { UpdateDisplayNameState } from './display-name-form'

export async function updateDisplayName(
    prevState: UpdateDisplayNameState,
    formData: FormData,
): Promise<UpdateDisplayNameState> {
    const supabase = await createClient()

    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
        return { error: 'You are not signed in.' }
    }

    const parsed = displayNameSchema.safeParse(formData.get('display_name'))
    if (!parsed.success) {
        return { error: parsed.error.issues[0].message }
    }

    const { data, error } = await supabase
        .from('profiles')
        .update({ display_name: parsed.data })
        .eq('id', user.id)
        .select('id')
        .maybeSingle()

    if (error) {
        console.error('Failed to update display name:', error.message)
        return { error: 'Could not save your display name. Please try again.' }
    }

    if (!data) {
        console.error('Failed to update display name: no matching profile row')
        return { error: 'Could not save your display name. Please try again.' }
    }

    revalidatePath('/settings')
    return { success: true }
}
