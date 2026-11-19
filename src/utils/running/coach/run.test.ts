import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { syncLaps } from '@/utils/garmin/laps'
import { LAP_SYNC_SLICE_MS, runRunningCoach } from './run'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('runRunningCoach (Wave 1)', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `running-coach-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    let plannerRunId = ''
    const start = new Date('2026-11-19T07:30:00.000Z')
    const now = () => start

    const lapsReturning = (result: Awaited<ReturnType<typeof syncLaps>>) =>
        vi.fn<typeof syncLaps>().mockResolvedValue(result)

    async function reviewRow(id: string) {
        const { data, error } = await admin.from('running_reviews')
            .select('user_id, planner_run_id, run_date, status, warnings, error, started_at, finished_at')
            .eq('id', id).single()
        expect(error).toBeNull()
        return data!
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const run = await admin.from('planner_runs')
            .insert({ user_id: userId, run_date: '2026-11-19', trigger: 'manual', status: 'running' })
            .select('id').single()
        expect(run.error).toBeNull()
        plannerRunId = run.data!.id as string
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('syncs laps within a 20-second slice and records a no_plan row', async () => {
        const client = new GarminClient()
        const laps = lapsReturning({ synced: 2, warnings: ['laps 7: 500'], error: null })

        const result = await runRunningCoach(user, userId, { client, plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })

        expect(laps).toHaveBeenCalledWith(user, userId, client, { deadline: start.getTime() + LAP_SYNC_SLICE_MS, now })
        expect(result).toMatchObject({ status: 'no_plan', summary: null, warnings: ['laps 7: 500'] })
        expect(result.reviewId).not.toBeNull()
        expect(await reviewRow(result.reviewId!)).toEqual({
            user_id: userId,
            planner_run_id: plannerRunId,
            run_date: '2026-11-19',
            status: 'no_plan',
            warnings: ['laps 7: 500'],
            error: null,
            started_at: '2026-11-19T07:30:00+00:00',
            finished_at: '2026-11-19T07:30:00+00:00',
        })
    })

    it('skips the lap sync without a client and says why', async () => {
        const laps = lapsReturning({ synced: 0, warnings: [], error: null })
        const result = await runRunningCoach(user, userId, { client: null, plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })
        expect(laps).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: skipped, the Garmin sync did not complete'] })
    })

    it('turns a lap sync error into a warning, not a failure', async () => {
        const laps = lapsReturning({ synced: 1, warnings: [], error: 'garmin_activity_laps upsert: XX000' })
        const result = await runRunningCoach(user, userId, { client: new GarminClient(), plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })
        expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: garmin_activity_laps upsert: XX000'] })
    })

    it('never throws: an exception is recorded as failed_retryable', async () => {
        const laps = vi.fn<typeof syncLaps>().mockRejectedValue(new TypeError('boom'))
        const result = await runRunningCoach(user, userId, { client: new GarminClient(), plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })
        expect(result.status).toBe('failed_retryable')
        const row = await reviewRow(result.reviewId!)
        expect(row).toMatchObject({ status: 'failed_retryable', error: 'unexpected: TypeError' })
    })

    it('still returns a result when its own row cannot be written', async () => {
        const laps = lapsReturning({ synced: 0, warnings: [], error: null })
        // A planner run id that does not exist: the insert fails on the foreign key.
        const result = await runRunningCoach(user, userId, {
            client: new GarminClient(), plannerRunId: crypto.randomUUID(), today: '2026-11-19', now,
        }, { syncLaps: laps })
        expect(result).toEqual({ status: 'no_plan', reviewId: null, summary: null, warnings: [] })
    })

    it('never throws when the clock itself throws', async () => {
        const laps = lapsReturning({ synced: 0, warnings: [], error: null })
        const throwingNow = () => { throw new RangeError('clock') }
        const result = await runRunningCoach(user, userId, {
            client: new GarminClient(), plannerRunId, today: '2026-11-19', now: throwingNow,
        }, { syncLaps: laps })
        expect(result.status).toBe('no_plan')
        expect(result.reviewId).not.toBeNull()
    })
})
