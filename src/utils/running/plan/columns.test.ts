import { describe, it, expect, afterAll } from 'vitest'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { Fitness } from './types'

const stackIsUp = await checkStackIsUp()

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

/** Wave 3 R2 and R3: the two columns exist, with their defaults, and the owner reads both. */
describe.skipIf(!stackIsUp)('Wave 3 columns', () => {
    const admin = makeAdminClient()
    const email = `running-columns-${Date.now()}@example.test`
    let userId = ''

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('gives a new plan empty adjustments, and running_workouts a reviewed_at the owner can read', async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        const plan = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-16', fitness: FITNESS }).select('adjustments').single()
        expect(plan.error).toBeNull()
        expect(plan.data!.adjustments).toEqual({})

        const user = await signIn(email)
        const read = await user.from('running_workouts').select('id, reviewed_at').eq('user_id', userId)
        expect(read.error).toBeNull()
        expect(read.data).toEqual([])
    })
})
