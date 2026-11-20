import { describe, it, expect, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadWorkouts } from './persist'
import { saveFitness, saveGoal, startMaintenancePlan, type SaveContext } from './save'
import type { ManualResult } from './types'

// The first regeneration fails; every later call goes to the real implementation.
vi.mock('./persist', async importOriginal => {
    const actual = await importOriginal<typeof import('./persist')>()
    return { ...actual, regeneratePlan: vi.fn(actual.regeneratePlan) }
})

import { regeneratePlan } from './persist'

const stackIsUp = await checkStackIsUp()

const CTX: SaveContext = { today: '2026-11-18', timezone: 'Europe/Helsinki', now: () => new Date('2026-11-18T08:00:00Z') }
const LATER: SaveContext = { ...CTX, now: () => new Date('2026-11-18T09:00:00Z') }
const RESULT: ManualResult = { distance_m: 5000, seconds: 1340, date: '2026-11-08' }
const FAILURE = 'running_workouts upsert: 23514'

describe.skipIf(!stackIsUp)('a failed creation', () => {
    const admin = makeAdminClient()
    const users: string[] = []

    afterEach(() => {
        vi.restoreAllMocks()
    })

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    async function makeUser(prefix: string): Promise<{ user: SupabaseClient; userId: string }> {
        const email = `${prefix}-${Date.now()}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        users.push(created.data.user!.id)
        return { user: await signIn(email), userId: created.data.user!.id }
    }

    it('leaves no plan row behind and a retry creates the plan with its workouts and the backlog stamped', async () => {
        const { user, userId } = await makeUser('running-rollback')
        const seeded = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: Date.now(), started_at: '2026-11-14T08:00:00Z', sport: 'running', distance_km: 8, duration_minutes: 48,
        })
        expect(seeded.error).toBeNull()

        vi.mocked(regeneratePlan).mockRejectedValueOnce(new Error(FAILURE))
        const input = { distance: '10k' as const, goal_seconds: 2700, race_date: '2027-03-07', result: RESULT }
        await expect(saveGoal(user, userId, input, CTX)).rejects.toThrow(FAILURE)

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

    it('logs a failed cleanup by its code and still throws the original error (final review FIX 7)', async () => {
        const { user, userId } = await makeUser('running-rollback-cleanup')
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        // Signed out mid-save, the cleanup runs as anon, which holds no grant on running_plans.
        vi.mocked(regeneratePlan).mockImplementationOnce(async () => {
            await user.auth.signOut({ scope: 'local' })
            throw new Error(FAILURE)
        })
        await expect(saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2027-03-07', result: RESULT }, CTX)).rejects.toThrow(FAILURE)
        expect(logged).toHaveBeenCalledWith('running_plans cleanup failed:', '42501')
    })
})

describe.skipIf(!stackIsUp)('a failed regeneration of an existing plan (final review FIX 1)', () => {
    const admin = makeAdminClient()
    const users: string[] = []

    afterEach(() => {
        vi.restoreAllMocks()
    })

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    /** A user with a 10K plan, and its plan row as saved. */
    async function withPlan(): Promise<{ user: SupabaseClient; userId: string; before: Record<string, unknown> }> {
        const email = `running-restore-${Date.now()}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const user = await signIn(email)
        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2027-03-07', result: RESULT }, CTX)).toEqual({ ok: true })
        return { user, userId, before: await planRow(userId) }
    }

    /** The plan row, but for updated_at: that records the failed attempt. */
    async function planRow(userId: string): Promise<Record<string, unknown>> {
        const { data, error } = await admin.from('running_plans').select('*').eq('user_id', userId).single()
        expect(error).toBeNull()
        const row = { ...(data as Record<string, unknown>) }
        delete row.updated_at
        return row
    }

    it('restores the plan row a goal change had updated, and throws the original error', async () => {
        const { user, userId, before } = await withPlan()
        vi.mocked(regeneratePlan).mockRejectedValueOnce(new Error(FAILURE))
        await expect(saveGoal(user, userId, { distance: 'half', goal_seconds: 6000, race_date: '2027-05-09', result: null }, LATER)).rejects.toThrow(FAILURE)
        expect(await planRow(userId)).toEqual(before)
    })

    it('restores the race plan after a failed No race, so the next save still sees a race plan', async () => {
        const { user, userId, before } = await withPlan()
        vi.mocked(regeneratePlan).mockRejectedValueOnce(new Error(FAILURE))
        await expect(startMaintenancePlan(user, userId, { result: null }, LATER)).rejects.toThrow(FAILURE)
        expect(await planRow(userId)).toEqual(before)
    })

    it('restores the fitness, the result and HR a fitness save had updated, and throws the original error', async () => {
        const { user, userId, before } = await withPlan()
        vi.mocked(regeneratePlan).mockRejectedValueOnce(new Error(FAILURE))
        const newer: ManualResult = { distance_m: 10_000, seconds: 2760, date: '2026-11-15' }
        await expect(saveFitness(user, userId, { result: newer, max_hr: 190, rest_hr: 50, lthr: 172 }, LATER)).rejects.toThrow(FAILURE)
        expect(await planRow(userId)).toEqual(before)
    })

    it('logs a failed restore by its code and still throws the original error', async () => {
        const { user, userId } = await withPlan()
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        // Signed out mid-save, the restore runs as anon, which holds no grant on running_plans.
        vi.mocked(regeneratePlan).mockImplementationOnce(async () => {
            await user.auth.signOut({ scope: 'local' })
            throw new Error(FAILURE)
        })
        await expect(saveFitness(user, userId, { result: RESULT, max_hr: 190, rest_hr: null, lthr: null }, LATER)).rejects.toThrow(FAILURE)
        expect(logged).toHaveBeenCalledWith('running_plans restore failed:', '42501')
    })
})
