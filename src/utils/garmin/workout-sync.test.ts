import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { addWeeks } from '@/utils/running/plan/season'
import type { Fitness, Structure } from '@/utils/running/plan/types'
import { SupabaseTokenStore } from './token-store'
import { syncWorkoutsToGarmin, type WatchSyncOptions } from './workout-sync'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch
// Monday 23 November 2026: the window runs to Sunday the 29th.
const TODAY = '2026-11-23'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const EASY: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152 }] }] }

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Garmin's workout and schedule endpoints, in memory, behind connectapi.garmin.com. */
function fakeGarmin() {
    const workouts = new Map<number, { workoutName: string }>()
    const schedules = new Map<number, { workoutId: number; date: string }>()
    const titles = new Map<number, string>()
    const created = new Map<number, string>()
    const calls: { method: string; path: string }[] = []
    let failures: { method: string; prefix: string; status: number }[] = []
    let next = 1000
    let afterCreate: (() => Promise<void>) | null = null
    let afterSchedule: (() => Promise<void>) | null = null
    let scheduleAnswer: 'no id' | number | null = null
    let afterDelete: (() => Promise<void>) | null = null
    let refreshStatus = 200
    let expired = false
    let refreshBody: Record<string, unknown> = { message: 'refresh' }

    async function handle(url: URL, init?: RequestInit): Promise<Response> {
        const method = init?.method ?? 'GET'
        const path = url.pathname
        calls.push({ method, path })
        if (expired) {
            expired = false
            return json({ message: 'expired' }, 401)
        }
        const failure = failures.find(f => f.method === method && path.startsWith(f.prefix))
        if (failure) return json({ message: 'failed' }, failure.status)
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        if (method === 'POST' && path === '/workout-service/workout') {
            const workoutId = next++
            workouts.set(workoutId, { workoutName: String(body.workoutName) })
            created.set(workoutId, new Date().toISOString().replace('Z', ''))
            if (afterCreate) await afterCreate()
            return json({ ...body, workoutId })
        }
        const schedule = /^\/workout-service\/schedule\/(\d+)$/.exec(path)
        if (schedule && method === 'POST') {
            const workoutId = Number(schedule[1])
            if (!workouts.has(workoutId)) return json({ message: 'no such workout' }, 404)
            const workoutScheduleId = next++
            schedules.set(workoutScheduleId, { workoutId, date: String(body.date) })
            titles.set(workoutScheduleId, workouts.get(workoutId)!.workoutName)
            if (afterSchedule) await afterSchedule()
            if (scheduleAnswer !== null) {
                const answer = scheduleAnswer
                scheduleAnswer = null
                return answer === 'no id' ? json({ calendarDate: body.date }) : json({ message: 'failed' }, answer)
            }
            return json({ workoutScheduleId, calendarDate: body.date })
        }
        if (schedule && method === 'DELETE') {
            return schedules.delete(Number(schedule[1])) ? new Response(null, { status: 204 }) : json({ message: 'gone' }, 404)
        }
        const workout = /^\/workout-service\/workout\/(\d+)$/.exec(path)
        if (workout && method === 'DELETE') {
            const deleted = workouts.delete(Number(workout[1]))
            if (deleted && afterDelete) await afterDelete()
            return deleted ? new Response(null, { status: 204 }) : json({ message: 'gone' }, 404)
        }
        if (method === 'GET' && path === '/workout-service/workouts') {
            return json([...workouts.entries()].reverse().map(([workoutId, w]) => ({ workoutId, workoutName: w.workoutName, createdDate: created.get(workoutId) ?? '2026-01-01T00:00:00.0' })))
        }
        const calendar = /^\/calendar-service\/year\/(\d+)\/month\/(\d+)$/.exec(path)
        if (calendar && method === 'GET') {
            const prefix = `${calendar[1]}-${String(Number(calendar[2]) + 1).padStart(2, '0')}-`
            const calendarItems = [...schedules.entries()]
                .filter(([, s]) => s.date.startsWith(prefix))
                .map(([id, s]) => ({ id, itemType: 'workout', workoutId: s.workoutId, date: s.date, title: titles.get(id) ?? '' }))
            return json({ calendarItems })
        }
        return json({ message: 'unrouted' }, 500)
    }

    return {
        workouts,
        schedules,
        calls,
        writes: () => calls.filter(c => c.method !== 'GET'),
        fail(method: string, prefix: string, status: number) { failures.push({ method, prefix, status }) },
        heal() { failures = [] },
        /** Runs once after each workout POST is stored, before its answer goes back. */
        onCreate(fn: () => Promise<void>) { afterCreate = fn },
        /** Runs once after each schedule POST is stored, before its answer goes back. */
        onSchedule(fn: () => Promise<void>) { afterSchedule = fn },
        /** Runs after each workout DELETE that found its workout, before its answer goes back. */
        onDelete(fn: () => Promise<void>) { afterDelete = fn },
        /** The next schedule call makes its entry, then answers without an id ('no id') or with this status. */
        scheduleAnswersBadly(answer: 'no id' | number) { scheduleAnswer = answer },
        /** What diauth.garmin.com answers a token refresh with. */
        refreshAnswers(status: number, body: Record<string, unknown> = { message: 'refresh' }) {
            refreshStatus = status
            refreshBody = body
        },
        /** The next connectapi call answers 401, so the client refreshes. */
        expireOnce() { expired = true },
        /** A workout and its schedule entry already on Garmin, as an earlier run (or the athlete) left them. */
        seed(workoutId: number, scheduleId: number, date: string, title = 'ST · seeded') {
            workouts.set(workoutId, { workoutName: title })
            schedules.set(scheduleId, { workoutId, date })
            titles.set(scheduleId, title)
        },
        /** A planner workout in the library, made `minutesAgo` minutes ago, on no calendar day. */
        seedUnscheduled(workoutId: number, minutesAgo: number) {
            workouts.set(workoutId, { workoutName: 'ST · lost' })
            created.set(workoutId, new Date(Date.now() - minutesAgo * 60_000).toISOString().replace('Z', ''))
        },
        install() {
            vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
                if (url.hostname === 'connectapi.garmin.com') return handle(url, init)
                if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json(refreshBody, refreshStatus))
                return realFetch(input, init)
            })
        },
    }
}

