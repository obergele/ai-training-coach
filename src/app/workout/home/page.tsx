import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { pickRandomExercises } from '@/utils/workout/random'
import { logHomeExercise } from './actions'
import { HomeWorkout, type HomeExercise } from './home-workout'

export const metadata = {
    title: 'Home Workout | Sports Tracker',
    description: 'Bodyweight exercises with random rotation and physio instructions',
}

export default async function HomeWorkoutPage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    // Fetch active exercises only
    const { data: exercises } = await supabase
        .from('home_exercises')
        .select('*')
        .eq('active', true)
        .order('sort_order')

    // Fetch latest log per exercise for this user (for prefill + "Last done")
    const { data: allLogs } = await supabase
        .from('home_logs')
        .select('exercise_id, completed_at, sets, reps, duration_seconds')
        .eq('user_id', user.id)
        .order('completed_at', { ascending: false })

    // Build map: exercise_id → most-recent log
    const lastLogMap = new Map<string, typeof allLogs extends (infer T)[] | null ? T : never>()
    for (const log of allLogs ?? []) {
        if (!lastLogMap.has(log.exercise_id)) {
            lastLogMap.set(log.exercise_id, log)
        }
    }

    // Merge exercises with last log data
    const pool: HomeExercise[] = (exercises ?? []).map((ex) => {
        const last = lastLogMap.get(ex.id)
        return {
            ...ex,
            last_completed_at: last?.completed_at ?? null,
            last_sets: last?.sets ?? null,
            last_reps: last?.reps ?? null,
            last_duration_seconds: last?.duration_seconds ?? null,
        }
    })

    // Initial draw happens server-side so the client never randomizes during
    // render (no hydration mismatch).
    const initialExercises = pickRandomExercises(pool, 3)

    return (
        <HomeWorkout
            pool={pool}
            initialExercises={initialExercises}
            onLogExerciseAction={logHomeExercise}
        />
    )
}
