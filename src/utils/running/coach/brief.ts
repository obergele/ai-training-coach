import { format, parseISO } from 'date-fns'
import { isTreadmillSport } from '@/utils/garmin/sports'
import type { MetricsInput } from '@/utils/planner/agent/types'
import { BRIEF_HISTORY_WEEKS, BRIEF_MAX_LAPS } from '@/utils/running/plan/constants'
import { goalCheck, type GoalStatus } from '@/utils/running/plan/goal-check'
import { raceWeeks, rhythmRestarts } from '@/utils/running/plan/phases'
import { addWeeks, weekStartOf, weeksBetween } from '@/utils/running/plan/season'
import { goalPaceOf } from '@/utils/running/plan/structure'
import type { Environment, FitnessSource, Confidence, Phase, PlanKind, RaceDistance, RunningWorkoutRow, Slot, Structure, WorkoutKind, WorkoutStatus, Intensity } from '@/utils/running/plan/types'
import type { PaceRange } from '@/utils/running/plan/vdot'
import { buildZones, type HrBand, type HrSourceUsed } from '@/utils/running/plan/zones'
import { reviewLimits, scheduledDate, upcomingWorkouts, type ReviewContext, type ReviewLimits } from './ops'
import { byLapIndex, type SignalLap } from './shape'
import type { RunSignals } from './signals'

/**
 * The review's brief (running plan spec §7.4; Wave 3 R28). Pure. Compact
 * JSON that the model reads. It holds the plan with its zones and paces; the
 * runs under review, with their laps (at most 40 each) and signals; the
 * workouts newly missed; the last six weeks; seven days of readiness; the
 * next fourteen days; and the limits validation will hold the operations to.
 */

export type BriefLap = { i: number; km: number; sec: number; pace: number | null; hr: number | null; max_hr: number | null; cad: number | null; gain: number | null; type: string | null; step: number | null }

/** A run under review, with its signals (Task 7) and its workout when it matched one. */
export type ReviewedRun = {
    garmin_activity_id: number
    date: string
    sport: string | null
    workout: RunningWorkoutRow | null
    softened: boolean
    laps: readonly SignalLap[]
    signals: RunSignals
}

