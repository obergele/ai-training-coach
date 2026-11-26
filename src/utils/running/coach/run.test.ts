import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi, type MockInstance } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { fetchHrInputs } from '@/utils/garmin/hr'
import type { syncLaps } from '@/utils/garmin/laps'
import type { applyPendingBeltEntries } from '@/utils/running/belt/morning'
import { clientFromStored } from '@/utils/garmin/token-persist'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import type { applyReconcile, ApplyReconcileResult } from './apply-reconcile'
import { HR_FETCH_SLICE_MS, LAP_SYNC_SLICE_MS, runRunningCoach, type RunningCoachDeps } from './run'
import type { runReview, ReviewOutcome } from './review'

const stackIsUp = await checkStackIsUp()

const FITNESS = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null,
}

describe.skipIf(!stackIsUp)('runRunningCoach', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    const start = new Date('2026-11-19T07:30:00.000Z')
    const now = () => start
    let save: MockInstance<SupabaseTokenStore['save']>

    const NOTHING: ReviewOutcome = {
        status: 'nothing_to_review', summary: null, applied: [], signals: null, brief: null, output: null, violations: null,
        model: null, input_tokens: null, output_tokens: null, error: null, warnings: [],
    }
    const reviewing = (over: Partial<ReviewOutcome> = {}) => vi.fn<typeof runReview>().mockResolvedValue({ ...NOTHING, ...over })
    const reconciled = (over: Partial<ApplyReconcileResult> = {}) =>
        vi.fn<typeof applyReconcile>().mockImplementation(async (_s, _u, opts) => ({ applied: [], activities: [], runs: [], plan: opts.plan, ...over }))

    /** Deps that do nothing: no laps, no HR, nothing to review. Override one at a time. */
    function deps(over: Partial<RunningCoachDeps> = {}): RunningCoachDeps {
        return {
            syncLaps: vi.fn<typeof syncLaps>().mockResolvedValue({ synced: 0, warnings: [], error: null }),
            fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: null, lthr: null }, warnings: [] }),
            applyBelt: vi.fn<typeof applyPendingBeltEntries>().mockResolvedValue({ applied: 0, warnings: [] }),
            applyReconcile: reconciled(),
            review: reviewing(),
            ...over,
        }
    }

    async function makeUser(withPlan: boolean): Promise<{ user: SupabaseClient; userId: string; plannerRunId: string }> {
        const email = `running-coach-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const run = await admin.from('planner_runs')
            .insert({ user_id: userId, run_date: '2026-11-19', trigger: 'manual', status: 'running' })
            .select('id').single()
        expect(run.error).toBeNull()
        if (withPlan) {
            const plan = await admin.from('running_plans').insert({
                user_id: userId, kind: 'maintenance', start_week: '2026-11-16', fitness: FITNESS,
                hr: { max: { value: 186, source: 'manual' } },
            })
            expect(plan.error).toBeNull()
        }
        return { user: await signIn(email), userId, plannerRunId: run.data!.id as string }
    }

    async function reviewRow(id: string) {
        const { data, error } = await admin.from('running_reviews')
            .select('user_id, planner_run_id, run_date, status, activities, applied, warnings, error, started_at, finished_at')
            .eq('id', id).single()
        expect(error).toBeNull()
        return data!
    }

    const args = (plannerRunId: string, client: GarminClient | null) =>
        ({ client, plannerRunId, today: '2026-11-19', timezone: 'Europe/Helsinki', now, deadline: start.getTime() + 260_000 })

    let noPlan: Awaited<ReturnType<typeof makeUser>>
    let withPlan: Awaited<ReturnType<typeof makeUser>>

    beforeAll(async () => {
        noPlan = await makeUser(false)
        withPlan = await makeUser(true)
    })

    beforeEach(() => {
        save = vi.spyOn(SupabaseTokenStore.prototype, 'save').mockResolvedValue()
    })

    afterEach(() => {
        save.mockRestore()
    })

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    describe('without a plan', () => {
        it('applies no belt speeds without a plan', async () => {
            const d = deps()
            await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, new GarminClient()), d)
            expect(d.applyBelt).not.toHaveBeenCalled()
        })

        it('syncs laps within a 20-second slice, leaving the token save to itself, and records no_plan', async () => {
            const client = new GarminClient()
            const d = deps({ syncLaps: vi.fn<typeof syncLaps>().mockResolvedValue({ synced: 2, warnings: ['laps 7: 500'], error: null }) })

            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, client), d)

            expect(d.syncLaps).toHaveBeenCalledWith(noPlan.user, noPlan.userId, client, {
                deadline: start.getTime() + LAP_SYNC_SLICE_MS, now: expect.any(Function), persistTokens: false,
            })
            // No plan is today's production path: the stage's own save must still run.
            expect(save).toHaveBeenCalledTimes(1)
            expect(save).toHaveBeenCalledWith(client.dumps())
            expect(d.fetchHrInputs).not.toHaveBeenCalled()
            expect(d.applyReconcile).not.toHaveBeenCalled()
            expect(result).toMatchObject({ status: 'no_plan', summary: null, warnings: ['laps 7: 500'] })
            expect(await reviewRow(result.reviewId!)).toEqual({
                user_id: noPlan.userId,
                planner_run_id: noPlan.plannerRunId,
                run_date: '2026-11-19',
                status: 'no_plan',
                activities: [],
                applied: [],
                warnings: ['laps 7: 500'],
                error: null,
                started_at: '2026-11-19T07:30:00+00:00',
                finished_at: '2026-11-19T07:30:00+00:00',
            })
        })

        it('skips the lap sync without a client, says why, and saves no tokens', async () => {
            const d = deps()
            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, null), d)
            expect(d.syncLaps).not.toHaveBeenCalled()
            expect(save).not.toHaveBeenCalled()
            expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: skipped, the Garmin sync did not complete'] })
        })

        it('turns a lap sync error into a warning, not a failure', async () => {
            const d = deps({ syncLaps: vi.fn<typeof syncLaps>().mockResolvedValue({ synced: 1, warnings: [], error: 'garmin_activity_laps upsert: XX000' }) })
            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, new GarminClient()), d)
            expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: garmin_activity_laps upsert: XX000'] })
        })

        it('still returns a result when its own row cannot be written', async () => {
            // A planner run id that does not exist: the insert fails on the foreign key.
            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(crypto.randomUUID(), new GarminClient()), deps())
            expect(result).toEqual({ status: 'no_plan', reviewId: null, summary: null, warnings: [] })
        })

        it('never throws when the clock itself throws', async () => {
            const throwingNow = () => { throw new RangeError('clock') }
            const result = await runRunningCoach(noPlan.user, noPlan.userId, { ...args(noPlan.plannerRunId, new GarminClient()), now: throwingNow }, deps())
            expect(result.status).toBe('no_plan')
            expect(result.reviewId).not.toBeNull()
            expect(save).toHaveBeenCalledTimes(1)
        })
    })

    describe('tokens', () => {
        it('saves the Garmin tokens once, after the lap sync and the HR fetch', async () => {
            const client = new GarminClient()
            const d = deps()
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, client), d)
            expect(save).toHaveBeenCalledTimes(1)
            expect(save).toHaveBeenCalledWith(client.dumps())
            expect(save.mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(d.fetchHrInputs).mock.invocationCallOrder[0])
        })

        it('saves them even when a Garmin step throws', async () => {
            const d = deps({ syncLaps: vi.fn<typeof syncLaps>().mockRejectedValue(new TypeError('boom')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(save).toHaveBeenCalledTimes(1)
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'unexpected: TypeError' })
        })

        it('writes back no tokens the stage did not refresh (T5)', async () => {
            const client = clientFromStored(JSON.stringify({ di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }))
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, client), deps())
            expect(save).not.toHaveBeenCalled()
        })

        it('turns a failed save into a warning', async () => {
            save.mockRejectedValueOnce(new Error('garmin_credentials write failed: XX000'))
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), deps())
            expect(result).toMatchObject({ status: 'nothing_to_review', warnings: ['tokens: garmin_credentials write failed: XX000'] })
        })
    })

    describe('with a plan', () => {
        it('applies belt speeds after the laps and before the reconcile (treadmill belt speeds §6.5)', async () => {
            const d = deps()
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            const belt = vi.mocked(d.applyBelt).mock.invocationCallOrder[0]
            expect(belt).toBeGreaterThan(vi.mocked(d.syncLaps).mock.invocationCallOrder[0])
            expect(belt).toBeLessThan(vi.mocked(d.applyReconcile).mock.invocationCallOrder[0])
        })

        it('turns a belt failure into a warning, and the reconcile still runs', async () => {
            const d = deps({ applyBelt: vi.fn<typeof applyPendingBeltEntries>().mockRejectedValue(new Error('treadmill_belt_entries read: XX000')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result.warnings).toContain('belt: treadmill_belt_entries read: XX000')
            expect(d.applyReconcile).toHaveBeenCalled()
        })

        it('fetches HR into the plan without touching a manual value, and hands the plan to the reconcile', async () => {
            const d = deps({
                fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }),
                applyReconcile: reconciled({ applied: [{ step: 'unplanned', garmin_activity_id: 7 }], activities: [7] }),
                review: reviewing({ status: 'done' }),
            })
            const client = new GarminClient()
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, client), d)

            expect(d.fetchHrInputs).toHaveBeenCalledWith(client, { deadline: start.getTime() + LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS, now: expect.any(Function) })
            const hr = { max: { value: 186, source: 'manual' }, lthr: { value: 172, source: 'garmin' } }
            const stored = await admin.from('running_plans').select('hr').eq('user_id', withPlan.userId).single()
            expect(stored.data!.hr).toEqual(hr)
            const call = vi.mocked(d.applyReconcile).mock.calls[0]
            expect(call[2]).toMatchObject({ today: '2026-11-19', timezone: 'Europe/Helsinki', hrChanged: true })
            expect((call[2].plan as RunningPlanRow).hr).toEqual(hr)

            expect(result).toMatchObject({ status: 'done', summary: null, warnings: [] })
            expect(await reviewRow(result.reviewId!)).toMatchObject({
                status: 'done', activities: [7], applied: [{ step: 'unplanned', garmin_activity_id: 7 }],
            })
        })

        it('reports no HR change once Garmin agrees with what is stored', async () => {
            // Stored exactly as Garmin will return it, so this test does not lean on the one before.
            const seeded = await admin.from('running_plans')
                .update({ hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } } })
                .eq('user_id', withPlan.userId)
            expect(seeded.error).toBeNull()
            const d = deps({ fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }) })
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(vi.mocked(d.applyReconcile).mock.calls[0][2]).toMatchObject({ hrChanged: false })
        })

        it('records nothing_to_review, and keeps an HR warning a warning', async () => {
            const d = deps({ fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: null, lthr: null }, warnings: ['hr zones: 503'] }) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result).toMatchObject({ status: 'nothing_to_review', warnings: ['hr zones: 503'] })
        })

        it('still reconciles without a Garmin client, with no HR fetch', async () => {
            const d = deps()
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, null), d)
            expect(d.fetchHrInputs).not.toHaveBeenCalled()
            expect(d.applyReconcile).toHaveBeenCalledTimes(1)
            expect(result.status).toBe('nothing_to_review')
        })

        it('records a failed database step by its code', async () => {
            const d = deps({ applyReconcile: vi.fn<typeof applyReconcile>().mockRejectedValue(new Error('running_workouts upsert: 23505')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'running_workouts upsert: 23505' })
        })

        it('records anything else by its name only', async () => {
            const d = deps({ applyReconcile: vi.fn<typeof applyReconcile>().mockRejectedValue(new Error('generated plan breaks 1 invariant(s): 3: week 2026-11-30 totals 30 km')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'unexpected: Error' })
        })

        it('stores no Garmin HR when the reconcile throws, so the next morning sees the change again', async () => {
            // Its own user: the HR fetched here must be new against what that plan stores.
            const fresh = await makeUser(true)
            const manualOnly = { max: { value: 186, source: 'manual' } }
            const garminHr = () => vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] })
            const hrOf = async () => {
                const { data, error } = await admin.from('running_plans').select('hr').eq('user_id', fresh.userId).single()
                expect(error).toBeNull()
                return data!.hr
            }

            const d = deps({
                fetchHrInputs: garminHr(),
                applyReconcile: vi.fn<typeof applyReconcile>().mockRejectedValue(new Error('running_workouts upsert: 23505')),
            })
            const result = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), d)

            expect(vi.mocked(d.applyReconcile).mock.calls[0][2]).toMatchObject({ hrChanged: true })
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'running_workouts upsert: 23505' })
            expect(await hrOf()).toEqual(manualOnly)
            expect(save).toHaveBeenCalledTimes(1)

            // The next morning detects the same change and, once the reconcile succeeds, stores it.
            const retry = deps({ fetchHrInputs: garminHr() })
            const second = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), retry)
            expect(vi.mocked(retry.applyReconcile).mock.calls[0][2]).toMatchObject({ hrChanged: true })
            expect(second.status).toBe('nothing_to_review')
            expect(await hrOf()).toEqual({ ...manualOnly, lthr: { value: 172, source: 'garmin' } })
        })

        it("keeps the review's status when the HR write then fails, and says so in a warning", async () => {
            // Its own user, so the fetched HR is a change and the stage attempts the write.
            const fresh = await makeUser(true)
            // The stage's running_plans update is turned into a real CHECK violation (23514); every other query passes through.
            const realFrom = fresh.user.from.bind(fresh.user)
            let hrWrites = 0
            const from = vi.spyOn(fresh.user, 'from').mockImplementation((table: string) => {
                const builder = realFrom(table)
                if (table === 'running_plans') {
                    const realUpdate = builder.update.bind(builder)
                    vi.spyOn(builder, 'update').mockImplementation(() => {
                        hrWrites += 1
                        return realUpdate({ kind: 'not_a_kind' })
                    })
                }
                return builder
            })
            try {
                const d = deps({
                    fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }),
                    applyReconcile: reconciled(),
                    review: reviewing({ status: 'done' }),
                })
                const result = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), d)

                expect(hrWrites).toBe(1)
                expect(result.status).toBe('done')
                expect(result.warnings).toContain('hr: running_plans update: 23514')
                expect(await reviewRow(result.reviewId!)).toMatchObject({
                    status: 'done', error: null, warnings: ['hr: running_plans update: 23514'],
                })
            } finally {
                from.mockRestore()
            }
        })

        it('merges Garmin HR onto a fresh read, so a manual value saved during the run survives (B9)', async () => {
            const fresh = await makeUser(true)
            const d = deps({
                fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }),
                // The Running tab saves a manual resting HR while the stage sits between its read and its write.
                applyReconcile: vi.fn<typeof applyReconcile>().mockImplementation(async (_s, _u, opts) => {
                    const { error } = await admin.from('running_plans')
                        .update({ hr: { max: { value: 186, source: 'manual' }, rest: { value: 52, source: 'manual' } } })
                        .eq('user_id', fresh.userId)
                    expect(error).toBeNull()
                    return { applied: [], activities: [], runs: [], plan: opts.plan }
                }),
                review: reviewing({ status: 'done' }),
            })
            const result = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), d)

            expect(result).toMatchObject({ status: 'done', warnings: [] })
            const { data } = await admin.from('running_plans').select('hr').eq('user_id', fresh.userId).single()
            expect(data!.hr).toEqual({
                max: { value: 186, source: 'manual' },
                rest: { value: 52, source: 'manual' },
                lthr: { value: 172, source: 'garmin' },
            })
        })

        it('hands the review the reconciled plan and runs, and records what it did', async () => {
            const fresh = await makeUser(true)
            const run = { garmin_activity_id: 7, date: '2026-11-18', sport: 'running', distance_km: 8, laps: [], workout_id: null }
            const applied = [{ step: 'op' as const, op: 'cutback_next_week' as const, week: '2026-11-23' }]
            const d = deps({
                applyReconcile: reconciled({ applied: [{ step: 'unplanned', garmin_activity_id: 7 }], activities: [7], runs: [run] }),
                review: reviewing({ status: 'done', summary: 'A good week.', applied, model: 'claude-opus-5-5', input_tokens: 900, output_tokens: 200, violations: ['x'] }),
            })
            const result = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), d)

            const call = vi.mocked(d.review).mock.calls[0][2]
            expect(call).toMatchObject({ runs: [run], today: '2026-11-19', deadline: start.getTime() + 260_000 })
            expect(call.plan.user_id).toBe(fresh.userId)
            expect(result).toMatchObject({ status: 'done', summary: 'A good week.' })
            const row = await admin.from('running_reviews').select('status, applied, summary, model, input_tokens, output_tokens, violations').eq('id', result.reviewId!).single()
            expect(row.data).toEqual({
                status: 'done', applied: [{ step: 'unplanned', garmin_activity_id: 7 }, ...applied], summary: 'A good week.',
                model: 'claude-opus-5-5', input_tokens: 900, output_tokens: 200, violations: ['x'],
            })
        })

        it("ends every slice 140 s before the Morning Coach's deadline (R17)", async () => {
            const d = deps()
            const tight = { ...args(withPlan.plannerRunId, new GarminClient()), deadline: start.getTime() + 150_000 }
            await runRunningCoach(withPlan.user, withPlan.userId, tight, d)
            expect(vi.mocked(d.syncLaps).mock.calls[0][3]).toMatchObject({ deadline: start.getTime() + 10_000 })
            expect(vi.mocked(d.fetchHrInputs).mock.calls[0][1]).toMatchObject({ deadline: start.getTime() + 10_000 })
        })

        it('records the steps the reconcile decided when it then throws (R20)', async () => {
            const d = deps({
                applyReconcile: vi.fn<typeof applyReconcile>().mockImplementation(async (_s, _u, opts) => {
                    opts.progress!.applied = [{ step: 'missed', workout_id: 'w1' }]
                    throw new Error('running_workouts missed: 23514')
                }),
            })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(d.review).not.toHaveBeenCalled()
            expect(await reviewRow(result.reviewId!)).toMatchObject({
                status: 'failed_retryable', error: 'running_workouts missed: 23514', applied: [{ step: 'missed', workout_id: 'w1' }],
            })
        })

        it('records a review that throws as failed_retryable, by its step', async () => {
            const d = deps({ review: vi.fn<typeof runReview>().mockRejectedValue(new Error('running_workouts signals: 42501')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'running_workouts signals: 42501' })
            expect(save).toHaveBeenCalledTimes(1)
        })
    })
})
