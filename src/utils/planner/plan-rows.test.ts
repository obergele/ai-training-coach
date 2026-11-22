import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { persistPlanRows } from '@/app/plan/persist-plan'
import { retirePlanFrom, retirePlanRows, sweepRetiredRows } from './plan-rows'
import { refreshWatchQuietly } from '@/utils/garmin/watch-refresh'

// persistPlanRows brings the watch along after its retire (U6); here it is only observed.
vi.mock('@/utils/garmin/watch-refresh', () => ({ refreshWatchQuietly: vi.fn(async () => {}) }))

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('plan rows: cancel instead of delete', () => {
    const admin = makeAdminClient()
    const email = `plan-rows-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''

    async function addRow(fields: Record<string, unknown>): Promise<string> {
        const { data, error } = await user
            .from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, planned_time: '07:00', duration_minutes: 45, ...fields })
            .select('id')
            .single()
        expect(error).toBeNull()
        return data!.id
    }

    async function rows() {
        const { data } = await user.from('planned_sessions').select('id, planned_date, source, status').eq('user_id', userId).order('planned_date')
        return data ?? []
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
    })

    beforeEach(async () => {
        vi.mocked(refreshWatchQuietly).mockClear()
        await user.from('planned_sessions').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('marks a row with a calendar event cancelled and deletes one without', async () => {
        const withEvent = await addRow({ planned_date: '2026-10-07', google_event_id: 'evt-1' })
        const without = await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanRows(user, userId, [withEvent, without])).toEqual({})

        expect(await rows()).toEqual([{ id: withEvent, planned_date: '2026-10-07', source: 'manual', status: 'cancelled' }])
    })

    it('is a no-op for an empty list', async () => {
        expect(await retirePlanRows(user, userId, [])).toEqual({})
    })

    it('persistPlanRows keeps the past and commitments, retires the rest, inserts manual rows', async () => {
        const past = await addRow({ planned_date: '2026-10-05', source: 'agent' })
        const commitment = await addRow({ planned_date: '2026-10-06', planned_time: '18:00', source: 'commitment' })
        const synced = await addRow({ planned_date: '2026-10-07', source: 'agent', google_event_id: 'evt-2' })
        await addRow({ planned_date: '2026-10-08', source: 'manual' })

        const result = await persistPlanRows(user, userId, [
            { activityTypeId: runId, date: '2026-10-09', time: '08:00', durationMinutes: 50 },
        ], '2026-10-06')

        expect(result).toEqual({ success: true })
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(refreshWatchQuietly).toHaveBeenCalledWith(user, userId, '2026-10-06')
        const after = await rows()
        expect(after.map(r => [r.planned_date, r.source, r.status])).toEqual([
            ['2026-10-05', 'agent', 'planned'],
            ['2026-10-06', 'commitment', 'planned'],
            ['2026-10-07', 'agent', 'cancelled'],
            ['2026-10-09', 'manual', 'planned'],
        ])
        expect(after.find(r => r.id === past)).toBeDefined()
        expect(after.find(r => r.id === commitment)?.status).toBe('planned')
        expect(after.find(r => r.id === synced)?.status).toBe('cancelled')
    })

    it('retirePlanFrom (what Clear does) retires only the replaceable plan from today on', async () => {
        await addRow({ planned_date: '2026-10-05', source: 'agent' })
        await addRow({ planned_date: '2026-10-06', planned_time: '18:00', source: 'commitment' })
        await addRow({ planned_date: '2026-10-07', source: 'agent', google_event_id: 'evt-3' })
        await addRow({ planned_date: '2026-10-08', source: 'manual' })
        await addRow({ planned_date: '2026-10-09', source: 'agent', status: 'cancelled', google_event_id: 'evt-4' })

        expect(await retirePlanFrom(user, userId, '2026-10-06')).toEqual({})

        expect((await rows()).map(r => [r.planned_date, r.source, r.status])).toEqual([
            ['2026-10-05', 'agent', 'planned'],
            ['2026-10-06', 'commitment', 'planned'],
            ['2026-10-07', 'agent', 'cancelled'],
            ['2026-10-09', 'agent', 'cancelled'],
        ])
    })

    it('persistPlanRows refuses an activity type the user does not own', async () => {
        const result = await persistPlanRows(user, userId, [
            { activityTypeId: '00000000-0000-4000-8000-00000000dead', date: '2026-10-09', time: '08:00' },
        ], '2026-10-06')
        expect(result).toEqual({ error: 'Invalid activity selection.' })
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
    })

    it('only cancels a row that holds a watch workout, even with no calendar event (W3)', async () => {
        const withWorkout = await addRow({ planned_date: '2026-10-07', garmin_workout_id: 501 })
        const plain = await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanRows(user, userId, [withWorkout, plain])).toEqual({})

        expect(await rows()).toEqual([{ id: withWorkout, planned_date: '2026-10-07', source: 'manual', status: 'cancelled' }])
    })

    it('keeps a row that gained a workout after the caller read it: cancelled, not deleted (Wave 5, final review)', async () => {
        const id = await addRow({ planned_date: '2026-10-07' })
        // The caller's read, before its Claude call: no event, no workout.
        const { data: read } = await user.from('planned_sessions').select('id, google_event_id, garmin_workout_id').eq('id', id).single()
        expect(read).toEqual({ id, google_event_id: null, garmin_workout_id: null })
        // The watch switch's reconcile stamps the row meanwhile.
        const stamped = await admin.from('planned_sessions').update({ garmin_workout_id: 601 }).eq('id', id)
        expect(stamped.error).toBeNull()

        expect(await retirePlanRows(user, userId, [read!.id as string])).toEqual({})

        const { data } = await user.from('planned_sessions').select('id, status, garmin_workout_id').eq('user_id', userId)
        expect(data).toEqual([{ id, status: 'cancelled', garmin_workout_id: 601 }])
    })

    it('deletes a row that holds neither a calendar event nor a workout when it is retired', async () => {
        const id = await addRow({ planned_date: '2026-10-07' })

        expect(await retirePlanRows(user, userId, [id])).toEqual({})

        expect(await rows()).toEqual([])
    })

    it('retirePlanFrom sees the watch workout too (W3)', async () => {
        const withWorkout = await addRow({ planned_date: '2026-10-07', garmin_workout_id: 502 })
        await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanFrom(user, userId, '2026-10-06')).toEqual({})

        expect(await rows()).toEqual([{ id: withWorkout, planned_date: '2026-10-07', source: 'manual', status: 'cancelled' }])
    })

    it('sweeps a cancelled row an earlier failure left without a copy when it next retires (U4)', async () => {
        // An earlier retire whose cancel landed and whose delete failed: cancelled, no event, no workout.
        await addRow({ planned_date: '2026-10-07', status: 'cancelled' })
        const retiring = await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanRows(user, userId, [retiring])).toEqual({})

        expect(await rows()).toEqual([])
    })

    it('sweepRetiredRows deletes only the cancelled rows that hold neither a calendar event nor a workout (U4)', async () => {
        await addRow({ planned_date: '2026-10-07', status: 'cancelled' })
        const withEvent = await addRow({ planned_date: '2026-10-08', status: 'cancelled', google_event_id: 'evt-5' })
        const withWorkout = await addRow({ planned_date: '2026-10-09', status: 'cancelled', garmin_workout_id: 503 })
        const planned = await addRow({ planned_date: '2026-10-10' })

        expect(await sweepRetiredRows(user, userId)).toEqual({})

        expect((await rows()).map(r => r.id)).toEqual([withEvent, withWorkout, planned])
    })
})
