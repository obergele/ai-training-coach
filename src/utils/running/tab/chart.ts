import { isCutbackWeek, rhythmIndex, rhythmRestarts } from '@/utils/running/plan/phases'
import { addDays, addWeeks, seasonOf, weekStartOf } from '@/utils/running/plan/season'
import type { Phase, PlanAdjustments, PlanKind, Season, WorkoutKind } from '@/utils/running/plan/types'

/**
 * The weekly distance chart's series (running plan spec §9.3). Pure. Past
 * weeks carry the actual kilometres from garmin_activities, so unplanned runs
 * count; future weeks the planned kilometres; the current week both.
 */

/** §9.3: the range starts this many weeks before the plan (or, for maintenance, before this week). */
export const CHART_WEEKS_BEFORE = 8
/** §9.3: a maintenance plan shows this many weeks ahead. */
export const CHART_MAINTENANCE_WEEKS_AHEAD = 4

export type WeekMarker = 'race' | 'time_trial' | 'cutback'
export type WeekDistance = {
    week_start: string
    /** Past and current weeks: every running activity's km. */
    actual_km: number | null
    /** Current and future weeks: the plan's km. */
    planned_km: number | null
    /** The current week only: planned minus done, never below 0. */
    remaining_km: number | null
    season: Season
    /** Null for a week the plan holds no workout in. */
    phase: Phase | null
    marker: WeekMarker | null
}
export type ChartWorkout = { week_start: string; distance_km: number; kind: WorkoutKind; phase: Phase }
type ChartPlan = { kind: PlanKind; start_week: string; race_date: string | null; adjustments?: PlanAdjustments }

const round1 = (n: number) => Math.round(n * 10) / 10

export function chartRange(plan: ChartPlan, today: string): { from: string; to: string } {
    const thisMonday = weekStartOf(today)
    if (plan.kind === 'race' && plan.race_date) {
        return { from: addWeeks(plan.start_week, -CHART_WEEKS_BEFORE), to: weekStartOf(plan.race_date) }
    }
    return { from: addWeeks(thisMonday, -CHART_WEEKS_BEFORE), to: addWeeks(thisMonday, CHART_MAINTENANCE_WEEKS_AHEAD) }
}

export function weeklyDistanceSeries(
    runs: readonly { date: string; km: number }[],
    workouts: readonly ChartWorkout[],
    plan: ChartPlan,
    today: string,
): WeekDistance[] {
    const thisMonday = weekStartOf(today)
    const { from, to } = chartRange(plan, today)
    const out: WeekDistance[] = []
    for (let week = from; week <= to; week = addWeeks(week, 1)) {
        const end = addDays(week, 7)
        const rows = workouts.filter(r => r.week_start === week)
        const actual = week <= thisMonday ? round1(runs.filter(r => r.date >= week && r.date < end).reduce((s, r) => s + r.km, 0)) : null
        const planned = week >= thisMonday && rows.length > 0 ? round1(rows.reduce((s, r) => s + r.distance_km, 0)) : null
        const phase = rows[0]?.phase ?? null
        const marker: WeekMarker | null = rows.some(r => r.kind === 'race') ? 'race'
            : rows.some(r => r.kind === 'time_trial') ? 'time_trial'
            : phase !== null && week >= plan.start_week && isCutbackWeek(rhythmIndex(plan.start_week, week, rhythmRestarts(plan.adjustments)), phase) ? 'cutback'
            : null
        out.push({
            week_start: week,
            actual_km: actual,
            planned_km: planned,
            remaining_km: week === thisMonday && planned !== null ? round1(Math.max(0, planned - (actual ?? 0))) : null,
            season: seasonOf(week),
            phase,
            marker,
        })
    }
    return out
}
