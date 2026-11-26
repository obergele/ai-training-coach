import { describe, it, expect, afterAll } from 'vitest'
import { checkStackIsUp, makeAdminClient } from '@/test/competition-fixtures'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import type { WorkoutActual } from '@/utils/running/plan/types'
import { makeBeltSetup, mps, OPTS, STEPS } from './__fixtures__/belt-db'
import { applyBeltEntry } from './apply'
import { matchSteps } from './match'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('applyBeltEntry (treadmill belt speeds §6)', () => {
    const admin = makeAdminClient()
    const { users, nextRunId, setup, lapsOf, activityOf } = makeBeltSetup(admin, Date.now())

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it("applies a planned workout's speeds to the one treadmill run on its day", async () => {
        const { user, userId, runIds, ref } = await setup()
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'applied', garmin_activity_id: runIds[0] })

        const mapped = mapLaps(userId, runIds[0], splits3x10, 'x')
        const match = matchSteps(STEPS, mapped)
        if (!match.ok) throw new Error('fixture does not match')
        const laps = await lapsOf(userId, runIds[0])
        for (const lap of laps) {
            const kmh = match.speeds.get(lap.lap_index) ?? null
            expect(lap.belt_speed_mps).toBe(kmh === null ? null : mps(kmh))
        }
        const metres = mapped.reduce((sum, l) => {
            const kmh = match.speeds.get(l.lap_index) ?? null
            return sum + (kmh === null ? (l.distance_m ?? 0) : Math.round(mps(kmh) * (l.duration_seconds ?? 0) * 10) / 10)
        }, 0)
        expect((await activityOf(userId, runIds[0])).belt_distance_km).toBe(Math.round(metres / 10) / 100)
        // Garmin's own column is never written (D8).
        expect((await activityOf(userId, runIds[0])).distance_km).toBe(7.3)

        const entry = await admin.from('treadmill_belt_entries').select('garmin_activity_id, applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toMatchObject({ garmin_activity_id: runIds[0], apply_error: null })
        expect(entry.data!.applied_at).not.toBeNull()
    })

    it('gives the same rows when applied twice', async () => {
        const { user, userId, runIds, ref } = await setup()
        await applyBeltEntry(user, userId, ref, OPTS)
        const once = { laps: await lapsOf(userId, runIds[0]), activity: await activityOf(userId, runIds[0]) }
        await applyBeltEntry(user, userId, { ...ref, garmin_activity_id: runIds[0] }, OPTS)
        expect({ laps: await lapsOf(userId, runIds[0]), activity: await activityOf(userId, runIds[0]) }).toEqual(once)
    })

    it('leaves the entry Saved while no run is in yet', async () => {
        const { user, userId, ref } = await setup({ runs: 0 })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'saved' })
        const entry = await admin.from('treadmill_belt_entries').select('applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toEqual({ applied_at: null, apply_error: null })
    })

    it('refuses two treadmill runs on the scheduled day, and writes no lap', async () => {
        const { user, userId, runIds, ref } = await setup({ runs: 2 })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'error', error: 'two treadmill runs on that day' })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null)).toBe(true)
        const entry = await admin.from('treadmill_belt_entries').select('apply_error').eq('id', ref.id).single()
        expect(entry.data!.apply_error).toBe('two treadmill runs on that day')
    })

    it("does not claim the day's treadmill run when another workout already holds it", async () => {
        const { user, userId, planId, runIds, ref } = await setup()
        const other = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: planId, week_start: '2026-12-07', slot: 2, phase: 'maintenance_distance',
            environment: 'treadmill', kind: 'easy', intensity: 'easy', distance_km: 5, est_minutes: 35, structure: {}, title: 'Easy', notes: '',
            status: 'completed', garmin_activity_id: runIds[0], actual: { distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: [] },
        })
        expect(other.error).toBeNull()
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'saved' })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null)).toBe(true)
        const entry = await admin.from('treadmill_belt_entries').select('applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toEqual({ applied_at: null, apply_error: null })
    })

    it('leaves updated_at (last saved by the owner) alone when it records an error', async () => {
        const { user, userId, ref } = await setup({ runs: 2 })
        const before = await admin.from('treadmill_belt_entries').select('updated_at').eq('id', ref.id).single()
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toMatchObject({ status: 'error' })
        const after = await admin.from('treadmill_belt_entries').select('updated_at').eq('id', ref.id).single()
        expect(after.data!.updated_at).toBe(before.data!.updated_at)
    })

    it('writes nothing to laps or activity when the laps carry no workout steps', async () => {
        const { user, userId, runIds, ref } = await setup({ payload: splitsOutdoor })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'error', error: "the run's laps carry no workout steps" })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null)).toBe(true)
        expect((await activityOf(userId, runIds[0])).belt_distance_km).toBeNull()
    })

    it("recalculates a completed run's stored numbers and keeps its verdict and the plan's fitness (D7)", async () => {
        const actual: WorkoutActual = {
            distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: ['quality_strong'],
            pace_at_hr: 999, work_source: 'structure', softened: false,
        }
        const { user, userId, planId, workoutId, runIds, ref } = await setup({ actual })
        const before = await admin.from('running_plans').select('fitness').eq('id', planId).single()
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'applied', garmin_activity_id: runIds[0] })

        const row = await admin.from('running_workouts').select('actual').eq('id', workoutId).single()
        const after = row.data!.actual as WorkoutActual
        expect(after.distance_km).toBe((await activityOf(userId, runIds[0])).belt_distance_km)
        expect(after).toMatchObject({ flags: ['quality_strong'], softened: false, belt: true, work_source: 'structure' })
        expect(after.pace_at_hr).not.toBe(999)
        expect(typeof after.pace_at_hr).toBe('number')
        expect((await admin.from('running_plans').select('fitness').eq('id', planId).single()).data).toEqual(before.data)
    })

    it('clears the run an entry moves away from', async () => {
        const { user, userId, runIds, ref } = await setup()
        const old = nextRunId()
        expect((await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: old, started_at: '2026-12-05T15:00:00Z', sport: 'treadmill_running', distance_km: 5, laps_synced_at: '2026-12-05T15:00:00Z', belt_distance_km: 5.5,
        })).error).toBeNull()
        expect((await admin.from('garmin_activity_laps').insert({ user_id: userId, garmin_activity_id: old, lap_index: 1, duration_seconds: 1800, distance_m: 5000, belt_speed_mps: 3.056 })).error).toBeNull()

        expect(await applyBeltEntry(user, userId, { ...ref, garmin_activity_id: old }, OPTS)).toEqual({ status: 'applied', garmin_activity_id: runIds[0] })
        expect((await activityOf(userId, old)).belt_distance_km).toBeNull()
        expect((await lapsOf(userId, old))[0].belt_speed_mps).toBeNull()
    })

    it("leaves no correction behind when a later save can no longer match the run it was applied to (§6.3, roborev review 426)", async () => {
        const actual: WorkoutActual = {
            distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: ['quality_strong'],
            pace_at_hr: 999, work_source: 'structure', softened: false,
        }
        const { user, userId, workoutId, runIds, ref } = await setup({ actual })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toMatchObject({ status: 'applied' })
        expect((await admin.from('garmin_activity_laps').update({ wkt_step_index: null }).eq('user_id', userId).eq('garmin_activity_id', runIds[0])).error).toBeNull()

        expect(await applyBeltEntry(user, userId, { ...ref, garmin_activity_id: runIds[0] }, OPTS))
            .toEqual({ status: 'error', error: "the run's laps carry no workout steps" })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null && l.belt_distance_m === null)).toBe(true)
        expect((await activityOf(userId, runIds[0])).belt_distance_km).toBeNull()
        const row = await admin.from('running_workouts').select('actual').eq('id', workoutId).single()
        const after = row.data!.actual as WorkoutActual
        // Back to Garmin's distance; the verdict stays.
        expect(after.distance_km).toBe(7.3)
        expect(after).not.toHaveProperty('belt')
        expect(after.flags).toEqual(['quality_strong'])
        const entry = await admin.from('treadmill_belt_entries').select('garmin_activity_id, applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toEqual({ garmin_activity_id: null, applied_at: null, apply_error: "the run's laps carry no workout steps" })
    })

    it('leaves the entry unstamped when recalculating the completed workout fails, so the next morning retries it (§8)', async () => {
        const actual: WorkoutActual = {
            distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: ['quality_strong'],
            pace_at_hr: 999, work_source: 'structure', softened: false,
        }
        const { user, userId, ref } = await setup({ actual })
        // Reads work; only an UPDATE of running_workouts fails.
        const failing = new Proxy(user, {
            get(target, prop, receiver) {
                if (prop !== 'from') return Reflect.get(target, prop, receiver)
                return (table: string) => {
                    const builder = target.from(table)
                    if (table !== 'running_workouts') return builder
                    return new Proxy(builder, {
                        get(b, p, r) {
                            if (p !== 'update') return Reflect.get(b, p, r)
                            const chain: Record<string, unknown> = { eq: () => chain, then: (res: (v: unknown) => unknown) => res({ error: { code: 'XX000' } }) }
                            return () => chain
                        },
                    })
                }
            },
        })
        await expect(applyBeltEntry(failing, userId, ref, OPTS)).rejects.toThrow('running_workouts belt: XX000')
        const entry = await admin.from('treadmill_belt_entries').select('applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toEqual({ applied_at: null, apply_error: null })
    })
})
