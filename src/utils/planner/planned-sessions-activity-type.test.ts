import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'

const stackIsUp = await checkStackIsUp()

/**
 * planned_sessions.activity_type_id is ON DELETE NO ACTION (running plan spec §10.6; Wave 5 V6): deleting an
 * activity type no longer drops its planned sessions behind the calendar's and the watch's backs.
 */
describe.skipIf(!stackIsUp)('planned_sessions.activity_type_id', () => {
    const admin = makeAdminClient()
    const users: string[] = []

    async function newUser(): Promise<{ userId: string; user: SupabaseClient }> {
        const email = `planned-fk-${Date.now()}-${users.length}@example.test`
        const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(error).toBeNull()
        users.push(data.user!.id)
        return { userId: data.user!.id, user: await signIn(email) }
    }

    async function plan(user: SupabaseClient, userId: string, typeId: string): Promise<string> {
        const { data, error } = await user.from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: typeId, planned_date: '2026-12-01', planned_time: '07:00', source: 'agent', title: 'Easy run' })
            .select('id').single()
        expect(error).toBeNull()
        return data!.id as string
    }

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('refuses to delete an activity type that still has planned sessions, and keeps them', async () => {
        const { userId, user } = await newUser()
        const typeId = await addActivityType(admin, userId, 'Run', 'RUN')
        const sessionId = await plan(user, userId, typeId)

        const { error } = await user.from('activity_types').delete().eq('id', typeId).eq('user_id', userId)
        expect(error?.code).toBe('23503')
        const { data } = await user.from('planned_sessions').select('id').eq('id', sessionId)
        expect(data).toHaveLength(1)
    })

    it('still deletes an activity type with no planned sessions', async () => {
        const { userId, user } = await newUser()
        const typeId = await addActivityType(admin, userId, 'Swim', 'SWIM')

        const { error } = await user.from('activity_types').delete().eq('id', typeId).eq('user_id', userId)
        expect(error).toBeNull()
    })

    it('still deletes a whole account, its activity types and planned sessions with it', async () => {
        const { userId, user } = await newUser()
        const typeId = await addActivityType(admin, userId, 'Run', 'RUN')
        await plan(user, userId, typeId)

        const { error } = await admin.auth.admin.deleteUser(userId)
        expect(error).toBeNull()
        users.splice(users.indexOf(userId), 1)
        expect((await admin.from('planned_sessions').select('id').eq('user_id', userId)).data).toEqual([])
        expect((await admin.from('activity_types').select('id').eq('user_id', userId)).data).toEqual([])
    })
})
