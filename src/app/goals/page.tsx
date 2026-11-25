import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { GoalsDashboard } from './goals-dashboard'
import { format, getISOWeek, getISOWeekYear, subWeeks, subYears, startOfISOWeek, endOfISOWeek } from 'date-fns'
import { summariseWeeklyGoals } from '@/utils/goals/weekly-summary'

type WeeklyGoal = {
    id?: string
    user_id: string
    year: number
    week: number
    duration_target_minutes: number
    load_target: number
}

export default async function GoalsPage() {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()

    if (!user) {
        redirect('/login')
    }

    const now = new Date()
    const currentYear = getISOWeekYear(now)
    const currentWeek = getISOWeek(now)

    // Fetch all goals for the user
    const { data: goalsData } = await supabase
        .from('weekly_goals')
        .select('*')
        .eq('user_id', user.id)
        .order('year', { ascending: false })
        .order('week', { ascending: false })

    let goals: WeeklyGoal[] = goalsData || []

    // Fetch sessions for the last 3 years to build charts and check last week's performance
    const threeYearsAgoDate = new Date(now.getFullYear() - 3, 0, 1).toISOString()
    const { data: sessionsData } = await supabase
        .from('sessions')
        .select('*')
        .eq('user_id', user.id)
        .gte('date', threeYearsAgoDate)
        .order('date', { ascending: true })

    const sessions = sessionsData || []

    // Fetch activity types to identify the "Sick" activity
    const { data: activityTypesData } = await supabase
        .from('activity_types')
        .select('*')
        .eq('user_id', user.id)

    const activityTypes = activityTypesData || []
    const sickActivity = activityTypes.find(a => a.name.toLowerCase() === 'sick')
    const sickActivityId = sickActivity?.id

    // The weekly goal cards are gone from this page, but each week's goal is
    // still created here: the Year-to-Date summary below and History's week
    // markers are both scored against these rows.
    // Check if current week's goal exists in DB
    let currentGoal = goals.find(g => g.year === currentYear && g.week === currentWeek)

    if (!currentGoal) {
        // We need to generate a new goals for this week based on last week
        const lastWeekDate = subWeeks(now, 1)
        const lastYear = getISOWeekYear(lastWeekDate)
        const lastWeek = getISOWeek(lastWeekDate)

        const lastGoal = goals.find(g => g.year === lastYear && g.week === lastWeek)
        let newDurationTarget = 210 // baseline

        let newLoadTarget: number | null = null

        if (lastGoal) {
            const startLW = startOfISOWeek(lastWeekDate)
            const endLW = endOfISOWeek(lastWeekDate)

            const lastWeekSessions = sessions.filter(s => {
                const d = new Date(s.date)
                return d >= startLW && d <= endLW
            })

            const lastWeekDuration = lastWeekSessions.reduce((acc, s) => acc + (s.duration_minutes || 0), 0)
            const lastWeekLoad = lastWeekSessions.reduce((acc, s) => acc + (s.load || 0), 0)

            // Did they hit the duration goal?
            if (lastWeekDuration >= lastGoal.duration_target_minutes) {
                newDurationTarget = Math.round(lastGoal.duration_target_minutes * 1.10) // +10%
            } else {
                newDurationTarget = Math.round(lastGoal.duration_target_minutes * 0.95) // -5%
            }

            // Did they hit the load goal?
            if (lastGoal.load_target != null) {
                if (lastWeekLoad >= lastGoal.load_target) {
                    newLoadTarget = Math.round(lastGoal.load_target * 1.10) // +10%
                } else {
                    newLoadTarget = Math.round(lastGoal.load_target * 0.95) // -5%
                }
            }
        }

        // Clamp dynamically computed duration goals between 210 and 420 mins
        if (newDurationTarget < 210) newDurationTarget = 210
        if (newDurationTarget > 420) newDurationTarget = 420

        // Fall back to formula-derived load if no last goal existed or load_target was null
        if (newLoadTarget === null) {
            newLoadTarget = Math.round(newDurationTarget * 0.0889 * Math.exp(0.7902 * 3.0))
        }

        const newGoalObj = {
            user_id: user.id,
            year: currentYear,
            week: currentWeek,
            duration_target_minutes: newDurationTarget,
            load_target: newLoadTarget
        }

        const { data: insertedGoal, error } = await supabase
            .from('weekly_goals')
            .insert([newGoalObj])
            .select()
            .single()

        if (insertedGoal && !error) {
            goals = [insertedGoal, ...goals]
            currentGoal = insertedGoal
        } else {
            // Handle race condition or RLS issue gracefully by returning the calculated goal temporarily to the UI
            currentGoal = { ...newGoalObj, id: 'temp' }
            goals = [currentGoal, ...goals]
        }
    }

    // Fetch weight logs for the last 6 months
    const sixMonthsAgoDate = new Date()
    sixMonthsAgoDate.setMonth(sixMonthsAgoDate.getMonth() - 6)

    const { data: weightLogsData } = await supabase
        .from('weight_logs')
        .select('*')
        .eq('user_id', user.id)
        .gte('date', sixMonthsAgoDate.toISOString().split('T')[0])
        .order('date', { ascending: true })

    const weightLogs = weightLogsData || []

    // Body composition charts show the trailing year, not the six months above.
    // No null filter here: the two measurements are saved independently, and
    // each chart's series drops the weigh-ins that lack its own value.
    const { data: compositionData, error: compositionError } = await supabase
        .from('weight_logs')
        .select('date, muscle_mass_kg, body_fat_mass_kg')
        .eq('user_id', user.id)
        .gte('date', format(subYears(now, 1), 'yyyy-MM-dd'))
        .order('date', { ascending: true })

    if (compositionError) {
        console.error('Goals: body composition query failed:', compositionError.message)
    }

    const weeklySummary = summariseWeeklyGoals(goals, sessions, currentYear, sickActivityId)

    return (
        <div className="p-4 md:p-8 max-w-4xl mx-auto space-y-6 pb-24">
            <h1 className="text-2xl font-bold tracking-tight">Goals</h1>
            <GoalsDashboard
                sessions={sessions}
                weightLogs={weightLogs}
                weeklySummary={weeklySummary}
                compositionLogs={compositionData || []}
            />
        </div>
    )
}
