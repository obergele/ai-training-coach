import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'

const stackIsUp = await checkStackIsUp()
/** Long enough that a second now() is a different microsecond. */
const tick = () => new Promise(resolve => setTimeout(resolve, 20))

/**
 * Spec §10.6 and Wave 4 W2: the updated_at trigger ignores both reconciles'
 * bookkeeping. If it did not, every stamp would mark its row changed and the
 * next reconcile would recreate every workout and re-patch every event.
 */
describe.skipIf(!stackIsUp)("planned_sessions.updated_at ignores the reconciles' bookkeeping", () => {
    const admin = makeAdminClient()
    const email = `planned-touch-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let rowId = ''

    async function updatedAt(): Promise<string> {
        const { data, error } = await user.from('planned_sessions').select('updated_at').eq('id', rowId).single()
        expect(error).toBeNull()
        return data!.updated_at as string
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const runId = await addActivityType(admin, userId, 'Run', 'RUN')
        const { data, error } = await user.from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, planned_date: '2026-11-24', planned_time: '07:00', source: 'agent', title: 'Easy 6 km' })
            .select('id').single()
        expect(error).toBeNull()
        rowId = data!.id as string
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('leaves updated_at alone when only the watch or the calendar records its own work', async () => {
        const before = await updatedAt()
        await tick()
        const watch = await user.from('planned_sessions')
            .update({ garmin_workout_id: 9001, garmin_schedule_id: 9002, garmin_synced_at: before })
            .eq('id', rowId).eq('user_id', userId)
        expect(watch.error).toBeNull()
        await tick()
        const calendar = await user.from('planned_sessions')
            .update({ google_event_id: 'evt-1', google_synced_at: before })
            .eq('id', rowId).eq('user_id', userId)
        expect(calendar.error).toBeNull()
        expect(await updatedAt()).toBe(before)
    })

    it('bumps updated_at when the session itself changes', async () => {
        const before = await updatedAt()
        await tick()
        const { error } = await user.from('planned_sessions').update({ title: 'Easy 7 km' }).eq('id', rowId).eq('user_id', userId)
        expect(error).toBeNull()
        expect(Date.parse(await updatedAt())).toBeGreaterThan(Date.parse(before))
    })

    it('gives planner_runs a watch_synced flag', async () => {
        const { error } = await user.from('planner_runs').insert({
            user_id: userId, run_date: '2026-11-22', trigger: 'manual', status: 'done', watch_synced: false, started_at: new Date().toISOString(),
        })
        expect(error).toBeNull()
    })
})
