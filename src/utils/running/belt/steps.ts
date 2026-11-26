import type { SegmentLabel, Step, StepKind, Structure } from '@/utils/running/plan/types'
import { formatKm } from '@/utils/running/tab/format'

/** One form row (spec §4): the step, how much of it, and the belt speed the plan prescribed, if any. */
export type StepTemplate = { label: string; segment: SegmentLabel; kind: StepKind; amount: string; prescribed_kmh: number | null }

const KIND_LABEL: Record<StepKind, string> = { warmup: 'Warm-up', cooldown: 'Cool-down', steady: 'Run', work: 'Work', recover: 'Recovery' }

function repeatLabel(segment: SegmentLabel, kind: StepKind, n: number): string {
    if (segment === 'Strides' && kind === 'work') return `Stride ${n}`
    if (segment === 'Strides' && kind === 'recover') return `Stride recovery ${n}`
    if (kind === 'work') return `Rep ${n}`
    return `${KIND_LABEL[kind]} ${n}`
}

function amountOf(step: Step): string {
    if (step.distance_m !== undefined) return formatKm(step.distance_m / 1000)
    if (step.seconds !== undefined) return step.seconds % 60 === 0 ? `${step.seconds / 60} min` : `${step.seconds} s`
    return ''
}

/**
 * The workout's steps in run order, every repeat written out, the last
 * recovery included: Garmin records one lap group per step, so this is the
 * order its laps come in (spike §8).
 */
export function expandSteps(structure: Structure): StepTemplate[] {
    const out: StepTemplate[] = []
    for (const segment of structure.segments) {
        const repeat = segment.repeat ?? 1
        for (let n = 1; n <= repeat; n++) {
            for (const step of segment.steps) {
                // Strides are numbered even when there is only one (roborev 430).
                const label = repeat > 1 || segment.label === 'Strides'
                    ? repeatLabel(segment.label, step.kind, n)
                    : segment.label === 'Warm-up' || segment.label === 'Cool-down' ? segment.label : KIND_LABEL[step.kind]
                out.push({ label, segment: segment.label, kind: step.kind, amount: amountOf(step), prescribed_kmh: step.speed_kmh ?? null })
            }
        }
    }
    return out
}

/** Prefill rule 2 (§4): the last speed saved for a step of the same segment and kind. */
export const prefillKey = (segment: SegmentLabel, kind: StepKind): string => `${segment}/${kind}`
