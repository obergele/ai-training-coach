import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { lastTimeFrom, loadGenerationInputs, loadWorkouts, regeneratePlan } from './persist'
import type { Fitness, RunningPlanRow } from './types'

const stackIsUp = await checkStackIsUp()

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const TODAY = '2026-11-19'
const TZ = 'Europe/Helsinki'
const now = () => new Date('2026-11-19T07:30:00.000Z')

describe('lastTimeFrom', () => {
    const actual = (pace_at_hr: number | null, work_source: 'structure' | 'shape' | 'fallback' | null) =>
        ({ distance_km: 9, moving_seconds: 2700, pace_s_per_km: 300, avg_hr: 160, flags: [], pace_at_hr, work_source })

    it('takes the newest pace at HR per kind and environment, from structure or shape only (§6.4, R9)', () => {
        expect(lastTimeFrom([
            { kind: 'tempo', environment: 'outdoor', actual: actual(281, 'fallback') },
            { kind: 'tempo', environment: 'outdoor', actual: actual(276, 'shape') },
            { kind: 'tempo', environment: 'outdoor', actual: actual(290, 'structure') },
            { kind: 'intervals', environment: 'treadmill', actual: { ...actual(260, 'structure'), belt: true } },
            { kind: 'intervals', environment: 'outdoor', actual: null },
            { kind: 'race_pace', environment: 'outdoor', actual: actual(250, 'structure') },
        ])).toEqual({ tempo: { outdoor: 276 }, intervals: { treadmill: 260 } })
    })

    it("skips a treadmill session without belt speeds: Garmin's slow reading never sets the belt (treadmill belt speeds §7.3)", () => {
        expect(lastTimeFrom([
            { kind: 'tempo', environment: 'treadmill', actual: actual(330, 'structure') },
            { kind: 'tempo', environment: 'treadmill', actual: { ...actual(290, 'structure'), belt: true } },
            { kind: 'tempo', environment: 'outdoor', actual: actual(285, 'structure') },
        ])).toEqual({ tempo: { treadmill: 290, outdoor: 285 } })
    })
})

