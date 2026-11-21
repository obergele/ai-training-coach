import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { PlanInvariantError } from './generate'
import { loadWorkouts } from './persist'
import { NEEDS_RESULT, NO_PLAN, saveErrorCode, saveFitness, saveGoal, startMaintenancePlan, type SaveContext } from './save'
import type { Fitness, ManualResult, RunningPlanRow } from './types'

const stackIsUp = await checkStackIsUp()

// Wednesday 18 November 2026, 10:00 in Helsinki: the plan starts this week (§6.1).
const CTX: SaveContext = { today: '2026-11-18', timezone: 'Europe/Helsinki', now: () => new Date('2026-11-18T08:00:00Z') }
const RESULT: ManualResult = { distance_m: 5000, seconds: 1340, date: '2026-11-08' }
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

describe('saveErrorCode', () => {
    it('passes a database step through and reduces anything else to its name', () => {
        expect(saveErrorCode(new Error('running_plans upsert: 23505'))).toBe('running_plans upsert: 23505')
        expect(saveErrorCode(new Error('boom with spaces and a payload {"hr":190}'))).toBe('unexpected: Error')
        expect(saveErrorCode(new PlanInvariantError(['x']))).toBe('unexpected: PlanInvariantError')
        expect(saveErrorCode('nope')).toBe('unexpected: unknown')
    })
})

