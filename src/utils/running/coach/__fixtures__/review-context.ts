import { generatePlan } from '@/utils/running/plan/generate'
import type { Fitness, RunningPlanRow, RunningWorkoutRow, WorkoutDraft } from '@/utils/running/plan/types'
import type { ReviewContext } from '../ops'
import type { ReviewOperation, ReviewOutput } from '../ops-schema'

export const HR = { max: 190, rest: 50, lthr: 172 }
export const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-02-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
/** A maintenance plan from Monday 2 March 2026, two blocks: a distance block to 23 March, then a pace block to 20 April. */
export const PLAN: RunningPlanRow = {
    id: 'p', user_id: 'u', kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-03-02',
    fitness: FITNESS, manual_result: null, hr: {}, send_to_watch: false, generated_at: null, adjustments: {},
}
export const VOLUME = { recent_weekly_km: 24, longest_30d_km: 10 }
const rowsOf = (drafts: readonly WorkoutDraft[]): RunningWorkoutRow[] => drafts.map(d => ({
    ...d, id: `${d.week_start}:${d.slot}`, user_id: 'u', plan_id: 'p', status: 'planned', garmin_activity_id: null, actual: null, source: 'generator',
}))
const BLOCK_1 = rowsOf(generatePlan({ plan: PLAN, hr: HR, fromWeek: '2026-03-02', volume: VOLUME, existing: [] }).drafts)
export const ROWS = [...BLOCK_1, ...rowsOf(generatePlan({ plan: PLAN, hr: HR, fromWeek: '2026-03-30', volume: VOLUME, existing: BLOCK_1 }).drafts)]

/** The plan's three quality runs so far completed, each with these flags. */
export function withQuality(flags: readonly string[][]): RunningWorkoutRow[] {
    const done = ['2026-03-02:1', '2026-03-09:1', '2026-03-16:1']
    return ROWS.map(r => {
        const i = done.indexOf(r.id)
        return i < 0 ? r : { ...r, status: 'completed', garmin_activity_id: 100 + i, actual: { distance_km: r.distance_km, moving_seconds: 2700, pace_s_per_km: 300, avg_hr: 160, flags: [...flags[i]] } }
    })
}

/** Wednesday 18 March 2026: this week is 16 March (distance block), next week 23 March (its cutback). */
export function context(over: Partial<ReviewContext> = {}): ReviewContext {
    return { today: '2026-03-18', plan: PLAN, hr: HR, volume: VOLUME, lastTime: {}, workouts: withQuality([[], [], []]), sessions: [], ...over }
}
export const op = (over: Partial<ReviewOperation> & Pick<ReviewOperation, 'op'>): ReviewOperation =>
    ({ workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null, ...over })
export const out = (...operations: ReviewOperation[]): ReviewOutput => ({ assessment: 'a', operations, rationale: 'r' })
export const row = (id: string) => ROWS.find(r => r.id === id)!
