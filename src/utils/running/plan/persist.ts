import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import type { PredictorRow } from './anchor'
import { RECENT_WEEKS, RESTING_HR_DAYS } from './constants'
import { generatePlan, type GenerateInput } from './generate'
import { addDays, weekStartOf } from './season'
import type { PlanWorkout, RunningPlanRow, RunningWorkoutRow, VolumeInputs, WorkoutDraft } from './types'
import { volumeInputs } from './volume'
import { effectiveHr, medianRestingHr, type LastTimePaces } from './zones'

/**
 * Reads what the generator needs, runs it, and writes the result (running
 * plan spec §5.1). The one entry point for every regeneration: the Running
 * Coach stage now, the Running tab's actions in Wave 2b, operations in Wave 3.
 *
 * - Upserts on (user_id, week_start, slot), so workout ids stay stable and
 *   planned_sessions links survive.
 * - Never touches a completed or missed row; the generator keeps those slots.
 * - Deletes the planned rows from `fromWeek` on that the new plan no longer
 *   has (a week that lost a slot, weeks past a moved race); the
 *   planned_sessions foreign key then falls to NULL.
 * - Runs under the caller's session; every write names user_id. A database
 *   error throws `Error('<table> <step>: <code>')`, never a payload.
 */

export type RegenerateOptions = {
    fromWeek: string
    today: string
    timezone: string
    afterRace?: GenerateInput['afterRace']
    lastTime?: LastTimePaces
    now?: () => Date
}

export type RegenerateResult = { drafts: WorkoutDraft[]; written: number; deleted: number }

const WORKOUT_COLUMNS = 'id, user_id, plan_id, week_start, slot, phase, environment, kind, intensity, distance_km, est_minutes, structure, title, notes, status, garmin_activity_id, actual, source'

/** NUMERIC comes back from PostgREST as a number here, but never trust it to: coerce. */
export function toWorkoutRow(row: Record<string, unknown>): RunningWorkoutRow {
    return { ...(row as RunningWorkoutRow), distance_km: Number(row.distance_km), garmin_activity_id: row.garmin_activity_id === null ? null : Number(row.garmin_activity_id) }
}

export async function loadWorkouts(supabase: SupabaseClient, userId: string, planId: string): Promise<RunningWorkoutRow[]> {
    const { data, error } = await supabase
        .from('running_workouts')
        .select(WORKOUT_COLUMNS)
        .eq('user_id', userId)
        .eq('plan_id', planId)
        .order('week_start')
        .order('slot')
    if (error) throw new Error(`running_workouts read: ${error.code}`)
    return (data ?? []).map(r => toWorkoutRow(r as Record<string, unknown>))
}

export async function loadPlan(supabase: SupabaseClient, userId: string): Promise<RunningPlanRow | null> {
    const { data, error } = await supabase.from('running_plans').select('*').eq('user_id', userId).maybeSingle()
    if (error) throw new Error(`running_plans read: ${error.code}`)
    return (data as RunningPlanRow | null) ?? null
}

/** The latest garmin_daily_metrics row that carries a race prediction (§6.2), or null. */
export async function loadPredictor(supabase: SupabaseClient, userId: string): Promise<PredictorRow | null> {
    const { data, error } = await supabase
        .from('garmin_daily_metrics')
        .select('date, race_pred_5k_seconds, race_pred_10k_seconds, race_pred_half_seconds')
        .eq('user_id', userId)
        .or('race_pred_5k_seconds.not.is.null,race_pred_10k_seconds.not.is.null,race_pred_half_seconds.not.is.null')
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle()
    if (error) throw new Error(`garmin_daily_metrics predictor: ${error.code}`)
    return (data as PredictorRow | null) ?? null
}

/** The median of the last seven days' resting HR (§4.4), or null. */
export async function loadRestingMedian(supabase: SupabaseClient, userId: string, today: string): Promise<number | null> {
    const { data, error } = await supabase
        .from('garmin_daily_metrics')
        .select('resting_hr')
        .eq('user_id', userId)
        .gte('date', addDays(today, -(RESTING_HR_DAYS - 1)))
        .lte('date', today)
    if (error) throw new Error(`garmin_daily_metrics read: ${error.code}`)
    return medianRestingHr((data ?? []).map(m => (m.resting_hr as number | null) ?? null))
}

