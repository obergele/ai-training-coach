import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'

const sendToSubscriptions = vi.fn()
vi.mock('@/utils/push/send', () => ({ sendToSubscriptions: (...args: unknown[]) => sendToSubscriptions(...args) }))

import { PLANNER_PUSH_TAG, sendPlannerPush } from './push'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('sendPlannerPush', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `planner-push-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    beforeEach(async () => {
        sendToSubscriptions.mockReset()
        await user.from('push_subscriptions').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    const message = { title: 'Easy day', body: 'Mobility only.' }

    it('sends nothing without a subscription', async () => {
        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 0 })
        expect(sendToSubscriptions).not.toHaveBeenCalled()
    })

    it('pushes to the user’s own devices with the planner tag and deep link, and prunes dead ones', async () => {
        const { data } = await user.from('push_subscriptions').insert([
            { user_id: userId, endpoint: `https://push.example.test/${stamp}-a`, p256dh: 'k', auth: 'a' },
            { user_id: userId, endpoint: `https://push.example.test/${stamp}-b`, p256dh: 'k', auth: 'a' },
        ]).select('id, endpoint')
        const [live, dead] = data!
        sendToSubscriptions.mockResolvedValue([
            { subscriptionId: live.id, delivered: true, gone: false },
            { subscriptionId: dead.id, delivered: false, gone: true },
        ])

        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 1 })
        expect(sendToSubscriptions.mock.calls[0][1]).toEqual({ title: 'Easy day', body: 'Mobility only.', url: '/plan', tag: PLANNER_PUSH_TAG })
        const { data: left } = await user.from('push_subscriptions').select('id').eq('user_id', userId)
        expect(left!.map(r => r.id)).toEqual([live.id])
    })

    it('never throws: a VAPID misconfiguration becomes an error string', async () => {
        await user.from('push_subscriptions').insert({ user_id: userId, endpoint: `https://push.example.test/${stamp}-c`, p256dh: 'k', auth: 'a' })
        sendToSubscriptions.mockRejectedValue(new Error('VAPID configuration is incomplete, missing: VAPID_SUBJECT'))
        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 0, error: 'VAPID configuration is incomplete, missing: VAPID_SUBJECT' })
    })

    it('hides any other thrown message, which could echo the VAPID subject', async () => {
        await user.from('push_subscriptions').insert({ user_id: userId, endpoint: `https://push.example.test/${stamp}-d`, p256dh: 'k', auth: 'a' })
        sendToSubscriptions.mockRejectedValue(new Error('Vapid subject is not a valid URL: mailto:someone@example.test'))
        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 0, error: 'push failed' })
    })
})
