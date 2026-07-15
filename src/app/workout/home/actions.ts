'use server'

import { createClient } from '@/utils/supabase/server'

export interface LogHomeExerciseInput {
    exercise_id: string
    sets: number
    reps?: number
    duration_seconds?: number
}

export async function logHomeExercise(data: LogHomeExerciseInput): Promise<{
    completed_at: string
    error?: string
}> {
    const supabase = await createClient()
    const { data: { user }, error: authError } = await supabase.auth.getUser()

    if (authError || !user) {
        return { completed_at: '', error: 'Not authenticated' }
    }

    const completed_at = new Date().toISOString()

    const { error } = await supabase.from('home_logs').insert({
        user_id: user.id,
        exercise_id: data.exercise_id,
        completed_at,
        sets: data.sets,
        reps: data.reps ?? null,
        duration_seconds: data.duration_seconds ?? null,
    })

    if (error) {
        return { completed_at: '', error: error.message }
    }

    return { completed_at }
}