/**
 * The user's client, except for its `nth` update of planned_sessions (1-based).
 * - 'fails': the update answers with a database error instead of reaching Postgres.
 * - 'is lost': the update runs and commits, then answers with the same error, as when a
 *   connection drops after the commit.
 * Every other call goes through untouched.
 */
function nthUpdate(client: SupabaseClient, nth: number, answer: 'fails' | 'is lost'): SupabaseClient {
    let updates = 0
    const failed = { data: null, error: { code: 'XX000', message: 'injected' } }
    // A query chain that takes any filter and resolves to the failure.
    const chain: object = new Proxy({}, {
        get: (_target, prop) => (prop === 'then' ? (resolve: (value: typeof failed) => unknown) => resolve(failed) : () => chain),
    })
    /** A property of `obj`, with a method bound to `obj` itself: the client and its builders keep their own state. */
    const own = (obj: object, prop: string | symbol): unknown => {
        const value: unknown = Reflect.get(obj, prop)
        return typeof value === 'function' ? value.bind(obj) : value
    }
    /** A real query chain whose answer is replaced: every filter still applies, the query runs, then it resolves to the failure. */
    const lost = (query: object): object => new Proxy(query, {
        get(q, p) {
            if (p === 'then') {
                return (resolve: (value: typeof failed) => unknown, reject: (reason: unknown) => unknown) =>
                    (q as PromiseLike<unknown>).then(() => resolve(failed), reject)
            }
            const value: unknown = Reflect.get(q, p)
            return typeof value === 'function' ? (...args: unknown[]) => lost(Reflect.apply(value, q, args) as object) : value
        },
    })
    return new Proxy(client, {
        get(target, prop) {
            if (prop !== 'from') return own(target, prop)
            return (table: string) => {
                const builder = target.from(table)
                if (table !== 'planned_sessions') return builder
                return new Proxy(builder, {
                    get(b, p) {
                        if (p !== 'update') return own(b, p)
                        return (...args: unknown[]) => {
                            const real = () => Reflect.apply(b.update, b, args) as object
                            if (++updates !== nth) return real()
                            return answer === 'fails' ? chain : lost(real())
                        }
                    },
                })
            }
        },
    })
}
const failingNthUpdate = (client: SupabaseClient, nth: number) => nthUpdate(client, nth, 'fails')
const losingNthUpdate = (client: SupabaseClient, nth: number) => nthUpdate(client, nth, 'is lost')