describe.skipIf(!stackIsUp)('saving the Running tab', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    let nextActivity = stamp * 10

    async function makeUser(): Promise<{ user: SupabaseClient; userId: string }> {
        const email = `running-save-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        users.push(created.data.user!.id)
        return { user: await signIn(email), userId: created.data.user!.id }
    }

    async function seedRun(userId: string, startedAt: string, km: number): Promise<number> {
        const id = nextActivity++
        const { error } = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running', distance_km: km, duration_minutes: Math.round(km * 6),
        })
        expect(error).toBeNull()
        return id
    }

    async function planRow(userId: string): Promise<RunningPlanRow | null> {
        const { data, error } = await admin.from('running_plans').select('*').eq('user_id', userId).maybeSingle()
        expect(error).toBeNull()
        return data as RunningPlanRow | null
    }

    async function reviewedAt(userId: string, id: number): Promise<string | null> {
        const { data } = await admin.from('garmin_activities').select('reviewed_at').eq('user_id', userId).eq('garmin_activity_id', id).single()
        return (data?.reviewed_at as string | null) ?? null
    }

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('creates a race plan from a result: this week, every earlier run stamped reviewed, the short-plan warning (B6, B11)', async () => {
        const { user, userId } = await makeUser()
        const before = await seedRun(userId, '2026-11-14T08:00:00Z', 8)
        const inWeek = await seedRun(userId, '2026-11-16T05:00:00Z', 6)

        const out = await saveGoal(user, userId, { distance: 'half', goal_seconds: 6300, race_date: '2027-01-10', result: RESULT }, CTX)

        expect(out).toEqual({ ok: true, warning: 'Only 8 weeks to race day: a half-marathon plan wants at least 10. The base phase is shortened first.' })
        const plan = (await planRow(userId))!
        expect(plan).toMatchObject({
            kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-01-10', start_week: '2026-11-16',
            manual_result: RESULT, fitness: { source: 'manual', confidence: 'high', date: '2026-11-08' },
        })
        expect(await reviewedAt(userId, before)).not.toBeNull()
        expect(await reviewedAt(userId, inWeek)).toBeNull()
        const rows = await loadWorkouts(user, userId, plan.id)
        expect(rows[0].week_start).toBe('2026-11-16')
        expect(rows.filter(r => r.kind === 'race').map(r => [r.week_start, r.slot])).toEqual([['2027-01-04', 1]])
    })

    it('refuses to create a plan with no result and no race prediction, and writes nothing', async () => {
        const { user, userId } = await makeUser()
        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2027-03-07', result: null }, CTX)).toEqual({ error: NEEDS_RESULT })
        expect(await planRow(userId)).toBeNull()
    })

    it("starts a maintenance plan from Garmin's latest race prediction, skipping a newer row without one", async () => {
        const { user, userId } = await makeUser()
        const metrics = await admin.from('garmin_daily_metrics').insert([
            { user_id: userId, date: '2026-11-17', race_pred_5k_seconds: 1290, race_pred_10k_seconds: 2690, race_pred_half_seconds: 5950 },
            { user_id: userId, date: '2026-11-18', resting_hr: 50 },
        ])
        expect(metrics.error).toBeNull()

        expect(await startMaintenancePlan(user, userId, { result: null }, CTX)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({
            kind: 'maintenance', start_week: '2026-11-16',
            fitness: { source: 'race_predictor', confidence: 'low', distance_m: 21097.5, seconds: 6069, date: '2026-11-17' },
        })
    })

    it('a goal change keeps the start and the fitness, regenerates from the first open week, refuses an earlier race day; "No race" then restarts as maintenance (B5–B7, B10)', async () => {
        const { user, userId } = await makeUser()
        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: RESULT }, CTX)).toEqual({ ok: true })
        const plan = (await planRow(userId))!
        const rows = await loadWorkouts(user, userId, plan.id)
        const monday = rows.find(r => r.week_start === '2026-11-16' && r.slot === 1)!
        const run = await seedRun(userId, '2026-11-16T05:00:00Z', 9)
        const done = await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', monday.id)
        expect(done.error).toBeNull()
        const restOfThisWeek = rows.filter(r => r.week_start === '2026-11-16' && r.slot !== 1).map(r => [r.id, r.distance_km, r.title])

        // The goal changes: a later race, a faster time.
        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6000, race_date: '2027-05-09', result: { distance_m: 10000, seconds: 2700, date: '2026-11-15' } }, CTX)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({ goal_seconds: 6000, race_date: '2027-05-09', start_week: '2026-11-16', fitness: plan.fitness })
        const after = await loadWorkouts(user, userId, plan.id)
        expect(after.find(r => r.id === monday.id)).toMatchObject({ status: 'completed', garmin_activity_id: run })
        expect(after.filter(r => r.week_start === '2026-11-16' && r.slot !== 1).map(r => [r.id, r.distance_km, r.title])).toEqual(restOfThisWeek)
        expect(after.filter(r => r.kind === 'race').map(r => r.week_start)).toEqual(['2027-05-03'])

        // This week holds a completed run, so a race this Sunday cannot go in.
        expect(await saveGoal(user, userId, { distance: '5k', goal_seconds: 1300, race_date: '2026-11-22', result: null }, CTX)).toEqual({
            error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.',
        })

        // "No race": maintenance from next Monday, one block, the race plan's future gone.
        expect(await startMaintenancePlan(user, userId, { result: null }, CTX)).toEqual({ ok: true })
        const maintenance = (await planRow(userId))!
        expect(maintenance).toMatchObject({ kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-11-23', fitness: plan.fitness })
        const future = (await loadWorkouts(user, userId, plan.id)).filter(r => r.week_start >= '2026-11-23')
        expect([...new Set(future.map(r => r.week_start))]).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'])
        expect(future.every(r => r.phase.startsWith('maintenance'))).toBe(true)

        // A change of kind stamps nothing (B11): the run before the new start is still unreviewed.
        expect(await reviewedAt(userId, run)).toBeNull()

        // Again: nothing to do.
        expect(await startMaintenancePlan(user, userId, { result: null }, { ...CTX, now: () => new Date('2026-11-18T09:00:00Z') })).toEqual({ ok: true })
        expect((await planRow(userId))!.generated_at).toBe(maintenance.generated_at)
    })

    it('refuses a new goal once race week has started, and both saves from race day until the race is recorded, writing nothing (final review FIX 1)', async () => {
        const { user, userId } = await makeUser()
        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2026-11-29', result: RESULT }, CTX)).toMatchObject({ ok: true })
        const plan = (await planRow(userId))!
        const tuesday = (await loadWorkouts(user, userId, plan.id)).find(r => r.week_start === '2026-11-23' && r.kind !== 'race')!
        const run = await seedRun(userId, '2026-11-24T05:00:00Z', 6)
        const done = await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', tuesday.id)
        expect(done.error).toBeNull()
        const moved = { distance: '10k' as const, goal_seconds: 2700, race_date: '2026-12-13', result: null }

        const wednesday = { ...CTX, today: '2026-11-25', now: () => new Date('2026-11-25T08:00:00Z') }
        expect(await saveGoal(user, userId, moved, wednesday)).toEqual({
            error: "Your race week has started, so the race can't change now. Tap No race first, then save your new goal.",
        })
        const unrecorded = { error: "Your race on Sun 29 Nov hasn't been recorded yet. Set your next goal once the morning review has recorded it." }
        for (const today of ['2026-11-29', '2026-11-30']) {
            const ctx = { ...CTX, today, now: () => new Date(`${today}T08:00:00Z`) }
            expect(await saveGoal(user, userId, moved, ctx)).toEqual(unrecorded)
            expect(await startMaintenancePlan(user, userId, { result: null }, ctx)).toEqual(unrecorded)
        }
        expect(await planRow(userId)).toEqual(plan)

        // No race stays open while the race is still ahead: the maintenance generation counts no race.
        expect(await startMaintenancePlan(user, userId, { result: null }, wednesday)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({ kind: 'maintenance', start_week: '2026-11-30' })
    })

    it("starts a second race after a completed one, keeping the old race as history (B5)", async () => {
        const { user, userId } = await makeUser()
        const raced = await seedRun(userId, '2026-10-11T07:00:00Z', 10)
        const inserted = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-10-19', fitness: FITNESS })
            .select('id').single()
        expect(inserted.error).toBeNull()
        const planId = inserted.data!.id as string
        const old = (slot: number, kind: string, km: number, status: string, garmin_activity_id: number | null = null) => ({
            user_id: userId, plan_id: planId, week_start: '2026-10-05', slot, phase: 'taper', environment: 'outdoor', kind,
            intensity: kind === 'race' ? 'hard' : 'easy', distance_km: km, est_minutes: Math.round(km * 6),
            structure: { segments: [] }, title: kind, notes: '', status, garmin_activity_id, source: 'generator',
        })
        const history = await admin.from('running_workouts').insert([
            old(1, 'race', 10, 'completed', raced), old(2, 'easy_strides', 5, 'completed'), old(3, 'easy', 4, 'missed'),
        ])
        expect(history.error).toBeNull()

        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2640, race_date: '2027-03-07', result: null }, CTX)).toEqual({ ok: true })
        const rows = await loadWorkouts(user, userId, planId)
        expect(rows.filter(r => r.kind === 'race').map(r => [r.week_start, r.status])).toEqual([['2026-10-05', 'completed'], ['2027-03-01', 'planned']])
    })

    it('saves HR alone without touching the fitness, re-anchors on a new result, and refuses without a plan (B8, B9)', async () => {
        const { user, userId } = await makeUser()
        expect(await saveFitness(user, userId, { result: null, max_hr: 190, rest_hr: null, lthr: null }, CTX)).toEqual({ error: NO_PLAN })

        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2027-03-07', result: RESULT }, CTX)).toEqual({ ok: true })
        // The stage detrained the plan since, and Garmin and the owner each gave an HR value.
        const detrained = { ...(await planRow(userId))!.fitness, vdot: 41, last_detrain_on: '2026-11-17' }
        const staged = await admin.from('running_plans')
            .update({ fitness: detrained, hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 175, source: 'manual' } } })
            .eq('user_id', userId)
        expect(staged.error).toBeNull()

        const later = { ...CTX, now: () => new Date('2026-11-18T09:00:00Z') }
        expect(await saveFitness(user, userId, { result: RESULT, max_hr: null, rest_hr: 52, lthr: null }, later)).toEqual({ ok: true })
        const hrOnly = (await planRow(userId))!
        expect(hrOnly.fitness).toEqual(detrained)
        expect(hrOnly.hr).toEqual({ max: { value: 190, source: 'garmin' }, rest: { value: 52, source: 'manual' } })
        expect(hrOnly.generated_at).toBe('2026-11-18T09:00:00+00:00')

        const newer: ManualResult = { distance_m: 10_000, seconds: 2760, date: '2026-11-15' }
        expect(await saveFitness(user, userId, { result: newer, max_hr: null, rest_hr: 52, lthr: null }, later)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({
            manual_result: newer,
            fitness: { source: 'manual', distance_m: 10_000, seconds: 2760, date: '2026-11-15', last_detrain_on: '2026-11-17' },
        })
    })

    it("keeps a review's adjustments through a goal change and clears them on a change of kind (R2)", async () => {
        const { user, userId } = await makeUser()
        await seedRun(userId, '2026-11-10T08:00:00Z', 8)
        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: RESULT }, CTX)).toMatchObject({ ok: true })
        const adjustments = { rhythm_from: '2026-12-07' }
        expect((await admin.from('running_plans').update({ adjustments }).eq('user_id', userId)).error).toBeNull()

        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6200, race_date: '2027-04-11', result: null }, CTX)).toMatchObject({ ok: true })
        expect((await planRow(userId))!.adjustments).toEqual(adjustments)

        expect(await startMaintenancePlan(user, userId, { result: null }, CTX)).toMatchObject({ ok: true })
        expect((await planRow(userId))!.adjustments).toEqual({})
    })
})
