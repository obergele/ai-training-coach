import type { SupabaseClient } from '@supabase/supabase-js'
import { weekStartOf } from '@/utils/running/plan/season'
import type { HrInputs } from '@/utils/running/plan/types'
import { effectiveHr } from '@/utils/running/plan/zones'
import { windowDates } from './window'
import { PLAN_ROW_COLUMNS, type PlanRow, type PlannerClock, type RunWorkoutInput, type RunningInput } from './types'

/**
 * The running plan as the Morning Coach reads it (running plan spec §8): the
 * race day, every workout of the weeks the window touches, today's latest
 * review summary (plan decision C12), and the planned sessions before today
 * that hold a run still planned (plan decision C3). Read under the caller's
 * own session, like every other input of the brief.
 *
 * Never fails the run (spec §3.3, plan decision C2): a failed read answers
 * running null with a warning naming the step and code, and the coach plans
 * runs from the weekly targets as it did before the plan existed.
 *
 * A failed read of today's review summary alone keeps the runs: lastReview is null and a warning says so (Wave 3 R24).
 */

export type RunningLoad = { running: RunningInput | null; earlierRunRows: PlanRow[]; warning: string | null }

const WORKOUT_COLUMNS = 'id, week_start, slot, phase, environment, kind, intensity, est_minutes, title, notes, structure, status'

/** est_minutes and slot are integers in Postgres; coerce them anyway, as persist.ts does for NUMERIC. */
function toRunWorkout(row: Record<string, unknown>): RunWorkoutInput {
    return { ...(row as RunWorkoutInput), slot: Number(row.slot) as RunWorkoutInput['slot'], est_minutes: Number(row.est_minutes) }
}

/** A thrown step carries "<table> <step>: <code>"; anything else is reported by name only. */
function stepOf(err: unknown): string {
    if (err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z]+$/.test(err.message)) return err.message
    return `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
}

export async function loadRunningInput(supabase: SupabaseClient, userId: string, clock: PlannerClock): Promise<RunningLoad> {
    const dates = windowDates(clock.today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    try {
        const plan = await supabase.from('running_plans').select('id, race_date, hr').eq('user_id', userId).maybeSingle()
        if (plan.error) throw new Error(`running_plans read: ${plan.error.code}`)
        if (!plan.data) return { running: null, earlierRunRows: [], warning: null }

        const [workouts, review] = await Promise.all([
            supabase
                .from('running_workouts')
                .select(WORKOUT_COLUMNS)
                .eq('user_id', userId)
                .eq('plan_id', plan.data.id)
                .gte('week_start', weekStartOf(first))
                .lte('week_start', weekStartOf(last))
                .order('week_start')
                .order('slot'),
            supabase
                .from('running_reviews')
                .select('summary')
                .eq('user_id', userId)
                .eq('run_date', clock.today)
                .not('summary', 'is', null)
                .order('started_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
        ])
        if (workouts.error) throw new Error(`running_workouts read: ${workouts.error.code}`)
        // R24 (Wave 2c carry-forward): a missing summary must not cost the runs. Without the workouts the coach
        // would plan runs from the weekly targets and the diff would cancel the window's linked run sessions.
        const reviewWarning = review.error ? `running review not read (running_reviews read: ${review.error.code})` : null

        const rows = (workouts.data ?? []).map(row => toRunWorkout(row as Record<string, unknown>))
        const planned = rows.filter(w => w.status === 'planned').map(w => w.id)
        let earlierRunRows: PlanRow[] = []
        if (planned.length > 0) {
            const earlier = await supabase
                .from('planned_sessions')
                .select(PLAN_ROW_COLUMNS)
                .eq('user_id', userId)
                .eq('status', 'planned')
                .in('running_workout_id', planned)
                .lt('planned_date', first)
            if (earlier.error) throw new Error(`planned_sessions earlier: ${earlier.error.code}`)
            earlierRunRows = (earlier.data ?? []) as PlanRow[]
        }

        return {
            running: {
                race_date: (plan.data.race_date as string | null) ?? null,
                lthr: effectiveHr((plan.data.hr as HrInputs | null) ?? {}, null).lthr,
                workouts: rows,
                lastReview: review.error ? null : ((review.data?.summary as string | null | undefined) ?? null),
            },
            earlierRunRows,
            warning: reviewWarning,
        }
    } catch (err) {
        return { running: null, earlierRunRows: [], warning: `running plan not read (${stepOf(err)}): runs planned from the weekly targets` }
    }
}