/** The generator's inputs from the database: recent volume and the resting-HR median. */
/** The generator's inputs from the database: recent volume and the resting-HR median. */
export async function loadGenerationInputs(supabase: SupabaseClient, userId: string, today: string, timezone: string) {
    // Five weeks before this Monday covers both the four complete weeks and the
    // last 30 days, with a day to spare for the timezone; volumeInputs filters exactly.
    const earliest = addDays(weekStartOf(today), -7 * (RECENT_WEEKS + 1))
    const runs = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id, started_at, distance_km')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .gte('started_at', `${earliest}T00:00:00Z`)
    if (runs.error) throw new Error(`garmin_activities read: ${runs.error.code}`)
    // A race is never a training long run (§6.9): every run matched to a race row is left out of
    // longest_30d_km, and only out of that; the weekly volume still counts it (final review F3).
    const races = await supabase
        .from('running_workouts')
        .select('garmin_activity_id')
        .eq('user_id', userId)
        .eq('kind', 'race')
        .not('garmin_activity_id', 'is', null)
    if (races.error) throw new Error(`running_workouts races: ${races.error.code}`)
    const raceIds = new Set((races.data ?? []).map(r => Number(r.garmin_activity_id)))
    const all = (runs.data ?? []).map(r => ({
        id: Number(r.garmin_activity_id),
        date: formatInTimeZone(r.started_at as string, timezone, 'yyyy-MM-dd'),
        km: Number(r.distance_km ?? 0),
    }))
    const volume: VolumeInputs = {
        recent_weekly_km: volumeInputs(all, today).recent_weekly_km,
        longest_30d_km: volumeInputs(all.filter(r => !raceIds.has(r.id)), today).longest_30d_km,
    }
    const restingMedian = await loadRestingMedian(supabase, userId, today)
    return { volume, restingMedian }
}

export async function regeneratePlan(
    supabase: SupabaseClient,
    userId: string,
    plan: RunningPlanRow,
    opts: RegenerateOptions,
): Promise<RegenerateResult> {
    const now = (opts.now ?? (() => new Date()))().toISOString()
    const fromWeek = opts.fromWeek < plan.start_week ? plan.start_week : opts.fromWeek
    const existing = await loadWorkouts(supabase, userId, plan.id)
    const { volume, restingMedian } = await loadGenerationInputs(supabase, userId, opts.today, opts.timezone)

    const { drafts } = generatePlan({
        plan,
        hr: effectiveHr(plan.hr, restingMedian),
        fromWeek,
        volume,
        existing: existing as PlanWorkout[],
        lastTime: opts.lastTime,
        afterRace: opts.afterRace,
    })

    if (drafts.length > 0) {
        const rows = drafts.map(d => ({
            ...d, user_id: userId, plan_id: plan.id, status: 'planned', source: 'generator',
            garmin_activity_id: null, actual: null, updated_at: now,
        }))
        const { error } = await supabase.from('running_workouts').upsert(rows, { onConflict: 'user_id,week_start,slot' })
        if (error) throw new Error(`running_workouts upsert: ${error.code}`)
    }

    const kept = new Set(drafts.map(d => `${d.week_start}:${d.slot}`))
    const stale = existing.filter(r => r.status === 'planned' && r.week_start >= fromWeek && !kept.has(`${r.week_start}:${r.slot}`)).map(r => r.id)
    if (stale.length > 0) {
        const { error } = await supabase.from('running_workouts').delete().eq('user_id', userId).eq('status', 'planned').in('id', stale)
        if (error) throw new Error(`running_workouts delete: ${error.code}`)
    }

    const { error } = await supabase.from('running_plans').update({ generated_at: now, updated_at: now }).eq('user_id', userId).eq('id', plan.id)
    if (error) throw new Error(`running_plans update: ${error.code}`)
    return { drafts, written: drafts.length, deleted: stale.length }
}
