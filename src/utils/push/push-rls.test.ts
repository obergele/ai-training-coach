import { describe, it, expect, beforeAll } from 'vitest'
import { createClient } from '@supabase/supabase-js'
import {
    API_URL,
    ANON_KEY,
    PASSWORD,
    checkStackIsUp,
    guardCIStackDown,
    makeAdminClient,
} from '@/test/competition-fixtures'

/**
 * The one guarantee unit tests cannot make: an event's push targets are the
 * OPPONENT's devices and never the actor's. Feature 12's central acceptance
 * criterion, asserted against a real database because it is enforced in SQL.
 */
const stackIsUp = await checkStackIsUp()

guardCIStackDown(
    stackIsUp,
    'push-rls.test.ts proves a push never reaches the player who logged the workout - ' +
        'it must not skip silently. Fix the stack instead of ignoring this.',
)

describe.skipIf(!stackIsUp)('get_push_targets', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()

    let actorId = ''
    let opponentId = ''
    let competitionId = ''
    let eventId = ''

    beforeAll(async () => {
        const actor = await admin.auth.admin.createUser({
            email: `push-actor-${stamp}@example.test`,
            password: PASSWORD,
            email_confirm: true,
        })
        expect(actor.error).toBeNull()
        actorId = actor.data.user!.id

        const opponent = await admin.auth.admin.createUser({
            email: `push-opp-${stamp}@example.test`,
            password: PASSWORD,
            email_confirm: true,
        })
        expect(opponent.error).toBeNull()
        opponentId = opponent.data.user!.id

        await admin.from('profiles').update({ display_name: 'Ada' }).eq('id', actorId)
        await admin.from('profiles').update({ display_name: 'Linus' }).eq('id', opponentId)

        const competition = await admin
            .from('competitions')
            .insert({ name: `Push Test ${stamp}`, timezone: 'Europe/Helsinki' })
            .select('id')
            .single()
        expect(competition.error).toBeNull()
        competitionId = competition.data!.id

        const members = await admin.from('competition_members').insert([
            { competition_id: competitionId, user_id: actorId, slot: 'p1', accent: 'cyan' },
            { competition_id: competitionId, user_id: opponentId, slot: 'p2', accent: 'lime' },
        ])
        expect(members.error).toBeNull()

        // Both players have a device registered. Only the opponent's may come back.
        const subs = await admin.from('push_subscriptions').insert([
            { user_id: actorId, endpoint: `https://fcm.test/actor-${stamp}`, p256dh: 'a', auth: 'a' },
            { user_id: opponentId, endpoint: `https://fcm.test/opp-${stamp}`, p256dh: 'o', auth: 'o' },
        ])
        expect(subs.error).toBeNull()

        // p1 (the actor) scored. The push belongs to p2 and to nobody else.
        const event = await admin
            .from('competition_events')
            .insert({
                competition_id: competitionId,
                actor_slot: 'p1',
                event_type: 'lead_change',
                category: 'RUN',
                p1_points: 3,
                p2_points: 2,
                iso_year: 2026,
                iso_week: 34,
            })
            .select('id')
            .single()
        expect(event.error).toBeNull()
        eventId = event.data!.id
    })

    it('returns the opponent devices and never the actor own', async () => {
        const { data, error } = await admin.rpc('get_push_targets', { p_event_id: eventId })
        expect(error).toBeNull()

        const endpoints = data.subscriptions.map((s: { endpoint: string }) => s.endpoint)
        expect(endpoints).toEqual([`https://fcm.test/opp-${stamp}`])
        expect(endpoints).not.toContain(`https://fcm.test/actor-${stamp}`)
    })

    it('returns both display names so the copy generator can name the scorer', async () => {
        const { data } = await admin.rpc('get_push_targets', { p_event_id: eventId })
        expect(data.names).toEqual({ p1: 'Ada', p2: 'Linus' })
    })

    it('returns the event columns the copy generator reads', async () => {
        const { data } = await admin.rpc('get_push_targets', { p_event_id: eventId })
        expect(data.event.actor_slot).toBe('p1')
        expect(data.event.event_type).toBe('lead_change')
        expect(data.event.p1_points).toBe(3)
        expect(data.event.p2_points).toBe(2)
    })

    // A webhook for a row that no longer exists, or an id someone invented.
    // NULL rather than an exception: the route turns this into 200 with zero
    // sent, and a retrying webhook must not be handed a 500 to retry against.
    it('returns null for an event that does not exist', async () => {
        const { data } = await admin.rpc('get_push_targets', {
            p_event_id: '3f2504e0-4f89-11d3-9a0c-0305e82c3301',
        })
        expect(data).toBeNull()
    })

    // Multi-user rule 5. anon is the role a publishable-key browser client
    // gets, and this function returns another user's push endpoints.
    it('is not executable by anon', async () => {
        const anon = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await anon.rpc('get_push_targets', { p_event_id: eventId })

        expect(error).not.toBeNull()
        // The ACL, not an RLS filter or a missing row: 42501 is
        // insufficient_privilege. Asserting the code is what stops this
        // passing because the function merely returned nothing.
        expect(error!.code).toBe('42501')
    })
})
