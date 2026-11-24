import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
    API_URL,
    ANON_KEY,
    PASSWORD,
    PRE_COMPETITION_DATE,
    PRE_ISO_WEEK,
    PRE_ISO_YEAR,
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
/**
 * The fixture competition's lifetime floor: twelve weeks back, comfortably
 * before BACK_MONDAY. The trigger counts only sessions on or after
 * `started_on`, the same floor every RPC applies, so a competition left on the
 * `CURRENT_DATE` default would make every back-dated test below measure the
 * floor instead of the event type it is named for.
 */
const COMPETITION_STARTED_ON = isoMondayOf(shiftDays(TODAY, -84))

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
    let aTreadmill = ''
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
            .insert({ name: `Events Arena ${stamp}`, started_on: COMPETITION_STARTED_ON })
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
        aTreadmill = await addActivityType(admin, memberAId, `Treadmill ${stamp}`, 'TREADMILL')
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

        // The security property under test is "anon can read no rows," not a
        // specific error shape. Locally anon holds no grant at all on this
        // table, so PostgREST rejects the request outright: a permission
        // error, with data === null. On a database where the pre-2026
        // Supabase default left anon holding a table ACL — the gap the
        // REVOKE ALL ... FROM anon in 20260820010000_privacy_hardening.sql
        // closes — the request succeeds and it is the membership-only SELECT
        // policy alone doing the filtering: error === null and data === [].
        // Both are the same security outcome, so both must pass here; assert
        // on "no rows came back" rather than on which shape produced it, so
        // a database using the second shape does not fail this test for a
        // reason that is not a security regression.
        if (error) {
            expect(data).toBeNull()
        } else {
            expect(data).toEqual([])
        }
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

    /**
     * The disclosure regression, and the reason this table can be handed to the
     * opponent at all. Every other reader floors on `started_on`
     * (competition_rpcs.sql:155) precisely so a member cannot read the other
     * player's pre-competition training history, aggregate but real. A
     * broadcast score computed without that floor states a number the app's own
     * RPC refuses to produce, on the opponent's screen, until the next
     * navigation silently snaps it back.
     *
     * `started_on` is the day AFTER PRE_COMPETITION_DATE and inside the SAME
     * ISO week, which is what makes this bite: the week gate cannot stand in
     * for the floor, because both sessions fall in ISO week 1 of 2026.
     */
    it('counts nothing from before started_on, not even in the week it started', async () => {
        const startedOn = shiftDays(PRE_COMPETITION_DATE, 1)
        const created = await admin
            .from('competitions')
            .insert({ name: `Floor ${stamp}`, started_on: startedOn })
            .select('id')
            .single()
        expect(created.error).toBeNull()
        const floorId = created.data!.id

        try {
            // Newest competition, so the trigger resolves this actor to it.
            const member = await admin
                .from('competition_members')
                .insert({ competition_id: floorId, user_id: memberAId, slot: 'p1', accent: 'cyan' })
            expect(member.error).toBeNull()

            // Trained before the Arena existed. Nobody else may learn of it.
            await logSession(memberA, memberAId, aRun, PRE_COMPETITION_DATE)
            // The first workout that actually belongs to the competition.
            await logSession(memberA, memberAId, aRun, startedOn)

            const { data: rows, error } = await admin
                .from('competition_events')
                .select('*')
                .eq('competition_id', floorId)
            expect(error).toBeNull()

            // One event, for the in-window session only: the pre-competition
            // workout is neither counted nor announced. Its row alone would
            // have disclosed the slot, the category and the ISO week of a
            // workout that predates the competition, which is the whole thing
            // the floor is there to prevent.
            expect(rows).toHaveLength(1)
            expect(rows![0]).toMatchObject({
                event_type: 'standard',
                category: 'RUN',
                p1_points: 1,
                p2_points: 0,
                iso_year: PRE_ISO_YEAR,
                iso_week: PRE_ISO_WEEK,
            })
        } finally {
            await admin.from('competitions').delete().eq('id', floorId)
        }
    })

    it('secures the tie in the CURRENT week when the third RUN lands', async () => {
        await logSession(memberA, memberAId, aGym, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)

        const rows = await eventsForCompetition()
        const secured = rows.filter((row) => row.event_type === 'tie_secured')

        expect(rows).toHaveLength(4)
        expect(secured).toHaveLength(1)
        expect(secured[0]).toMatchObject({ category: 'RUN', p1_points: 4, p2_points: 0 })
    })

    // The GYM half of the tie_secured rule: three runs are already in the week
    // and the workout that completes the floor is the gym. The copy has to name
    // a GYM here, not a 3rd RUN -- see notification-copy.ts.
    it('secures the tie when the first GYM lands after three RUNs', async () => {
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aGym, TODAY)

        const rows = await eventsForCompetition()
        const secured = rows.filter((row) => row.event_type === 'tie_secured')

        expect(rows).toHaveLength(4)
        expect(secured).toHaveLength(1)
        expect(secured[0]).toMatchObject({ category: 'GYM', p1_points: 4, p2_points: 0 })
    })

    // A treadmill run is a run: it counts toward the three, so the run that
    // lands third secures the tie even when an earlier one was on the belt.
    it('counts a treadmill run toward the three runs', async () => {
        await logSession(memberA, memberAId, aGym, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aTreadmill, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)

        const rows = await eventsForCompetition()
        const secured = rows.filter((row) => row.event_type === 'tie_secured')

        expect(rows).toHaveLength(4)
        expect(secured).toHaveLength(1)
        expect(secured[0]).toMatchObject({ category: 'RUN', p1_points: 4, p2_points: 0 })
    })

    // The other half: the treadmill run is the third, so it is the one that
    // secures the tie, and the event names it.
    it('secures the tie when the third run is on the treadmill', async () => {
        await logSession(memberA, memberAId, aGym, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aRun, TODAY)
        await logSession(memberA, memberAId, aTreadmill, TODAY)

        const rows = await eventsForCompetition()
        const secured = rows.filter((row) => row.event_type === 'tie_secured')

        expect(rows).toHaveLength(4)
        expect(secured).toHaveLength(1)
        expect(secured[0]).toMatchObject({ category: 'TREADMILL', p1_points: 4, p2_points: 0 })
    })

    // Two healthy competitions, this user in both. The trigger takes the newest
    // and emits there exactly once; the older Arena hears nothing. Until now
    // this path was exercised only incidentally, by the broken-timezone test.
    it('emits to the newest competition only when a user is in two healthy ones', async () => {
        const created = await admin
            .from('competitions')
            .insert({ name: `Second Arena ${stamp}`, started_on: COMPETITION_STARTED_ON })
            .select('id')
            .single()
        expect(created.error).toBeNull()
        const secondId = created.data!.id

        try {
            const members = await admin.from('competition_members').insert([
                { competition_id: secondId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
                { competition_id: secondId, user_id: memberBId, slot: 'p2', accent: 'lime' },
            ])
            expect(members.error).toBeNull()

            await logSession(memberA, memberAId, aRun, TODAY)

            const { data: newest } = await admin
                .from('competition_events')
                .select('*')
                .eq('competition_id', secondId)
            expect(newest).toHaveLength(1)
            expect(newest![0]).toMatchObject({ actor_slot: 'p1', p1_points: 1, p2_points: 0 })

            expect(await eventsForCompetition()).toEqual([])
        } finally {
            await admin.from('competitions').delete().eq('id', secondId)
        }
    })

    /**
     * The FR's acceptance case: "Both players log within the same second, two
     * events, two toasts, both correct." Two separate HTTP requests, so two
     * genuinely concurrent transactions, which is what the
     * `pg_advisory_xact_lock` in the trigger is for: without it both can read a
     * snapshot the other's row is not in yet and announce the same score twice.
     *
     * This test states the criterion; it cannot force the interleaving, so it
     * is not by itself proof that the lock works. The two-session psql
     * experiment recorded in the report is that proof.
     */
    it('gives both players a correct event when they log in the same instant', async () => {
        await Promise.all([
            logSession(memberA, memberAId, aRun, TODAY),
            logSession(memberB, memberBId, bRun, TODAY),
        ])

        const rows = await eventsForCompetition()
        const scores = rows.map((row) => `${row.p1_points}-${row.p2_points}`)

        expect(rows).toHaveLength(2)
        // Whoever landed second saw the other's row: 1-1. Whoever landed first
        // saw only their own. Two 1-0s, or two 1-1s, is a lost update.
        expect(scores).toContain('1-1')
        expect(scores.filter((score) => score === '1-0' || score === '0-1')).toHaveLength(1)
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
