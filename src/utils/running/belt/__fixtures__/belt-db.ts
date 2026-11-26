import { expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, signIn } from '@/test/competition-fixtures'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import type { Fitness, Structure, WorkoutActual } from '@/utils/running/plan/types'
import type { BeltEntryRef } from '../apply'
import { expandSteps } from '../steps'
import type { BeltStep } from '../types'

/** Database fixtures for the belt speed suites (treadmill belt speeds §9). Each user is deleted by the suite's afterAll. */

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
/** A treadmill 3×10 as the generator writes it: reps and jogs carry belt speeds, warm-up and cool-down an HR cap. */
export const TREADMILL_3X10: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152, incline_pct: 1 }] },
        {
            label: 'Main', repeat: 3, steps: [
                { kind: 'work', seconds: 600, hr_range: [158, 166], speed_kmh: 12.8, incline_pct: 1 },
                { kind: 'recover', seconds: 120, speed_kmh: 8, incline_pct: 1 },
            ],
        },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152, incline_pct: 1 }] },
    ],
}
export const SPEEDS = [9.5, 12.8, 8, 13, 8, 13.2, 8, 9]
export const STEPS: BeltStep[] = expandSteps(TREADMILL_3X10).map((t, i) => ({ label: t.label, segment: t.segment, kind: t.kind, speed_kmh: SPEEDS[i] }))
/** The Tuesday after the run, 08:00 in Helsinki. */
export const OPTS = { today: '2026-12-08', timezone: 'Europe/Helsinki', now: () => new Date('2026-12-08T06:00:00Z') }
export const mps = (kmh: number): number => Math.round((kmh / 3.6) * 1000) / 1000

export type BeltWorkout = { user: SupabaseClient; userId: string; planId: string; workoutId: string; runIds: number[] }
export type BeltSetup = BeltWorkout & { ref: BeltEntryRef }

export function makeBeltSetup(admin: SupabaseClient, stamp: number) {
    const users: string[] = []
    let nextId = stamp * 10
    const nextRunId = () => nextId++

    /**
     * A user with a treadmill 3×10 scheduled Monday 7 December 2026 and `runs` treadmill runs that
     * evening carrying `payload`'s laps (default 1, the real 3×10). `actual` makes the workout
     * completed with the first run, as the reconcile would have.
     */
    async function setupWorkout(over: { runs?: number; payload?: unknown; actual?: WorkoutActual } = {}): Promise<BeltWorkout> {
        const email = `belt-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const user = await signIn(email)
        const plan = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-12-07', fitness: FITNESS }).select('id').single()
        expect(plan.error).toBeNull()
        const runIds: number[] = []
        for (let i = 0; i < (over.runs ?? 1); i++) {
            const id = nextRunId()
            runIds.push(id)
            const startedAt = `2026-12-07T${15 + i}:00:00Z`
            expect((await admin.from('garmin_activities').insert({
                user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'treadmill_running',
                distance_km: 7.3, duration_minutes: 54, avg_hr: 158, laps_synced_at: startedAt,
            })).error).toBeNull()
            expect((await admin.from('garmin_activity_laps').insert(mapLaps(userId, id, over.payload ?? splits3x10, startedAt))).error).toBeNull()
        }
        const workout = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: plan.data!.id, week_start: '2026-12-07', slot: 1, phase: 'maintenance_distance',
            environment: 'treadmill', kind: 'tempo', intensity: 'moderate', distance_km: 9.5, est_minutes: 59,
            structure: TREADMILL_3X10, title: '3×10 min', notes: '',
            ...(over.actual ? { status: 'completed', garmin_activity_id: runIds[0], actual: over.actual } : {}),
        }).select('id').single()
        expect(workout.error).toBeNull()
        const type = await addActivityType(admin, userId, 'Treadmill', 'TREADMILL')
        expect((await admin.from('planned_sessions').insert({
            user_id: userId, activity_type_id: type, planned_date: '2026-12-07', planned_time: '17:00', source: 'agent',
            intensity: 'moderate', notes: '', duration_minutes: 59, running_workout_id: workout.data!.id,
        })).error).toBeNull()
        return { user, userId, planId: plan.data!.id as string, workoutId: workout.data!.id as string, runIds }
    }

    /** setupWorkout plus a saved, not yet applied entry of STEPS, written as the owner. */
    async function setup(over: Parameters<typeof setupWorkout>[0] = {}): Promise<BeltSetup> {
        const base = await setupWorkout(over)
        const entry = await base.user.from('treadmill_belt_entries').insert({ user_id: base.userId, running_workout_id: base.workoutId, steps: STEPS }).select('id').single()
        expect(entry.error).toBeNull()
        return { ...base, ref: { id: entry.data!.id as string, running_workout_id: base.workoutId, steps: STEPS, garmin_activity_id: null } }
    }

    async function lapsOf(userId: string, id: number) {
        const { data, error } = await admin.from('garmin_activity_laps').select('lap_index, belt_speed_mps, belt_distance_m').eq('user_id', userId).eq('garmin_activity_id', id).order('lap_index')
        expect(error).toBeNull()
        return (data ?? []).map(l => ({
            lap_index: Number(l.lap_index),
            belt_speed_mps: l.belt_speed_mps === null ? null : Number(l.belt_speed_mps),
            belt_distance_m: l.belt_distance_m === null ? null : Number(l.belt_distance_m),
        }))
    }

    async function activityOf(userId: string, id: number) {
        const { data } = await admin.from('garmin_activities').select('distance_km, belt_distance_km').eq('user_id', userId).eq('garmin_activity_id', id).single()
        return { distance_km: Number(data!.distance_km), belt_distance_km: data!.belt_distance_km === null ? null : Number(data!.belt_distance_km) }
    }

    return { users, nextRunId, setupWorkout, setup, lapsOf, activityOf }
}
