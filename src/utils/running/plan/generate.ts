import { MAIN_SETS, maintenanceChoice, raceWeekChoices, type QualityChoice, type WeekChoice } from './catalogue'
import {
    AFTER_RACE_WINDOW_WEEKS, EASY_MIN_KM, INTENSITY_BY_KIND, MAINTENANCE_BLOCK_WEEKS, PEAK_LONG_KM, RACE_WEEK_STRIDE_COUNT, RECOVERY_MINUTES,
    STRIDE_COUNT,
} from './constants'
import { checkPlanInvariants, PROGRESSING } from './invariants'
import {
    afterRaceLong, blockEnd, blockPhase, blockTypeOf, maintenanceCeilingKm, maintenanceEasy, maintenanceLong,
    nextBlockType, type BlockType,
} from './maintenance'
import { maintenancePosition, raceWeeks, rhythmRestarts } from './phases'
import { renderWorkout } from './render'
import { addWeeks, environmentOf, seasonOf, slotsOf } from './season'
import {
    easyStructure, estimate, goalPaceOf, longFinishKm, longStructure, qualityStructure, raceStructure, timeTrialStructure,
    type StructureContext,
} from './structure'
import type {
    EffectiveHr, Environment, HoldAdjustment, PlanAdjustments, PlanWeek, PlanWorkout, RunningPlanRow, Slot, Structure, VolumeInputs,
    WorkoutDraft, WorkoutKind,
} from './types'
import {
    fillEasy, floorHalf, longRunCap, rampFactor, sizeCutbackWeek, sizeProgressingWeek, sizeRaceWeek, sizeTaperWeek, treadmillCapKm,
    type WeekSizing,
} from './volume'
import { buildZones, type LastTimePaces, type Zones } from './zones'

