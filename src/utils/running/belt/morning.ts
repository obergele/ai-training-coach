import type { SupabaseClient } from '@supabase/supabase-js'
import { fromZonedTime } from 'date-fns-tz'
import { ACTIVITY_DAYS } from '@/utils/garmin/sync'
import { addDays } from '@/utils/running/plan/season'
import { applyBeltEntry, type BeltApplyOptions } from './apply'
import type { BeltStep } from './types'

/**
 * The morning job's belt step (treadmill belt speeds spec §6.5): every entry
 * not yet applied and saved inside the sync window, before the reconcile reads the laps. It never throws past
 * an entry: one entry's failure is a warning and the next is tried. The read
 * of the entries itself throws; the stage turns that into a warning too.
 */
export async function applyPendingBeltEntries(
    supabase: SupabaseClient,
    userId: string,
    opts: BeltApplyOptions & { deadline: number },
    apply: typeof applyBeltEntry = applyBeltEntry,
): Promise<{ applied: number; warnings: string[] }> {
    // updated_at is "last saved by the owner": an entry saved before the sync window cannot match a run inside it.
    const since = fromZonedTime(`${addDays(opts.today, -ACTIVITY_DAYS)}T00:00:00`, opts.timezone).toISOString()
    const { data, error } = await supabase
        .from('treadmill_belt_entries')
        .select('id, running_workout_id, steps, garmin_activity_id')
        .eq('user_id', userId)
        .is('applied_at', null)
        .gte('updated_at', since)
    if (error) throw new Error(`treadmill_belt_entries read: ${error.code}`)
    const warnings: string[] = []
    let applied = 0
    for (const row of data ?? []) {
        if (opts.now().getTime() >= opts.deadline) {
            warnings.push('belt: out of time')
            break
        }
        try {
            const result = await apply(supabase, userId, {
                id: row.id as string,
                running_workout_id: row.running_workout_id as string,
                steps: row.steps as BeltStep[],
                garmin_activity_id: row.garmin_activity_id === null ? null : Number(row.garmin_activity_id),
            }, opts)
            if (result.status === 'applied') applied += 1
        } catch (err) {
            const message = err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z_]+$/.test(err.message) ? err.message : 'unexpected'
            warnings.push(`belt: ${message}`)
        }
    }
    return { applied, warnings }
}