describe.skipIf(!stackIsUp)('regeneratePlan', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `running-plan-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    let plan: RunningPlanRow

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const inserted = await admin.from('running_plans').insert({
            user_id: userId, kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11',
            start_week: '2026-11-23', fitness: FITNESS,
            hr: { max: { value: 190, source: 'manual' }, lthr: { value: 172, source: 'manual' } },
        }).select('*').single()
        expect(inserted.error).toBeNull()
        plan = inserted.data as RunningPlanRow
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('reads recent volume by local date and the resting-HR median', async () => {
        const runs = [
            // 22:30 UTC on Sunday 15 November is 00:30 on Monday 16 November in Helsinki: this week, not the last four.
            { started_at: '2026-11-15T22:30:00Z', distance_km: 9 },
            { started_at: '2026-11-08T07:00:00Z', distance_km: 12 },
            { started_at: '2026-10-25T07:00:00Z', distance_km: 8 },
        ]
        for (const [i, r] of runs.entries()) {
            const { error } = await admin.from('garmin_activities').insert({ user_id: userId, garmin_activity_id: stamp + i, sport: 'running', ...r })
            expect(error).toBeNull()
        }
        for (const [date, resting_hr] of [['2026-11-17', 50], ['2026-11-18', 52], ['2026-11-19', 49], ['2026-11-10', 70]] as const) {
            const { error } = await admin.from('garmin_daily_metrics').insert({ user_id: userId, date, resting_hr })
            expect(error).toBeNull()
        }
        expect(await loadGenerationInputs(user, userId, TODAY, TZ)).toEqual({
            volume: { recent_weekly_km: 5, longest_30d_km: 12 },
            restingMedian: 50,
        })
    })

    it('writes the whole plan the first time, all planned', async () => {
        const result = await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        const rows = await loadWorkouts(user, userId, plan.id)
        // 8 summer weeks of 3 runs, 13 winter weeks of 2.
        expect(result).toMatchObject({ written: 50, deleted: 0 })
        expect(rows).toHaveLength(50)
        expect(rows.every(r => r.status === 'planned' && r.source === 'generator')).toBe(true)
        expect(rows.find(r => r.kind === 'race')).toMatchObject({ week_start: '2027-04-05', slot: 1, environment: 'outdoor', distance_km: 21.1 })
        const stamped = await admin.from('running_plans').select('generated_at').eq('id', plan.id).single()
        expect(stamped.data!.generated_at).toBe('2026-11-19T07:30:00+00:00')
    })

    it('keeps ids, never touches a completed row, and deletes the weeks a moved race no longer has', async () => {
        // Its own initial plan, so the test runs alone too; after the test above this rewrites the same rows.
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        const before = await loadWorkouts(user, userId, plan.id)
        const done = before.find(r => r.week_start === '2026-11-23' && r.slot === 1)!
        const marked = await admin.from('running_workouts').update({ status: 'completed', notes: 'ran it' }).eq('id', done.id)
        expect(marked.error).toBeNull()

        const moved: RunningPlanRow = { ...plan, race_date: '2027-03-28' }
        const updated = await admin.from('running_plans').update({ race_date: '2027-03-28' }).eq('id', plan.id)
        expect(updated.error).toBeNull()
        const result = await regeneratePlan(user, userId, moved, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        // Race week moves to 22 March and recovery to 29 March: 5 and 12 April lose their 6 rows.
        expect(result.deleted).toBe(6)

        const after = await loadWorkouts(user, userId, plan.id)
        expect(after.find(r => r.id === done.id)).toMatchObject({ status: 'completed', notes: 'ran it' })
        const kept = after.find(r => r.week_start === '2026-11-30' && r.slot === 2)!
        expect(kept.id).toBe(before.find(r => r.week_start === '2026-11-30' && r.slot === 2)!.id)
        expect(after.filter(r => r.week_start >= '2027-04-05')).toEqual([])
        expect(after.find(r => r.kind === 'race')).toMatchObject({ week_start: '2027-03-22', slot: 1 })
    })

    it('steers a later 3x10 by the pace at HR its last session held (§6.4, R9)', async () => {
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        const first = (await loadWorkouts(user, userId, plan.id)).find(r => r.week_start === '2026-11-23' && r.slot === 1)!
        expect(first).toMatchObject({ kind: 'tempo', environment: 'outdoor' })
        const done = await admin.from('running_workouts').update({
            status: 'completed',
            actual: { distance_km: 9, moving_seconds: 2700, pace_s_per_km: 300, avg_hr: 160, flags: [], pace_at_hr: 271, work_source: 'structure' },
        }).eq('id', first.id)
        expect(done.error).toBeNull()

        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-30', today: TODAY, timezone: TZ, now })
        const later = (await loadWorkouts(user, userId, plan.id)).filter(r => r.kind === 'tempo' && r.environment === 'outdoor' && r.week_start > '2026-11-23')
        expect(later.length).toBeGreaterThan(0)
        for (const r of later) expect(r.structure.segments.find(s => s.label === 'Main')!.steps[0].pace_s_per_km).toEqual([271, 271])
    })
})

describe.skipIf(!stackIsUp)('loadGenerationInputs after a race', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    let userId = ''

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('leaves a run matched to a race out of the longest run, and only out of that', async () => {
        const email = `running-plan-race-${stamp}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        const user = await signIn(email)
        const plan = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-23', fitness: FITNESS }).select('id').single()
        expect(plan.error).toBeNull()

        // The race 10 days ago, a 14 km long run 12 days ago.
        const raceId = stamp * 10 + 1
        for (const [id, started_at, distance_km] of [[raceId, '2026-11-09T08:00:00Z', 21.1], [raceId + 1, '2026-11-07T08:00:00Z', 14]] as const) {
            const { error } = await admin.from('garmin_activities').insert({ user_id: userId, garmin_activity_id: id, sport: 'running', started_at, distance_km })
            expect(error).toBeNull()
        }
        const race = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: plan.data!.id, week_start: '2026-11-09', slot: 1, phase: 'taper', environment: 'outdoor',
            kind: 'race', intensity: 'hard', distance_km: 21.1, est_minutes: 100, structure: { segments: [] }, title: 'Race', notes: '',
            status: 'completed', garmin_activity_id: raceId,
        })
        expect(race.error).toBeNull()

        // The weekly volume still counts the race: (21.1 + 14) / 4 = 8.8.
        expect((await loadGenerationInputs(user, userId, TODAY, TZ)).volume).toEqual({ recent_weekly_km: 8.8, longest_30d_km: 14 })
    })

    it('counts a corrected treadmill run at its belt distance (treadmill belt speeds §7.2)', async () => {
        const email = `running-plan-belt-${stamp}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const beltUserId = created.data.user!.id
        try {
            const user = await signIn(email)
            const { error } = await admin.from('garmin_activities').insert({
                user_id: beltUserId, garmin_activity_id: stamp * 10 + 7, sport: 'treadmill_running',
                started_at: '2026-11-07T08:00:00Z', distance_km: 14, belt_distance_km: 16,
            })
            expect(error).toBeNull()
            // One run of 16 belt km in the last four weeks: 16 / 4 = 4 a week.
            expect((await loadGenerationInputs(user, beltUserId, TODAY, TZ)).volume).toEqual({ recent_weekly_km: 4, longest_30d_km: 16 })
        } finally {
            await admin.auth.admin.deleteUser(beltUserId)
        }
    })
})
