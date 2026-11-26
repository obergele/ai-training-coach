import { describe, it, expect, afterAll, vi } from 'vitest'
import { checkStackIsUp, makeAdminClient } from '@/test/competition-fixtures'
import { applyReconcile } from '@/utils/running/coach/apply-reconcile'
import { runSignals } from '@/utils/running/coach/signals'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import { paceZones } from '@/utils/running/plan/vdot'
import { hrZones } from '@/utils/running/plan/zones'
import { makeBeltSetup, OPTS, TREADMILL_3X10 } from './__fixtures__/belt-db'
import type { applyBeltEntry } from './apply'
import { applyPendingBeltEntries } from './morning'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('applyPendingBeltEntries (treadmill belt speeds §6.5)', () => {
    const admin = makeAdminClient()
    const { setup, users } = makeBeltSetup(admin, Date.now())
    const morning = { ...OPTS, deadline: Number.MAX_SAFE_INTEGER }

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('applies a Saved entry once its run has synced, so the reconcile and the review read corrected laps', async () => {
        const { user, userId, planId, workoutId, runIds } = await setup()
        expect(await applyPendingBeltEntries(user, userId, morning)).toEqual({ applied: 1, warnings: [] })

        // The fixture's week holds one workout; the generator's invariants want two in winter, and it checks the whole week.
        const second = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: planId, week_start: '2026-12-07', slot: 2, phase: 'maintenance_distance',
            environment: 'outdoor', kind: 'easy', intensity: 'easy', distance_km: 5, est_minutes: 35, structure: {}, title: 'Easy', notes: '',
        })
        expect(second.error).toBeNull()

        const plan = (await admin.from('running_plans').select('*').eq('id', planId).single()).data as RunningPlanRow
        const outcome = await applyReconcile(user, userId, { plan, today: OPTS.today, timezone: OPTS.timezone, hrChanged: false, now: OPTS.now })
        const run = outcome.runs.find(r => r.garmin_activity_id === runIds[0])!
        expect(run.corrected).toBe(true)
        const belt = await admin.from('garmin_activities').select('belt_distance_km').eq('garmin_activity_id', runIds[0]).single()
        expect(run.distance_km).toBe(Number(belt.data!.belt_distance_km))
        const workout = await admin.from('running_workouts').select('status, actual').eq('id', workoutId).single()
        expect(workout.data!.status).toBe('completed')
        expect(workout.data!.actual).toMatchObject({ belt: true })

        const signals = runSignals({
            laps: run.laps, sport: run.sport, distance_km: run.distance_km, workout: { kind: 'tempo', distance_km: 9.5, structure: TREADMILL_3X10 },
            softened: null, hr: hrZones({ max: null, rest: null, lthr: 176 }), paces: paceZones(45), reference: null, corrected: run.corrected,
        })
        expect(signals.pace_reliable).toBe(true)
    })

    it('leaves an entry Saved while its run has not synced, with nothing to report', async () => {
        const { user, userId } = await setup({ runs: 0 })
        expect(await applyPendingBeltEntries(user, userId, morning)).toEqual({ applied: 0, warnings: [] })
    })

    it("turns one entry's database failure into a warning and carries on", async () => {
        const { user, userId } = await setup()
        const failing = vi.fn<typeof applyBeltEntry>().mockRejectedValue(new Error('garmin_activity_laps belt: XX000'))
        expect(await applyPendingBeltEntries(user, userId, morning, failing)).toEqual({ applied: 0, warnings: ['belt: garmin_activity_laps belt: XX000'] })
    })

    it('does not read an entry saved before the sync window', async () => {
        const stale = await setup()
        const fresh = await setup()
        // 2026-12-08 minus 14 days starts 2026-11-24 in Helsinki; 2026-11-23 is outside, 2026-11-25 inside.
        expect((await admin.from('treadmill_belt_entries').update({ updated_at: '2026-11-23T10:00:00Z' }).eq('id', stale.ref.id)).error).toBeNull()
        expect((await admin.from('treadmill_belt_entries').update({ updated_at: '2026-11-25T10:00:00Z' }).eq('id', fresh.ref.id)).error).toBeNull()
        const seen = vi.fn<typeof applyBeltEntry>().mockResolvedValue({ status: 'saved' })
        await applyPendingBeltEntries(stale.user, stale.userId, morning, seen)
        expect(seen).not.toHaveBeenCalled()
        await applyPendingBeltEntries(fresh.user, fresh.userId, morning, seen)
        expect(seen).toHaveBeenCalledTimes(1)
    })

    it('stops at its deadline', async () => {
        const { user, userId } = await setup()
        expect(await applyPendingBeltEntries(user, userId, { ...morning, deadline: 0 })).toEqual({ applied: 0, warnings: ['belt: out of time'] })
    })
})
