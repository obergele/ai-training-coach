'use server'

import { revalidatePath } from 'next/cache'
import { createClient } from '@/utils/supabase/server'
import { displayNameSchema } from '@/utils/profile/profile'
import type { UpdateDisplayNameState } from './display-name-form'
import { trainingProfileSchema } from '@/utils/planner/profile'
import type { TrainingProfileState } from './training-profile-form'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'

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

function jsonField(formData: FormData, name: string): unknown {
    try {
        return JSON.parse(String(formData.get(name) ?? '[]'))
    } catch {
        return null
    }
}

/** A Zod issue's path[0] into a message a person can act on, instead of Zod's own field-agnostic prose. */
const TRAINING_PROFILE_ISSUE_MESSAGES: Record<string, string> = {
    timezone: 'Choose a timezone.',
    coach_notes: 'Coach notes are too long.',
    weekly_targets: 'Check the weekly targets: pick an activity and 0–7 per week.',
    commitments: 'Check the commitments: pick an activity, a weekday, a time (HH:mm) and 15–300 minutes.',
}

export async function saveTrainingProfile(
    prevState: TrainingProfileState,
    formData: FormData,
): Promise<TrainingProfileState> {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'You are not signed in.' }

    const parsed = trainingProfileSchema.safeParse({
        timezone: formData.get('timezone'),
        coach_notes: formData.get('coach_notes') ?? '',
        weekly_targets: jsonField(formData, 'weekly_targets'),
        commitments: jsonField(formData, 'commitments'),
    })
    if (!parsed.success) {
        const path = parsed.error.issues[0]?.path[0]
        const message = typeof path === 'string' ? TRAINING_PROFILE_ISSUE_MESSAGES[path] : undefined
        return { error: message ?? 'Check the profile fields.' }
    }

    // Every referenced activity type must be this user's own (the FK only checks existence).
    const referenced = [...new Set([
        ...parsed.data.weekly_targets.map(t => t.activity_type_id),
        ...parsed.data.commitments.map(c => c.activity_type_id),
    ])]
    if (referenced.length > 0) {
        const { data: owned, error } = await supabase
            .from('activity_types').select('id').eq('user_id', user.id).in('id', referenced)
        if (error) return { error: 'Could not verify your activity types. Please try again.' }
        const ownedIds = new Set((owned ?? []).map(t => t.id as string))
        if (!referenced.every(id => ownedIds.has(id))) return { error: 'Invalid activity selection.' }
    }

    const { error } = await supabase.from('planner_settings').upsert(
        { user_id: user.id, ...parsed.data },
        { onConflict: 'user_id' },
    )
    if (error) {
        console.error('Failed to save training profile:', error.code)
        return { error: 'Could not save your training profile. Please try again.' }
    }

    revalidatePath('/settings')
    return { success: true }
}

export async function disconnectGarmin(): Promise<{ success: true } | { error: string }> {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return { error: 'You are not signed in.' }

    try {
        await new SupabaseTokenStore(supabase, user.id).delete()
    } catch (err) {
        console.error('Failed to disconnect Garmin:', err instanceof Error ? err.message : 'unknown error')
        return { error: 'Could not disconnect Garmin. Please try again.' }
    }

    revalidatePath('/settings')
    return { success: true }
}
