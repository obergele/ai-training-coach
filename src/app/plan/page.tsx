import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { formatInTimeZone } from 'date-fns-tz'
import { getPlannerTimezone } from '@/utils/planner/settings'
import { summarizeToday, coachPlanKey, type CardRun } from '@/utils/planner/agent/summary'
import type { PlannedSlot } from '@/utils/planner/schedule'
import { WeeklyPlanner } from './weekly-planner'
import { CoachCard } from './coach-card'
import { savePlan, clearPlan, saveTimeframe, replanNow } from './actions'
import { scheduleWithGoogle, syncPlanWithGoogle, disconnectGoogle } from './google-actions'

/** Re-plan now runs the whole Morning Coach inside this page's function (spec §3.3, plan deviation D3). */
export const maxDuration = 300

export default async function PlanPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    const userId = userData.user.id
    // "Today" is the profile's day, the same one the coach plans from.
    const timezone = await getPlannerTimezone(supabase, userId)
    const todayStr = formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd')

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

    const { data: existingPlan } = await supabase
        .from('planned_sessions')
        .select('id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .gte('planned_date', todayStr)
        .order('planned_date')
        .order('planned_time')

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

    const { data: runs } = await supabase
        .from('planner_runs')
        .select('id, status, output, started_at, finished_at, calendar_synced')
        .eq('user_id', userId)
        .eq('run_date', todayStr)

    const { data: garmin } = await supabase
        .from('garmin_credentials')
        .select('status')
        .eq('user_id', userId)
        .maybeSingle()

    const summary = summarizeToday((runs ?? []) as CardRun[], timezone)
    // Deviation D14: with Garmin connected, Re-plan is reachable before the first run of the day.
    const showCoach = summary !== null || garmin?.status === 'connected'

    const plan: PlannedSlot[] = (existingPlan ?? []).map(p => ({
        activityTypeId: p.activity_type_id,
        date: p.planned_date,
        time: p.planned_time,
        durationMinutes: p.duration_minutes ?? undefined,
        details: { id: p.id, title: p.title, notes: p.notes, intensity: p.intensity, source: p.source },
    }))
    // WeeklyPlanner copies its prop into state once. The key changes only when the coach
    // re-plans, so a manual save keeps the planner's local state (efforts, start choice).
    const planKey = coachPlanKey((runs ?? []) as CardRun[])

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-6">
            <h1 className="text-2xl font-bold tracking-tight">Weekly Planner</h1>
            {showCoach && <CoachCard summary={summary} onReplanAction={replanNow} />}
            <WeeklyPlanner
                key={planKey}
                activityTypes={activityTypes || []}
                history={history || []}
                existingPlan={plan}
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
