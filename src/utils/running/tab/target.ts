import type { Step, Structure } from '@/utils/running/plan/types'
import { garminZoneLabel } from '@/utils/running/plan/zones'
import { formatPace, formatPaceRange } from './format'

const speed = (kmh: number) => `${kmh.toFixed(1)} km/h`

/**
 * The one target a row shows (running plan spec §9.2): an HR band with its
 * guide pace or starting belt speed, a pace (range), an HR cap, or a belt
 * speed. Read from the Main segment: its work step when it has one (the reps,
 * a long finish's goal-pace part, the race), else its first step. An HR
 * target carries its Garmin zone when `lthr` is known. Pure.
 */
export function keyTarget(structure: Structure, lthr: number | null): string | null {
    const main = structure.segments.find(s => s.label === 'Main')
    const step: Step | undefined = main?.steps.find(s => s.kind === 'work') ?? main?.steps[0]
    if (!step) return null
    if (step.hr_range) {
        const aside = [
            garminZoneLabel(step.hr_range[0], step.hr_range[1], lthr),
            step.speed_kmh !== undefined ? `start ${speed(step.speed_kmh)}`
                : step.pace_s_per_km ? `~${formatPace(step.pace_s_per_km[0])}`
                : null,
        ].filter(Boolean).join(', ')
        return `${step.hr_range[0]}–${step.hr_range[1]} bpm${aside ? ` (${aside})` : ''}`
    }
    if (step.kind === 'work' && step.pace_s_per_km) return formatPaceRange(step.pace_s_per_km)
    if (step.kind === 'work' && step.speed_kmh !== undefined) return speed(step.speed_kmh)
    if (step.hr_max !== undefined) {
        const zone = garminZoneLabel(null, step.hr_max, lthr)
        return `≤ ${step.hr_max} bpm${zone ? ` (${zone})` : ''}`
    }
    if (step.pace_s_per_km) return formatPaceRange(step.pace_s_per_km)
    if (step.speed_kmh !== undefined) return speed(step.speed_kmh)
    return null
}
