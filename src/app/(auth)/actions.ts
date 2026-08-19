'use server'

import { revalidatePath } from 'next/cache'
import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'

type SupabaseClient = Awaited<ReturnType<typeof createClient>>
type AuthState = { error?: string } | null

export async function seedActivities(supabase: SupabaseClient, userId: string) {
    // Check if user already has activities
    const { data: existing } = await supabase
        .from('activity_types')
        .select('id')
        .eq('user_id', userId)
        .limit(1)

    if (!existing || existing.length === 0) {
        const seedData = [
            { user_id: userId, name: 'Run', has_distance: true, category: 'RUN' },
            { user_id: userId, name: 'Cycling', has_distance: true, category: 'CYCLING' },
            { user_id: userId, name: 'Swim', has_distance: true, category: 'SWIM' },
            { user_id: userId, name: 'Ice Skating', has_distance: true, category: 'SKATING' },
            { user_id: userId, name: 'Treadmill', has_distance: false, category: 'TREADMILL' },
            { user_id: userId, name: 'Cross-Country Skiing', has_distance: true, category: 'SKIING' },
            { user_id: userId, name: 'Tennis', has_distance: false, category: 'TENNIS' },
            { user_id: userId, name: 'Gym', has_distance: false, category: 'GYM' }
        ]
        await supabase.from('activity_types').insert(seedData)
    }
}

/**
 * Belt-and-braces profile creation. The DB trigger on auth.users is the source
 * of truth; this covers a user created outside the normal signup path, where the
 * only symptom would be the Arena silently rendering PLAYER for a real person.
 */
export async function ensureProfile(supabase: SupabaseClient, userId: string) {
    const { error } = await supabase
        .from('profiles')
        .upsert({ id: userId }, { onConflict: 'id', ignoreDuplicates: true })

    if (error) {
        console.error('Failed to ensure profile row:', error.message)
    }
}

export async function login(prevState: AuthState, formData: FormData) {
    const supabase = await createClient()

    // type-casting here for convenience
    const data = {
        email: formData.get('email') as string,
        password: formData.get('password') as string,
    }

    const { data: authData, error } = await supabase.auth.signInWithPassword(data)

    if (error) {
        return { error: error.message }
    }

    // Ensure activities are seeded
    if (authData.user) {
        await seedActivities(supabase, authData.user.id)
        await ensureProfile(supabase, authData.user.id)
    }

    revalidatePath('/log', 'layout')
    redirect('/log')
}

export async function signup(prevState: AuthState, formData: FormData) {
    const supabase = await createClient()

    const data = {
        email: formData.get('email') as string,
        password: formData.get('password') as string,
    }

    const { data: authData, error: signupError } = await supabase.auth.signUp(data)

    if (signupError) {
        return { error: signupError.message }
    }

    if (authData.user) {
        await seedActivities(supabase, authData.user.id)
        await ensureProfile(supabase, authData.user.id)
    }

    revalidatePath('/log', 'layout')
    redirect('/log')
}
