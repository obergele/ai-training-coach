import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
    API_URL,
    ANON_KEY,
    PASSWORD,
    addActivityType,
    checkStackIsUp,
    guardCIStackDown,
    makeAdminClient,
    signIn,
} from '@/test/competition-fixtures'

const stackIsUp = await checkStackIsUp()

// competition_events is the one table in this schema whose rows are pushed to
// the OTHER player's browser over realtime — a channel RLS filters but does
// not redact. Letting its boundary suite skip green in CI would hide that
// boundary going untested behind a passing build.
guardCIStackDown(
    stackIsUp,
    'competition-events-rls.test.ts covers the only table this app broadcasts across ' +
        'the user boundary and must not be allowed to skip silently — fix the stack instead.',
)

/** The competitions default. The trigger reads it to decide which week is CURRENT. */
const TIMEZONE = 'Europe/Helsinki'

function dayInZone(zone: string): string {
    return new Intl.DateTimeFormat('en-CA', {
        timeZone: zone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).format(new Date())
}

function shiftDays(iso: string, days: number): string {
    const d = new Date(`${iso}T00:00:00Z`)
    d.setUTCDate(d.getUTCDate() + days)
    return d.toISOString().slice(0, 10)
}

/** Monday of the ISO week containing `iso`, so a back-dated fixture cannot straddle two weeks. */
function isoMondayOf(iso: string): string {
    const d = new Date(`${iso}T00:00:00Z`)
    return shiftDays(iso, -((d.getUTCDay() + 6) % 7))
}

const TODAY = dayInZone(TIMEZONE)
// Five weeks back, snapped to Monday: unambiguously a different ISO week from
// today's, and Mon–Thu of it are four distinct dates inside one ISO week.
const BACK_MONDAY = isoMondayOf(shiftDays(TODAY, -35))

describe.skipIf(!stackIsUp)('competition_events boundary', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()

    let memberAId = ''
    let memberBId = ''
    let outsiderId = ''
    let competitionId = ''
    let aRun = ''
    let aGym = ''
    let aSick = ''
    let bRun = ''
    let outsiderRun = ''
    let memberA: SupabaseClient
    let memberB: SupabaseClient
    let outsider: SupabaseClient

    /** Logs a session through an authenticated client, the way the app does. */
    async function logSession(
        client: SupabaseClient,
        userId: string,
        activityTypeId: string,
        date: string,
    ): Promise<void> {
        const { error } = await client.from('sessions').insert({
            user_id: userId,
            activity_type_id: activityTypeId,
            date,
            time: '07:30',
            duration_minutes: 45,
            load: 100,
        })
        expect(error).toBeNull()
    }

    /** A hand-written event row, for the read/write boundary tests. */
    async function seedEvent(competition: string): Promise<string> {
        const { data, error } = await admin
            .from('competition_events')
            .insert({
                competition_id: competition,
                actor_slot: 'p1',
                event_type: 'standard',
                category: 'RUN',
                p1_points: 1,
                p2_points: 0,
                iso_year: 2026,
                iso_week: 34,
            })
            .select('id')
            .single()
        expect(error).toBeNull()
        return data!.id
    }

    async function eventsForCompetition(): Promise<Record<string, unknown>[]> {
        const { data, error } = await admin
            .from('competition_events')
            .select('*')
            .eq('competition_id', competitionId)
        expect(error).toBeNull()
        return data!
    }

    beforeAll(async () => {
        const emails = [
            `events-a-${stamp}@example.test`,
            `events-b-${stamp}@example.test`,
            `events-c-${stamp}@example.test`,
        ]
        const ids: string[] = []
        for (const email of emails) {
            const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
            expect(created.error).toBeNull()
            ids.push(created.data.user!.id)
        }
        ;[memberAId, memberBId, outsiderId] = ids

        const competition = await admin
            .from('competitions')
            .insert({ name: `Events Arena ${stamp}` })
            .select('id, timezone')
            .single()
        expect(competition.error).toBeNull()
        expect(competition.data!.timezone).toBe(TIMEZONE)
        competitionId = competition.data!.id

        const members = await admin.from('competition_members').insert([
            { competition_id: competitionId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
            { competition_id: competitionId, user_id: memberBId, slot: 'p2', accent: 'lime' },
        ])
        expect(members.error).toBeNull()

        // Every activity type belongs to the user whose sessions point at it.
        // Borrowing another user's type is about to become a hard error, and is
        // wrong here regardless.
        aRun = await addActivityType(admin, memberAId, `Run ${stamp}`, 'RUN')
        aGym = await addActivityType(admin, memberAId, `Gym ${stamp}`, 'GYM')
        aSick = await addActivityType(admin, memberAId, `Sick ${stamp}`, 'OTHER', false)
        bRun = await addActivityType(admin, memberBId, `Run ${stamp}`, 'RUN')
        outsiderRun = await addActivityType(admin, outsiderId, `Run ${stamp}`, 'RUN')

        memberA = await signIn(emails[0])
        memberB = await signIn(emails[1])
        outsider = await signIn(emails[2])
    })

    // Each test starts from an empty board: no sessions for these three users,
    // no events for this competition. Deleting a session emits nothing — the
    // trigger is AFTER INSERT only.
    beforeEach(async () => {
        await admin.from('sessions').delete().in('user_id', [memberAId, memberBId, outsiderId])
        await admin.from('competition_events').delete().eq('competition_id', competitionId)
    })

    afterAll(async () => {
        await admin.from('sessions').delete().in('user_id', [memberAId, memberBId, outsiderId])
        await admin.from('competitions').delete().eq('id', competitionId)
        for (const id of [memberAId, memberBId, outsiderId]) {
            if (id) await admin.auth.admin.deleteUser(id)
        }
    })

    it('lets a member read their competition events', async () => {
        await seedEvent(competitionId)

        const { data, error } = await memberA
            .from('competition_events')
            .select('*')
            .eq('competition_id', competitionId)

        expect(error).toBeNull()
        expect(data).toHaveLength(1)
    })

    it('lets the opponent read them too — that is the whole point of the table', async () => {
        await seedEvent(competitionId)

        const { data, error } = await memberB
            .from('competition_events')
            .select('*')
            .eq('competition_id', competitionId)

        expect(error).toBeNull()
        expect(data).toHaveLength(1)
    })

    it('shows a non-member nothing, and gives no error that would confirm existence', async () => {
        await seedEvent(competitionId)

        const { data, error } = await outsider.from('competition_events').select('*')

        expect(error).toBeNull()
        expect(data).toEqual([])
    })

    it('denies the anon role any access', async () => {
        await seedEvent(competitionId)
        const anon = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })

        const { data, error } = await anon.from('competition_events').select('*')

        expect(data).toBeNull()
        expect(error).not.toBeNull()
    })

    it('lets no client INSERT', async () => {
        const { error } = await memberA.from('competition_events').insert({
            competition_id: competitionId,
            actor_slot: 'p1',
            event_type: 'standard',
            category: 'RUN',
            p1_points: 99,
            p2_points: 0,
            iso_year: 2026,
            iso_week: 34,
        })

        expect(error).not.toBeNull()
        expect(await eventsForCompetition()).toEqual([])
    })

    it('lets no client UPDATE or DELETE', async () => {
        const id = await seedEvent(competitionId)

        const update = await memberA.from('competition_events').update({ p1_points: 99 }).eq('id', id)
        const remove = await memberA.from('competition_events').delete().eq('id', id)

        expect(update.error).not.toBeNull()
        expect(remove.error).not.toBeNull()

        const rows = await eventsForCompetition()
        expect(rows).toHaveLength(1)
        expect(rows[0].p1_points).toBe(1)
    })

    it('emits exactly one event when a competing user logs a scoring session', async () => {
        await logSession(memberA, memberAId, aRun, TODAY)

        const rows = await eventsForCompetition()

        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            actor_slot: 'p1',
            category: 'RUN',
            p1_points: 1,
            p2_points: 0,
        })
    })

    it('emits nothing, and does not error, for a user in no competition', async () => {
        const { error } = await outsider.from('sessions').insert({
            user_id: outsiderId,
            activity_type_id: outsiderRun,
            date: TODAY,
            time: '07:30',
            duration_minutes: 45,
            load: 100,
        })

        expect(error).toBeNull()
        expect(await eventsForCompetition()).toEqual([])

        // The session itself landed — the trigger returned early, it did not abort.
        const { data } = await admin.from('sessions').select('id').eq('user_id', outsiderId)
        expect(data).toHaveLength(1)
    })

    it('emits nothing for a Sick session', async () => {
        await logSession(memberA, memberAId, aSick, TODAY)

        expect(await eventsForCompetition()).toEqual([])

        const { data } = await admin.from('sessions').select('id').eq('user_id', memberAId)
        expect(data).toHaveLength(1)
    })

    it('carries no session id and no user id on the event row', async () => {
        await logSession(memberA, memberAId, aRun, TODAY)

        const rows = await eventsForCompetition()

        expect(Object.keys(rows[0]).sort()).toEqual([
            'actor_slot',
            'category',
            'competition_id',
            'created_at',
            'event_type',
            'id',
            'iso_week',
            'iso_year',
            'p1_points',
            'p2_points',
        ])
    })

    it('cascades its events away when the competition is deleted', async () => {
        const created = await admin
            .from('competitions')
            .insert({ name: `Cascade ${stamp}` })
            .select('id')
            .single()
        expect(created.error).toBeNull()
        const doomedId = created.data!.id

        await seedEvent(doomedId)
        await admin.from('competitions').delete().eq('id', doomedId)

        const { data, error } = await admin
            .from('competition_events')
            .select('*')
            .eq('competition_id', doomedId)

        expect(error).toBeNull()
        expect(data).toEqual([])
    })

    it('emits double_day for a second session on the same day this week', async () => {
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)

        const rows = await eventsForCompetition()

        expect(rows).toHaveLength(2)
        expect(rows.map((row) => row.event_type).sort()).toEqual(['double_day', 'lead_change'])
    })

    it('emits standard, not double_day, for a back-dated pair on the same day', async () => {
        await logSession(memberA, memberAId, aRun, BACK_MONDAY)
        await logSession(memberA, memberAId, aRun, BACK_MONDAY)

        const rows = await eventsForCompetition()

        expect(rows).toHaveLength(2)
        expect(rows.map((row) => row.event_type)).toEqual(['standard', 'standard'])
    })

    // Ruling of 2026-08-20: tie_secured is judged inside the session's OWN
    // week, so a back-dated 3rd RUN still secured that week's floor. If the
    // week gate were hoisted above it in the IF chain, this would come back
    // as 'standard'.
    it('still emits tie_secured for a back-dated week that reaches the floor', async () => {
        await logSession(memberA, memberAId, aGym, BACK_MONDAY)
        await logSession(memberA, memberAId, aRun, shiftDays(BACK_MONDAY, 1))
        await logSession(memberA, memberAId, aRun, shiftDays(BACK_MONDAY, 2))
        await logSession(memberA, memberAId, aRun, shiftDays(BACK_MONDAY, 3))

        const rows = await eventsForCompetition()
        const secured = rows.filter((row) => row.event_type === 'tie_secured')

        expect(rows).toHaveLength(4)
        expect(secured).toHaveLength(1)
        expect(secured[0]).toMatchObject({ category: 'RUN', p1_points: 4, p2_points: 0 })
    })

    it('emits lead_change only for the workout that takes the lead, and ranks it above double_day', async () => {
        await logSession(memberB, memberBId, bRun, TODAY) // 0-1, p2 takes the lead
        await logSession(memberA, memberAId, aRun, TODAY) // 1-1, level, not a lead
        await logSession(memberA, memberAId, aRun, TODAY) // 2-1, p1 takes it back on a double day

        const rows = await eventsForCompetition()
        const byScore = new Map(rows.map((row) => [`${row.p1_points}-${row.p2_points}`, row]))

        expect(rows).toHaveLength(3)
        expect(byScore.get('0-1')).toMatchObject({ actor_slot: 'p2', event_type: 'lead_change' })
        expect(byScore.get('1-1')).toMatchObject({ actor_slot: 'p1', event_type: 'standard' })
        expect(byScore.get('2-1')).toMatchObject({ actor_slot: 'p1', event_type: 'lead_change' })
    })

    // The condition the owner approved this trigger on. A competition row with
    // an unusable timezone makes the trigger body raise; the handler must turn
    // that into a missing toast, never a workout that cannot be logged.
    it('still logs the workout when the event layer raises', async () => {
        const created = await admin
            .from('competitions')
            .insert({ name: `Broken ${stamp}`, timezone: 'Not/ARealZone' })
            .select('id')
            .single()
        expect(created.error).toBeNull()
        const brokenId = created.data!.id

        try {
            // Newer than the real competition, so the trigger resolves to this one.
            const member = await admin
                .from('competition_members')
                .insert({ competition_id: brokenId, user_id: memberAId, slot: 'p1', accent: 'cyan' })
            expect(member.error).toBeNull()

            const { error } = await memberA.from('sessions').insert({
                user_id: memberAId,
                activity_type_id: aRun,
                date: TODAY,
                time: '07:30',
                duration_minutes: 45,
                load: 100,
            })

            expect(error).toBeNull()

            const { data } = await admin.from('sessions').select('id').eq('user_id', memberAId)
            expect(data).toHaveLength(1)

            const { data: events } = await admin
                .from('competition_events')
                .select('*')
                .eq('competition_id', brokenId)
            expect(events).toEqual([])
        } finally {
            await admin.from('competitions').delete().eq('id', brokenId)
        }
    })
})
