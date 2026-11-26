import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { mapLaps } from '@/utils/garmin/mapping'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import { loadWorkouts, regeneratePlan } from '@/utils/running/plan/persist'
import type { Fitness, RunningPlanRow } from '@/utils/running/plan/types'
import { PLAN_CHANGED_WARNING, applyReviewOps, stableJson, stampReviewed, writeRunSignals } from './apply-ops'
import { planReviewOps, type ReviewContext } from './ops'
import { loadReviewData, loadUnreviewedMissedIds } from './review-load'

const stackIsUp = await checkStackIsUp()

const TZ = 'Europe/Helsinki'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const at = (iso: string) => () => new Date(iso)

describe('stableJson', () => {
    it('ignores key order, so jsonb\'s own order never reads as a change (R16)', () => {
        expect(stableJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(stableJson({ a: { c: null, d: [2, { x: 2, y: 1 }] }, b: 1 }))
        expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }))
    })
})

describe.skipIf(!stackIsUp)('the review\'s reads and writes', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    let nextId = stamp * 10

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    /** A user with a maintenance plan from Monday 2 November 2026, its first block generated. */
    async function withPlan(): Promise<{ user: SupabaseClient; userId: string; plan: RunningPlanRow }> {
        const email = `running-review-db-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const inserted = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-02', fitness: FITNESS }).select('*').single()
        expect(inserted.error).toBeNull()
        const user = await signIn(email)
        const plan = inserted.data as RunningPlanRow
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-02', today: '2026-11-02', timezone: TZ, now: at('2026-11-02T06:00:00Z') })
        return { user, userId, plan }
    }

    async function seedRunWithLaps(userId: string, startedAt: string, payload: unknown, extra: { sport?: string; belt_distance_km?: number } = {}): Promise<number> {
        const id = nextId++
        const activity = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running', distance_km: 7.3, duration_minutes: 54, laps_synced_at: startedAt, ...extra,
        })
        expect(activity.error).toBeNull()
        const laps = await admin.from('garmin_activity_laps').insert(mapLaps(userId, id, payload, startedAt))
        expect(laps.error).toBeNull()
        return id
    }

    it('reads unreviewed missed workouts, linked sessions, history with laps and kinds, and readiness', async () => {
        const { user, userId, plan } = await withPlan()
        const rows = await loadWorkouts(user, userId, plan.id)
        const missed = rows.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const intervals = rows.find(w => w.week_start === '2026-11-09' && w.slot === 1)!
        expect(intervals.kind).toBe('intervals')
        expect((await admin.from('running_workouts').update({ status: 'missed' }).eq('id', missed.id)).error).toBeNull()
        const run = await seedRunWithLaps(userId, '2026-11-10T06:00:00Z', splits4x4)
        expect((await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', intervals.id)).error).toBeNull()
        const type = await addActivityType(admin, userId, 'Run', 'RUN')
        const session = { planned_date: '2026-11-11', running_workout_id: intervals.id, intensity: 'easy', notes: 'Softened by your coach from 3×4 min. 40 min easy.', duration_minutes: 40 }
        expect((await admin.from('planned_sessions').insert({ user_id: userId, activity_type_id: type, planned_time: '07:00', source: 'agent', ...session })).error).toBeNull()
        expect((await admin.from('garmin_daily_metrics').insert({ user_id: userId, date: '2026-11-11', resting_hr: 48 })).error).toBeNull()

        expect(await loadUnreviewedMissedIds(user, userId, plan.id)).toEqual([missed.id])
        const data = await loadReviewData(user, userId, { plan, today: '2026-11-12', timezone: TZ, exclude: [] })
        expect(data.workouts).toHaveLength(rows.length)
        expect(data.sessions).toEqual([session])
        expect(data.history).toEqual([expect.objectContaining({ garmin_activity_id: run, date: '2026-11-10', sport: 'running', kind: 'intervals' })])
        expect(data.history[0].laps).toHaveLength(13)
        expect(data.history[0].laps[2]).toMatchObject({ lap_index: 3, duration_seconds: 240, avg_hr: 170, max_hr: 175, intensity_type: 'ACTIVE', wkt_step_index: 1 })
        expect(data.readiness).toEqual([expect.objectContaining({ date: '2026-11-11', resting_hr: 48 })])
        expect(data.restingMedian).toBe(48)
        expect(data.lastTime).toEqual({})

        // A run under review is not its own history.
        expect((await loadReviewData(user, userId, { plan, today: '2026-11-12', timezone: TZ, exclude: [run] })).history).toEqual([])
    })

    it('marks a past treadmill run corrected only when it carries a belt distance (treadmill belt speeds §7.3)', async () => {
        const { user, userId, plan } = await withPlan()
        const belted = await seedRunWithLaps(userId, '2026-11-03T16:00:00Z', splits4x4, { sport: 'treadmill_running', belt_distance_km: 8.1 })
        const plain = await seedRunWithLaps(userId, '2026-11-05T16:00:00Z', splits4x4, { sport: 'treadmill_running' })
        const data = await loadReviewData(user, userId, { plan, today: '2026-11-12', timezone: TZ, exclude: [] })
        const corrected = (id: number) => data.history.find(h => h.garmin_activity_id === id)!.corrected
        expect(corrected(belted)).toBe(true)
        expect(corrected(plain)).toBe(false)
    })

    it('writes the checked fitness, adjustments, regeneration and eases (R15)', async () => {
        const { user, userId, plan } = await withPlan()
        const workouts = await loadWorkouts(user, userId, plan.id)
        const easy = workouts.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const shorter = Math.round(easy.distance_km * 0.7 * 10) / 10
        const ctx: ReviewContext = {
            today: '2026-11-04', plan, hr: { max: 190, rest: 50, lthr: 172 }, volume: { recent_weekly_km: 20, longest_30d_km: 8 },
            lastTime: {}, workouts, sessions: [],
        }
        const ops = planReviewOps({
            assessment: 'a', rationale: 'r',
            operations: [
                { op: 'cutback_next_week', workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null },
                { op: 'ease_workout', workout_id: easy.id, to: 'shorter', distance_km: shorter, weeks: null, vdot_delta: null },
            ],
        }, ctx)
        expect(ops.violations).toEqual([])

        expect(await applyReviewOps(user, userId, ctx, ops, '2026-11-04T07:00:00.000Z')).toEqual({ applied: ops.applied, warning: null })
        const stored = await admin.from('running_plans').select('adjustments, fitness').eq('id', plan.id).single()
        expect(stored.data!.adjustments).toEqual({ restarts: ['2026-11-09'] })
        expect(stored.data!.fitness).toEqual(FITNESS)
        const after = await loadWorkouts(user, userId, plan.id)
        expect(after.find(w => w.id === easy.id)).toMatchObject({ source: 'review', distance_km: shorter, status: 'planned' })
        const nextWeek = after.filter(w => w.week_start === '2026-11-09')
        expect(nextWeek.map(w => w.source)).toEqual(['generator', 'generator', 'generator'])
        expect(nextWeek.map(w => w.id).sort()).toEqual(workouts.filter(w => w.week_start === '2026-11-09').map(w => w.id).sort())
    })

    it('leaves the plan\'s fitness and adjustments as they were when a workout write fails, so a retry starts from them', async () => {
        const { user, userId, plan } = await withPlan()
        const workouts = await loadWorkouts(user, userId, plan.id)
        const easy = workouts.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const ctx: ReviewContext = {
            today: '2026-11-04', plan, hr: { max: 190, rest: 50, lthr: 172 }, volume: { recent_weekly_km: 20, longest_30d_km: 8 },
            lastTime: {}, workouts, sessions: [],
        }
        const ops = planReviewOps({
            assessment: 'a', rationale: 'r',
            operations: [
                { op: 'cutback_next_week', workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null },
                { op: 'ease_workout', workout_id: easy.id, to: 'shorter', distance_km: Math.round(easy.distance_km * 0.7 * 10) / 10, weeks: null, vdot_delta: null },
            ],
        }, ctx)
        expect(ops.violations).toEqual([])
        expect(ops.adjustments).toEqual({ restarts: ['2026-11-09'] })
        // The kind CHECK refuses the ease's write, after the regeneration has landed.
        const failing = { ...ops, eases: ops.eases.map(e => ({ ...e, row: { ...e.row, kind: 'not_a_kind' as typeof e.row.kind } })) }

        await expect(applyReviewOps(user, userId, ctx, failing, '2026-11-04T07:00:00.000Z')).rejects.toThrow(/^running_workouts ease: /)
        const stored = await admin.from('running_plans').select('adjustments, fitness').eq('id', plan.id).single()
        expect(stored.data!.adjustments).toEqual({})
        expect(stored.data!.fitness).toEqual(FITNESS)
    })

    it('applies nothing when the plan changed during the review, and says so (R16)', async () => {
        const { user, userId, plan } = await withPlan()
        const workouts = await loadWorkouts(user, userId, plan.id)
        const ctx: ReviewContext = {
            today: '2026-11-04', plan, hr: { max: 190, rest: 50, lthr: 172 }, volume: { recent_weekly_km: 20, longest_30d_km: 8 },
            lastTime: {}, workouts, sessions: [],
        }
        const ops = planReviewOps({ assessment: 'a', rationale: 'r', operations: [{ op: 'cutback_next_week', workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null }] }, ctx)
        expect((await admin.from('running_plans').update({ fitness: { ...FITNESS, vdot: 46 } }).eq('id', plan.id)).error).toBeNull()

        expect(await applyReviewOps(user, userId, ctx, ops, '2026-11-04T07:00:00.000Z')).toEqual({ applied: [], warning: PLAN_CHANGED_WARNING })
        expect((await admin.from('running_plans').select('adjustments').eq('id', plan.id).single()).data!.adjustments).toEqual({})
    })

    it('writes signal flags onto a completed run, and stamps the runs and missed workouts a review covered', async () => {
        const { user, userId, plan } = await withPlan()
        const rows = await loadWorkouts(user, userId, plan.id)
        const done = rows.find(w => w.week_start === '2026-11-02' && w.slot === 1)!
        const missed = rows.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const run = await seedRunWithLaps(userId, '2026-11-03T06:00:00Z', splits4x4)
        expect((await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', done.id)).error).toBeNull()
        expect((await admin.from('running_workouts').update({ status: 'missed' }).eq('id', missed.id)).error).toBeNull()

        const actual = { distance_km: 7.3, moving_seconds: 3225, pace_s_per_km: 442, avg_hr: 150, flags: ['quality_short'], pace_at_hr: 297, work_source: 'structure' as const, softened: false }
        await writeRunSignals(user, userId, [{ workout_id: done.id, actual }], '2026-11-04T07:00:00.000Z')
        await stampReviewed(user, userId, { activities: [run], missed: [missed.id] }, '2026-11-04T07:00:00.000Z')

        expect((await loadWorkouts(user, userId, plan.id)).find(w => w.id === done.id)!.actual).toEqual(actual)
        const activity = await admin.from('garmin_activities').select('reviewed_at').eq('garmin_activity_id', run).single()
        expect(activity.data!.reviewed_at).toBe('2026-11-04T07:00:00+00:00')
        expect(await loadUnreviewedMissedIds(user, userId, plan.id)).toEqual([])
    })
})
