import { format, parseISO } from 'date-fns'
import type { PredictorRow } from '@/utils/running/plan/anchor'
import { goalCheck, type GoalStatus } from '@/utils/running/plan/goal-check'
import { isCutbackWeek, raceWeeks, rhythmIndex, rhythmRestarts, shortPlanWarning } from '@/utils/running/plan/phases'
import { addDays, addWeeks, seasonOf, weekStartOf, weeksBetween } from '@/utils/running/plan/season'
import type {
    Fitness, ManualResult, PlanKind, RaceDistance, RunningPlanRow, RunningWorkoutRow, Slot, WorkoutActual, WorkoutStatus,
} from '@/utils/running/plan/types'
import { effectiveHr, hrZones } from '@/utils/running/plan/zones'
import type { BeltEntryRow } from '@/utils/running/belt/types'
import { beltView, lastSpeeds, type BeltView } from '@/utils/running/belt/view'
import { weeklyDistanceSeries, type WeekDistance, type WeekMarker } from './chart'
import { DISTANCE_LABEL, PHASE_LABEL, dayLabel, formatDuration, formatKm, formatPace, weekLabel } from './format'
import { reviewView, type ReviewRow, type ReviewView } from './review'
import { keyTarget } from './target'

/**
 * The Running tab's view model (running plan spec §9.2, §9.3). Pure: rows in,
 * plain JSON out, every string already formatted, because all of it crosses
 * into client components. The components render it and decide nothing.
 */

export type WorkoutView = {
    id: string
    slot: Slot
    title: string
    notes: string
    distance: string
    target: string | null
    status: WorkoutStatus
    /** The matched run: '9.6 km · 5:02/km · 158 bpm'. */
    actual: string | null
    /** The planned session's day (Wave 2c); null until the coach schedules it. */
    scheduled: string | null
    /** Treadmill belt speeds §4: the Belt speeds form, on a treadmill run whose day has come; absent otherwise. */
    belt?: BeltView
}
export type WeekView = {
    week_start: string
    label: string
    summary: string
    markers: WeekMarker[]
    current: boolean
    workouts: { id: string; title: string; distance: string }[]
}
export type GoalView = { status: GoalStatus; label: string; goal: string; predicted_now: string; predicted_race: string }
export type StatusView = { title: string; goal: GoalView | null; fitness: string; timeline: string; warnings: string[]; sendToWatch: boolean }
export type HrNumbers = { max: number | null; rest: number | null; lthr: number | null }
export type FormView = {
    /** Per distance: no plan, and no race prediction for it, so a result is required to start one (§9.2 empty states, R23). */
    needsResult: Record<RaceDistance, boolean>
    result: ManualResult | null
    /** The owner's own values, to prefill. */
    hr: HrNumbers
    /** Garmin's values and the resting-HR median, shown as placeholders. */
    placeholders: HrNumbers
}
export type RunningView = {
    today: string
    plan: { kind: PlanKind; distance: RaceDistance | null; goal_seconds: number | null; race_date: string | null } | null
    status: StatusView | null
    /** 'Mon 30 Nov' when the plan starts after this week. */
    startsOn: string | null
    thisWeek: WorkoutView[]
    weeks: WeekView[]
    chart: WeekDistance[]
    form: FormView
    review: ReviewView
}
export type ViewInput = {
    today: string
    plan: RunningPlanRow | null
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly { planned_date: string; running_workout_id: string }[]
    runs: readonly { date: string; km: number }[]
    predictor: PredictorRow | null
    restingMedian: number | null
    /** The categories of the owner's activity types. */
    categories: readonly string[]
    /** running_reviews rows that reviewed, failed or were skipped, newest first (R21). */
    reviews: readonly ReviewRow[]
    /** The planner's timezone, for when the review ran. */
    timezone: string
    /** Treadmill belt speeds: the owner's saved entries; absent reads as none. */
    beltEntries?: readonly BeltEntryRow[]
}

export const NO_HR_WARNING = 'No heart-rate values yet, so runs are steered by pace. Add your max HR or LTHR under Edit fitness inputs.'
export const NO_RUN_TYPE_WARNING = 'No activity type has the Run category, so the coach skips outdoor runs. Set the category of one to RUN in the activity_types table in Supabase (the app has no editor for it yet).'
export const NO_TREADMILL_TYPE_WARNING = 'No activity type has the Treadmill category, so the coach skips treadmill runs. Set the category of one to TREADMILL in the activity_types table in Supabase (the app has no editor for it yet).'

