import { maintenanceChoice, type WeekChoice } from './catalogue'
import { EASY_MIN_KM, MAINTENANCE_BLOCK_WEEKS, PEAK_LONG_KM } from './constants'
import type { GenerateInput } from './generate'
import {
    afterRaceLong, blockEnd, blockPhase, blockTypeOf, maintenanceCeilingKm, maintenanceEasy, maintenanceLong,
    nextBlockType, type BlockType,
} from './maintenance'
import { maintenancePosition, rhythmRestarts } from './phases'
import { addWeeks, environmentOf, seasonOf } from './season'
import type { Environment, HoldAdjustment, PlanAdjustments, PlanWeek } from './types'
import {
    fillEasy, floorHalf, longRunCap, rampFactor, sizeCutbackWeek, sizeProgressingWeek, sizeTaperWeek, type WeekSizing,
} from './volume'

/**
 * How the generator sizes a week and lays out a maintenance plan's weeks (running plan spec §6.7, §6.9).
 * Split out of generate.ts by the Wave 6 plan (U8); the code is unchanged.
 */

/** The hold a review set (§7.6 hold_progression, Wave 3 R2) when it covers this week; an ended hold is ignored. */
export function activeHold(adjustments: PlanAdjustments | undefined, week: string): HoldAdjustment | null {
    const hold = adjustments?.hold
    return hold && week >= hold.from_week && week <= hold.until_week ? hold : null
}

export type GenerationState = {
    first: boolean
    refLong: number
    refEasy: number | null
    lastFullKm: number
    prevKm: number
    prevLong: number
    peak: { km: number; long: number } | null
}

/** Slot 2 and slot 3 of a week that is neither recovery nor race week. */
export function sizeWeek(a: {
    week: PlanWeek
    qualityKm: number
    environment: Environment
    state: GenerationState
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
export function maintenanceLayout(input: GenerateInput, fromWeek: string, state: GenerationState, tmCap: number): { weeks: PlanWeek[]; choices: WeekChoice[] } {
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
