import type { SupabaseClient } from '@supabase/supabase-js'
import type { Structure } from '@/utils/running/plan/types'
import { applyBeltEntry, scheduledDate, type BeltApplyOptions } from './apply'
import { expandSteps } from './steps'
import type { BeltStatus, BeltStep } from './types'

export type BeltSaveInput = { workout_id: string; speeds: number[] }
export type BeltSaveOutcome = { ok: true; status: BeltStatus; message: string | null } | { error: string }

/**
 * Saving a belt entry (treadmill belt speeds §6.5, steps 3–6), under the
 * caller's session: the workout must be the user's, on the treadmill, not
 * missed, and due; the steps are rebuilt from its structure; the entry is
 * upserted and applied at once when its run is in. `garmin_activity_id` is
 * kept on the upsert so applying can clear a run the entry moved away from.
 */
export async function saveBeltEntry(supabase: SupabaseClient, userId: string, input: BeltSaveInput, opts: BeltApplyOptions): Promise<BeltSaveOutcome> {
    const read = await supabase
        .from('running_workouts')
        .select('id, environment, status, structure')
        .eq('user_id', userId)
        .eq('id', input.workout_id)
        .maybeSingle()
    if (read.error) throw new Error(`running_workouts read: ${read.error.code}`)
    if (!read.data) return { error: 'That run is no longer in your plan.' }
    if (read.data.environment !== 'treadmill') return { error: 'Belt speeds are for treadmill runs only.' }
    if (read.data.status === 'missed') return { error: 'This run was missed, so it has no belt speeds.' }
    if (read.data.status === 'planned') {
        const date = await scheduledDate(supabase, userId, input.workout_id)
        if (date === null || date > opts.today) return { error: 'You can enter belt speeds from the day of the run.' }
    }
    const templates = expandSteps(read.data.structure as Structure)
    if (templates.length !== input.speeds.length) return { error: 'This workout changed. Close the form and open it again.' }
    const steps: BeltStep[] = templates.map((t, i) => ({ label: t.label, segment: t.segment, kind: t.kind, speed_kmh: input.speeds[i] }))

    const stamp = opts.now().toISOString()
    const saved = await supabase
        .from('treadmill_belt_entries')
        .upsert(
            { user_id: userId, running_workout_id: input.workout_id, steps, applied_at: null, apply_error: null, updated_at: stamp },
            { onConflict: 'user_id,running_workout_id' },
        )
        .select('id, garmin_activity_id')
        .single()
    if (saved.error) throw new Error(`treadmill_belt_entries upsert: ${saved.error.code}`)

    const result = await applyBeltEntry(supabase, userId, {
        id: saved.data.id as string,
        running_workout_id: input.workout_id,
        steps,
        garmin_activity_id: saved.data.garmin_activity_id === null ? null : Number(saved.data.garmin_activity_id),
    }, opts)
    return result.status === 'error' ? { ok: true, status: 'error', message: result.error } : { ok: true, status: result.status, message: null }
}
