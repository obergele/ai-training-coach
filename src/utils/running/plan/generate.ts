import { afterRaceReferences } from './after-race'
import { MAIN_SETS, raceWeekChoices, type QualityChoice, type WeekChoice } from './catalogue'
import { INTENSITY_BY_KIND, RACE_WEEK_STRIDE_COUNT, RECOVERY_MINUTES, STRIDE_COUNT } from './constants'
import { checkPlanInvariants, PROGRESSING } from './invariants'
import { raceWeeks, rhythmRestarts } from './phases'
import { renderWorkout } from './render'
import { environmentOf, slotsOf } from './season'
import {
    easyStructure, estimate, goalPaceOf, longFinishKm, longStructure, qualityStructure, raceStructure, timeTrialStructure,
    type StructureContext,
} from './structure'
import type {
    EffectiveHr, Environment, PlanWeek, PlanWorkout, RunningPlanRow, Slot, Structure, VolumeInputs, WorkoutDraft, WorkoutKind,
} from './types'
import { sizeRaceWeek, treadmillCapKm } from './volume'
import { maintenanceLayout, sizeWeek, type GenerationState } from './week-sizing'
import { buildZones, type LastTimePaces, type Zones } from './zones'

/**
 * The plan generator (running plan spec §3.1, §6). Pure. It builds the
 * workouts of every week from `fromWeek` on, re-anchoring on actual runs for
 * the first of them (§6.7). Inside the after-race window (§6.9) the long-run
 * references stay within the plan's own progression; the lead-in that supplies
 * them is drafted, never checked (Wave 6 U7). A completed or missed workout is
 * never altered: its slot is kept as it is and counts toward its week's volume.
 * The plan that is written is checked with `checkPlanInvariants`; a violation
 * is a bug and throws `PlanInvariantError`.
 */

export type GeneratePlan = Pick<RunningPlanRow, 'kind' | 'distance' | 'goal_seconds' | 'race_date' | 'start_week' | 'fitness' | 'adjustments'>

export type GenerateInput = {
    plan: GeneratePlan
    hr: EffectiveHr
    /** The first week to (re)generate, a Monday; clamped to the plan's start week. */
    fromWeek: string
    volume: VolumeInputs
    /** The plan's existing rows, any status. */
    existing: readonly PlanWorkout[]
    lastTime?: LastTimePaces
}

export type GenerateResult = {
    /** The rows to write: every generated slot that is not completed or missed. */
    drafts: WorkoutDraft[]
    /** The weeks generated, `fromWeek` on. */
    weeks: PlanWeek[]
    treadmillCapKm: number
}

export class PlanInvariantError extends Error {
    constructor(readonly violations: string[]) {
        super(`generated plan breaks ${violations.length} invariant(s): ${violations.join('; ')}`)
        this.name = 'PlanInvariantError'
    }
}

/** What an ease renders a run with (Wave 3 R14): the plan's zones and goal pace, in the run's environment. */
export function structureContext(plan: GeneratePlan, hr: EffectiveHr, lastTime: LastTimePaces, environment: Environment): StructureContext {
    return {
        zones: buildZones(plan.fitness.vdot, hr, lastTime),
        environment,
        vdot: plan.fitness.vdot,
        goalPace: plan.kind === 'race' ? goalPaceOf(plan.distance!, plan.goal_seconds!) : null,
    }
}

function makeDraft(week: PlanWeek, slot: Slot, kind: WorkoutKind, environment: Environment, structure: Structure, zones: Zones): WorkoutDraft {
    const { distance_km, est_minutes } = estimate(structure, zones)
    const { title, notes } = renderWorkout({ kind, environment, structure }, zones)
    return {
        week_start: week.week_start, slot, phase: week.phase, environment, kind, intensity: INTENSITY_BY_KIND[kind],
        distance_km, est_minutes, structure, title, notes,
    }
}

