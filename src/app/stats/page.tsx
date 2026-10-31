import { redirect } from 'next/navigation'
import { createClient } from '@/utils/supabase/server'
import { Card, CardContent } from '@/components/ui/card'
import { GymStats, type StatsExercise, type StatsLog } from './gym-stats'

export const metadata = {
    title: 'Stats | Sports Tracker',
    description: 'Gym progress per exercise: estimated one-rep max and training volume',
}

export default async function StatsPage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    // Weighted exercises only, including any no longer active on /gym: their
    // history still charts. GymStats lists them alphabetically.
    const { data: exercises, error: exercisesError } = await supabase
        .from('gym_exercises')
        .select('id, name')
        .eq('exercise_type', 'sets_reps_kg')

    const { data: logs, error: logsError } = await supabase
        .from('gym_logs')
        .select('exercise_id, completed_at, sets, reps, weight_kg')
        .eq('user_id', user.id)
        .in('exercise_id', (exercises ?? []).map((e: StatsExercise) => e.id))
        .order('completed_at', { ascending: true })

    const error = exercisesError ?? logsError
    if (error) {
        console.error('Stats: loading gym data failed:', error.message)
    }

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-4">
            <h1 className="text-2xl font-bold tracking-tight">Stats</h1>
            {error ? (
                <Card>
                    <CardContent className="py-8 text-center text-sm text-muted-foreground">
                        Couldn’t load your gym logs. Refresh the page to try again.
                    </CardContent>
                </Card>
            ) : (
                <GymStats exercises={exercises ?? []} logs={(logs ?? []) as StatsLog[]} />
            )}
        </div>
    )
}
