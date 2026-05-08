import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { StatsDashboard } from './stats-dashboard'
import { getISOWeek, getISOWeekYear, startOfISOWeek, endOfISOWeek } from 'date-fns'

export default async function StatsPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    // Fetch all sessions and join activity types
    const { data: sessions } = await supabase
        .from('sessions')
        .select(`
      *,
      activity_type:activity_types(name)
    `)
        .eq('user_id', userData.user.id)
        .order('date', { ascending: true }) // chronological for charts

    const currentYear = getISOWeekYear(new Date())
    
    // Fetch weekly goals for the current year
    const { data: weeklyGoals } = await supabase
        .from('weekly_goals')
        .select('*')
        .eq('user_id', userData.user.id)
        .eq('year', currentYear)
        
    // Calculate weekly stats
    const goals = weeklyGoals || []
    let totalItems = 0
    let bothCount = 0
    let eitherCount = 0
    let neitherCount = 0
    let sickCount = 0
    
    const sess = sessions || []
    
    // Identify sick indicator from type name directly in session, or pre-fetch activity_types if needed
    // The query joined activity_types(name), so s.activity_type.name is available
    const sickNameMatch = 'sick'

    goals.forEach(goal => {
        totalItems++
        
        // Find sessions for this week
        // We know goal.week and goal.year. Let's find the start and end date of that ISO week.
        // Actually, date-fns doesn't have a direct "getDateFromISOWeek", but we can iterate sessions 
        // and check their ISO week/year.
    })
    
    // A better approach matching session to week:
    const weekMap = new Map() // 'year-week' -> { duration, load, hasSick }
    sess.forEach(s => {
        const d = new Date(s.date)
        const y = getISOWeekYear(d)
        if (y !== currentYear) return
        const w = getISOWeek(d)
        const key = `${y}-${w}`
        
        if (!weekMap.has(key)) {
            weekMap.set(key, { duration: 0, load: 0, hasSick: false })
        }
        
        const isSick = s.activity_type?.name?.toLowerCase() === sickNameMatch
        const entry = weekMap.get(key)
        entry.duration += (s.duration_minutes || 0)
        entry.load += (s.load || 0)
        if (isSick) entry.hasSick = true
    })

    goals.forEach(g => {
        const key = `${g.year}-${g.week}`
        const stats = weekMap.get(key) || { duration: 0, load: 0, hasSick: false }
        
        const metDuration = stats.duration >= g.duration_target_minutes
        const metLoad = stats.load >= g.load_target
        
        if (metDuration && metLoad) {
            bothCount++
        } else if (metDuration || metLoad) {
            eitherCount++
        } else {
            neitherCount++
        }
        
        if (stats.hasSick) {
            sickCount++
        }
    })
    
    const weeklyStats = {
        total: totalItems,
        both: bothCount,
        either: eitherCount,
        neither: neitherCount,
        sick: sickCount
    }

    // Fetch all weight logs (no date filter – we want the full history for the body composition chart)
    const { data: weightLogsData } = await supabase
        .from('weight_logs')
        .select('date, muscle_mass_kg, body_fat_mass_kg')
        .eq('user_id', userData.user.id)
        .not('muscle_mass_kg', 'is', null)
        .order('date', { ascending: true })

    const weightLogs = weightLogsData || []

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-6">
            <h1 className="text-2xl font-bold tracking-tight">Analytics</h1>
            <StatsDashboard sessions={sess} weeklyStats={weeklyStats} weightLogs={weightLogs} />
        </div>
    )
}