function qualityDraft(week: PlanWeek, choice: QualityChoice, ctx: StructureContext, plan: GeneratePlan, zones: Zones): WorkoutDraft {
    if (choice.kind === 'race') {
        const race = raceStructure(plan.distance!, ctx.goalPace!)
        return makeDraft(week, 1, 'race', 'outdoor', race, zones)
    }
    if (choice.kind === 'time_trial') return makeDraft(week, 1, 'time_trial', ctx.environment, timeTrialStructure(ctx), zones)
    return makeDraft(week, 1, MAIN_SETS[choice.set].kind, ctx.environment, qualityStructure(choice.set, ctx), zones)
}

const weekKm = (rows: readonly { distance_km: number }[]) => Math.round(rows.reduce((s, r) => s + r.distance_km, 0) * 100) / 100

/** What draftPlan returns: the result, and what the check of it needs. */
type Drafted = GenerateResult & { fromWeek: string; refLong: number }

/**
 * Drafts every week from `fromWeek` on, without checking the result (Wave 6 U7). generatePlan checks
 * what it returns; the after-race lead-in is drafted with this alone, since its drafts are never written.
 */
function draftPlan(input: GenerateInput): Drafted {
    const { plan } = input
    const fromWeek = input.fromWeek < plan.start_week ? plan.start_week : input.fromWeek
    const zones = buildZones(plan.fitness.vdot, input.hr, input.lastTime ?? {})
    const tmCap = treadmillCapKm(zones.paces)
    const goalPace = plan.kind === 'race' ? goalPaceOf(plan.distance!, plan.goal_seconds!) : null
    const locked = new Map(input.existing.filter(r => r.status !== 'planned').map(r => [`${r.week_start}:${r.slot}`, r]))

    // V2 (Wave 5): inside the after-race window the long-run references stay within the plan's own progression.
    // U7 (Wave 6): the lead-in is drafted, never checked; only the plan that is written is.
    const lead = afterRaceReferences(input, fromWeek, draftPlan)
    const longest = input.volume.longest_30d_km
    const refLong = lead ? Math.min(lead.refLong, longest) : longest
    const state: GenerationState = {
        first: true,
        refLong,
        refEasy: null,
        lastFullKm: input.volume.recent_weekly_km,
        prevKm: input.volume.recent_weekly_km,
        prevLong: lead ? Math.min(lead.prevLong, longest) : longest,
        peak: null,
    }

    // The weeks and their sessions.
    let weeks: PlanWeek[]
    let choices: WeekChoice[]
    if (plan.kind === 'race') {
        const all = raceWeeks(plan.distance!, plan.start_week, plan.race_date!, rhythmRestarts(plan.adjustments))
        // Weeks before fromWeek keep the trials their rows hold (any status: a missed trial week was still
        // one), so a re-anchor that ages the anchor differently cannot shift the ramps after them.
        const pastTrials = new Set(input.existing
            .filter(r => r.slot === 1 && r.kind === 'time_trial' && r.week_start < fromWeek)
            .map(r => r.week_start))
        const allChoices = raceWeekChoices(all, plan.distance!, plan.fitness.date, { before: fromWeek, trials: pastTrials })
        const lastPeak = all.filter(w => w.phase === 'peak').at(-1)
        if (lastPeak && lastPeak.week_start < fromWeek) {
            const rows = input.existing.filter(r => r.week_start === lastPeak.week_start)
            const long = rows.find(r => r.slot === 2)
            if (rows.length > 0) state.peak = { km: weekKm(rows), long: long?.distance_km ?? input.volume.longest_30d_km }
        }
        weeks = all.filter(w => w.week_start >= fromWeek)
        choices = allChoices.filter((_, i) => all[i].week_start >= fromWeek)
    } else {
        const layout = maintenanceLayout(input, fromWeek, state, tmCap)
        weeks = layout.weeks
        choices = layout.choices
    }

    const drafts: WorkoutDraft[] = []
    weeks.forEach((week, i) => {
        const environment = environmentOf(week.season)
        const summer = week.season === 'summer'
        const ctx: StructureContext = { zones, environment, vdot: plan.fitness.vdot, goalPace }
        const keep = (slot: Slot) => locked.get(`${week.week_start}:${slot}`)
        const rows: { slot: Slot; draft: WorkoutDraft | null; distance_km: number }[] = []
        const put = (slot: Slot, make: () => WorkoutDraft) => {
            const kept = keep(slot)
            const draft = kept ? null : make()
            rows.push({ slot, draft, distance_km: kept ? kept.distance_km : draft!.distance_km })
        }
        const choice = choices[i]
        const peak = state.peak ?? { km: input.volume.recent_weekly_km, long: input.volume.longest_30d_km }

        if (week.phase === 'recovery') {
            for (const slot of slotsOf(week.season)) {
                put(slot, () => makeDraft(week, slot, 'recovery', environment, easyStructure({ minutes: RECOVERY_MINUTES[slot] }, 0, ctx), zones))
            }
        } else if (choice.quality?.kind === 'race') {
            put(1, () => qualityDraft(week, choice.quality!, ctx, plan, zones))
            const kmOf = (minutes: number, slot: 2 | 3) =>
                estimate(easyStructure({ minutes }, slot === 2 ? RACE_WEEK_STRIDE_COUNT : 0, ctx), zones).distance_km
            const sized = sizeRaceWeek({ peakKm: peak.km, summer, kmOf })
            put(2, () => makeDraft(week, 2, 'easy_strides', environment, easyStructure({ minutes: sized.slot2_min }, RACE_WEEK_STRIDE_COUNT, ctx), zones))
            const slot3 = sized.slot3_min
            if (slot3 !== null) put(3, () => makeDraft(week, 3, 'easy', environment, easyStructure({ minutes: slot3 }, 0, ctx), zones))
        } else {
            put(1, () => qualityDraft(week, choice.quality!, ctx, plan, zones))
            const sized = sizeWeek({ week, qualityKm: rows[0].distance_km, environment, state, peak, input, tmCap })
            // W12: the finish is sized to the long run, so the kind and the structure always agree.
            const finishKm = choice.long.kind === 'long_finish' ? longFinishKm(sized.long_km, choice.long.finish_km) : 0
            put(2, () => makeDraft(week, 2, finishKm > 0 ? 'long_finish' : 'long', environment, longStructure(sized.long_km, finishKm, ctx), zones))
            const easyKm = sized.easy_km
            if (easyKm !== null) put(3, () => makeDraft(week, 3, 'easy_strides', environment, easyStructure({ km: easyKm }, STRIDE_COUNT, ctx), zones))
        }

        for (const row of rows) if (row.draft) drafts.push(row.draft)
        const km = weekKm(rows)
        const long = rows.find(r => r.slot === 2)?.distance_km ?? 0
        const easyKm = rows.find(r => r.slot === 3)?.distance_km ?? null
        state.prevKm = km
        state.prevLong = long
        if (PROGRESSING.includes(week.phase) && !week.cutback) {
            state.refLong = long
            state.lastFullKm = km
            if (easyKm !== null) state.refEasy = easyKm
        }
        if (week.phase === 'peak') state.peak = { km, long }
        state.first = false
    })

    return { drafts, weeks, treadmillCapKm: tmCap, fromWeek, refLong }
}

export function generatePlan(input: GenerateInput): GenerateResult {
    const { plan } = input
    const { drafts, weeks, treadmillCapKm: tmCap, fromWeek, refLong } = draftPlan(input)

    // Check the whole plan as it will stand: earlier weeks as they are, kept slots, then the drafts.
    const plannedDrafts: PlanWorkout[] = drafts.map(d => ({ ...d, status: 'planned' as const }))
    const whole: PlanWorkout[] = [
        ...input.existing.filter(r => r.status !== 'planned' || r.week_start < fromWeek),
        ...plannedDrafts,
    ]
    const violations = checkPlanInvariants(whole, {
        plan: {
            kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week,
            restarts: rhythmRestarts(plan.adjustments),
        },
        fromWeek,
        // V2: invariant 2 checks the reference this generation actually started from.
        volume: { ...input.volume, longest_30d_km: refLong },
        treadmillCapKm: tmCap,
        previous: input.existing,
        previousRace: null,
    })
    if (violations.length > 0) throw new PlanInvariantError(violations)
    return { drafts, weeks, treadmillCapKm: tmCap }
}
