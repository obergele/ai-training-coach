import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { GymWorkout } from './GymWorkout'

export const metadata = {
    title: 'Gym Workout | Sports Tracker',
    description: 'Log your gym exercises with smart rotation and progress tracking',
}

export interface GymExercise {
    id: string
    name: string
    exercise_type: 'sets_reps_kg' | 'sets_time'
    default_sets: number
    default_reps: number | null
    default_weight_kg: number | null
    default_duration_seconds: number | null
    sort_order: number
    // Populated from last log
    last_completed_at: string | null
    last_sets: number | null
    last_reps: number | null
    last_weight_kg: number | null
    last_duration_seconds: number | null
}

export default async function GymPage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    // Check if any gym exercise has been logged today
    const today = new Date().toISOString().split('T')[0]
    const { data: todayLogs } = await supabase
        .from('gym_logs')
        .select('id')
        .eq('user_id', user.id)
        .gte('completed_at', `${today}T00:00:00+00:00`)
        .limit(1)

    const hasLoggedToday = (todayLogs?.length ?? 0) > 0

    // Fetch active exercises only
    const { data: exercises } = await supabase
        .from('gym_exercises')
        .select('*')
        .eq('active', true)
        .order('sort_order')

    // Fetch latest log per exercise for this user (for rotation ordering + prefill)
    const { data: allLogs } = await supabase
        .from('gym_logs')
        .select('exercise_id, completed_at, sets, reps, weight_kg, duration_seconds')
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
    const exercisesWithLastLog: GymExercise[] = (exercises ?? []).map((ex) => {
        const last = lastLogMap.get(ex.id)
        return {
            ...ex,
            last_completed_at: last?.completed_at ?? null,
            last_sets: last?.sets ?? null,
            last_reps: last?.reps ?? null,
            last_weight_kg: last?.weight_kg ?? null,
            last_duration_seconds: last?.duration_seconds ?? null,
        }
    })

    // Sort: never-done first, then by oldest completion
    exercisesWithLastLog.sort((a, b) => {
        if (!a.last_completed_at && !b.last_completed_at) return a.sort_order - b.sort_order
        if (!a.last_completed_at) return -1
        if (!b.last_completed_at) return 1
        return new Date(a.last_completed_at).getTime() - new Date(b.last_completed_at).getTime()
    })

    return (
        <GymWorkout
            initialExercises={exercisesWithLastLog}
            hasLoggedToday={hasLoggedToday}
        />
    )
}
