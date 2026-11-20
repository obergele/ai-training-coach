import type { GarminHrValues } from '@/utils/garmin/mapping'
import type { HrInputs } from './types'

/**
 * Merges Garmin's max HR and LTHR into `running_plans.hr` (running plan spec
 * §4.4). Pure. A value the owner entered (`source: 'manual'`) is never
 * overwritten; a value Garmin did not return leaves the stored one alone.
 */
export function mergeGarminHr(stored: HrInputs, fetched: GarminHrValues): { hr: HrInputs; changed: boolean } {
    const hr: HrInputs = { ...stored }
    let changed = false
    for (const key of ['max', 'lthr'] as const) {
        const value = fetched[key]
        if (value === null || stored[key]?.source === 'manual' || stored[key]?.value === value) continue
        hr[key] = { value, source: 'garmin' }
        changed = true
    }
    return { hr, changed }
}

export type ManualHr = { max: number | null; rest: number | null; lthr: number | null }

/**
 * The owner's own HR values from the fitness inputs (§9.2, Wave 2b B9). Pure.
 * A value entered is stored as manual; a manual value left empty is removed,
 * so Garmin's value (or, for resting HR, the 7-day median) takes over again;
 * a Garmin value stays.
 */
export function applyManualHr(stored: HrInputs, entered: ManualHr): HrInputs {
    const hr: HrInputs = {}
    for (const key of ['max', 'rest', 'lthr'] as const) {
        const value = entered[key]
        const kept = stored[key]
        if (value !== null) hr[key] = { value, source: 'manual' }
        else if (kept && kept.source !== 'manual') hr[key] = kept
    }
    return hr
}
