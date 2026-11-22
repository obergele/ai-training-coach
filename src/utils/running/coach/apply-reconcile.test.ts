import { describe, it, expect, afterAll, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadWorkouts, regeneratePlan } from '@/utils/running/plan/persist'
import type { Fitness, RunningPlanRow } from '@/utils/running/plan/types'
import { afterRaceLong } from '@/utils/running/plan/maintenance'
import { applyReconcile } from './apply-reconcile'

const stackIsUp = await checkStackIsUp()

const TZ = 'Europe/Helsinki'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const at = (iso: string) => () => new Date(iso)

describe.skipIf(!stackIsUp)('applyReconcile', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    let nextId = stamp * 10

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    /** A fresh user with a plan; each test owns one, because a user has one plan. */
    async function withPlan(fields: Partial<RunningPlanRow>): Promise<{ user: SupabaseClient; userId: string; plan: RunningPlanRow }> {
        const email = `running-reconcile-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const inserted = await admin.from('running_plans').insert({ user_id: userId, fitness: FITNESS, ...fields }).select('*').single()
        expect(inserted.error).toBeNull()
        return { user: await signIn(email), userId, plan: inserted.data as RunningPlanRow }
    }

    /** A running activity whose laps have synced, not yet reviewed. */
    async function seedRun(userId: string, startedAt: string, km: number, laps: { distance_m: number; duration_seconds: number; intensity_type?: string; wkt_step_index?: number }[] = []): Promise<number> {
        const id = nextId++
        const activity = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running',
            distance_km: km, duration_minutes: Math.round(km * 6), avg_hr: 150, laps_synced_at: startedAt,
        })
        expect(activity.error).toBeNull()
        if (laps.length > 0) {
            const rows = laps.map((l, i) => ({ user_id: userId, garmin_activity_id: id, lap_index: i + 1, moving_seconds: l.duration_seconds, ...l }))
            const { error } = await admin.from('garmin_activity_laps').insert(rows)
            expect(error).toBeNull()
        }
        return id
    }

    /** A running activity the lap sync has not reached yet (a failed lap fetch leaves it so). */
    async function seedUnsyncedRun(userId: string, startedAt: string, km: number): Promise<number> {
        const id = nextId++
        const activity = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running',
            distance_km: km, duration_minutes: Math.round(km * 6), avg_hr: 150,
        })
        expect(activity.error).toBeNull()
        return id
    }

    async function reviewedAt(userId: string, id: number): Promise<string | null> {
        const { data } = await admin.from('garmin_activities').select('reviewed_at').eq('user_id', userId).eq('garmin_activity_id', id).single()
        return (data?.reviewed_at as string | null) ?? null
    }

    async function planRow(userId: string) {
        const { data } = await admin.from('running_plans').select('*').eq('user_id', userId).single()
        return data as RunningPlanRow
    }

    it('matches a run and marks the rest of an ended week missed, stamping nothing; a replay matches the same row', async () => {
        // An anchor three days before the run: no detraining gap.
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-16', fitness: { ...FITNESS, date: '2026-11-15' } })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-16', today: '2026-11-16', timezone: TZ, now: at('2026-11-16T06:00:00Z') })
        const week = (await loadWorkouts(user, userId, plan.id)).filter(w => w.week_start === '2026-11-16')
        const long = week.find(w => w.slot === 2)!
        const run = await seedRun(userId, '2026-11-18T06:00:00Z', long.distance_km)

        const first = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(first.activities).toEqual([run])
        expect(first.applied).toEqual([
            { step: 'match', garmin_activity_id: run, workout_id: long.id, via: 'week' },
            { step: 'missed', workout_id: week.find(w => w.slot === 1)!.id },
            { step: 'missed', workout_id: week.find(w => w.slot === 3)!.id },
        ])
        const after = (await loadWorkouts(user, userId, plan.id)).filter(w => w.week_start === '2026-11-16')
        expect(after.map(w => [w.slot, w.status])).toEqual([[1, 'missed'], [2, 'completed'], [3, 'missed']])
        expect(after.find(w => w.slot === 2)).toMatchObject({ garmin_activity_id: run, actual: { distance_km: long.distance_km, avg_hr: 150, flags: [] } })
        expect(first.runs).toEqual([expect.objectContaining({ garmin_activity_id: run, workout_id: long.id, date: '2026-11-18' })])
        expect(await reviewedAt(userId, run)).toBeNull() // The review stamps it (R20).

        const second = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T07:00:00Z') })
        // The run is still unreviewed, so the replay matches it to the row that already carries it.
        expect(second).toMatchObject({ applied: [{ step: 'match', garmin_activity_id: run, workout_id: long.id, via: 'existing' }], activities: [run] })
    })

    it('marks nothing missed in a week whose run is still waiting for its laps, and does once they arrive', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-16', fitness: { ...FITNESS, date: '2026-11-15' } })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-16', today: '2026-11-16', timezone: TZ, now: at('2026-11-16T06:00:00Z') })
        const week = (await loadWorkouts(user, userId, plan.id)).filter(w => w.week_start === '2026-11-16')
        const long = week.find(w => w.slot === 2)!
        const run = await seedUnsyncedRun(userId, '2026-11-18T06:00:00Z', long.distance_km)

        const waiting = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(waiting).toMatchObject({ applied: [], activities: [], runs: [] })
        expect((await loadWorkouts(user, userId, plan.id)).filter(w => w.week_start === '2026-11-16').map(w => w.status)).toEqual(['planned', 'planned', 'planned'])

        const synced = await admin.from('garmin_activities').update({ laps_synced_at: '2026-11-27T05:00:00Z' }).eq('user_id', userId).eq('garmin_activity_id', run)
        expect(synced.error).toBeNull()
        const arrived = await applyReconcile(user, userId, { plan, today: '2026-11-27', timezone: TZ, hrChanged: false, now: at('2026-11-27T06:00:00Z') })
        expect(arrived.applied).toEqual([
            { step: 'match', garmin_activity_id: run, workout_id: long.id, via: 'week' },
            { step: 'missed', workout_id: week.find(w => w.slot === 1)!.id },
            { step: 'missed', workout_id: week.find(w => w.slot === 3)!.id },
        ])
    })

    it('re-anchors on a time trial found through its planned session, and regenerates from next Monday', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-06-27', start_week: '2026-11-23' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        const before = await loadWorkouts(user, userId, plan.id)
        const trial = before.find(w => w.week_start === '2026-11-23' && w.slot === 1)!
        await admin.from('running_workouts').update({ kind: 'time_trial' }).eq('id', trial.id)
        const type = await admin.from('activity_types').insert({ user_id: userId, name: `Run ${stamp}`, has_distance: true }).select('id').single()
        const session = await admin.from('planned_sessions').insert({ user_id: userId, activity_type_id: type.data!.id, planned_date: '2026-11-25', running_workout_id: trial.id })
        expect(session.error).toBeNull()
        const laps = [
            { distance_m: 2000, duration_seconds: 700, intensity_type: 'WARMUP', wkt_step_index: 0 },
            ...[1, 2, 3, 4, 5].map(() => ({ distance_m: 1000, duration_seconds: 270, intensity_type: 'ACTIVE', wkt_step_index: 1 })),
            { distance_m: 1500, duration_seconds: 540, intensity_type: 'COOLDOWN', wkt_step_index: 2 },
        ]
        const run = await seedRun(userId, '2026-11-25T06:00:00Z', 8.5, laps)

        const out = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(out.applied).toEqual([
            { step: 'match', garmin_activity_id: run, workout_id: trial.id, via: 'session' },
            { step: 'reanchor', garmin_activity_id: run, source: 'time_trial', vdot_from: 45, vdot_to: 43.4 },
            { step: 'regenerate', from_week: '2026-11-30' },
        ])
        expect((await planRow(userId)).fitness).toEqual({
            vdot: 43.4, source: 'time_trial', distance_m: 5000, seconds: 1350, date: '2026-11-25', confidence: 'high',
            last_raise_on: null, last_reanchor_on: '2026-11-26', last_detrain_on: null,
        })
        const after = await loadWorkouts(user, userId, plan.id)
        const quality = (rows: typeof after) => rows.find(w => w.week_start === '2026-11-30' && w.slot === 1)!
        // The same row, rewritten at the slower VDOT: same id, fewer kilometres in the same minutes.
        expect(quality(after).id).toBe(quality(before).id)
        expect(quality(after).distance_km).toBeLessThan(quality(before).distance_km)
        expect(after.find(w => w.id === trial.id)).toMatchObject({ status: 'completed', garmin_activity_id: run })
    })

    it('turns the plan into maintenance once the race is run', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '5k', goal_seconds: 1400, race_date: '2026-11-29', start_week: '2026-11-23', adjustments: { hold: { from_week: '2026-11-23', until_week: '2026-11-30', km: 20, long_km: 8 } } })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        const run = await seedRun(userId, '2026-11-29T08:00:00Z', 5, [{ distance_m: 5000, duration_seconds: 1350 }])

        const out = await applyReconcile(user, userId, { plan, today: '2026-11-30', timezone: TZ, hrChanged: false, now: at('2026-11-30T12:00:00Z') })
        expect(out.applied).toContainEqual({ step: 'match', garmin_activity_id: run, workout_id: expect.any(String), via: 'week' })
        expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
        expect(await planRow(userId)).toMatchObject({
            kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-12-07',
            fitness: { vdot: 43.4, source: 'race', date: '2026-11-29' },
        })
        // A change of kind clears the race plan's adjustments (R2), and records the after-race cap (W14).
        expect((await planRow(userId)).adjustments).toEqual({ after_race: { peak_long_km: expect.any(Number), week: '2026-12-07' } })
        const rows = await loadWorkouts(user, userId, plan.id)
        expect(rows.filter(w => w.week_start >= '2026-12-07').map(w => [w.week_start, w.slot, w.phase])).toEqual([
            ['2026-12-07', 1, 'maintenance_distance'], ['2026-12-07', 2, 'maintenance_distance'],
            ['2026-12-14', 1, 'maintenance_distance'], ['2026-12-14', 2, 'maintenance_distance'],
            ['2026-12-21', 1, 'maintenance_distance'], ['2026-12-21', 2, 'maintenance_distance'],
            ['2026-12-28', 1, 'maintenance_distance'], ['2026-12-28', 2, 'maintenance_distance'],
        ])
        // The recovery week the race plan wrote stays.
        expect(rows.filter(w => w.week_start === '2026-11-30').map(w => w.kind)).toEqual(['recovery', 'recovery'])
    })

    it('keeps the after-race cap when the first maintenance week is regenerated before it starts (W14)', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '5k', goal_seconds: 1400, race_date: '2026-11-29', start_week: '2026-11-23' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        // An unmatched 14 km run inside the 30 days, so the longest run exceeds the cap and the cap binds.
        await seedRun(userId, '2026-11-16T08:00:00Z', 14)
        await seedRun(userId, '2026-11-29T08:00:00Z', 5, [{ distance_m: 5000, duration_seconds: 1350 }])
        await applyReconcile(user, userId, { plan, today: '2026-11-30', timezone: TZ, hrChanged: false, now: at('2026-11-30T12:00:00Z') })
        const longOf = async () => (await loadWorkouts(user, userId, plan.id)).find(w => w.week_start === '2026-12-07' && w.slot === 2)!.distance_km
        const capped = await longOf()
        const peak = ((await planRow(userId)).adjustments as { after_race: { peak_long_km: number } }).after_race.peak_long_km
        expect(capped).toBeLessThanOrEqual(afterRaceLong(peak))

        // Two days later an HR change regenerates from next Monday, the maintenance plan's first week.
        await regeneratePlan(user, userId, await planRow(userId), { fromWeek: '2026-12-07', today: '2026-12-02', timezone: TZ, now: at('2026-12-02T06:00:00Z') })
        expect(await longOf()).toBe(capped)
    })

    it('a retry after a crash before the stamp replays nothing: the after-race block and the anchor survive', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '5k', goal_seconds: 1400, race_date: '2026-11-29', start_week: '2026-11-23' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        const run = await seedRun(userId, '2026-11-29T08:00:00Z', 5, [{ distance_m: 5000, duration_seconds: 1350 }])
        const first = await applyReconcile(user, userId, { plan, today: '2026-11-30', timezone: TZ, hrChanged: false, now: at('2026-11-30T12:00:00Z') })
        expect(first.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })

        const snapshot = async () => (await loadWorkouts(user, userId, plan.id))
            .map(w => ({ id: w.id, week_start: w.week_start, slot: w.slot, kind: w.kind, distance_km: w.distance_km, status: w.status }))
        const rowsBefore = await snapshot()
        const stored = await planRow(userId)
        // The crash: everything was written, the stamp was not.
        const unstamp = await admin.from('garmin_activities').update({ reviewed_at: null }).eq('user_id', userId).eq('garmin_activity_id', run)
        expect(unstamp.error).toBeNull()
        expect(await reviewedAt(userId, run)).toBeNull()

        const retry = await applyReconcile(user, userId, { plan: stored, today: '2026-11-30', timezone: TZ, hrChanged: false, now: at('2026-11-30T13:00:00Z') })
        expect(await snapshot()).toEqual(rowsBefore)
        expect(retry.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: run, reason: 'already anchored' })
        expect(retry.applied.some(s => s.step === 'maintenance')).toBe(false)
        expect((await planRow(userId)).fitness).toEqual(stored.fitness)
        expect(await reviewedAt(userId, run)).toBeNull()
    })

    it('adds a maintenance block when fewer than two weeks of planned workouts remain', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'maintenance', start_week: '2026-11-02' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-02', today: '2026-11-02', timezone: TZ, now: at('2026-11-02T06:00:00Z') })

        const out = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(out.applied.filter(s => s.step === 'missed')).toHaveLength(9)
        expect(out.applied.at(-1)).toEqual({ step: 'extend', from_week: '2026-11-30' })
        const rows = await loadWorkouts(user, userId, plan.id)
        expect([...new Set(rows.filter(w => w.week_start >= '2026-11-30').map(w => `${w.week_start} ${w.phase}`))]).toEqual([
            '2026-11-30 maintenance_pace', '2026-12-07 maintenance_pace', '2026-12-14 maintenance_pace', '2026-12-21 maintenance_pace',
        ])
    })

    it('regenerates from next Monday when the stage stored new HR values', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-01-31', start_week: '2026-11-30' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-30', today: '2026-11-26', timezone: TZ, now: at('2026-11-26T06:00:00Z') })
        const withHr: RunningPlanRow = { ...plan, hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } } }

        const out = await applyReconcile(user, userId, { plan: withHr, today: '2026-11-26', timezone: TZ, hrChanged: true, now: at('2026-11-26T06:00:00Z') })
        expect(out).toMatchObject({ applied: [{ step: 'regenerate', from_week: '2026-11-30' }], activities: [], runs: [] })
        const tempo = (await loadWorkouts(user, userId, plan.id)).find(w => w.kind === 'tempo')!
        expect(tempo.notes).toContain('158–167 bpm')
    })

    it('reports the steps it decided before a write fails (R20)', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-16', fitness: { ...FITNESS, date: '2026-11-15' } })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-16', today: '2026-11-16', timezone: TZ, now: at('2026-11-16T06:00:00Z') })
        const progress = { applied: [] as Awaited<ReturnType<typeof applyReconcile>>['applied'] }
        // Every running_workouts update now writes an impossible date, so the first write (the missed one) fails (22007).
        const realFrom = user.from.bind(user)
        const spy = vi.spyOn(user, 'from').mockImplementation((table: string) => {
            const builder = realFrom(table)
            if (table === 'running_workouts') {
                const realUpdate = builder.update.bind(builder)
                vi.spyOn(builder, 'update').mockImplementation(() => realUpdate({ week_start: 'not a date' }))
            }
            return builder
        })
        try {
            await expect(applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z'), progress }))
                .rejects.toThrow(/^running_workouts missed: /)
            expect(progress.applied.filter(s => s.step === 'missed')).toHaveLength(3)
        } finally {
            spy.mockRestore()
        }
    })
})
