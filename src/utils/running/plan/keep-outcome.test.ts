import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { Fitness } from './types'

const stackIsUp = await checkStackIsUp()

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const WEEK = '2026-11-16'

/**
 * Wave 2b B10: regeneratePlan upserts status 'planned' onto every slot it
 * generates. A row the morning stage completed (or marked missed) in between
 * must come through untouched; every other update still applies.
 */
describe.skipIf(!stackIsUp)('running_workouts keeps a completed or missed outcome', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `keep-outcome-${stamp}@example.test`
    const activityId = stamp
    let userId = ''
    let planId = ''
    let user: SupabaseClient

    const row = (slot: number, status: string, extra: Record<string, unknown> = {}) => ({
        user_id: userId, plan_id: planId, week_start: WEEK, slot, phase: 'base', environment: 'outdoor', kind: 'easy',
        intensity: 'easy', distance_km: 6, est_minutes: 36, structure: { segments: [] }, title: 'Easy 6 km', notes: '',
        status, source: 'generator', ...extra,
    })

    async function read(slot: number) {
        const { data, error } = await admin.from('running_workouts')
            .select('status, garmin_activity_id, actual, distance_km')
            .eq('user_id', userId).eq('week_start', WEEK).eq('slot', slot).single()
        expect(error).toBeNull()
        return { ...data!, distance_km: Number(data!.distance_km) }
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const plan = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: WEEK, fitness: FITNESS })
            .select('id').single()
        expect(plan.error).toBeNull()
        planId = plan.data!.id as string
        const activity = await admin.from('garmin_activities')
            .insert({ user_id: userId, garmin_activity_id: activityId, started_at: '2026-11-17T06:00:00Z', sport: 'running', distance_km: 6.1 })
        expect(activity.error).toBeNull()
        const workouts = await admin.from('running_workouts').insert([
            row(1, 'completed', { garmin_activity_id: activityId, actual: { distance_km: 6.1, moving_seconds: 2200, pace_s_per_km: 361, avg_hr: 140, flags: [] } }),
            row(2, 'missed'),
            row(3, 'planned'),
        ])
        expect(workouts.error).toBeNull()
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('skips an upsert that would set a completed or missed workout back to planned, and applies it to a planned one', async () => {
        const { error } = await user.from('running_workouts').upsert(
            [row(1, 'planned', { distance_km: 9, garmin_activity_id: null, actual: null }), row(2, 'planned', { distance_km: 9 }), row(3, 'planned', { distance_km: 9 })],
            { onConflict: 'user_id,week_start,slot' },
        )
        expect(error).toBeNull()
        expect(await read(1)).toMatchObject({ status: 'completed', garmin_activity_id: activityId, distance_km: 6 })
        expect(await read(2)).toMatchObject({ status: 'missed', distance_km: 6 })
        expect(await read(3)).toMatchObject({ status: 'planned', distance_km: 9 })
    })

    it('still lets a completed workout change while it stays completed (Wave 3 writes its signal flags)', async () => {
        const { error } = await user.from('running_workouts')
            .update({ actual: { distance_km: 6.1, moving_seconds: 2200, pace_s_per_km: 361, avg_hr: 140, flags: ['hr_above_cap'] } })
            .eq('user_id', userId).eq('week_start', WEEK).eq('slot', 1)
        expect(error).toBeNull()
        expect((await read(1)).actual).toMatchObject({ flags: ['hr_above_cap'] })
    })

    it('still lets a planned workout be completed', async () => {
        const { error } = await user.from('running_workouts')
            .update({ status: 'completed' }).eq('user_id', userId).eq('week_start', WEEK).eq('slot', 3)
        expect(error).toBeNull()
        expect((await read(3)).status).toBe('completed')
    })
})