/**
 * The plan generator (running plan spec §3.1, §6). Pure. It builds the
 * workouts of every week from `fromWeek` on, re-anchoring on actual runs for
 * the first of them (§6.7), within the plan's own progression in the
 * after-race window (§6.9), and never alters a completed or missed workout:
 * such a slot is kept as it is and counts toward its week's volume. Every
 * result is checked with `checkPlanInvariants`; a violation is a bug and
 * throws `PlanInvariantError`.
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

/** The hold a review set (§7.6 hold_progression, Wave 3 R2) when it covers this week; an ended hold is ignored. */
export function activeHold(adjustments: PlanAdjustments | undefined, week: string): HoldAdjustment | null {
    const hold = adjustments?.hold
    return hold && week >= hold.from_week && week <= hold.until_week ? hold : null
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

type State = {
    first: boolean
    refLong: number
    refEasy: number | null
    lastFullKm: number
    prevKm: number
    prevLong: number
    peak: { km: number; long: number } | null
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

/**
 * The after-race window (spec §6.9; Wave 5 V2). For a few weeks after a race, longest_30d_km still holds
 * the race plan's long runs (only the race itself is left out). So a maintenance generation that starts
 * after the after-race week, and no later than AFTER_RACE_WINDOW_WEEKS after it, takes its long-run
 * references from a lead-in instead: the same generation run from the after-race week, as if every
 * planned long run had been run, with completed and missed long runs as they are. `refLong` is the last
 * progressing, non-cutback long run before `fromWeek`; `prevLong` is the long run of the week before it.
 * Null outside the window. The caller takes the lesser of each and longest_30d_km.
 *
 * The lead-in uses today's volume inputs, so a longest_30d_km that has fallen since the after-race week
 * restarts its progression lower; the caller's `min` bounds the result by it anyway.
 *
 * Null, too, for a plan that starts after its after-race week (Wave 5, final review). generatePlan clamps
 * `fromWeek` up to the plan's start_week, so the lead-in would start inside the window again and recurse
 * until the stack overflowed. No code path stores such a plan today; if one ever did, it would generate
 * without a lead-in.
 */
function afterRaceReferences(input: GenerateInput, fromWeek: string): { refLong: number; prevLong: number } | null {
    const afterRace = input.plan.kind === 'maintenance' ? input.plan.adjustments?.after_race : undefined
    if (!afterRace || afterRace.week < input.plan.start_week) return null
    if (fromWeek <= afterRace.week || fromWeek > addWeeks(afterRace.week, AFTER_RACE_WINDOW_WEEKS)) return null
    // This call starts at the after-race week itself, which is outside the window: it takes no lead-in of its own.
    const lead = generatePlan({ ...input, fromWeek: afterRace.week })
    const kept = new Map(input.existing.filter(r => r.slot === 2 && r.status !== 'planned').map(r => [r.week_start, r.distance_km]))
    const drafted = new Map(lead.drafts.filter(d => d.slot === 2).map(d => [d.week_start, d.distance_km]))
    let refLong = input.volume.longest_30d_km
    let prevLong = input.volume.longest_30d_km
    for (const week of lead.weeks) {
        if (week.week_start >= fromWeek) break
        const km = kept.get(week.week_start) ?? drafted.get(week.week_start)
        if (km === undefined) continue
        prevLong = km
        if (PROGRESSING.includes(week.phase) && !week.cutback) refLong = km
    }
    return { refLong, prevLong }
}

export function generatePlan(input: GenerateInput): GenerateResult {
    const { plan } = input
    const fromWeek = input.fromWeek < plan.start_week ? plan.start_week : input.fromWeek
    const zones = buildZones(plan.fitness.vdot, input.hr, input.lastTime ?? {})
    const tmCap = treadmillCapKm(zones.paces)
    const goalPace = plan.kind === 'race' ? goalPaceOf(plan.distance!, plan.goal_seconds!) : null
    const locked = new Map(input.existing.filter(r => r.status !== 'planned').map(r => [`${r.week_start}:${r.slot}`, r]))

    // V2 (Wave 5): inside the after-race window the long-run references stay within the plan's own progression.
    const lead = afterRaceReferences(input, fromWeek)
    const longest = input.volume.longest_30d_km
    const refLong = lead ? Math.min(lead.refLong, longest) : longest
    const state: State = {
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

    // Check the whole plan as it will stand: earlier weeks as they are, kept slots, then the drafts.
    const plannedDrafts: PlanWorkout[] = drafts.map(d => ({ ...d, status: 'planned' as const }))
    const whole: PlanWorkout[] = [
        ...input.existing.filter(r => r.status !== 'planned' || r.week_start < fromWeek),
        ...plannedDrafts,
    ]
    const violations = checkPlanInvariants(whole, {
        plan: { kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week, restarts: rhythmRestarts(plan.adjustments) },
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

/** Slot 2 and slot 3 of a week that is neither recovery nor race week. */
function sizeWeek(a: {
    week: PlanWeek
    qualityKm: number
    environment: Environment
    state: State
    peak: { km: number; long: number }
    input: GenerateInput
    tmCap: number
}): WeekSizing {
    const { week, qualityKm, environment, state, input, tmCap } = a
    const summer = week.season === 'summer'
    const block = blockTypeOf(week.phase)
    // A taper or cutback long run is a fraction of an earlier one, which may have run outdoors:
    // it is still held to the peak and, on the treadmill, to 90 minutes (invariant 2).
    const longCap = floorHalf(Math.min(
        block ? maintenanceCeilingKm(environment, tmCap) : PEAK_LONG_KM[input.plan.distance!],
        environment === 'treadmill' ? tmCap : Infinity,
    ))
    // A hold (Wave 3 R2) needs no say over these two early returns. A taper week is never held: R13 stops a hold
    // at the first taper or recovery week. A cutback inside a hold is sized from the week before it, which the hold
    // already kept at or below its level, so the cutback can only come out smaller.
    if (week.phase === 'taper') {
        const sized = sizeTaperWeek({ peakKm: a.peak.km, peakLong: a.peak.long, qualityKm, summer })
        return { ...sized, long_km: Math.min(sized.long_km, longCap) }
    }
    if (week.cutback) {
        const sized = sizeCutbackWeek({ previousKm: state.prevKm, previousLong: state.prevLong, qualityKm, summer })
        return { ...sized, long_km: Math.min(sized.long_km, longCap) }
    }

    let long: number
    if (block) {
        long = maintenanceLong(block, state.refLong, environment, maintenanceCeilingKm(environment, tmCap), tmCap)
        // W14: the after-race week is capped whenever it is generated, not only by the transition.
        const afterRace = input.plan.adjustments?.after_race
        if (afterRace && week.week_start === afterRace.week) long = Math.min(long, afterRaceLong(afterRace.peak_long_km))
    } else {
        long = longRunCap({ reference: state.refLong, peak: PEAK_LONG_KM[input.plan.distance!], environment, treadmillCapKm: tmCap })
    }
    // §7.6 hold_progression (Wave 3 R2): no growth while the hold lasts. The long run and the week stay at
    // the held level, never above what the caps already allow, and the first week never above its own target.
    const hold = activeHold(input.plan.adjustments, week.week_start)
    if (hold) long = Math.min(long, hold.long_km)
    const rampCap = state.first ? null : rampFactor(week.week_start) * state.lastFullKm
    const firstTarget = Math.max(input.volume.recent_weekly_km, qualityKm + long + (summer ? EASY_MIN_KM : 0))
    const cap = hold ? Math.min(rampCap ?? firstTarget, hold.km) : rampCap
    const target = cap ?? firstTarget
    const easy = !summer ? null
        : block && state.refEasy !== null && !state.first ? (hold ? state.refEasy : maintenanceEasy(block, state.refEasy))
        : fillEasy(target, qualityKm, long)
    return sizeProgressingWeek({ qualityKm, long, referenceLong: state.refLong, easy, cap })
}

/**
 * A maintenance plan's weeks from `fromWeek` to the end of its last block
 * (at least the block that holds `fromWeek`; never shorter than what exists).
 * Block types come from the rows that already exist in a block; a new block
 * alternates from the one before it, or starts with distance.
 */
function maintenanceLayout(input: GenerateInput, fromWeek: string, state: State, tmCap: number): { weeks: PlanWeek[]; choices: WeekChoice[] } {
    const start = input.plan.start_week
    const restarts = rhythmRestarts(input.plan.adjustments)
    // W14: the after-race week's block starts as a distance block whenever its type is not already known.
    const afterRace = input.plan.adjustments?.after_race ?? null
    const afterRaceBlock = afterRace ? maintenancePosition(start, afterRace.week, restarts).block : null
    const known = new Map<number, BlockType>()
    let lastExisting = fromWeek
    for (const row of input.existing) {
        if (row.week_start < start) continue
        if (row.week_start > lastExisting) lastExisting = row.week_start
        const type = blockTypeOf(row.phase)
        if (type && row.week_start < fromWeek) known.set(maintenancePosition(start, row.week_start, restarts).block, type)
    }
    const end = blockEnd(start, lastExisting, restarts)
    const weeks: PlanWeek[] = []
    const choices: WeekChoice[] = []
    for (let week = fromWeek; week <= end; week = addWeeks(week, 1)) {
        const { block, position } = maintenancePosition(start, week, restarts)
        const season = seasonOf(week)
        if (!known.has(block)) {
            const ceiling = maintenanceCeilingKm(environmentOf(season), tmCap)
            const type = block === afterRaceBlock ? 'distance' : nextBlockType(known.get(block - 1) ?? null, state.refLong, ceiling)
            known.set(block, type)
        }
        const type = known.get(block)!
        weeks.push({ week_start: week, index: block * MAINTENANCE_BLOCK_WEEKS + position, season, phase: blockPhase(type), cutback: position === 3 })
        choices.push({ quality: maintenanceChoice(type, position, restarts.includes(week)), long: { kind: 'long' } })
    }
    return { weeks, choices }
}