export type ReviewBrief = {
    today: { date: string; weekday: string; timezone: string }
    plan: {
        kind: PlanKind
        distance: RaceDistance | null
        goal_seconds: number | null
        race_date: string | null
        weeks_to_race: number | null
        phase: Phase | null
        fitness: { vdot: number; source: FitnessSource; confidence: Confidence; date: string }
        goal_status: GoalStatus | null
        zones: { easy_cap: number | null; tempo: HrBand | null; intervals: HrBand | null; source: HrSourceUsed }
        paces: { E: PaceRange; T: PaceRange; I: PaceRange; goal: number | null }
    }
    reviewed: {
        date: string
        environment: Environment
        sport: string | null
        softened: boolean
        workout: { id: string; kind: WorkoutKind; title: string; structure: Structure } | null
        laps: BriefLap[]
        signals: RunSignals
    }[]
    missed: { id: string; week_start: string; slot: Slot; kind: WorkoutKind; title: string }[]
    history: { week_start: string; slot: Slot; kind: WorkoutKind; title: string; status: WorkoutStatus; flags: string[] }[]
    readiness: MetricsInput[]
    upcoming: {
        id: string; week_start: string; slot: Slot; kind: WorkoutKind; title: string; distance_km: number; est_minutes: number
        intensity: Intensity; phase: Phase; scheduled: string | null; eased: boolean
    }[]
    limits: ReviewLimits
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits
const environmentOf = (sport: string | null): Environment => (isTreadmillSport(sport) ? 'treadmill' : 'outdoor')
const byWeekSlot = (a: RunningWorkoutRow, b: RunningWorkoutRow) => (a.week_start === b.week_start ? a.slot - b.slot : a.week_start < b.week_start ? -1 : 1)

function briefLap(l: SignalLap): BriefLap {
    const km = (l.distance_m ?? 0) / 1000
    const sec = Math.round(l.duration_seconds ?? 0)
    return {
        i: l.lap_index, km: round(km, 2), sec, pace: km > 0 ? Math.round(sec / km) : null,
        hr: l.avg_hr, max_hr: l.max_hr, cad: l.avg_cadence === null ? null : Math.round(l.avg_cadence),
        gain: l.elevation_gain_m, type: l.intensity_type, step: l.wkt_step_index,
    }
}

function mergePair(a: BriefLap, b: BriefLap): BriefLap {
    const sec = a.sec + b.sec
    const km = round(a.km + b.km, 2)
    const weighted = (x: number | null, y: number | null) =>
        x === null || y === null ? (x ?? y) : sec > 0 ? Math.round((x * a.sec + y * b.sec) / sec) : x
    return {
        i: a.i, km, sec, pace: km > 0 ? Math.round(sec / km) : null,
        hr: weighted(a.hr, b.hr),
        max_hr: a.max_hr === null || b.max_hr === null ? (a.max_hr ?? b.max_hr) : Math.max(a.max_hr, b.max_hr),
        cad: weighted(a.cad, b.cad),
        gain: a.gain === null && b.gain === null ? null : round((a.gain ?? 0) + (b.gain ?? 0), 1),
        type: a.type === b.type ? a.type : null,
        step: a.step === b.step ? a.step : null,
    }
}

/** §7.4: a run with more than 40 laps has adjacent laps merged in pairs until it fits. */
export function fitLaps(laps: readonly BriefLap[], max = BRIEF_MAX_LAPS): BriefLap[] {
    let out = [...laps]
    while (out.length > max) {
        const merged: BriefLap[] = []
        for (let i = 0; i < out.length; i += 2) merged.push(i + 1 < out.length ? mergePair(out[i], out[i + 1]) : out[i])
        out = merged
    }
    return out
}

export function buildReviewBrief(input: {
    ctx: ReviewContext
    timezone: string
    runs: readonly ReviewedRun[]
    missed: readonly RunningWorkoutRow[]
    readiness: readonly MetricsInput[]
}): ReviewBrief {
    const { ctx } = input
    const { plan } = ctx
    const zones = buildZones(plan.fitness.vdot, ctx.hr, ctx.lastTime)
    const thisWeek = weekStartOf(ctx.today)
    const race = plan.kind === 'race' && plan.distance && plan.race_date && plan.goal_seconds
        ? { distance: plan.distance, race_date: plan.race_date, goal_seconds: plan.goal_seconds }
        : null
    const goal = race
        ? goalCheck({
            vdot: plan.fitness.vdot, distance: race.distance, goal_seconds: race.goal_seconds,
            weeks: raceWeeks(race.distance, plan.start_week, race.race_date, rhythmRestarts(plan.adjustments)),
            fromWeek: thisWeek > plan.start_week ? thisWeek : plan.start_week,
        })
        : null
    const historyFrom = addWeeks(thisWeek, -BRIEF_HISTORY_WEEKS)

    return {
        today: { date: ctx.today, weekday: format(parseISO(ctx.today), 'EEEE'), timezone: input.timezone },
        plan: {
            kind: plan.kind,
            distance: plan.distance,
            goal_seconds: plan.goal_seconds,
            race_date: plan.race_date,
            weeks_to_race: race ? weeksBetween(thisWeek, weekStartOf(race.race_date)) : null,
            // W13: from every row of the plan, not only its own weeks: the morning after a race, this
            // week is the race plan's recovery week and the plan's start_week is next Monday.
            phase: ctx.workouts.find(w => w.week_start === thisWeek)?.phase ?? null,
            fitness: { vdot: plan.fitness.vdot, source: plan.fitness.source, confidence: plan.fitness.confidence, date: plan.fitness.date },
            goal_status: goal?.status ?? null,
            zones: { easy_cap: zones.hr.easy_cap, tempo: zones.hr.tempo, intervals: zones.hr.intervals, source: zones.hr.source },
            paces: { E: zones.paces.E, T: zones.paces.T, I: zones.paces.I, goal: race ? goalPaceOf(race.distance, race.goal_seconds) : null },
        },
        reviewed: [...input.runs]
            .sort((a, b) => (a.date === b.date ? a.garmin_activity_id - b.garmin_activity_id : a.date < b.date ? -1 : 1))
            .map(r => ({
                date: r.date,
                environment: environmentOf(r.sport),
                sport: r.sport,
                softened: r.softened,
                workout: r.workout ? { id: r.workout.id, kind: r.workout.kind, title: r.workout.title, structure: r.workout.structure } : null,
                laps: fitLaps(byLapIndex(r.laps).map(briefLap)),
                signals: r.signals,
            })),
        missed: input.missed.map(w => ({ id: w.id, week_start: w.week_start, slot: w.slot, kind: w.kind, title: w.title })),
        history: ctx.workouts
            .filter(w => w.week_start >= historyFrom && (w.week_start < thisWeek || (w.week_start === thisWeek && w.status !== 'planned')))
            .sort(byWeekSlot)
            .map(w => ({ week_start: w.week_start, slot: w.slot, kind: w.kind, title: w.title, status: w.status, flags: w.actual?.flags ?? [] })),
        readiness: [...input.readiness].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
        upcoming: upcomingWorkouts(ctx).sort(byWeekSlot).map(w => ({
            id: w.id, week_start: w.week_start, slot: w.slot, kind: w.kind, title: w.title, distance_km: w.distance_km,
            est_minutes: w.est_minutes, intensity: w.intensity, phase: w.phase, scheduled: scheduledDate(ctx, w.id), eased: w.source === 'review',
        })),
        limits: reviewLimits(ctx),
    }
}
