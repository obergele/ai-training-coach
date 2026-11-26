import type { StepKind } from '@/utils/running/plan/types'
import { BELT_ERRORS, type BeltStep } from './types'

export type MatchLap = { lap_index: number; intensity_type: string | null; wkt_step_index: number | null }
export type MatchResult = { ok: true; speeds: Map<number, number | null> } | { ok: false; error: string }

/** The lap types Garmin gives each step kind: the watch sends work and steady as interval steps (workout-payload.ts). */
const LAP_TYPES: Record<StepKind, readonly string[]> = {
    warmup: ['WARMUP'], cooldown: ['COOLDOWN'], recover: ['RECOVERY'], work: ['ACTIVE', 'INTERVAL'], steady: ['ACTIVE', 'INTERVAL'],
}

/**
 * Spec §6.2, pure. Laps are grouped by consecutive `wkt_step_index` (the 1 km
 * auto-lap's splits fold back into their step; reps share an index but the
 * recovery laps between them keep them apart), and each group must agree in
 * lap type with the saved step in the same position. Fewer groups than steps
 * is a workout ended early. A lap with no step index (the stop lap) gets no
 * speed.
 */
export function matchSteps(steps: readonly Pick<BeltStep, 'kind' | 'speed_kmh'>[], laps: readonly MatchLap[]): MatchResult {
    const sorted = [...laps].sort((a, b) => a.lap_index - b.lap_index)
    const tagged = sorted.filter(l => l.wkt_step_index !== null)
    if (tagged.length === 0) return { ok: false, error: BELT_ERRORS.noSteps }

    const groups: MatchLap[][] = []
    for (const lap of tagged) {
        const last = groups[groups.length - 1]
        if (last && last[0].wkt_step_index === lap.wkt_step_index) last.push(lap)
        else groups.push([lap])
    }
    if (groups.length > steps.length) return { ok: false, error: BELT_ERRORS.moreSteps }

    const speeds = new Map<number, number | null>(sorted.map(l => [l.lap_index, null]))
    for (let i = 0; i < groups.length; i++) {
        const allowed = LAP_TYPES[steps[i].kind]
        if (!groups[i].every(l => allowed.includes(l.intensity_type ?? ''))) return { ok: false, error: BELT_ERRORS.stepMismatch(i + 1) }
        for (const lap of groups[i]) speeds.set(lap.lap_index, steps[i].speed_kmh)
    }
    return { ok: true, speeds }
}
