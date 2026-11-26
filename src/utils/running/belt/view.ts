import type { RunningWorkoutRow } from '@/utils/running/plan/types'
import { expandSteps, prefillKey } from './steps'
import type { BeltEntryRow, BeltStatus } from './types'

/** Treadmill belt speeds §4: the Belt speeds form as the Running tab shows it. Pure; plain JSON (it crosses into a client component). */
export type BeltRowView = { label: string; amount: string; speed: string }
export type BeltView = { rows: BeltRowView[]; status: 'none' | BeltStatus; statusText: string | null; note: string | null }

export const TIME_TRIAL_NOTE = "Fitness was already set from Garmin's numbers. Adjust it under Fitness if needed."

export function beltStatusText(status: 'none' | BeltStatus, message: string | null): string | null {
    if (status === 'saved') return 'Saved. It is applied when the run syncs.'
    if (status === 'applied') return 'Applied to the run.'
    if (status === 'error') return `Couldn't match: ${message ?? 'unknown reason'}.`
    return null
}

/** Prefill rule 2: per segment and kind, the speed from the most recently saved entry that has one. */
export function lastSpeeds(entries: readonly BeltEntryRow[]): Map<string, number> {
    const out = new Map<string, number>()
    for (const entry of [...entries].sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0))) {
        for (const step of entry.steps) {
            const key = prefillKey(step.segment, step.kind)
            if (!out.has(key)) out.set(key, step.speed_kmh)
        }
    }
    return out
}

function statusOf(entry: BeltEntryRow | undefined): 'none' | BeltStatus {
    if (!entry) return 'none'
    if (entry.applied_at !== null) return 'applied'
    if (entry.apply_error !== null) return 'error'
    return 'saved'
}

/**
 * The form for one workout, or null when it has none: only a treadmill run
 * that is completed, or planned for today or earlier, and never a missed one.
 * Speeds come from the saved entry, else the prescription, else the last
 * saved speed for that kind of step, else nothing.
 */
export function beltView(
    w: Pick<RunningWorkoutRow, 'environment' | 'status' | 'kind' | 'structure'>,
    plannedDate: string | null,
    today: string,
    entry: BeltEntryRow | undefined,
    last: ReadonlyMap<string, number>,
): BeltView | null {
    if (w.environment !== 'treadmill' || w.status === 'missed') return null
    if (w.status === 'planned' && (plannedDate === null || plannedDate > today)) return null
    const templates = expandSteps(w.structure)
    const saved = entry && entry.steps.length === templates.length ? entry.steps : null
    const rows = templates.map((t, i) => {
        const speed = saved?.[i]?.speed_kmh ?? t.prescribed_kmh ?? last.get(prefillKey(t.segment, t.kind)) ?? null
        return { label: t.label, amount: t.amount, speed: speed === null ? '' : speed.toFixed(1) }
    })
    const status = statusOf(entry)
    return {
        rows,
        status,
        statusText: beltStatusText(status, entry?.apply_error ?? null),
        note: w.kind === 'time_trial' && w.status === 'completed' ? TIME_TRIAL_NOTE : null,
    }
}
