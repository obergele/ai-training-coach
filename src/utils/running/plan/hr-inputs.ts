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
