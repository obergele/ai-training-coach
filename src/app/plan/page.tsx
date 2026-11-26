import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { Settings } from 'lucide-react'
import { formatInTimeZone } from 'date-fns-tz'
import { getPlannerTimezone } from '@/utils/planner/settings'
import { summarizeToday, coachPlanKey, type CardRun } from '@/utils/planner/agent/summary'
import type { PlannedSlot } from '@/utils/planner/schedule'
import { WeeklyPlanner } from './weekly-planner'
import { CoachCard } from './coach-card'
import { clearPlan, replanNow } from './actions'
import { syncPlanWithGoogle } from './google-actions'
import { PlanTabs } from './plan-tabs'
import { parsePlanTab } from './plan-tab'
import { RunningTab } from './running/running-tab'
import { saveBeltSpeeds, saveFitnessInputs, saveRunningGoal, setSendToWatch, startMaintenance } from './running/actions'
import { saveErrorCode } from '@/utils/running/plan/save'
import { loadRunningView } from '@/utils/running/tab/load'
import type { RunningView } from '@/utils/running/tab/view'

/** Re-plan now runs the whole Morning Coach inside this page's function (spec §3.3, plan deviation D3). */
export const maxDuration = 300

export default async function PlanPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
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

    const { data: runs } = await supabase
        .from('planner_runs')
        .select('id, status, output, started_at, finished_at, calendar_synced, watch_synced')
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
    // re-plans, so a Clear stays cleared until the coach next writes a plan.
    const planKey = coachPlanKey((runs ?? []) as CardRun[])

    // Both tabs' data load on every render (§9.1). A failed read leaves Overall working and the Running tab saying so.
    const { tab } = await searchParams
    let runningView: RunningView | null = null
    try {
        runningView = await loadRunningView(supabase, userId, todayStr, timezone)
    } catch (err) {
        console.error('Running tab load failed:', saveErrorCode(err))
    }

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-6">
            <div className="flex items-center justify-between gap-2">
                <h1 className="text-2xl font-bold tracking-tight">Weekly Planner</h1>
                <Link
                    href="/settings"
                    aria-label="Settings"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground"
                >
                    <Settings className="h-5 w-5" />
                </Link>
            </div>
            <PlanTabs
                initialTab={parsePlanTab(tab)}
                overall={
                    <>
                        {showCoach && <CoachCard summary={summary} onReplanAction={replanNow} />}
                        <WeeklyPlanner
                            key={planKey}
                            activityTypes={activityTypes || []}
                            existingPlan={plan}
                            onClearAction={clearPlan}
                            googleConnected={Boolean(credentials)}
                            onSyncCalendarAction={syncPlanWithGoogle}
                        />
                    </>
                }
                running={
                    <RunningTab
                        view={runningView}
                        onSaveGoalAction={saveRunningGoal}
                        onStartMaintenanceAction={startMaintenance}
                        onSaveFitnessAction={saveFitnessInputs}
                        onSetSendToWatchAction={setSendToWatch}
                        onReplanAction={replanNow}
                        onSaveBeltSpeedsAction={saveBeltSpeeds}
                    />
                }
            />
        </div>
    )
}