const GOAL_LABEL: Record<GoalStatus, string> = { on_track: 'On track', stretch: 'Stretch', unrealistic: 'Unrealistic' }
const SOURCE_LABEL: Record<Fitness['source'], string> = {
    manual: 'Your result', time_trial: 'Time trial', race: 'Race', race_predictor: 'Garmin race predictor',
}

/** 'Outdoor season until 29 Nov': the season of this week and the Sunday its run of weeks ends (§6.1's Thursday rule). */
export function seasonLabel(weekStart: string): string {
    const season = seasonOf(weekStart)
    let last = weekStart
    for (let i = 0; i < 53 && seasonOf(addWeeks(last, 1)) === season; i++) last = addWeeks(last, 1)
    return `${season === 'winter' ? 'Treadmill' : 'Outdoor'} season until ${format(parseISO(addDays(last, 6)), 'd MMM')}`
}

function actualText(a: WorkoutActual): string {
    return [
        a.distance_km !== null ? formatKm(a.distance_km) : null,
        a.pace_s_per_km !== null ? formatPace(a.pace_s_per_km) : null,
        a.avg_hr !== null ? `${a.avg_hr} bpm` : null,
    ].filter(Boolean).join(' · ')
}

/** `lthr` labels the key target with its Garmin zone; null labels nothing. */
function workoutView(w: RunningWorkoutRow, plannedDate: string | null, lthr: number | null, belt: BeltView | null = null): WorkoutView {
    return {
        id: w.id,
        slot: w.slot,
        title: w.title,
        notes: w.notes,
        distance: formatKm(w.distance_km),
        target: keyTarget(w.structure, lthr),
        status: w.status,
        actual: w.status === 'completed' && w.actual ? actualText(w.actual) : null,
        scheduled: plannedDate ? dayLabel(plannedDate) : null,
        ...(belt ? { belt } : {}),
    }
}

function formView(input: ViewInput): FormView {
    const hr = input.plan?.hr ?? {}
    const pick = (source: 'manual' | 'garmin') => (key: 'max' | 'rest' | 'lthr') => (hr[key]?.source === source ? hr[key]!.value : null)
    const manual = pick('manual')
    const garmin = pick('garmin')
    return {
        needsResult: {
            '5k': input.plan === null && (input.predictor?.race_pred_5k_seconds ?? null) === null,
            '10k': input.plan === null && (input.predictor?.race_pred_10k_seconds ?? null) === null,
            half: input.plan === null && (input.predictor?.race_pred_half_seconds ?? null) === null,
        },
        result: input.plan?.manual_result ?? null,
        hr: { max: manual('max'), rest: manual('rest'), lthr: manual('lthr') },
        placeholders: { max: garmin('max'), rest: input.restingMedian, lthr: garmin('lthr') },
    }
}

function statusView(input: ViewInput, plan: RunningPlanRow, own: readonly RunningWorkoutRow[], thisMonday: string): StatusView {
    const warnings: string[] = []
    let goal: GoalView | null = null
    let toRace: string | null = null
    if (plan.kind === 'race' && plan.distance && plan.goal_seconds && plan.race_date) {
        const raceWeek = weekStartOf(plan.race_date)
        const short = shortPlanWarning(plan.distance, weeksBetween(plan.start_week, raceWeek) + 1)
        if (short) warnings.push(short)
        const check = goalCheck({
            vdot: plan.fitness.vdot,
            distance: plan.distance,
            goal_seconds: plan.goal_seconds,
            weeks: raceWeeks(plan.distance, plan.start_week, plan.race_date, rhythmRestarts(plan.adjustments)),
            fromWeek: thisMonday > plan.start_week ? thisMonday : plan.start_week,
        })
        goal = {
            status: check.status,
            label: GOAL_LABEL[check.status],
            goal: formatDuration(plan.goal_seconds),
            predicted_now: formatDuration(check.predicted_now_seconds),
            predicted_race: formatDuration(check.predicted_seconds),
        }
        const left = weeksBetween(thisMonday, raceWeek)
        toRace = left > 1 ? `${left} weeks to race day` : left === 1 ? '1 week to race day' : left === 0 ? 'Race week' : null
    }
    if (hrZones(effectiveHr(plan.hr, input.restingMedian)).source === 'none') warnings.push(NO_HR_WARNING)
    const ahead = own.filter(w => w.week_start >= thisMonday && w.status === 'planned')
    if (ahead.some(w => w.environment === 'outdoor') && !input.categories.includes('RUN')) warnings.push(NO_RUN_TYPE_WARNING)
    if (ahead.some(w => w.environment === 'treadmill') && !input.categories.includes('TREADMILL')) warnings.push(NO_TREADMILL_TYPE_WARNING)

    // W13: this week's phase from every row of the plan (the week after a race, this week is not one of its own weeks).
    const phase = input.workouts.find(w => w.week_start === thisMonday)?.phase ?? null
    const f = plan.fitness
    return {
        title: plan.kind === 'race' && plan.distance ? `${DISTANCE_LABEL[plan.distance]} plan` : 'Maintenance plan',
        goal,
        fitness: `VDOT ${f.vdot.toFixed(1)} · ${SOURCE_LABEL[f.source]}, ${format(parseISO(f.date), 'd MMM')} · ${f.confidence} confidence`,
        timeline: [phase ? PHASE_LABEL[phase] : null, toRace, seasonLabel(thisMonday)].filter(Boolean).join(' · '),
        warnings,
        sendToWatch: plan.send_to_watch,
    }
}

