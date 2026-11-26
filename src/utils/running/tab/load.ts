import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { loadPlan, loadPredictor, loadRestingMedian, loadWorkouts } from '@/utils/running/plan/persist'
import { addDays } from '@/utils/running/plan/season'
import { runDistanceKm } from '@/utils/running/belt/distance'
import type { BeltEntryRow } from '@/utils/running/belt/types'
import { chartRange } from './chart'
import { type ReviewRow } from './review'
import { buildRunningView, type RunningView } from './view'

/**
 * Reads everything the Running tab shows (running plan spec §9) and builds
 * its view. Runs under the page's session; a failed read throws
 * Error('<table> read: <code>') and the page shows the tab's error state (B18).
 */

async function loadCategories(supabase: SupabaseClient, userId: string): Promise<string[]> {
    const { data, error } = await supabase.from('activity_types').select('category').eq('user_id', userId)
    if (error) throw new Error(`activity_types read: ${error.code}`)
    return (data ?? []).map(t => t.category as string)
}

async function loadRunSessions(supabase: SupabaseClient, userId: string) {
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('planned_date, running_workout_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .not('running_workout_id', 'is', null)
    if (error) throw new Error(`planned_sessions read: ${error.code}`)
    return (data ?? []).map(s => ({ planned_date: s.planned_date as string, running_workout_id: s.running_workout_id as string }))
}

async function loadRuns(supabase: SupabaseClient, userId: string, from: string, timezone: string) {
    const { data, error } = await supabase
        .from('garmin_activities')
        .select('started_at, distance_km, belt_distance_km')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        // A day early, for the timezone; the series filters by local date exactly.
        .gte('started_at', `${addDays(from, -1)}T00:00:00Z`)
    if (error) throw new Error(`garmin_activities read: ${error.code}`)
    return (data ?? []).map(r => ({ date: formatInTimeZone(r.started_at as string, timezone, 'yyyy-MM-dd'), km: runDistanceKm(r) ?? 0 }))
}

/** Treadmill belt speeds: every saved entry, for the This week forms and their prefill. */
async function loadBeltEntries(supabase: SupabaseClient, userId: string): Promise<BeltEntryRow[]> {
    const { data, error } = await supabase
        .from('treadmill_belt_entries')
        .select('id, running_workout_id, steps, garmin_activity_id, applied_at, apply_error, updated_at')
        .eq('user_id', userId)
    if (error) throw new Error(`treadmill_belt_entries read: ${error.code}`)
    return (data ?? []).map(r => ({ ...r, garmin_activity_id: r.garmin_activity_id === null ? null : Number(r.garmin_activity_id) }) as BeltEntryRow)
}

/**
 * The two rows the card needs (R21, Wave 4 W18): the newest of the four statuses, for the status line,
 * and the latest review that ran, for the summary. Read separately, so newer skipped or failed rows
 * never push the latest review out of a shared limit. Newest first.
 */
async function loadReviews(supabase: SupabaseClient, userId: string): Promise<ReviewRow[]> {
    const read = (statuses: string[]) => supabase
        .from('running_reviews')
        .select('status, summary, applied, started_at')
        .eq('user_id', userId)
        .in('status', statuses)
        .order('started_at', { ascending: false })
        .limit(1)
    const [newest, latest] = await Promise.all([
        read(['done', 'failed_final', 'skipped_budget', 'failed_retryable']),
        read(['done', 'failed_final']),
    ])
    if (newest.error) throw new Error(`running_reviews read: ${newest.error.code}`)
    if (latest.error) throw new Error(`running_reviews read: ${latest.error.code}`)
    const first = (newest.data ?? []) as ReviewRow[]
    const ran = (latest.data ?? []) as ReviewRow[]
    // When the newest row is itself the latest review, one row says it all.
    return first.length > 0 && (first[0].status === 'done' || first[0].status === 'failed_final') ? first : [...first, ...ran]
}

export async function loadRunningView(supabase: SupabaseClient, userId: string, today: string, timezone: string): Promise<RunningView> {
    const [plan, predictor, restingMedian, categories] = await Promise.all([
        loadPlan(supabase, userId),
        loadPredictor(supabase, userId),
        loadRestingMedian(supabase, userId, today),
        loadCategories(supabase, userId),
    ])
    if (!plan) return buildRunningView({ today, plan: null, workouts: [], sessions: [], runs: [], predictor, restingMedian, categories, reviews: [], timezone })
    // M6: the review card is an extra. A failed read leaves it at "No review yet" instead of failing the tab (as R24 does for the Morning Coach).
    const reviewsOrNone = loadReviews(supabase, userId).catch((err: unknown): ReviewRow[] => {
        const step = err instanceof Error ? err.message : 'unknown'
        console.error('Running tab reviews read failed:', step)
        return []
    })
    const [workouts, sessions, runs, reviews, beltEntries] = await Promise.all([
        loadWorkouts(supabase, userId, plan.id),
        loadRunSessions(supabase, userId),
        loadRuns(supabase, userId, chartRange(plan, today).from, timezone),
        reviewsOrNone,
        loadBeltEntries(supabase, userId),
    ])
    return buildRunningView({ today, plan, workouts, sessions, runs, predictor, restingMedian, categories, reviews, timezone, beltEntries })
}
