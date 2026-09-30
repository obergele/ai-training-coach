import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { WeeklyPlanner } from './weekly-planner'
import { savePlan, clearPlan, saveTimeframe } from './actions'
import { scheduleWithGoogle, syncPlanWithGoogle, disconnectGoogle } from './google-actions'

export default async function PlanPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    const userId = userData.user.id

    const { data: activityTypes } = await supabase
        .from('activity_types')
        .select('id, name')
        .eq('user_id', userId)
        .order('name')

    // History feeds the scheduler's weekday/time preferences (last 6 months).
    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)

    const { data: history } = await supabase
        .from('sessions')
        .select('activity_type_id, date, time, duration_minutes, load')
        .eq('user_id', userId)
        .gte('date', sixMonthsAgo.toISOString().split('T')[0])
        .order('date', { ascending: false })

    const todayStr = new Date().toISOString().split('T')[0]

    const { data: existingPlan } = await supabase
        .from('planned_sessions')
        .select('activity_type_id, planned_date, planned_time')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .gte('planned_date', todayStr)
        .order('planned_date')

    const { data: credentials } = await supabase
        .from('google_calendar_credentials')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle()

    const { data: settings } = await supabase
        .from('planner_settings')
        .select('timeframe_start, timeframe_end')
        .eq('user_id', userId)
        .maybeSingle()

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-6">
            <h1 className="text-2xl font-bold tracking-tight">Weekly Planner</h1>
            <WeeklyPlanner
                activityTypes={activityTypes || []}
                history={history || []}
                existingPlan={(existingPlan || []).map(p => ({
                    activityTypeId: p.activity_type_id,
                    date: p.planned_date,
                    time: p.planned_time,
                }))}
                onSaveAction={savePlan}
                onClearAction={clearPlan}
                googleConnected={Boolean(credentials)}
                timeframe={{
                    startTime: (settings?.timeframe_start ?? '09:00:00').slice(0, 5),
                    endTime: (settings?.timeframe_end ?? '22:00:00').slice(0, 5),
                }}
                onSaveTimeframeAction={saveTimeframe}
                onSyncCalendarAction={syncPlanWithGoogle}
                onScheduleWithGoogleAction={scheduleWithGoogle}
                onDisconnectGoogleAction={disconnectGoogle}
            />
        </div>
    )
}
