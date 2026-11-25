import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { GarminClient } from 'garmin-auth/client'
import { loadPlannerContext } from './inputs'
import { APPLY_RESERVE_MS, RUN_BUDGET_MS, runMorningPlanner, type PlannerDeps } from './run'
import { CALENDAR_LINE, PUSH_COPY } from './copy'
import type { AgentPlan, CoachResult } from './types'

const stackIsUp = await checkStackIsUp()

/** Tuesday 6 October 2026 in Helsinki (UTC+3): local = Z + 3 h. */
const at = (localHHmm: string) => {
    const [h, m] = localHHmm.split(':').map(Number)
    return new Date(Date.UTC(2026, 9, 6, h - 3, m))
}

describe.skipIf(!stackIsUp)('runMorningPlanner', () => {
    const admin = makeAdminClient()
    const email = `morning-run-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''
    let tennisId = ''
    let gymId = ''

    const plan = (): AgentPlan => ({
        plan: [{ date: '2026-10-07', activity_type_id: runId, start_time: '07:00', duration_minutes: 45, title: 'Easy run', intensity: 'easy', notes: 'Zone 2.', running_workout_id: null }],
        today: { headline: 'Easy day', guidance: 'HRV is low; tennis tonight is enough.' },
        push: { title: 'Easy day', body: 'Tennis tonight, easy run tomorrow.' },
        changes: 'Moved intervals to Friday.',
        rationale: 'HRV dipped overnight.',
    })
    const okCoach = (): CoachResult => ({ kind: 'ok', plan: plan(), firstViolations: [], model: 'claude-opus-5-5', inputTokens: 5000, outputTokens: 2000 })

    function deps(localTime: string, overrides: Partial<PlannerDeps> = {}) {
        const d = {
            now: () => at(localTime),
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: [], client: new GarminClient() }),
            loadContext: vi.fn<PlannerDeps['loadContext']>((s, u, c) =>
                loadPlannerContext(s, u, c, { getGoogleAccess: async () => ({ status: 'not_connected' }), fetchNaiveBusyIntervals: vi.fn() })),
            coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue(okCoach()),
            syncCalendar: vi.fn<PlannerDeps['syncCalendar']>().mockResolvedValue({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 }),
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'off' }),
            sendPush: vi.fn<PlannerDeps['sendPush']>().mockResolvedValue({ delivered: 1 }),
            runningCoach: vi.fn<PlannerDeps['runningCoach']>().mockResolvedValue({ status: 'no_plan', reviewId: null, summary: null, warnings: [] }),
            ...overrides,
        }
        return d
    }

    async function runs() {
        const { data } = await user.from('planner_runs').select('*').eq('user_id', userId).order('started_at')
        return data ?? []
    }
    async function planned() {
        const { data } = await user.from('planned_sessions').select('planned_date, planned_time, source, title').eq('user_id', userId).eq('status', 'planned').order('planned_date')
        return data ?? []
    }
    async function makeFresh() {
        const { error } = await user.from('garmin_daily_metrics').upsert(
            { user_id: userId, date: '2026-10-06', sleep_end: '2026-10-06T03:15:00Z', raw: {}, fetched_at: new Date().toISOString() },
            { onConflict: 'user_id,date' },
        )
        expect(error).toBeNull()
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
        tennisId = await addActivityType(admin, userId, 'Tennis', 'TENNIS')
        gymId = await addActivityType(admin, userId, 'Gym', 'GYM')
        const { error } = await user.from('planner_settings').upsert({
            user_id: userId,
            timezone: 'Europe/Helsinki',
            commitments: [{ activity_type_id: tennisId, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
            timeframe_start: '06:00',
            timeframe_end: '21:00',
        }, { onConflict: 'user_id' })
        expect(error).toBeNull()
    })

    beforeEach(async () => {
        await user.from('running_plans').delete().eq('user_id', userId)
        await user.from('planner_runs').delete().eq('user_id', userId)
        await user.from('planned_sessions').delete().eq('user_id', userId)
        await user.from('garmin_daily_metrics').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('plans, applies, pushes and records a done run', async () => {
        await makeFresh()
        const d = deps('09:00')

        const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

        expect(result).toMatchObject({ status: 'done', message: 'Easy day' })
        expect(await planned()).toEqual([
            { planned_date: '2026-10-06', planned_time: '18:00:00', source: 'commitment', title: 'Tennis practice' },
            { planned_date: '2026-10-07', planned_time: '07:00:00', source: 'agent', title: 'Easy run' },
        ])
        const [row] = await runs()
        expect(row).toMatchObject({
            id: result.runId, status: 'done', trigger: 'schedule', run_date: '2026-10-06', local_time: '09:00:00',
            message_title: 'Easy day', message_body: 'Tennis tonight, easy run tomorrow.', push_sent: 1,
            calendar_synced: null, model: 'claude-opus-5-5', input_tokens: 5000, output_tokens: 2000, violations: null,
        })
        expect(row.brief.today.date).toBe('2026-10-06')
        expect(row.output.today.headline).toBe('Easy day')
        expect(row.changes.inserted).toHaveLength(2)
        expect(row.finished_at).not.toBeNull()
        expect(d.sendPush).toHaveBeenCalledWith(user, userId, { title: 'Easy day', body: 'Tennis tonight, easy run tomorrow.' })
        expect(d.syncCalendar).not.toHaveBeenCalled()
    })

    it('records outside_window for a scheduled slot before 08:00, touching nothing else', async () => {
        const d = deps('07:30')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'outside_window' })
        expect(d.syncGarmin).not.toHaveBeenCalled()
        expect((await runs()).map(r => r.status)).toEqual(['outside_window'])
    })

    it('lets a manual run ignore the window', async () => {
        await makeFresh()
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('07:30'))).toMatchObject({ status: 'done' })
    })

    it('answers busy, storing nothing, while another run holds the lock', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'running', started_at: at('08:59').toISOString() })
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('09:00'))).toEqual({ status: 'busy' })
        expect(await runs()).toHaveLength(1)
    })

    it('clears a lock older than ten minutes and proceeds', async () => {
        await makeFresh()
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'running', started_at: at('08:45').toISOString() })
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('09:00'))).toMatchObject({ status: 'done' })
        expect((await runs()).map(r => r.status)).toEqual(['failed_retryable', 'done'])
    })

    it('waits for the watch before 11:30, spending nothing', async () => {
        const d = deps('09:00')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'waiting_sync' })
        expect(d.coach).not.toHaveBeenCalled()
        expect(d.sendPush).not.toHaveBeenCalled()
        expect(d.runningCoach).not.toHaveBeenCalled()
    })

    it('gives up as no_data from 11:30 with one push, and later slots stay quiet (deviation D4)', async () => {
        const d = deps('11:40')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'no_data' })
        expect(d.sendPush).toHaveBeenCalledWith(user, userId, PUSH_COPY.noData)

        const later = deps('12:10')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, later)).toMatchObject({ status: 'already_planned' })
        expect(later.sendPush).not.toHaveBeenCalled()
        expect(later.syncGarmin).not.toHaveBeenCalled()
    })

    it('reports a dead Garmin credential, pushing only on a scheduled run (deviation D5)', async () => {
        const disconnected = { syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'disconnected', reason: 'rejected' }) }
        const manual = deps('09:00', disconnected)
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, manual)).toMatchObject({ status: 'garmin_disconnected' })
        expect(manual.sendPush).not.toHaveBeenCalled()

        await user.from('planner_runs').delete().eq('user_id', userId)
        const scheduled = deps('09:00', disconnected)
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, scheduled)).toMatchObject({ status: 'garmin_disconnected' })
        expect(scheduled.sendPush).toHaveBeenCalledWith(user, userId, PUSH_COPY.garminDisconnected)
    })

    it('records both the dead credential and a failed push on a scheduled run, in that order', async () => {
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'disconnected', reason: 'rejected' }),
            sendPush: vi.fn<PlannerDeps['sendPush']>().mockResolvedValue({ delivered: 0, error: 'VAPID configuration is incomplete, missing: VAPID_SUBJECT' }),
        })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'garmin_disconnected' })
        expect((await runs())[0]).toMatchObject({
            status: 'garmin_disconnected',
            error: 'garmin rejected; VAPID configuration is incomplete, missing: VAPID_SUBJECT',
            push_sent: 0,
        })
    })

    it('plans on fresh data even when this slot’s Garmin sync failed, and records the failure', async () => {
        await makeFresh()
        const d = deps('09:00', { syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'error', message: 'sleep 2026-10-06: 503' }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect((await runs())[0].sync_error).toBe('sleep 2026-10-06: 503')
    })

    it('stops scheduled slots after a done run, but a manual Re-plan runs again', async () => {
        await makeFresh()
        await runMorningPlanner(user, userId, { trigger: 'schedule' }, deps('09:00'))

        const slot = deps('09:30')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, slot)).toMatchObject({ status: 'already_planned' })
        expect(slot.coach).not.toHaveBeenCalled()

        const tap = deps('09:40')
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, tap)).toMatchObject({ status: 'done' })
        expect(tap.coach).toHaveBeenCalledTimes(1)
        expect(tap.sendPush).not.toHaveBeenCalled()
    })

    it('retries only the calendar when the done run left it behind', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', calendar_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00')

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'calendar_retry' })
        expect(d.syncCalendar).toHaveBeenCalledTimes(1)
        expect(d.coach).not.toHaveBeenCalled()
        expect((await runs()).map(r => [r.status, r.calendar_synced])).toEqual([['done', true], ['calendar_retry', true]])
    })

    it('fails final after an invalid plan: alert, push, plan untouched', async () => {
        await makeFresh()
        const d = deps('09:00', {
            coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'invalid', violations: ['plan[0]: overlaps.'], model: 'claude-opus-5-5', inputTokens: 9000, outputTokens: 4000 }),
        })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'failed_final', alert: true })
        expect(d.sendPush).toHaveBeenCalledWith(user, userId, PUSH_COPY.planningFailed)
        expect(await planned()).toEqual([])
        expect((await runs())[0]).toMatchObject({ violations: ['plan[0]: overlaps.'], input_tokens: 9000 })
    })

    it('treats a transient Claude failure as retryable at the next slot, silently', async () => {
        await makeFresh()
        const transient = { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'transient', error: 'anthropic 529', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0 }) }
        const first = deps('09:00', transient)
        const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, first)
        expect(result).toMatchObject({ status: 'failed_retryable' })
        expect(result.alert).toBeUndefined()
        expect(first.sendPush).not.toHaveBeenCalled()

        const next = deps('09:30')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, next)).toMatchObject({ status: 'done' })
    })

    it('alerts on a non-transient Claude error', async () => {
        await makeFresh()
        const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'error', error: 'anthropic 401', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0 }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'failed_retryable', alert: true })
    })

    it('marks the calendar unsynced and says so in the push when Google fails', async () => {
        await makeFresh()
        const d = deps('09:00', {
            loadContext: (s, u, c) => loadPlannerContext(s, u, c, { getGoogleAccess: async () => ({ status: 'ok', accessToken: 't' }), fetchNaiveBusyIntervals: async () => [] }),
            syncCalendar: vi.fn<PlannerDeps['syncCalendar']>().mockResolvedValue({ status: 'error', message: 'calendar insert', inserted: 0, updated: 0, deleted: 0, skipped: 0 }),
        })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        const [row] = await runs()
        expect(row.calendar_synced).toBe(false)
        expect(row.message_body).toBe(`Tennis tonight, easy run tomorrow. ${CALENDAR_LINE.retry}`)
        expect(row.error).toBe('calendar insert')
    })

    it('finalises the lock and alerts when something throws', async () => {
        await makeFresh()
        const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockRejectedValue(new RangeError('boom')) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'failed_retryable', alert: true })
        expect((await runs())[0]).toMatchObject({ status: 'failed_retryable', error: 'unexpected: RangeError' })
    })

    const VAPID_ERROR = 'VAPID configuration is incomplete, missing: VAPID_SUBJECT'

    it('records a push failure on a done run', async () => {
        await makeFresh()
        const d = deps('09:00', { sendPush: vi.fn<PlannerDeps['sendPush']>().mockResolvedValue({ delivered: 0, error: VAPID_ERROR }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        const [row] = await runs()
        expect(row.push_sent).toBe(0)
        expect(row.error).toContain(VAPID_ERROR)
    })

    it('records a push failure on a no_data run', async () => {
        const d = deps('11:40', { sendPush: vi.fn<PlannerDeps['sendPush']>().mockResolvedValue({ delivered: 0, error: VAPID_ERROR }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'no_data' })
        expect((await runs())[0].error).toBe(VAPID_ERROR)
    })

    it('records Garmin endpoint warnings as sync_error on a synced run', async () => {
        await makeFresh()
        const d = deps('09:00', { syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: ['sleep 2026-10-06: 503'], client: new GarminClient() }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect((await runs())[0].sync_error).toBe('sleep 2026-10-06: 503')
    })

    it('runs the Running Coach stage with the synced client, before the coach plans', async () => {
        await makeFresh()
        const client = new GarminClient()
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: [], client }),
        })
        const result = await runMorningPlanner(user, userId, { trigger: 'manual' }, d)
        expect(result.status).toBe('done')
        expect(d.runningCoach).toHaveBeenCalledTimes(1)
        expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client, plannerRunId: result.runId, timezone: 'Europe/Helsinki' }))
        // R17: the stage gets the run deadline and keeps its slices out of the Morning Coach's reserve.
        expect(vi.mocked(d.runningCoach).mock.calls[0][2].deadline).toBe(d.now().getTime() + RUN_BUDGET_MS - APPLY_RESERVE_MS)
        const stageOrder = vi.mocked(d.runningCoach).mock.invocationCallOrder[0]
        const coachOrder = vi.mocked(d.coach).mock.invocationCallOrder[0]
        expect(stageOrder).toBeLessThan(coachOrder)
    })

    it('hands the stage no client when the Garmin sync errored', async () => {
        await makeFresh()
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'error', message: 'refresh: 503' }),
        })
        const result = await runMorningPlanner(user, userId, { trigger: 'manual' }, d)
        expect(result.status).toBe('done')
        expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client: null }))
    })

    it('still plans when the stage rejects', async () => {
        await makeFresh()
        const d = deps('09:00', {
            runningCoach: vi.fn<PlannerDeps['runningCoach']>().mockRejectedValue(new Error('boom')),
        })
        const result = await runMorningPlanner(user, userId, { trigger: 'manual' }, d)
        expect(result.status).toBe('done')
        expect(d.coach).toHaveBeenCalledTimes(1)
    })

    it("writes a gym session's text in code: titled Gym, no exercises, the coach's length", async () => {
        await makeFresh()
        // Thursday's gym session as an earlier morning wrote it, exercises and all.
        const saved = await user.from('planned_sessions').insert({
            user_id: userId, activity_type_id: gymId, planned_date: '2026-10-08', planned_time: '17:00', duration_minutes: 50,
            title: 'Upper body', notes: 'Bench 4×6, row 3×8.', intensity: 'moderate', source: 'agent',
        }).select('id').single()
        expect(saved.error).toBeNull()
        const coachPlan: AgentPlan = {
            ...plan(),
            plan: [
                { date: '2026-10-06', activity_type_id: gymId, start_time: '12:00', duration_minutes: 45, title: 'Lower body', intensity: 'easy', notes: 'Squat 3×5 @ 80 kg.', running_workout_id: null },
                { date: '2026-10-08', activity_type_id: gymId, start_time: '17:00', duration_minutes: 60, title: 'Upper body', intensity: 'moderate', notes: 'Bench 4×6, row 3×8.', running_workout_id: null },
            ],
        }
        const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'ok', plan: coachPlan, firstViolations: [], model: 'claude-opus-5-5', inputTokens: 5000, outputTokens: 2000 }) })

        const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

        expect(result.status).toBe('done')
        const { data } = await user.from('planned_sessions')
            .select('id, planned_date, duration_minutes, title, notes, intensity')
            .eq('user_id', userId).eq('activity_type_id', gymId).eq('status', 'planned').order('planned_date')
        expect(data).toEqual([
            { id: expect.any(String), planned_date: '2026-10-06', duration_minutes: 45, title: 'Gym', notes: '', intensity: 'easy' },
            { id: saved.data!.id, planned_date: '2026-10-08', duration_minutes: 60, title: 'Gym', notes: '', intensity: 'moderate' },
        ])
        // planner_runs.output keeps the coach's own words.
        const [row] = await runs()
        expect(row.output.plan[0].notes).toBe('Squat 3×5 @ 80 kg.')
    })

    describe('the running plan (running plan spec §8)', () => {
        const FITNESS = {
            vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-09-20', confidence: 'high',
            last_raise_on: null, last_reanchor_on: null,
        }

        /** This week's 2×10 and long run, under a maintenance plan. */
        async function seedPlan(): Promise<{ tempoId: string; longId: string }> {
            const plan = await user.from('running_plans')
                .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-09-28', fitness: FITNESS })
                .select('id').single()
            expect(plan.error).toBeNull()
            const warmUp = { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 150 }] }
            const workout = (slot: number, kind: string, intensity: string, est: number, title: string, notes: string) => ({
                user_id: userId, plan_id: plan.data!.id, week_start: '2026-10-05', slot, phase: 'maintenance_distance',
                environment: 'outdoor', kind, intensity, distance_km: 10, est_minutes: est, structure: { segments: [warmUp] }, title, notes,
            })
            const rows = await user.from('running_workouts').insert([
                workout(1, 'tempo', 'moderate', 55, '2×10 min', 'Tempo notes.'),
                workout(2, 'long', 'easy', 75, 'Long run 12 km', 'Long notes.'),
            ]).select('id, slot')
            expect(rows.error).toBeNull()
            return {
                tempoId: rows.data!.find(w => w.slot === 1)!.id as string,
                longId: rows.data!.find(w => w.slot === 2)!.id as string,
            }
        }

        async function runSessions() {
            const { data } = await user.from('planned_sessions')
                .select('id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, running_workout_id')
                .eq('user_id', userId).eq('status', 'planned').neq('source', 'commitment').order('planned_date')
            return data ?? []
        }

        it('places the runs: code writes their text, a passed session moves, a manual run gives way', async () => {
            await makeFresh()
            const { tempoId, longId } = await seedPlan()
            const seeded = await user.from('planned_sessions').insert([
                // Monday's 2×10, never run: its session passed (plan decision C3).
                { user_id: userId, activity_type_id: runId, planned_date: '2026-10-05', planned_time: '07:00', duration_minutes: 55, title: '2×10 min', notes: 'Tempo notes.', intensity: 'moderate', source: 'agent', running_workout_id: tempoId },
                // A run the owner added by hand on Friday (plan decision C9).
                { user_id: userId, activity_type_id: runId, planned_date: '2026-10-09', planned_time: '07:00', duration_minutes: 30, source: 'manual' },
            ]).select('id, planned_date')
            expect(seeded.error).toBeNull()
            const pastId = seeded.data!.find(s => s.planned_date === '2026-10-05')!.id

            const coachPlan: AgentPlan = {
                ...plan(),
                plan: [
                    // The 2×10, softened on Thursday (plan decision C5).
                    { date: '2026-10-08', activity_type_id: runId, start_time: '07:00', duration_minutes: 40, title: 'Easier', intensity: 'easy', notes: '', running_workout_id: tempoId },
                    { date: '2026-10-10', activity_type_id: runId, start_time: '08:00', duration_minutes: 75, title: 'Long', intensity: 'easy', notes: '', running_workout_id: longId },
                ],
            }
            const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'ok', plan: coachPlan, firstViolations: [], model: 'claude-opus-5-5', inputTokens: 5000, outputTokens: 2000 }) })

            const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

            expect(result.status).toBe('done')
            expect(await runSessions()).toEqual([
                {
                    id: pastId, planned_date: '2026-10-08', planned_time: '07:00:00', duration_minutes: 40, title: 'Easy 40 min',
                    notes: 'Softened by your coach from 2×10 min. 40 min easy (≤ 150 bpm).', intensity: 'easy', source: 'agent', running_workout_id: tempoId,
                },
                {
                    id: expect.any(String), planned_date: '2026-10-10', planned_time: '08:00:00', duration_minutes: 75, title: 'Long run 12 km',
                    notes: 'Long notes.', intensity: 'easy', source: 'agent', running_workout_id: longId,
                },
            ])
            const [row] = await runs()
            expect(row.brief.running.prescribed.map((p: { workout_id: string }) => p.workout_id)).toEqual([tempoId, longId])
            // planner_runs.output keeps the coach's own words (plan decision C10).
            expect(row.output.plan[0].title).toBe('Easier')
        })

        it('keeps a run placed again unchanged, whatever title the coach typed (plan decision C10)', async () => {
            await makeFresh()
            const { longId } = await seedPlan()
            const saved = await user.from('planned_sessions').insert({
                user_id: userId, activity_type_id: runId, planned_date: '2026-10-10', planned_time: '08:00', duration_minutes: 75,
                title: 'Long run 12 km', notes: 'Long notes.', intensity: 'easy', source: 'agent', running_workout_id: longId,
            }).select('id, updated_at').single()
            expect(saved.error).toBeNull()
            const coachPlan: AgentPlan = {
                ...plan(),
                plan: [{ date: '2026-10-10', activity_type_id: runId, start_time: '08:00', duration_minutes: 75, title: 'Long run', intensity: 'easy', notes: '', running_workout_id: longId }],
            }
            const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'ok', plan: coachPlan, firstViolations: [], model: 'claude-opus-5-5', inputTokens: 5000, outputTokens: 2000 }) })

            await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

            const after = await user.from('planned_sessions').select('id, updated_at').eq('id', saved.data!.id).single()
            expect(after.data).toEqual(saved.data)
            const [row] = await runs()
            expect(row.changes.kept).toContain(saved.data!.id)
        })

        it('plans on when the running plan cannot be read, and says so on the run (running plan spec §3.3)', async () => {
            await makeFresh()
            const warning = 'running plan not read (running_plans read: 42501): runs planned from the weekly targets'
            const d = deps('09:00', {
                loadContext: vi.fn<PlannerDeps['loadContext']>((s, u, c) => loadPlannerContext(s, u, c, {
                    getGoogleAccess: async () => ({ status: 'not_connected' }),
                    fetchNaiveBusyIntervals: vi.fn(),
                    loadRunningInput: async () => ({ running: null, earlierRunRows: [], warning }),
                })),
            })

            const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

            expect(result.status).toBe('done')
            const [row] = await runs()
            expect(row.brief.running).toBeNull()
            expect(row.error).toContain(warning)
        })
    })

    it('sends the runs to the watch with the synced client, before the push, and records watch_synced (§10.4)', async () => {
        await makeFresh()
        const client = new GarminClient()
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: [], client }),
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'synced', created: 2, recreated: 0, removed: 0, skipped: 0 }),
        })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect(d.syncWatch).toHaveBeenCalledWith(user, userId, { today: '2026-10-06', client, deadline: at('09:00').getTime() + RUN_BUDGET_MS, check: true })
        expect(vi.mocked(d.syncWatch).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(d.coach).mock.invocationCallOrder[0])
        expect(vi.mocked(d.syncWatch).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.sendPush).mock.invocationCallOrder[0])
        expect((await runs())[0]).toMatchObject({ status: 'done', watch_synced: true, error: null })
    })

    it('finishes done when the watch fails, recording watch_synced false and why (§10.5)', async () => {
        await makeFresh()
        const d = deps('09:00', {
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'error', message: 'watch create: 500', created: 0, recreated: 0, removed: 0, skipped: 0 }),
        })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect((await runs())[0]).toMatchObject({ status: 'done', watch_synced: false, error: 'watch create: 500' })
    })

    it('records watch_synced null with nothing to send, and survives a watch reconcile that rejects', async () => {
        await makeFresh()
        await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('09:00'))
        expect((await runs())[0].watch_synced).toBeNull()

        await user.from('planner_runs').delete().eq('user_id', userId)
        const rejecting = deps('09:30', { syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockRejectedValue(new TypeError('boom')) })
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, rejecting)).toMatchObject({ status: 'done' })
        expect((await runs())[0]).toMatchObject({ status: 'done', watch_synced: false, error: 'watch: TypeError' })
    })

    it('retries only the watch when the done run left it behind (§10.4)', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', watch_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00', { syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'synced', created: 1, recreated: 0, removed: 0, skipped: 0 }) })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'calendar_retry' })
        expect(d.syncWatch).toHaveBeenCalledWith(user, userId, { today: '2026-10-06', client: null, deadline: at('09:00').getTime() + RUN_BUDGET_MS, check: true })
        expect(d.syncCalendar).not.toHaveBeenCalled()
        expect(d.syncGarmin).not.toHaveBeenCalled()
        expect(d.coach).not.toHaveBeenCalled()
        expect((await runs()).map(r => [r.status, r.watch_synced])).toEqual([['done', true], ['calendar_retry', true]])
    })

    it('finalises already_planned when the retried watch finds Garmin disconnected, leaving the done row flagged', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', watch_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00', { syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'disconnected' }) })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'already_planned' })
        expect(d.coach).not.toHaveBeenCalled()
        expect((await runs()).map(r => [r.status, r.watch_synced])).toEqual([['done', false], ['already_planned', null]])
    })

    it('retries both when both were left behind, and keeps the watch flagged while it still fails', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', calendar_synced: false, watch_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00', {
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'error', message: 'watch delete: 503', created: 0, recreated: 0, removed: 0, skipped: 0 }),
        })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'calendar_retry' })
        expect((await runs()).map(r => [r.status, r.calendar_synced, r.watch_synced, r.error])).toEqual([
            ['done', true, false, null],
            ['calendar_retry', true, false, 'watch delete: 503'],
        ])
    })
})

/**
 * Database failures the real stack cannot be made to produce on demand,
 * against a stub client that answers every query from `respond`.
 */
describe('runMorningPlanner with a failing database', () => {
    type Op = { table: string; action: 'select' | 'insert' | 'update'; payload?: unknown }
    type Answer = { data: unknown; error: { code: string } | null }

    function stubClient(respond: (op: Op) => Answer) {
        const ops: Op[] = []
        const client = {
            from(table: string) {
                const op: Op = { table, action: 'select' }
                const settle = () => {
                    ops.push(op)
                    return Promise.resolve(respond(op))
                }
                const query = {
                    select: () => query,
                    insert: (payload: unknown) => Object.assign(op, { action: 'insert', payload }) && query,
                    update: (payload: unknown) => Object.assign(op, { action: 'update', payload }) && query,
                    eq: () => query,
                    lt: () => query,
                    maybeSingle: settle,
                    single: settle,
                    then: (resolve: (answer: Answer) => unknown, reject: (reason: unknown) => unknown) => settle().then(resolve, reject),
                }
                return query
            },
        } as unknown as SupabaseClient
        return { client, ops }
    }

    const unusedDeps = (localTime: string): PlannerDeps => ({
        now: () => at(localTime),
        syncGarmin: vi.fn(),
        loadContext: vi.fn(),
        coach: vi.fn(),
        syncCalendar: vi.fn(),
        syncWatch: vi.fn(),
        sendPush: vi.fn(),
        runningCoach: vi.fn(),
    })
    const OK: Answer = { data: null, error: null }

    let logged: ReturnType<typeof vi.spyOn>
    beforeEach(() => {
        logged = vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => {
        logged.mockRestore()
    })

    it('fails retryable with an alert, and takes no lock, when the timezone cannot be read', async () => {
        const { client, ops } = stubClient(op => (op.table === 'planner_settings' ? { data: null, error: { code: 'XX000' } } : OK))
        const result = await runMorningPlanner(client, 'user-1', { trigger: 'schedule' }, unusedDeps('09:00'))
        expect(result).toEqual({ status: 'failed_retryable', alert: true, message: 'planner_settings read: XX000' })
        expect(ops.map(op => op.table)).toEqual(['planner_settings'])
        expect(logged).toHaveBeenCalledWith('planner timezone read failed:', 'planner_settings read: XX000')
    })

    it('alerts when the run row cannot be finalised, keeping the status it was finishing with', async () => {
        const { client } = stubClient(op => {
            if (op.table === 'planner_settings') return { data: { timezone: 'Europe/Helsinki' }, error: null }
            if (op.action === 'insert') return { data: { id: 'run-1' }, error: null }
            const finalizing = op.action === 'update' && (op.payload as { status?: string }).status === 'outside_window'
            return finalizing ? { data: null, error: { code: 'XX000' } } : OK
        })
        const result = await runMorningPlanner(client, 'user-1', { trigger: 'schedule' }, unusedDeps('07:00'))
        expect(result).toEqual({ status: 'outside_window', runId: 'run-1', alert: true })
        expect(logged).toHaveBeenCalledWith('planner_runs finalize failed:', 'XX000')
    })

    it('does not alert when the same run finalises cleanly', async () => {
        const { client } = stubClient(op => {
            if (op.table === 'planner_settings') return { data: { timezone: 'Europe/Helsinki' }, error: null }
            if (op.action === 'insert') return { data: { id: 'run-1' }, error: null }
            return OK
        })
        expect(await runMorningPlanner(client, 'user-1', { trigger: 'schedule' }, unusedDeps('07:00'))).toEqual({ status: 'outside_window', runId: 'run-1' })
    })
})
