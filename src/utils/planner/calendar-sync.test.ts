import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { PLAN_EVENT_KEYS, planOwnerTag } from '@/utils/google/calendar'
import { encryptToken } from '@/utils/google/token-crypto'
import { syncPlanToCalendar } from './calendar-sync'
import { ORPHAN_GRACE_MINUTES } from './calendar-orphans'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch
const TODAY = '2026-10-06'
const ZONE = 'Europe/Helsinki'

type FakeEvent = {
    id: string
    summary?: string
    description?: string
    start: { dateTime: string }
    end: { dateTime: string }
    created?: string
    extendedProperties?: { private?: Record<string, string> }
}

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** An in-memory primary calendar behind googleapis.com. */
function fakeGoogle() {
    const events = new Map<string, FakeEvent>()
    const calls: { method: string; id: string | null; body?: Record<string, unknown>; query: Record<string, string> }[] = []
    let nextId = 1
    let postsAllowed = Infinity
    let afterDelete: (() => Promise<void>) | null = null
    let afterInsert: (() => Promise<void>) | null = null
    let afterPatch: (() => Promise<void>) | null = null
    let deleteFailure: number | null = null
    let listFailure: number | null = null

    async function handle(url: URL, init?: RequestInit): Promise<Response> {
        const method = init?.method ?? 'GET'
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
        const match = /\/events\/([^/]+)$/.exec(url.pathname)
        const id = match ? decodeURIComponent(match[1]) : null
        calls.push({ method, id, body, query: Object.fromEntries(url.searchParams) })
        if (method === 'GET') {
            const tag = url.searchParams.get('privateExtendedProperty')
            if (tag === null) return json({ items: [...events.values()] })
            if (listFailure !== null) {
                const status = listFailure
                listFailure = null
                return json({ error: { message: 'Backend Error' } }, status)
            }
            const [key, value] = tag.split('=')
            return json({ items: [...events.values()].filter(e => e.extendedProperties?.private?.[key] === value) })
        }
        if (method === 'POST') {
            if (postsAllowed-- <= 0) return json({ error: { message: 'Backend Error' } }, 500)
            const id = typeof body?.id === 'string' ? body.id : `evt-${nextId++}`
            if (events.has(id)) return json({ error: { message: 'The requested identifier already exists.' } }, 409)
            const created = { ...(body as Omit<FakeEvent, 'id'>), id, created: new Date().toISOString() }
            events.set(id, created)
            if (afterInsert) await afterInsert()
            return json(created)
        }
        if (method === 'PATCH' && id) {
            const existing = events.get(id)
            if (existing) events.set(id, { ...existing, ...(body as Partial<FakeEvent>) })
            if (afterPatch) await afterPatch()
            return existing ? json(events.get(id)) : json({ error: { message: 'Not Found' } }, 404)
        }
        if (method === 'DELETE' && id) {
            if (deleteFailure !== null) {
                const status = deleteFailure
                deleteFailure = null
                return json({ error: { message: 'Backend Error' } }, status)
            }
            const deleted = events.delete(id)
            if (afterDelete) await afterDelete()
            return deleted ? new Response(null, { status: 204 }) : json({ error: { message: 'Gone' } }, 410)
        }
        return json({ error: { message: 'unrouted' } }, 500)
    }

    return {
        events,
        calls,
        writes: () => calls.filter(c => c.method !== 'GET'),
        failPostsAfter(n: number) { postsAllowed = n },
        /** Runs after each DELETE, before its answer goes back. */
        onDelete(fn: () => Promise<void>) { afterDelete = fn },
        /** Runs after each insert is stored, before its answer goes back. */
        onInsert(fn: () => Promise<void>) { afterInsert = fn },
        /** Runs after each PATCH, found or not, before its answer goes back. */
        onPatch(fn: () => Promise<void>) { afterPatch = fn },
        /** The next DELETE answers `status` and deletes nothing. */
        failNextDelete(status: number) { deleteFailure = status },
        /** The next list of tagged events answers `status`. */
        failNextList(status: number) { listFailure = status },
        install() {
            vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
                if (url.hostname === 'www.googleapis.com') return handle(url, init)
                return realFetch(input, init)
            })
        },
    }
}

