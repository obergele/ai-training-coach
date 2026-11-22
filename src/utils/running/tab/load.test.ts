import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { Fitness } from '@/utils/running/plan/types'
import { loadRunningView } from './load'

const stackIsUp = await checkStackIsUp()

const TODAY = '2026-11-25'
const TZ = 'Europe/Helsinki'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

describe.skipIf(!stackIsUp)('loadRunningView', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `running-view-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('reads nothing but the form without a plan', async () => {
        const view = await loadRunningView(user, userId, TODAY, TZ)
        expect(view).toMatchObject({ plan: null, status: null, form: { needsResult: { '5k': true, '10k': true, half: true } }, review: null })
    })

    it("reads the plan, its workouts, their sessions, the runs and the activity types into the view", async () => {
        const type = await admin.from('activity_types').insert({ user_id: userId, name: 'Run', category: 'RUN', has_distance: true }).select('id').single()
        expect(type.error).toBeNull()
        const plan = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-03-14', start_week: '2026-11-16', fitness: FITNESS })
            .select('id').single()
        expect(plan.error).toBeNull()
        const row = (slot: number, kind: string, km: number) => ({
            user_id: userId, plan_id: plan.data!.id, week_start: '2026-11-23', slot, phase: 'base', environment: 'outdoor', kind,
            intensity: 'easy', distance_km: km, est_minutes: 40, structure: { segments: [] }, title: `${kind} ${km}`, notes: '', source: 'generator',
        })
        const workouts = await admin.from('running_workouts').insert([row(1, 'tempo', 9), row(2, 'long', 12), row(3, 'easy_strides', 5)]).select('id, slot')
        expect(workouts.error).toBeNull()
        const tempoId = workouts.data!.find(w => w.slot === 1)!.id
        const session = await admin.from('planned_sessions').insert({
            user_id: userId, activity_type_id: type.data!.id, planned_date: '2026-11-26', title: 'tempo 9', source: 'agent', running_workout_id: tempoId,
        })
        expect(session.error).toBeNull()
        // 23:30 UTC on Sunday 22 November is 01:30 on Monday 23 November in Helsinki: this week.
        const run = await admin.from('garmin_activities').insert({ user_id: userId, garmin_activity_id: stamp, started_at: '2026-11-22T23:30:00Z', sport: 'running', distance_km: 7 })
        expect(run.error).toBeNull()
        const review = await admin.from('running_reviews').insert({
            user_id: userId, run_date: TODAY, status: 'done', summary: 'Fine.', applied: [], started_at: `${TODAY}T06:00:00Z`,
        })
        expect(review.error).toBeNull()

        const view = await loadRunningView(user, userId, TODAY, TZ)
        expect(view.thisWeek.map(w => [w.slot, w.scheduled])).toEqual([[1, 'Thu 26 Nov'], [2, null], [3, null]])
        expect(view.chart.find(w => w.week_start === '2026-11-23')).toMatchObject({ actual_km: 7, planned_km: 26, remaining_km: 19 })
        expect(view.review).toMatchObject({ summary: 'Fine.', changes: [] })
        expect(view.status!.warnings).not.toContain('No activity type in the Run category: add one in Settings so the coach can schedule outdoor runs.')
    })

    it('shows the tab with no review when the running_reviews read fails (M6)', async () => {
        // Every query on running_reviews answers with an error; every other table is the real one.
        const failing = { data: null, error: { code: 'XX000' } }
        const chain: object = new Proxy({}, { get: (_t, prop) => (prop === 'then' ? (resolve: (v: unknown) => void) => resolve(failing) : () => chain) })
        const broken = new Proxy(user, { get: (target, prop) => (prop === 'from' ? (table: string) => (table === 'running_reviews' ? chain : target.from(table)) : Reflect.get(target, prop)) })
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            const view = await loadRunningView(broken as SupabaseClient, userId, TODAY, TZ)
            expect(view.plan).not.toBeNull()
            expect(view.review).toBeNull()
            expect(logged).toHaveBeenCalledWith('Running tab reviews read failed:', 'running_reviews read: XX000')
        } finally {
            logged.mockRestore()
        }
    })

    it('keeps the latest review on the card behind any number of newer skipped or failed rows (W18)', async () => {
        // The plan from the earlier test is still there; the review rows below are this test's.
        const done = await admin.from('running_reviews').insert({
            user_id: userId, run_date: '2026-11-20', status: 'done', summary: 'The one that counts.', applied: [], started_at: '2026-11-20T06:00:00Z',
        })
        expect(done.error).toBeNull()
        const failed = await admin.from('running_reviews').insert(Array.from({ length: 6 }, (_, i) => ({
            user_id: userId, run_date: TODAY, status: 'failed_retryable', applied: [], started_at: `${TODAY}T0${i + 1}:00:00Z`,
        })))
        expect(failed.error).toBeNull()
        // The earlier test's done review ("Fine.", today 06:00) is newer than 20 Nov, so delete it first.
        await admin.from('running_reviews').delete().eq('user_id', userId).eq('summary', 'Fine.')

        const view = await loadRunningView(user, userId, TODAY, TZ)
        expect(view.review).toMatchObject({ summary: 'The one that counts.', status: expect.stringContaining("couldn't finish") })
    })
})
