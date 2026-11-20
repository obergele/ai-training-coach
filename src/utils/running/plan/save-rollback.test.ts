import { describe, it, expect, afterAll, vi } from 'vitest'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadWorkouts } from './persist'
import { saveGoal, type SaveContext } from './save'
import type { ManualResult } from './types'

// The first regeneration fails; every later call goes to the real implementation.
vi.mock('./persist', async importOriginal => {
    const actual = await importOriginal<typeof import('./persist')>()
    return { ...actual, regeneratePlan: vi.fn(actual.regeneratePlan) }
})

import { regeneratePlan } from './persist'

const stackIsUp = await checkStackIsUp()

const CTX: SaveContext = { today: '2026-11-18', timezone: 'Europe/Helsinki', now: () => new Date('2026-11-18T08:00:00Z') }
const RESULT: ManualResult = { distance_m: 5000, seconds: 1340, date: '2026-11-08' }

describe.skipIf(!stackIsUp)('a failed creation', () => {
    const admin = makeAdminClient()
    const users: string[] = []

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('leaves no plan row behind and a retry creates the plan with its workouts and the backlog stamped', async () => {
        const email = `running-rollback-${Date.now()}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const user = await signIn(email)
        const seeded = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: Date.now(), started_at: '2026-11-14T08:00:00Z', sport: 'running', distance_km: 8, duration_minutes: 48,
        })
        expect(seeded.error).toBeNull()

        vi.mocked(regeneratePlan).mockRejectedValueOnce(new Error('running_workouts upsert: 23514'))
        const input = { distance: '10k' as const, goal_seconds: 2700, race_date: '2027-03-07', result: RESULT }
        await expect(saveGoal(user, userId, input, CTX)).rejects.toThrow('running_workouts upsert: 23514')

        const gone = await admin.from('running_plans').select('id').eq('user_id', userId)
        expect(gone.error).toBeNull()
        expect(gone.data).toEqual([])

        expect(await saveGoal(user, userId, input, CTX)).toEqual({ ok: true })
        const plan = await admin.from('running_plans').select('id, fitness').eq('user_id', userId).single()
        expect(plan.data?.fitness).toMatchObject({ source: 'manual', date: '2026-11-08' })
        expect((await loadWorkouts(user, userId, plan.data!.id as string)).length).toBeGreaterThan(0)
        const stamped = await admin.from('garmin_activities').select('reviewed_at').eq('user_id', userId).single()
        expect(stamped.data?.reviewed_at).not.toBeNull()
    })
})
