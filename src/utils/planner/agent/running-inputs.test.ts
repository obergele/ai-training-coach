import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadRunningInput } from './running-inputs'
import type { PlannerClock } from './types'

const stackIsUp = await checkStackIsUp()

/** Tuesday 6 October 2026: the window runs to Monday 12 October, so it touches the weeks of 5 and 12 October. */
const CLOCK: PlannerClock = { today: '2026-10-06', localTime: '09:00', timezone: 'Europe/Helsinki' }
const FITNESS = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-09-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null,
}

describe('loadRunningInput: a failed read', () => {
    it('answers running null with a warning and never throws (running plan spec §3.3, plan decision C2)', async () => {
        const failing = {
            from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: '42501' } }) }) }) }),
        } as unknown as SupabaseClient
        expect(await loadRunningInput(failing, 'user', CLOCK)).toEqual({
            running: null,
            earlierRunRows: [],
            warning: 'running plan not read (running_plans read: 42501): runs planned from the weekly targets',
        })
    })

    it('keeps the runs when only the review summary cannot be read (R24)', async () => {
        const results: Record<string, { data: unknown; error: { code: string } | null }> = {
            running_plans: { data: { id: 'p', race_date: null }, error: null },
            running_workouts: {
                data: [{
                    id: 'w', week_start: '2026-10-05', slot: 1, phase: 'maintenance_distance', environment: 'outdoor', kind: 'easy',
                    intensity: 'easy', est_minutes: 36, title: 'Easy', notes: 'Easy.', structure: { segments: [] }, status: 'planned',
                }],
                error: null,
            },
            running_reviews: { data: null, error: { code: '42P01' } },
            planned_sessions: { data: [], error: null },
        }
        /** A query that answers its table's result however it is chained or awaited. */
        const query = (result: { data: unknown; error: { code: string } | null }) => {
            const q: Record<string, unknown> = {}
            for (const method of ['select', 'eq', 'gte', 'lte', 'lt', 'in', 'not', 'order', 'limit']) q[method] = () => q
            q.maybeSingle = async () => result
            q.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
            return q
        }
        const client = { from: (table: string) => query(results[table]) } as unknown as SupabaseClient

        const out = await loadRunningInput(client, 'user', CLOCK)

        expect(out.warning).toBe('running review not read (running_reviews read: 42P01)')
        expect(out.running).toMatchObject({ race_date: null, lastReview: null })
        expect(out.running!.workouts.map(w => w.id)).toEqual(['w'])
        expect(out.earlierRunRows).toEqual([])
    })
})

describe("loadRunningInput: the plan's LTHR", () => {
    it('reads it for the Garmin zone labels, and null when the plan has none', async () => {
        const withPlan = (hr: unknown) => {
            const results: Record<string, { data: unknown; error: null }> = {
                running_plans: { data: { id: 'p', race_date: null, hr }, error: null },
                running_workouts: { data: [], error: null },
                running_reviews: { data: null, error: null },
            }
            const query = (result: { data: unknown; error: null }) => {
                const q: Record<string, unknown> = {}
                for (const method of ['select', 'eq', 'gte', 'lte', 'lt', 'in', 'not', 'order', 'limit']) q[method] = () => q
                q.maybeSingle = async () => result
                q.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
                return q
            }
            return { from: (table: string) => query(results[table]) } as unknown as SupabaseClient
        }

        const lthrOf = async (hr: unknown) => (await loadRunningInput(withPlan(hr), 'user', CLOCK)).running!.lthr
        expect(await lthrOf({ max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } })).toBe(172)
        expect(await lthrOf({ max: { value: 190, source: 'garmin' } })).toBeNull()
        expect(await lthrOf({})).toBeNull()
        expect(await lthrOf(null)).toBeNull()
    })
})