describe.skipIf(!stackIsUp)('syncPlanToCalendar', () => {
    const admin = makeAdminClient()
    const email = `calendar-sync-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''
    let google: ReturnType<typeof fakeGoogle>

    async function connectGoogle() {
        const { error } = await user.from('google_calendar_credentials').upsert({
            user_id: userId,
            refresh_token: encryptToken('refresh'),
            access_token: encryptToken('access'),
            access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        }, { onConflict: 'user_id' })
        expect(error).toBeNull()
    }

    async function addRow(fields: Record<string, unknown>): Promise<string> {
        const { data, error } = await user
            .from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, duration_minutes: 45, ...fields })
            .select('id')
            .single()
        expect(error).toBeNull()
        return data!.id
    }

    async function row(id: string) {
        const { data } = await user.from('planned_sessions').select('*').eq('id', id).maybeSingle()
        return data
    }

    const sync = () => syncPlanToCalendar(user, userId, { today: TODAY, timeZone: ZONE })
    const syncAt = (now: Date) => syncPlanToCalendar(user, userId, { today: TODAY, timeZone: ZONE, now: () => now })

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
        await user.from('planner_settings').upsert({ user_id: userId, session_duration_minutes: 60 }, { onConflict: 'user_id' })
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
        await connectGoogle()
        google = fakeGoogle()
        google.install()
    })

    afterEach(() => vi.unstubAllGlobals())

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('inserts manual and agent rows, stamps them with their own updated_at, and skips commitments', async () => {
        const agent = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run', notes: 'Zone 2.' })
        const manual = await addRow({ planned_date: '2026-10-08', planned_time: '18:00', source: 'manual' })
        await addRow({ planned_date: TODAY, planned_time: '18:00', source: 'commitment', title: 'Tennis practice' })

        expect(await sync()).toEqual({ status: 'synced', inserted: 2, updated: 0, deleted: 0, skipped: 0 })

        const agentRow = await row(agent)
        expect(agentRow!.google_event_id).toMatch(/^[0-9a-f]{32}$/)
        expect(agentRow!.google_synced_at).toBe(agentRow!.updated_at)
        const agentEvent = google.events.get(agentRow!.google_event_id)!
        expect(agentEvent).toMatchObject({ summary: 'Easy run', description: 'Zone 2.', start: { dateTime: '2026-10-07T04:00:00.000Z' } })
        expect(google.events.get((await row(manual))!.google_event_id)!.summary).toBe('Run')
        expect(google.events.size).toBe(2)
    })

    it('is idempotent: a second run writes nothing', async () => {
        await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run' })
        await sync()
        const before = google.writes().length

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect(google.writes()).toHaveLength(before)
    })

    it('pushes an edited row as an update, exactly once', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run' })
        await sync()
        await user.from('planned_sessions').update({ title: 'Easy run + strides', planned_time: '07:30' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', updated: 1, inserted: 0 })
        const synced = await row(id)
        expect(google.events.get(synced!.google_event_id)).toMatchObject({ summary: 'Easy run + strides', start: { dateTime: '2026-10-07T04:30:00.000Z' } })
        expect(synced!.google_synced_at).toBe(synced!.updated_at)

        expect(await sync()).toMatchObject({ updated: 0 })
    })

    it('re-inserts a row whose event was deleted by hand', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run' })
        await sync()
        google.events.clear()
        await user.from('planned_sessions').update({ notes: 'Changed.' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', inserted: 1, updated: 0 })
        expect(google.events.size).toBe(1)
        expect((await row(id))!.google_event_id).toBe([...google.events.keys()][0])
    })

    it('deletes cancelled rows and their events; a vanished event counts as deleted', async () => {
        const synced = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const eventId = (await row(synced))!.google_event_id
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', synced)
        const bare = await addRow({ planned_date: '2026-10-08', planned_time: '07:00', source: 'agent', status: 'cancelled' })
        const vanished = await addRow({ planned_date: '2026-10-09', planned_time: '07:00', source: 'agent', status: 'cancelled', google_event_id: 'evt-never-existed' })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 2 })
        expect(google.events.has(eventId)).toBe(false)
        expect(await row(synced)).toBeNull()
        expect(await row(bare)).toBeNull()
        expect(await row(vanished)).toBeNull()
        expect(google.calls.filter(c => c.method === 'DELETE').map(c => c.id).sort()).toEqual([eventId, 'evt-never-existed'].sort())
    })

    it('skips a row that collides with someone else’s event, but not with the athlete’s own (deviation D7)', async () => {
        google.events.set('meeting', { id: 'meeting', summary: 'Dentist', start: { dateTime: '2026-10-09T05:00:00.000Z' }, end: { dateTime: '2026-10-09T06:00:00.000Z' } })
        const blocked = await addRow({ planned_date: '2026-10-09', planned_time: '08:30', source: 'agent' }) // 08:30-09:15 Helsinki = 05:30-06:15Z
        const first = await addRow({ planned_date: '2026-10-10', planned_time: '07:00', source: 'agent' })
        await sync()
        expect((await row(blocked))!.google_event_id).toBeNull()
        expect((await row(first))!.google_event_id).not.toBeNull()

        await addRow({ planned_date: '2026-10-10', planned_time: '07:15', source: 'manual' })
        expect(await sync()).toMatchObject({ inserted: 1, skipped: 1 })
    })

    it('reports not_connected when Google was never connected', async () => {
        await user.from('google_calendar_credentials').delete().eq('user_id', userId)
        expect(await sync()).toEqual({ status: 'not_connected' })
    })

    it('stops at the first Google failure and reports what it had done', async () => {
        await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await addRow({ planned_date: '2026-10-08', planned_time: '07:00', source: 'agent' })
        google.failPostsAfter(1)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar insert', inserted: 1, updated: 0, deleted: 0, skipped: 0 })
    })

    it('never touches rows before today', async () => {
        await addRow({ planned_date: '2026-10-05', planned_time: '07:00', source: 'agent' })
        expect(await sync()).toMatchObject({ inserted: 0 })
    })

    it('ends a row with no duration after the profile’s default session length', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'manual', duration_minutes: null })

        expect(await sync()).toMatchObject({ status: 'synced', inserted: 1 })
        // planner_settings.session_duration_minutes is 60: 07:00-08:00 Helsinki = 04:00-05:00Z.
        expect(google.events.get((await row(id))!.google_event_id)).toMatchObject({
            start: { dateTime: '2026-10-07T04:00:00.000Z' },
            end: { dateTime: '2026-10-07T05:00:00.000Z' },
        })
    })

    it('keeps a cancelled row that still holds a watch workout, removing only its event (W3)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const eventId = (await row(id))!.google_event_id
        await user.from('planned_sessions').update({ status: 'cancelled', garmin_workout_id: 77 }).eq('id', id)
        const waiting = await addRow({ planned_date: '2026-10-08', planned_time: '07:00', source: 'agent', status: 'cancelled', garmin_workout_id: 78 })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })
        expect(google.events.has(eventId)).toBe(false)
        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: null, google_synced_at: null, garmin_workout_id: 77 })
        expect(await row(waiting)).toMatchObject({ status: 'cancelled', google_event_id: null, garmin_workout_id: 78 })
    })

    it('never deletes a cancelled row that gained a watch workout while its event was removed (U4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        google.onDelete(async () => {
            // The watch switch's reconcile, which read the session while it was still planned, stamps it meanwhile.
            await admin.from('planned_sessions').update({ garmin_workout_id: 901 }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })

        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: null, garmin_workout_id: 901 })
    })

    it('takes an event back off the calendar when its session was retired and deleted while it was inserted (U5)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.onInsert(async () => {
            // The manual planner retires the session meanwhile: no event yet and no workout, so it is deleted.
            await admin.from('planned_sessions').delete().eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(google.events.size).toBe(0)
        expect(google.calls.filter(c => c.method === 'DELETE')).toHaveLength(1)
    })

    it('keeps the event another calendar run stamped first, and takes its own back off (U5)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        let raced = false
        google.onInsert(async () => {
            if (raced) return
            raced = true
            // Another run (the morning job, or Add to Google Calendar) inserted and stamped its own event meanwhile.
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(google.events.size).toBe(0)
        expect(await row(id)).toMatchObject({ google_event_id: 'evt-other' })
    })

    it("never clears an event another run stamped on a cancelled row while the old one was deleted (pass A's compare)", async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        google.events.set('evt-other', { id: 'evt-other', start: { dateTime: '2026-10-07T04:00:00.000Z' }, end: { dateTime: '2026-10-07T05:00:00.000Z' } })
        let raced = false
        google.onDelete(async () => {
            if (raced) return
            raced = true
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })
        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: 'evt-other' })

        // The next run takes that one off too, and the row goes.
        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })
        expect(await row(id)).toBeNull()
        expect(google.events.size).toBe(0)
    })

    it('skips a row another run re-inserted while this one found its event deleted by hand (T2)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        google.events.clear()
        await user.from('planned_sessions').update({ planned_time: '08:00' }).eq('id', id)
        google.onPatch(async () => {
            // Another run met the same 404 first, inserted its own event and stamped it.
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(await row(id)).toMatchObject({ google_event_id: 'evt-other' })
        expect(google.calls.filter(c => c.method === 'POST')).toHaveLength(1)
    })

    it('takes an event back off when its session was retired, and kept for its watch workout, while it was inserted (T3)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.onInsert(async () => {
            // The manual planner retires the session meanwhile; it holds a workout, so it is only cancelled (U4).
            await admin.from('planned_sessions').update({ status: 'cancelled', garmin_workout_id: 901 }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(google.events.size).toBe(0)
        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: null, garmin_workout_id: 901 })
    })

    it('reports a withdrawal that fails, then sweeps its event once past the grace period (U5, T4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.onInsert(async () => {
            await admin.from('planned_sessions').delete().eq('id', id)
        })
        google.failNextDelete(500)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar delete: 500', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect(google.events.size).toBe(1)

        // Inside the grace period it stays: it could be another run's insert whose stamp has not landed yet.
        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect(google.events.size).toBe(1)

        const later = new Date(Date.now() + (ORPHAN_GRACE_MINUTES + 1) * 60_000)
        expect(await syncAt(later)).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 1, skipped: 0 })
        expect(google.events.size).toBe(0)
    })

    it('never sweeps an event a row holds, nor one it did not insert, however old (T4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const held = (await row(id))!.google_event_id as string
        expect(google.events.get(held)!.extendedProperties).toEqual({
            private: { [PLAN_EVENT_KEYS.owner]: planOwnerTag(userId), [PLAN_EVENT_KEYS.event]: held },
        })
        google.events.set('evt-dentist', {
            id: 'evt-dentist', start: { dateTime: '2026-10-08T06:00:00.000Z' }, end: { dateTime: '2026-10-08T07:00:00.000Z' },
            created: '2026-01-01T00:00:00.000Z',
        })

        expect(await syncAt(new Date(Date.now() + 24 * 60 * 60_000))).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect([...google.events.keys()].sort()).toEqual([held, 'evt-dentist'].sort())
    })

    it("never sweeps a copy of a planner event, nor another account's event on the same calendar (S2)", async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const held = (await row(id))!.google_event_id as string
        const at = { start: { dateTime: '2026-10-08T06:00:00.000Z' }, end: { dateTime: '2026-10-08T07:00:00.000Z' }, created: '2026-01-01T00:00:00.000Z' }
        // Google Calendar's "Duplicate", had it copied the private properties: the copy's tag names the original.
        google.events.set('copy0000001', { id: 'copy0000001', ...at, extendedProperties: { private: { ...google.events.get(held)!.extendedProperties!.private } } })
        // An event another app account inserted into the same calendar: none of this account's rows holds it.
        google.events.set('other000001', {
            id: 'other000001', ...at,
            extendedProperties: { private: { [PLAN_EVENT_KEYS.owner]: planOwnerTag('another-account'), [PLAN_EVENT_KEYS.event]: 'other000001' } },
        })

        expect(await syncAt(new Date(Date.now() + 24 * 60 * 60_000))).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect([...google.events.keys()].sort()).toEqual([held, 'copy0000001', 'other000001'].sort())
    })

    it('looks back a week: an orphan of a session already past goes too (S3)', async () => {
        google.events.set('past0000001', {
            id: 'past0000001', start: { dateTime: '2026-10-05T04:00:00.000Z' }, end: { dateTime: '2026-10-05T05:00:00.000Z' },
            created: '2026-10-04T06:00:00.000Z',
            extendedProperties: { private: { [PLAN_EVENT_KEYS.owner]: planOwnerTag(userId), [PLAN_EVENT_KEYS.event]: 'past0000001' } },
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 1, skipped: 0 })
        expect(google.events.size).toBe(0)
        // 2026-09-29 00:00 in Helsinki (UTC+3, summer time), seven days before TODAY.
        expect(google.calls.find(c => c.method === 'GET' && c.query.privateExtendedProperty)!.query.timeMin).toBe('2026-09-28T21:00:00.000Z')
    })

    it('carries on past a sweep that cannot list, and reports it after passes B and C (S4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.failNextList(503)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar list: 503', inserted: 1, updated: 0, deleted: 0, skipped: 0 })
        expect((await row(id))!.google_event_id).not.toBeNull()
    })

    it('puts the sweep failure first when a later pass fails too (S4)', async () => {
        await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.failNextList(503)
        google.failPostsAfter(0)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar list: 503; calendar insert', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
    })

    it('counts as skipped an update whose stamp finds the row taken over (T2, S12)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        await user.from('planned_sessions').update({ planned_time: '08:00' }).eq('id', id)
        google.onPatch(async () => {
            // Another run re-inserted the session's event meanwhile and stamped it.
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })
        expect(await row(id)).toMatchObject({ google_event_id: 'evt-other' })
    })
})