describe.skipIf(!stackIsUp)('syncWorkoutsToGarmin', () => {
    const admin = makeAdminClient()
    const email = `watch-sync-${Date.now()}@example.test`
    const tokens = { di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }
    let userId = ''
    let user: SupabaseClient
    let runTypeId = ''
    let planId = ''
    let weeks = 0
    let garmin: ReturnType<typeof fakeGarmin>

    function newClient(): GarminClient {
        const client = new GarminClient()
        client.loads(JSON.stringify(tokens))
        return client
    }
    const sync = (over: Partial<WatchSyncOptions> = {}) => syncWorkoutsToGarmin(user, userId, { today: TODAY, client: newClient(), ...over })

    /** A workout, and the run session that places it on `date`. Workouts are unique per week and slot, so each gets its own week. */
    async function addRun(date: string, session: Record<string, unknown> = {}, workout: Record<string, unknown> = {}): Promise<string> {
        const w = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: planId, week_start: addWeeks('2026-11-02', weeks++), slot: 1, phase: 'base', environment: 'outdoor',
            kind: 'easy', intensity: 'easy', distance_km: 6, est_minutes: 36, structure: EASY, title: 'Easy 6 km', notes: 'Easy.', source: 'generator',
            ...workout,
        }).select('id').single()
        expect(w.error).toBeNull()
        const s = await user.from('planned_sessions').insert({
            user_id: userId, activity_type_id: runTypeId, planned_date: date, planned_time: '07:00', duration_minutes: 40, source: 'agent',
            title: 'Easy 6 km', notes: '6 km easy (≤ 152 bpm).', intensity: 'easy', running_workout_id: w.data!.id, ...session,
        }).select('id').single()
        expect(s.error).toBeNull()
        return s.data!.id as string
    }
    async function row(id: string) {
        const { data } = await user.from('planned_sessions').select('*').eq('id', id).maybeSingle()
        return data
    }
    async function setSending(on: boolean) {
        const { error } = await user.from('running_plans').update({ send_to_watch: on }).eq('user_id', userId)
        expect(error).toBeNull()
    }

    /** Every save encrypts afresh, so an unchanged ciphertext means nothing was written. */
    async function storedCipher(): Promise<string> {
        const { data } = await admin.from('garmin_credentials').select('tokens_encrypted').eq('user_id', userId).single()
        return data!.tokens_encrypted as string
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runTypeId = await addActivityType(admin, userId, 'Run', 'RUN')
        const plan = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-02', fitness: FITNESS, send_to_watch: true })
            .select('id').single()
        expect(plan.error).toBeNull()
        planId = plan.data!.id as string
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
        await admin.from('running_workouts').delete().eq('user_id', userId)
        await setSending(true)
        weeks = 0
        garmin = fakeGarmin()
        garmin.install()
    })

    afterEach(() => vi.unstubAllGlobals())

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it("creates and schedules each run of the window, stamping the row with its own updated_at", async () => {
        const first = await addRun('2026-11-24')
        const last = await addRun('2026-11-29')
        const beyond = await addRun('2026-11-30')
        const notARun = await user.from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runTypeId, planned_date: '2026-11-25', planned_time: '18:00', source: 'agent', title: 'Gym' })
            .select('id').single()
        expect(notARun.error).toBeNull()

        expect(await sync()).toEqual({ status: 'synced', created: 2, recreated: 0, removed: 0, skipped: 0 })

        const sent = (await row(first))!
        expect(sent.garmin_synced_at).toBe(sent.updated_at)
        expect(garmin.workouts.get(sent.garmin_workout_id)).toEqual({ workoutName: 'ST · Easy 6 km' })
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
        expect((await row(last))!.garmin_workout_id).not.toBeNull()
        expect((await row(beyond))!.garmin_workout_id).toBeNull()
        expect((await row(notARun.data!.id as string))!.garmin_workout_id).toBeNull()
    })

    it('is idempotent: a second run calls Garmin not at all', async () => {
        await addRun('2026-11-24')
        await sync()
        const before = garmin.calls.length

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.calls).toHaveLength(before)
    })

    it('recreates a changed session: its schedule entry goes first, then its workout (W2)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const old = (await row(id))!
        await user.from('planned_sessions').update({ planned_date: '2026-11-25', title: 'Easy 7 km' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })

        const fresh = (await row(id))!
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path)).toEqual([
            `/workout-service/schedule/${old.garmin_schedule_id}`,
            `/workout-service/workout/${old.garmin_workout_id}`,
        ])
        expect(garmin.workouts.get(fresh.garmin_workout_id)).toEqual({ workoutName: 'ST · Easy 7 km' })
        expect(garmin.schedules.get(fresh.garmin_schedule_id)).toEqual({ workoutId: fresh.garmin_workout_id, date: '2026-11-25' })
        expect(garmin.workouts.size).toBe(1)
    })

    it("removes a cancelled session's workout, then the row, unless the calendar still holds its event (W3)", async () => {
        const bare = await addRun('2026-11-24')
        const withEvent = await addRun('2026-11-25')
        await sync()
        await user.from('planned_sessions').update({ status: 'cancelled' }).in('id', [bare, withEvent])
        await user.from('planned_sessions').update({ google_event_id: 'evt-1' }).eq('id', withEvent)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 2 })

        expect(await row(bare)).toBeNull()
        expect(await row(withEvent)).toMatchObject({ status: 'cancelled', google_event_id: 'evt-1', garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
    })

    it('takes every workout off when sending is switched off, and is then off', async () => {
        await addRun('2026-11-24')
        await addRun('2026-11-26')
        await sync()
        await setSending(false)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 2 })
        expect(garmin.workouts.size).toBe(0)
        expect(await sync()).toEqual({ status: 'off' })
    })

    it('prunes a workout 14 days past and keeps one 13 days past (W4)', async () => {
        garmin.seed(501, 502, '2026-11-09')
        garmin.seed(503, 504, '2026-11-10')
        const old = await addRun('2026-11-09', { garmin_workout_id: 501, garmin_schedule_id: 502 })
        const recent = await addRun('2026-11-10', { garmin_workout_id: 503, garmin_schedule_id: 504 })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })

        expect(await row(old)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null })
        expect(await row(recent)).toMatchObject({ garmin_workout_id: 503 })
        expect([...garmin.workouts.keys()]).toEqual([503])
    })

    it('counts a workout already deleted on Garmin as gone', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        garmin.workouts.clear()
        garmin.schedules.clear()
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(await row(id)).toBeNull()
    })

    it('stops at the first Garmin failure; a workout left unscheduled is recreated next time (W8)', async () => {
        const id = await addRun('2026-11-24')
        garmin.fail('POST', '/workout-service/schedule/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(await row(id)).toMatchObject({ garmin_workout_id: expect.any(Number), garmin_schedule_id: null, garmin_synced_at: null })

        garmin.heal()
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        expect(garmin.workouts.size).toBe(1)
        expect(garmin.schedules.size).toBe(1)
    })

    it('finds the entry a schedule call made but never named, and stamps it (T7)', async () => {
        const id = await addRun('2026-11-24')
        garmin.scheduleAnswersBadly('no id')

        expect(await sync()).toEqual({ status: 'synced', created: 1, recreated: 0, removed: 0, skipped: 0 })
        const sent = (await row(id))!
        expect(sent.garmin_synced_at).toBe(sent.updated_at)
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('finds the entry a schedule call made before it failed, and stamps it (T7)', async () => {
        const id = await addRun('2026-11-24')
        garmin.scheduleAnswersBadly(500)

        expect(await sync()).toEqual({ status: 'synced', created: 1, recreated: 0, removed: 0, skipped: 0 })
        const sent = (await row(id))!
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('reports a schedule call that made no entry, after looking; the next run recreates the session and orphans nothing (T7)', async () => {
        const id = await addRun('2026-11-24')
        garmin.fail('POST', '/workout-service/schedule/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.calls.some(c => c.method === 'GET' && c.path.startsWith('/calendar-service/'))).toBe(true)
        expect(await row(id)).toMatchObject({ garmin_schedule_id: null })

        garmin.heal()
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        expect(garmin.schedules.size).toBe(1)
    })

    it("reports the schedule call's own failure when the calendar cannot be read either; the next run takes the entry off before its workout (T7, S7)", async () => {
        const id = await addRun('2026-11-24')
        garmin.scheduleAnswersBadly(500)
        garmin.fail('GET', '/calendar-service/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        const left = (await row(id))!
        expect(left.garmin_schedule_id).toBeNull()
        expect(garmin.schedules.size).toBe(1)
        const [unknown] = [...garmin.schedules.keys()]

        garmin.heal()
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        expect(garmin.schedules.has(unknown)).toBe(false)
        expect(garmin.schedules.size).toBe(1)
        const deletes = garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path)
        expect(deletes.indexOf(`/workout-service/schedule/${unknown}`)).toBeLessThan(deletes.indexOf(`/workout-service/workout/${left.garmin_workout_id}`))
    })

    it('takes off the entry a dead process scheduled and never stamped, before the workout, when the row is removed (W8, S7)', async () => {
        const id = await addRun('2026-11-24')
        // The process made its workout, stamped it, scheduled it, and died before the second stamp.
        garmin.seed(4001, 4101, '2026-11-24', 'ST · Easy 6 km')
        await admin.from('planned_sessions').update({ garmin_workout_id: 4001 }).eq('id', id)
        await setSending(false)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path)).toEqual([
            '/workout-service/schedule/4101', '/workout-service/workout/4001',
        ])
        expect(garmin.schedules.size).toBe(0)
    })

    it('skips a session whose workout has nothing to run, and sends the rest (W7, W8)', async () => {
        const nothing: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0 }] }] }
        await addRun('2026-11-24', {}, { structure: nothing })
        await addRun('2026-11-25')
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await sync()).toMatchObject({ status: 'synced', created: 1, skipped: 1 })
            expect(logged).toHaveBeenCalledWith('Watch payload skipped:', expect.stringMatching(/^workout .+: no step to run$/))
        } finally {
            logged.mockRestore()
        }
    })

    it('skips a recreate whose workout has nothing to run, leaving the previous workout and entry on Garmin (W8)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const old = (await row(id))!
        const nothing: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0 }] }] }
        await admin.from('running_workouts').update({ structure: nothing }).eq('id', old.running_workout_id)
        await user.from('planned_sessions').update({ title: 'Easy 7 km' }).eq('id', id)
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        } finally {
            logged.mockRestore()
        }

        expect(garmin.writes().filter(c => c.method === 'DELETE')).toHaveLength(0)
        expect(garmin.workouts.has(old.garmin_workout_id)).toBe(true)
        expect(garmin.schedules.has(old.garmin_schedule_id)).toBe(true)
        expect(await row(id)).toMatchObject({ garmin_workout_id: old.garmin_workout_id, garmin_schedule_id: old.garmin_schedule_id })
    })

    it('does not take a 404 from the token refresh for "gone" (W2)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const sent = (await row(id))!
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        garmin.fail('DELETE', '/workout-service/', 401)
        garmin.refreshAnswers(404)

        expect(await sync()).toMatchObject({ status: 'error', message: expect.stringMatching(/^watch unschedule: /), removed: 0 })
        expect(await row(id)).toMatchObject({ status: 'cancelled', garmin_workout_id: sent.garmin_workout_id, garmin_schedule_id: sent.garmin_schedule_id })
        expect(garmin.workouts.has(sent.garmin_workout_id)).toBe(true)
    })

    it('skips a session deleted mid-run, taking its fresh workout back off Garmin and scheduling nothing', async () => {
        const id = await addRun('2026-11-24')
        garmin.onCreate(async () => {
            await admin.from('planned_sessions').delete().eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(garmin.calls.some(c => c.path.startsWith('/workout-service/schedule/') && c.method === 'POST')).toBe(false)
    })

    it('skips a session deleted while its workout was being scheduled, taking the entry and the workout back off Garmin (roborev 364)', async () => {
        const id = await addRun('2026-11-24')
        garmin.onSchedule(async () => {
            await admin.from('planned_sessions').delete().eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        // W2's order: the schedule entry goes before the workout.
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path.split('/')[2])).toEqual(['schedule', 'workout'])
    })

    it('stops before any Garmin call once past its deadline', async () => {
        await addRun('2026-11-24')
        expect(await sync({ deadline: 0 })).toMatchObject({ status: 'error', message: 'watch: out of time', created: 0 })
        expect(garmin.writes()).toHaveLength(0)
    })

    it('loads the stored tokens without a client, says disconnected without any, and writes back none it did not refresh (T5)', async () => {
        await addRun('2026-11-24')
        await admin.from('garmin_credentials').delete().eq('user_id', userId)
        expect(await sync({ client: null })).toEqual({ status: 'disconnected' })
        expect(garmin.calls).toHaveLength(0)

        await new SupabaseTokenStore(user, userId).connect(tokens)
        const before = await storedCipher()

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(await storedCipher()).toBe(before)
    })

    it('saves the tokens a refresh rotated during the run (T5)', async () => {
        await addRun('2026-11-24')
        await new SupabaseTokenStore(user, userId).connect(tokens)
        garmin.expireOnce()
        garmin.refreshAnswers(200, { access_token: 'access-2', refresh_token: 'refresh-2' })

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!))
            .toEqual({ di_token: 'access-2', di_refresh_token: 'refresh-2', di_client_id: 'client' })
    })

    it('never writes back over tokens another process rotated meanwhile, when it refreshed none itself (T5)', async () => {
        await addRun('2026-11-24')
        await new SupabaseTokenStore(user, userId).connect(tokens)
        const rotated = { di_token: 'access-9', di_refresh_token: 'refresh-9', di_client_id: 'client' }
        garmin.onCreate(async () => {
            // The morning sync refreshes and saves its rotated tokens while this run (a manual save) waits on Garmin.
            await new SupabaseTokenStore(user, userId).save(rotated)
        })

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual(rotated)
    })

    it('takes a fresh workout back off Garmin when its first stamp fails, leaving nothing untracked (V4)', async () => {
        const id = await addRun('2026-11-24')

        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 1), userId, { today: TODAY, client: newClient() }))
            .toEqual({ status: 'error', message: 'planned_sessions stamp: XX000', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.calls.some(c => c.method === 'POST' && c.path.startsWith('/workout-service/schedule/'))).toBe(false)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null })
    })

    it('takes the entry and then the workout back off when the second stamp fails; the next run sends the session again (V4)', async () => {
        const id = await addRun('2026-11-24')

        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 2), userId, { today: TODAY, client: newClient() }))
            .toMatchObject({ status: 'error', message: 'planned_sessions stamp: XX000' })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path.split('/')[2])).toEqual(['schedule', 'workout'])

        // The row holds an id Garmin no longer has: its delete answers 404, which counts as gone (W2).
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect(garmin.workouts.has(sent.garmin_workout_id)).toBe(true)
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('withdraws its own workout when another run stamped the session first, and keeps the winner (V3)', async () => {
        const id = await addRun('2026-11-24')
        garmin.seed(777, 778, '2026-11-24')
        garmin.onCreate(async () => {
            // Another run (the switch, a morning run) sends the same session while this one waits on Garmin.
            const { data } = await admin.from('planned_sessions').select('updated_at').eq('id', id).single()
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: data!.updated_at }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        expect([...garmin.workouts.keys()]).toEqual([777])
        expect([...garmin.schedules.keys()]).toEqual([778])
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778 })
    })

    it('withdraws its entry and workout when another run replaced them while it scheduled (V3)', async () => {
        const id = await addRun('2026-11-24')
        garmin.seed(777, 778, '2026-11-24')
        garmin.onSchedule(async () => {
            const { data } = await admin.from('planned_sessions').select('updated_at').eq('id', id).single()
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: data!.updated_at }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        expect([...garmin.workouts.keys()]).toEqual([777])
        expect([...garmin.schedules.keys()]).toEqual([778])
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778 })
    })

    it('never clears a workout another run stamped while it removed the old one; the next run removes that too (V3)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const old = (await row(id))!
        await setSending(false)
        garmin.seed(777, 778, '2026-11-24')
        let raced = false
        garmin.onDelete(async () => {
            if (raced) return
            raced = true
            // A run that still saw sending on recreated the session meanwhile.
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: old.updated_at }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.has(old.garmin_workout_id)).toBe(false)
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: old.updated_at })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null })
    })

    /**
     * Run A has stamped {W, null} and is scheduling W as S; this run reads {W, null} and removes W, after the entry the calendar shows for it (S7).
     * A's second stamp, {W, S}, lands meanwhile. The removal's write compares on the entry it read too, so
     * it matches no row and S stays tracked (Wave 5, final review).
     */
    async function raceSecondStamp(session: Record<string, unknown>): Promise<string> {
        garmin.seed(777, 778, '2026-11-24')
        const id = await addRun('2026-11-24', { garmin_workout_id: 777, garmin_schedule_id: null, ...session })
        let raced = false
        garmin.onDelete(async () => {
            if (raced) return
            raced = true
            const { data } = await admin.from('planned_sessions').select('updated_at').eq('id', id).single()
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: data!.updated_at }).eq('id', id)
        })
        return id
    }

    it("never clears a row whose schedule entry another run stamped while it removed the workout; the next run takes both off (final review)", async () => {
        await setSending(false)
        const id = await raceSecondStamp({})

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.has(777)).toBe(false)
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778 })

        // Both answer 404 now (S7 took 778 off in the first run), which counts as gone (W2).
        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })
    })

    it("never deletes a cancelled row whose schedule entry another run stamped while it removed the workout; the next run deletes it (final review)", async () => {
        const id = await raceSecondStamp({ status: 'cancelled', google_event_id: null })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.has(777)).toBe(false)
        expect(await row(id)).toMatchObject({ status: 'cancelled', garmin_workout_id: 777, garmin_schedule_id: 778 })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toBeNull()
    })

    it("never overwrites a schedule entry another run stamped while this run recreated the session; the next run takes it off (U2, U3)", async () => {
        // Sending is on, so the row {777, no entry, never synced} is a recreate; another run's second stamp lands as 777 goes.
        const id = await raceSecondStamp({})

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        // This run deleted 777 and withdrew its own fresh workout. S7: the calendar showed 778 for 777, which the row did
        // not know, so it went first. The other run's stamp names both, and the row is stale.
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: null })

        // Both answer 404 (gone, W2), and the session is sent again.
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect([...garmin.workouts.keys()]).toEqual([sent.garmin_workout_id])
        expect([...garmin.schedules.entries()]).toEqual([[sent.garmin_schedule_id, { workoutId: sent.garmin_workout_id, date: '2026-11-24' }]])
    })

    it('marks the session stale when its second stamp commits but the answer is lost; the next run sends it again (U3)', async () => {
        const id = await addRun('2026-11-24')

        expect(await syncWorkoutsToGarmin(losingNthUpdate(user, 2), userId, { today: TODAY, client: newClient() }))
            .toMatchObject({ status: 'error', message: 'planned_sessions stamp: XX000' })
        // The stamp landed, but the run withdrew the entry and the workout it names: the row must not say synced.
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: expect.any(Number), garmin_schedule_id: expect.any(Number), garmin_synced_at: null })

        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect(garmin.workouts.has(sent.garmin_workout_id)).toBe(true)
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('marks a row stale when its removal finds it changed, so a switch turned back on sends the session again (U3)', async () => {
        await setSending(false)
        const id = await raceSecondStamp({})

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: null })

        // Without the mark the row would say synced on a workout Garmin no longer has, and the session would stay off the watch.
        await setSending(true)
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect([...garmin.workouts.keys()]).toEqual([sent.garmin_workout_id])
        expect([...garmin.schedules.entries()]).toEqual([[sent.garmin_schedule_id, { workoutId: sent.garmin_workout_id, date: '2026-11-24' }]])
    })

    it("forgets the workout a recreate deleted when its first stamp fails, so another run's second stamp cannot land on it (T6)", async () => {
        // Run A has stamped {777, no entry} and scheduled 777 as entry 778; its second stamp is still on its way.
        garmin.seed(777, 778, '2026-11-24')
        const id = await addRun('2026-11-24', { garmin_workout_id: 777, garmin_schedule_id: null })

        // This run reads {777, no entry, never synced}: a recreate. It deletes 777, and its first stamp fails.
        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 1), userId, { today: TODAY, client: newClient() }))
            .toEqual({ status: 'error', message: 'planned_sessions stamp: XX000', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.workouts.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })

        // A's second stamp compares on {777, no entry}. It matches no row now, so A withdraws 778 (V3).
        const { data: stamped, error } = await admin.from('planned_sessions')
            .update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: new Date().toISOString() })
            .eq('id', id).eq('garmin_workout_id', 777).is('garmin_schedule_id', null)
            .select('id')
        expect(error).toBeNull()
        expect(stamped).toEqual([])
        garmin.schedules.delete(778)

        // The next run sends the session afresh.
        expect(await sync()).toMatchObject({ status: 'synced', created: 1 })
        const sent = (await row(id))!
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('marks a row stale when its removal cannot clear it, and reports the error; the next run removes it (U3)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const sent = (await row(id))!
        await setSending(false)

        // The first planned_sessions update is the removal's clear.
        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 1), userId, { today: TODAY, client: newClient() }))
            .toEqual({ status: 'error', message: 'planned_sessions stamp: XX000', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({
            garmin_workout_id: sent.garmin_workout_id, garmin_schedule_id: sent.garmin_schedule_id, garmin_synced_at: null,
        })

        // Both answer 404, which counts as gone (W2), and the ids are cleared.
        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })
    })

    it('deletes a row retired while its workout was being removed, once it holds no copy (U4)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        await setSending(false)
        garmin.onDelete(async () => {
            // The manual planner retires the session meanwhile: it holds a workout, so it is only cancelled.
            await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })

        expect(await row(id)).toBeNull()
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
    })

    describe('the morning check (S6, S8, S9)', () => {
        const check = (over: Partial<WatchSyncOptions> = {}) => sync({ check: true, ...over })
        const calendarReads = () => garmin.calls.filter(c => c.method === 'GET' && c.path.startsWith('/calendar-service/')).length

        it('deletes an unscheduled planner workout no row holds, once older than the grace period (S10)', async () => {
            garmin.seedUnscheduled(7001, 30)
            garmin.seedUnscheduled(7002, 1)

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 1, skipped: 0 })
            expect(garmin.workouts.has(7001)).toBe(false)
            expect(garmin.workouts.has(7002)).toBe(true)
        })

        it('reads the calendar once and writes nothing when Garmin matches the rows', async () => {
            await addRun('2026-11-24')
            await sync()
            const writes = garmin.writes().length
            const reads = calendarReads()

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 0 })
            expect(garmin.writes()).toHaveLength(writes)
            expect(calendarReads()).toBe(reads + 1)
        })

        it("removes a planner entry, then its workout, when no row holds the workout, and leaves the athlete's own alone (S9)", async () => {
            const id = await addRun('2026-11-24')
            await sync()
            garmin.seed(5001, 6001, '2026-11-25')
            garmin.seed(5002, 6002, '2026-11-26', 'Tempo with the club')
            const deletes = garmin.calls.filter(c => c.method === 'DELETE').length

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 1, skipped: 0 })
            expect(garmin.calls.filter(c => c.method === 'DELETE').slice(deletes).map(c => c.path)).toEqual([
                '/workout-service/schedule/6001', '/workout-service/workout/5001',
            ])
            expect(garmin.schedules.has(6002)).toBe(true)
            expect((await row(id))!.garmin_schedule_id).not.toBeNull()
        })

        it("sends again a session whose workout was deleted on Garmin by hand, and leaves today's alone (S8)", async () => {
            const today = await addRun(TODAY)
            const later = await addRun('2026-11-25')
            await sync()
            const gone = (await row(later))!
            const todays = (await row(today))!
            for (const r of [gone, todays]) {
                garmin.schedules.delete(r.garmin_schedule_id)
                garmin.workouts.delete(r.garmin_workout_id)
            }

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 1, removed: 0, skipped: 0 })
            const fresh = (await row(later))!
            expect(fresh.garmin_workout_id).not.toBe(gone.garmin_workout_id)
            expect(garmin.schedules.get(fresh.garmin_schedule_id)).toEqual({ workoutId: fresh.garmin_workout_id, date: '2026-11-25' })
            expect((await row(today))!.garmin_workout_id).toBe(todays.garmin_workout_id)
        })

        it('runs the passes when the calendar cannot be read, and reports it at the end (S6)', async () => {
            const id = await addRun('2026-11-24')
            garmin.fail('GET', '/calendar-service/', 500)

            expect(await check()).toEqual({ status: 'error', message: 'watch calendar: 500', created: 1, recreated: 0, removed: 0, skipped: 0 })
            expect((await row(id))!.garmin_schedule_id).not.toBeNull()
        })

        it('checks even with nothing to do, from the stored tokens', async () => {
            await new SupabaseTokenStore(user, userId).connect(tokens)
            garmin.seed(5001, 6001, '2026-11-25')

            expect(await check({ client: null })).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 1, skipped: 0 })
            expect(garmin.workouts.has(5001)).toBe(false)
        })
    })

    describe('with nothing to do', () => {
        const zero = { created: 0, recreated: 0, removed: 0, skipped: 0 }

        it('says disconnected, with no Garmin call, when sending is on and no tokens are stored', async () => {
            await admin.from('garmin_credentials').delete().eq('user_id', userId)
            expect(await sync({ client: null })).toEqual({ status: 'disconnected' })
            expect(garmin.calls).toHaveLength(0)
        })

        it('is synced, with no Garmin call and no token save, when sending is on and tokens are stored', async () => {
            await new SupabaseTokenStore(user, userId).connect(tokens)
            const stampOf = async () => (await user.from('garmin_credentials').select('updated_at').eq('user_id', userId).single()).data!.updated_at as string
            const before = await stampOf()
            await new Promise(resolve => setTimeout(resolve, 20))

            expect(await sync({ client: null })).toEqual({ status: 'synced', ...zero })
            expect(garmin.calls).toHaveLength(0)
            expect(await stampOf()).toBe(before)
        })

        it('is synced with a client passed, even with no stored tokens', async () => {
            await admin.from('garmin_credentials').delete().eq('user_id', userId)
            expect(await sync()).toEqual({ status: 'synced', ...zero })
        })

        it('is off, reading no tokens, when sending is off', async () => {
            await setSending(false)
            await admin.from('garmin_credentials').delete().eq('user_id', userId)
            expect(await sync({ client: null })).toEqual({ status: 'off' })
        })
    })
})