describe.skipIf(!stackIsUp)('loadRunningInput', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    async function newUser(): Promise<{ user: SupabaseClient; userId: string }> {
        const email = `running-inputs-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        users.push(created.data.user!.id)
        return { user: await signIn(email), userId: created.data.user!.id }
    }

    it('answers running null, with no warning, for a user with no plan', async () => {
        const { user, userId } = await newUser()
        expect(await loadRunningInput(user, userId, CLOCK)).toEqual({ running: null, earlierRunRows: [], warning: null })
    })

    it("reads the window weeks' workouts, today's latest review and the earlier sessions of planned runs", async () => {
        const { user, userId } = await newUser()
        const runType = await addActivityType(admin, userId, 'Run', 'RUN')
        const plan = await user.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-09-28', fitness: FITNESS })
            .select('id').single()
        expect(plan.error).toBeNull()

        const workout = (weekStart: string, slot: number, status = 'planned') => ({
            user_id: userId, plan_id: plan.data!.id, week_start: weekStart, slot, phase: 'maintenance_distance',
            environment: 'outdoor', kind: 'easy', intensity: 'easy', distance_km: 6, est_minutes: 36,
            structure: { segments: [] }, title: `Easy ${weekStart} ${slot}`, notes: 'Easy.', status,
        })
        const inserted = await user.from('running_workouts').insert([
            workout('2026-09-28', 1), // before the window's weeks
            workout('2026-10-05', 1),
            workout('2026-10-05', 2, 'completed'),
            workout('2026-10-12', 1),
            workout('2026-10-19', 1), // after them
        ]).select('id, week_start, slot')
        expect(inserted.error).toBeNull()
        const idOf = (weekStart: string, slot: number) => inserted.data!.find(w => w.week_start === weekStart && w.slot === slot)!.id as string

        const sessions = await user.from('planned_sessions').insert([
            // Monday's session of a run still planned: an earlier run session (plan decision C3).
            { user_id: userId, activity_type_id: runType, planned_date: '2026-10-05', planned_time: '07:00', source: 'agent', running_workout_id: idOf('2026-10-05', 1) },
            // Monday's session of a run already done: history, not read.
            { user_id: userId, activity_type_id: runType, planned_date: '2026-10-05', planned_time: '18:00', source: 'agent', running_workout_id: idOf('2026-10-05', 2) },
            // A session inside the window: the window read has it, not this one.
            { user_id: userId, activity_type_id: runType, planned_date: '2026-10-12', planned_time: '07:00', source: 'agent', running_workout_id: idOf('2026-10-12', 1) },
        ])
        expect(sessions.error).toBeNull()

        const reviews = await user.from('running_reviews').insert([
            { user_id: userId, run_date: '2026-10-06', status: 'done', summary: 'Older.', started_at: '2026-10-06T05:00:00Z' },
            { user_id: userId, run_date: '2026-10-06', status: 'done', summary: 'Latest.', started_at: '2026-10-06T06:00:00Z' },
            { user_id: userId, run_date: '2026-10-06', status: 'nothing_to_review', summary: null, started_at: '2026-10-06T06:30:00Z' },
            { user_id: userId, run_date: '2026-10-05', status: 'done', summary: 'Yesterday.', started_at: '2026-10-05T07:00:00Z' },
        ])
        expect(reviews.error).toBeNull()

        const result = await loadRunningInput(user, userId, CLOCK)

        expect(result.warning).toBeNull()
        expect(result.running!.race_date).toBeNull()
        expect(result.running!.lthr).toBeNull()
        expect(result.running!.lastReview).toBe('Latest.')
        expect(result.running!.workouts.map(w => [w.week_start, w.slot, w.status])).toEqual([
            ['2026-10-05', 1, 'planned'], ['2026-10-05', 2, 'completed'], ['2026-10-12', 1, 'planned'],
        ])
        expect(result.running!.workouts[0]).toMatchObject({ kind: 'easy', intensity: 'easy', est_minutes: 36, title: 'Easy 2026-10-05 1', notes: 'Easy.', structure: { segments: [] } })
        expect(result.earlierRunRows.map(r => [r.planned_date, r.running_workout_id])).toEqual([['2026-10-05', idOf('2026-10-05', 1)]])
    })
})