function weekViews(own: readonly RunningWorkoutRow[], plan: RunningPlanRow, thisMonday: string): WeekView[] {
    const byWeek = new Map<string, RunningWorkoutRow[]>()
    for (const w of own) byWeek.set(w.week_start, [...(byWeek.get(w.week_start) ?? []), w])
    return [...byWeek.keys()].sort().map(week => {
        const rows = byWeek.get(week)!.sort((a, b) => a.slot - b.slot)
        const phase = rows[0].phase
        const environment = (rows.find(r => r.slot === 2) ?? rows[0]).environment
        const total = rows.reduce((s, r) => s + r.distance_km, 0)
        const long = rows.find(r => r.slot === 2 && (r.kind === 'long' || r.kind === 'long_finish'))
        const markers: WeekMarker[] = []
        if (isCutbackWeek(rhythmIndex(plan.start_week, week, rhythmRestarts(plan.adjustments)), phase)) markers.push('cutback')
        if (rows.some(r => r.kind === 'time_trial')) markers.push('time_trial')
        if (rows.some(r => r.kind === 'race')) markers.push('race')
        return {
            week_start: week,
            label: weekLabel(week),
            summary: [PHASE_LABEL[phase], environment === 'treadmill' ? 'Treadmill' : 'Outdoor', formatKm(total), long ? `long ${formatKm(long.distance_km)}` : null]
                .filter(Boolean).join(' · '),
            markers,
            current: week === thisMonday,
            workouts: rows.map(r => ({ id: r.id, title: r.title, distance: formatKm(r.distance_km) })),
        }
    })
}

export function buildRunningView(input: ViewInput): RunningView {
    const { today, plan } = input
    const form = formView(input)
    if (!plan) return { today, plan: null, status: null, startsOn: null, thisWeek: [], weeks: [], chart: [], form, review: null }

    const thisMonday = weekStartOf(today)
    // The plan's own weeks; rows before its start are an earlier goal's history (B5).
    const own = input.workouts.filter(w => w.week_start >= plan.start_week)
    const scheduled = new Map(input.sessions.map(s => [s.running_workout_id, s.planned_date]))
    const { lthr } = effectiveHr(plan.hr, input.restingMedian)
    const entries = new Map((input.beltEntries ?? []).map(e => [e.running_workout_id, e]))
    const last = lastSpeeds(input.beltEntries ?? [])
    return {
        today,
        plan: { kind: plan.kind, distance: plan.distance, goal_seconds: plan.goal_seconds, race_date: plan.race_date },
        status: statusView(input, plan, own, thisMonday),
        startsOn: plan.start_week > thisMonday ? dayLabel(plan.start_week) : null,
        // Every workout of this week, an earlier goal's included: the stage still matches and marks them.
        // Only the week list and the chart are limited to the plan's own weeks (B5).
        thisWeek: input.workouts
            .filter(w => w.week_start === thisMonday)
            .sort((a, b) => a.slot - b.slot)
            .map(w => {
                const plannedDate = scheduled.get(w.id) ?? null
                return workoutView(w, plannedDate, lthr, beltView(w, plannedDate, today, entries.get(w.id), last))
            }),
        weeks: weekViews(own, plan, thisMonday),
        chart: weeklyDistanceSeries(input.runs, own, plan, today),
        form,
        review: reviewView(input.reviews, input.workouts, input.timezone, today),
    }
}
