import { describe, it, expect, afterAll } from 'vitest'
import { checkStackIsUp, makeAdminClient } from '@/test/competition-fixtures'
import { makeBeltSetup, OPTS } from './__fixtures__/belt-db'
import { saveBeltEntry } from './save'

const stackIsUp = await checkStackIsUp()
const SPEEDS = [9.5, 12.8, 8, 13, 8, 13.2, 8, 9]

describe.skipIf(!stackIsUp)('saveBeltEntry (treadmill belt speeds §6.5)', () => {
    const admin = makeAdminClient()
    const { setupWorkout, users } = makeBeltSetup(admin, Date.now())

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('saves and applies at once when the run is already in', async () => {
        const { user, userId, workoutId, runIds } = await setupWorkout()
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)).toEqual({ ok: true, status: 'applied', message: null })
        const entry = await admin.from('treadmill_belt_entries').select('steps, garmin_activity_id').eq('running_workout_id', workoutId).single()
        expect(entry.data!.garmin_activity_id).toBe(runIds[0])
        expect((entry.data!.steps as { label: string; speed_kmh: number }[]).map(s => [s.label, s.speed_kmh])[1]).toEqual(['Rep 1', 12.8])
    })

    it('saves and applies to a completed workout long after its scheduled day, and marks its actual belt', async () => {
        const { user, userId, workoutId } = await setupWorkout({ actual: { distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: [] } })
        const later = { ...OPTS, today: '2026-12-12' }
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, later)).toEqual({ ok: true, status: 'applied', message: null })
        const row = await admin.from('running_workouts').select('actual').eq('id', workoutId).single()
        expect(row.data!.actual).toMatchObject({ belt: true })
    })

    it('saves without applying when no run is in yet', async () => {
        const { user, userId, workoutId } = await setupWorkout({ runs: 0 })
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)).toEqual({ ok: true, status: 'saved', message: null })
    })

    it("reports a matching error as the entry's status, not as a failed save", async () => {
        const { user, userId, workoutId } = await setupWorkout({ runs: 2 })
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)).toEqual({ ok: true, status: 'error', message: 'two treadmill runs on that day' })
    })

    it('replaces the speeds on a second save and keeps the run it was applied to', async () => {
        const { user, userId, workoutId, runIds } = await setupWorkout()
        await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)
        const faster = [...SPEEDS.slice(0, 3), 13.6, ...SPEEDS.slice(4)]
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: faster }, OPTS)).toMatchObject({ status: 'applied' })
        const entry = await admin.from('treadmill_belt_entries').select('steps, garmin_activity_id').eq('running_workout_id', workoutId).single()
        expect(entry.data!.garmin_activity_id).toBe(runIds[0])
        expect((entry.data!.steps as { speed_kmh: number }[])[3].speed_kmh).toBe(13.6)
    })

    it('refuses an outdoor, missed, not-yet-due or changed workout, and an unknown one, saving nothing', async () => {
        const { user, userId, workoutId } = await setupWorkout()
        const save = (speeds = SPEEDS, opts = OPTS) => saveBeltEntry(user, userId, { workout_id: workoutId, speeds }, opts)
        expect(await save(SPEEDS.slice(1))).toEqual({ error: 'This workout changed. Close the form and open it again.' })
        expect(await save(SPEEDS, { ...OPTS, today: '2026-12-06' })).toEqual({ error: 'You can enter belt speeds from the day of the run.' })
        expect(await saveBeltEntry(user, userId, { workout_id: '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10', speeds: SPEEDS }, OPTS)).toEqual({ error: 'That run is no longer in your plan.' })
        await admin.from('running_workouts').update({ environment: 'outdoor' }).eq('id', workoutId)
        expect(await save()).toEqual({ error: 'Belt speeds are for treadmill runs only.' })
        await admin.from('running_workouts').update({ environment: 'treadmill', status: 'missed' }).eq('id', workoutId)
        expect(await save()).toEqual({ error: 'This run was missed, so it has no belt speeds.' })
        expect((await admin.from('treadmill_belt_entries').select('id').eq('running_workout_id', workoutId)).data).toEqual([])
    })
})
