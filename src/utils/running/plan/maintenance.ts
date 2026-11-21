import {
    AFTER_RACE_LONG_FACTOR, MAINTENANCE_BLOCK_WEEKS, MAINTENANCE_EASY_MAX_KM, MAINTENANCE_EASY_STEP_KM,
    MAINTENANCE_EXTEND_BELOW_WEEKS, MAINTENANCE_LONG_MAX_OUTDOOR_KM,
} from './constants'
import { maintenancePosition } from './phases'
import { addWeeks, weekStartOf } from './season'
import type { Environment, Phase, WorkoutStatus } from './types'
import { floorHalf, KM_EPSILON, longRunCap } from './volume'

/**
 * The maintenance plan (running plan spec §6.9). Pure. Four-week blocks,
 * three progressing weeks then a cutback, alternating distance → pace →
 * distance until the long run reaches its ceiling.
 */

export type BlockType = 'distance' | 'pace'

export function blockPhase(block: BlockType): Phase {
    return block === 'distance' ? 'maintenance_distance' : 'maintenance_pace'
}

export function blockTypeOf(phase: Phase): BlockType | null {
    return phase === 'maintenance_distance' ? 'distance' : phase === 'maintenance_pace' ? 'pace' : null
}

/** 16 km outdoors, 90 minutes at the slow end of E on the treadmill. */
export function maintenanceCeilingKm(environment: Environment, treadmillCapKm: number): number {
    return environment === 'treadmill' ? treadmillCapKm : MAINTENANCE_LONG_MAX_OUTDOOR_KM
}

/** Blocks alternate, starting with distance; once the long run is at its ceiling, every block is a pace block. */
export function nextBlockType(previous: BlockType | null, referenceLong: number, ceilingKm: number): BlockType {
    const alternated: BlockType = previous === 'distance' ? 'pace' : 'distance'
    // Long runs are floored to half kilometres, so a raw treadmill ceiling (15.34) is never reached; compare against its floor.
    return alternated === 'distance' && referenceLong + KM_EPSILON >= floorHalf(ceilingKm) ? 'pace' : alternated
}

/** A distance block adds up to 1 km a week to the long run; a pace block holds it. Both stop at the ceiling. */
export function maintenanceLong(block: BlockType, referenceLong: number, environment: Environment, ceilingKm: number, treadmillCapKm: number): number {
    if (block === 'distance') return longRunCap({ reference: referenceLong, peak: ceilingKm, environment, treadmillCapKm })
    return floorHalf(Math.min(referenceLong, ceilingKm))
}

/** A distance block adds 0.5 km a week to the easy run, up to 10 km; a pace block holds it. */
export function maintenanceEasy(block: BlockType, referenceEasy: number): number {
    return block === 'distance' ? Math.min(referenceEasy + MAINTENANCE_EASY_STEP_KM, MAINTENANCE_EASY_MAX_KM) : referenceEasy
}

/** After a race, the first block's long run starts at 70% of the race plan's peak long run. */
export function afterRaceLong(peakLongKm: number): number {
    return floorHalf(AFTER_RACE_LONG_FACTOR * peakLongKm)
}

/** The last week of the block that holds `weekStart`. */
export function blockEnd(startWeek: string, weekStart: string, rhythmFrom: string | null = null): string {
    const { position } = maintenancePosition(startWeek, weekStart, rhythmFrom)
    return addWeeks(weekStart, MAINTENANCE_BLOCK_WEEKS - 1 - position)
}

/**
 * The week a maintenance plan extends from, or null. A block is added when
 * fewer than two weeks of planned workouts remain from this week on.
 */
export function extensionFrom(workouts: readonly { week_start: string; status: WorkoutStatus }[], today: string): string | null {
    const thisMonday = weekStartOf(today)
    const planned = new Set(workouts.filter(w => w.status === 'planned' && w.week_start >= thisMonday).map(w => w.week_start))
    if (planned.size >= MAINTENANCE_EXTEND_BELOW_WEEKS) return null
    const last = workouts.reduce<string | null>((max, w) => (max === null || w.week_start > max ? w.week_start : max), null)
    return last === null || last < thisMonday ? thisMonday : addWeeks(last, 1)
}
