import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import {
    API_URL,
    ANON_KEY,
    PASSWORD,
    checkStackIsUp,
    guardCIStackDown,
    makeAdminClient,
    signIn,
} from '@/test/competition-fixtures'

/**
 * The ownership boundary, across every table this app has ever given a user
 * private data in. Two accounts existed for the first time this wave (see
 * AGENTS.md "Multi-user rules") — every ownership policy below was written
 * and has run for years without a second account ever testing it for real.
 * This suite is that test, against a real database.
 *
 * Table-driven on purpose: the checks below are identical in shape for every
 * owned table, and a missing or over-tight policy shows up as one failing row
 * in the matrix rather than a bespoke test someone forgot to write for the
 * tenth table.
 *
 * Two-sided by design. Each table gets cross-user SELECT/UPDATE/DELETE denial,
 * plus the forged-INSERT check that covers the fourth ownership vector — user
 * B claiming ownership of a brand-new row — AND both positive halves — the owner can still read their own rows, and the
 * owner can still INSERT, UPDATE and DELETE them. A leak and a lock-out are
 * both failures of this track, and a suite that only proved denial would pass
 * just as happily on a table nobody can touch at all.
 *
 * Every credential and helper below comes from src/test/competition-fixtures.ts,
 * which already owns the local URL, the published local JWTs, the stack probe,
 * the CI guard, the admin client and signIn.
 */

const stackIsUp = await checkStackIsUp()

// `describe.skipIf(!stackIsUp)` lets this suite skip green when Docker is
// down — fine on a laptop, not fine in CI. This is the broadest ownership
// suite in the app: it is the only proof that a user cannot reach another
// user's rows on any of the twenty owned tables. Letting it vanish silently
// would hide the security boundary going untested behind a passing build.
guardCIStackDown(
    stackIsUp,
    'ownership-rls.test.ts is the app-wide privacy boundary across all twenty user-owned' +
        'tables and must not be allowed to skip silently — fix the stack instead of ignoring this.',
)

// Postgres error codes, asserted by name so a test cannot pass on the wrong
// failure. 42501 is insufficient_privilege — the table ACL (or an RLS
// WITH CHECK) refusing the statement. P0001 is raise_exception — a plpgsql
// trigger rejecting it deliberately.
const PG_PERMISSION_DENIED = '42501'
const PG_RAISE_EXCEPTION = 'P0001'
const PG_FOREIGN_KEY_VIOLATION = '23503'
const PG_UNIQUE_VIOLATION = '23505'
const PG_CHECK_VIOLATION = '23514'

/** A minimal valid running_plans.fitness, and a running_workouts row's required columns. */
const FITNESS = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-01-01',
    confidence: 'high', last_raise_on: null, last_reanchor_on: null,
}
const WORKOUT = {
    phase: 'maintenance_distance', environment: 'outdoor', kind: 'easy', intensity: 'easy',
    distance_km: 5, est_minutes: 30, structure: { segments: [] }, title: 'Easy 5 km', notes: '',
}

// The twenty user-owned tables. push_subscriptions arrived with feature 12
// (Wave 6), and the four garmin/planner tables arrived with Planner 2.0
// Wave 1 (docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md
// §5). push_subscriptions's endpoint is UNIQUE across ALL users, not per user,
// which is why every fixture below gives it a distinct one — two rows sharing
// an endpoint would fail on the constraint rather than on a policy, and the
// matrix would then pass for the wrong reason.
// garmin_activity_laps and running_reviews arrived with the running plan's Wave 1.
// running_plans and running_workouts arrived with its Wave 2a; running_workouts
// must stay after running_plans (its owner-write test makes B a plan first).
// treadmill_belt_entries arrived with treadmill belt speeds; it must stay after running_workouts (its fixtures need a workout).
const OWNED_TABLES = [
    'sessions', 'activity_types', 'weekly_goals', 'weight_logs', 'gym_logs',
    'home_logs', 'planned_sessions', 'google_calendar_credentials',
    'planner_settings', 'profiles', 'push_subscriptions',
    'garmin_credentials', 'garmin_daily_metrics', 'garmin_activities', 'planner_runs',
    'garmin_activity_laps', 'running_reviews',
    'running_plans', 'running_workouts', 'treadmill_belt_entries',
] as const
type OwnedTable = (typeof OWNED_TABLES)[number]

// profiles is keyed on `id UUID PRIMARY KEY REFERENCES auth.users(id)` — it
// has no `user_id` column, unlike every other table in OWNED_TABLES. That is
// why the fixture below cannot build a profiles row the same way it builds
// the other nine: there is no `user_id` to insert, and no INSERT to make —
// the row already exists (public.handle_new_user() creates it at signup),
// so profiles is looked up instead. Every table's primary key is still named
// `id`, so `.eq('id', aRowId[table])` addresses the row directly either way,
// and no per-table ownership-column lookup is needed for querying — only
// for building the fixture, which is where a bare `user_id` assumption would
// have errored on profiles. See the `profiles` branch in `beforeAll` below.
//
// profiles also carries three ownership policies, not four: 20260819000000
// _profiles.sql deliberately omits DELETE, because the profile row dies with
// the auth user through ON DELETE CASCADE. AGENTS.md's multi-user rule 1
// names that divergence; the owner-write test below special-cases it.

// Field(s) user B's UPDATE attempt tries to change on user A's row. Every
// value here is deliberately different from what the fixture inserts below.
// Reused by the positive owner-UPDATE test, where the same change must land.
const TOUCH: Record<OwnedTable, Record<string, unknown>> = {
    sessions: { duration_minutes: 999 },
    activity_types: { name: 'HACKED' },
    weekly_goals: { load_target: 99999 },
    weight_logs: { weight_kg: 999.9 },
    gym_logs: { notes: 'HACKED' },
    home_logs: { reps: 999 },
    planned_sessions: { planned_date: '2099-01-01' },
    google_calendar_credentials: { refresh_token: 'HACKED-TOKEN' },
    planner_settings: { session_duration_minutes: 999 },
    profiles: { display_name: 'HACKED' },
    // Never the endpoint: it is UNIQUE, so a cross-user UPDATE of it would
    // fail on the constraint instead of on the policy.
    push_subscriptions: { p256dh: 'HACKED' },
    garmin_credentials: { last_error: 'HACKED' },
    garmin_daily_metrics: { steps: 999999 },
    garmin_activities: { name: 'HACKED' },
    planner_runs: { error: 'HACKED' },
    garmin_activity_laps: { avg_hr: 199 },
    running_reviews: { summary: 'HACKED' },
    running_plans: { send_to_watch: true },
    running_workouts: { notes: 'HACKED' },
    treadmill_belt_entries: { apply_error: 'HACKED' },
}

describe.skipIf(!stackIsUp)('ownership boundary across every user-owned table', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()

    let userAId = ''
    let userBId = ''
    let userA: SupabaseClient
    let userB: SupabaseClient
    let anonClient: SupabaseClient
    let bActivityTypeId = ''
    let competitionId = ''
    let gymExerciseId: string | undefined
    let homeExerciseId: string | undefined
    const bPlanId = crypto.randomUUID()
    const bWorkoutId = crypto.randomUUID()
    // A second workout of A's, so anon's belt entry names a fresh unique key.
    let spareWorkoutId = ''

    // One row id per table, owned by user A, plus the row exactly as the
    // database returned it right after insert — the "original" a failed
    // UPDATE from user B must prove it never touched.
    const aRowId = {} as Record<OwnedTable, string>
    const original = {} as Record<OwnedTable, Record<string, unknown>>

    // Fresh, constraint-satisfying rows user B inserts *as itself* in the
    // positive owner-write test, and a second set anon attempts. Neither
    // reuses user A's fixture row: submitting an existing row back would make
    // a duplicate-key rejection indistinguishable from a permission one.
    const bWrite = {} as Record<Exclude<OwnedTable, 'profiles'>, Record<string, unknown>>
    const anonWrite = {} as Record<OwnedTable, Record<string, unknown>>

    // Populated instead of thrown when a table's fixture insert fails (e.g.
    // a missing DML grant), so one broken table cannot take the other nine
    // down with it and every failure is attributed to the table that caused
    // it, not to whichever table happened to run first.
    const setupError: Partial<Record<OwnedTable, string>> = {}

    function requireFixture(table: OwnedTable): void {
        if (setupError[table]) {
            throw new Error(`fixture setup failed for "${table}": ${setupError[table]}`)
        }
    }

    /** A valid sessions row owned by user B, pointing at user B's own
     * activity type. Built on call, not once, so the trigger tests below can
     * vary a field without sharing mutable state. */
    function bSessionRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
        return {
            user_id: userBId,
            activity_type_id: bActivityTypeId,
            date: '2026-08-21',
            time: '07:00',
            duration_minutes: 30,
            load: 50,
            ...overrides,
        }
    }

    /** Inserts one row for user A via the service role and records the
     * outcome in aRowId/original on success or setupError on failure —
     * never throws, so the rest of the fixture still gets a chance to build. */
    async function insertOwnedRow(table: OwnedTable, payload: Record<string, unknown>): Promise<void> {
        const { data, error } = await admin.from(table).insert(payload).select('*').single()
        if (error || !data) {
            setupError[table] = error?.message ?? 'insert returned no row'
            return
        }
        aRowId[table] = data.id
        original[table] = data
    }

    beforeAll(async () => {
        const emailA = `own-a-${stamp}@example.test`
        const emailB = `own-b-${stamp}@example.test`

        const a = await admin.auth.admin.createUser({ email: emailA, password: PASSWORD, email_confirm: true })
        expect(a.error).toBeNull()
        userAId = a.data.user!.id

        const b = await admin.auth.admin.createUser({ email: emailB, password: PASSWORD, email_confirm: true })
        expect(b.error).toBeNull()
        userBId = b.data.user!.id

        // activity_types first: sessions and planned_sessions reference it.
        await insertOwnedRow('activity_types', {
            user_id: userAId,
            name: `Ownership Type ${stamp}`,
            has_distance: false,
        })
        const aActivityTypeId = aRowId.activity_types

        // gym_logs and home_logs reference the shared lookup tables. Read via
        // admin so a missing SELECT grant on the lookup table itself shows up
        // as its own setupError rather than crashing the whole beforeAll.
        const gymExercise = await admin.from('gym_exercises').select('id').limit(1).single()
        gymExerciseId = gymExercise.data?.id
        if (gymExercise.error) setupError.gym_logs = `gym_exercises lookup failed: ${gymExercise.error.message}`

        const homeExercise = await admin.from('home_exercises').select('id').limit(1).single()
        homeExerciseId = homeExercise.data?.id
        if (homeExercise.error) setupError.home_logs = `home_exercises lookup failed: ${homeExercise.error.message}`

        await insertOwnedRow('sessions', {
            user_id: userAId,
            activity_type_id: aActivityTypeId,
            date: '2026-01-10',
            time: '07:00',
            duration_minutes: 30,
            load: 50,
        })
        await insertOwnedRow('weekly_goals', {
            user_id: userAId,
            year: 2020,
            week: 1,
            duration_target_minutes: 100,
            load_target: 500,
        })
        await insertOwnedRow('weight_logs', {
            user_id: userAId,
            date: '2026-01-10',
            weight_kg: 70.5,
        })
        if (!setupError.gym_logs) {
            await insertOwnedRow('gym_logs', {
                user_id: userAId,
                exercise_id: gymExerciseId,
                sets: 3,
                reps: 10,
                weight_kg: 20,
            })
        }
        if (!setupError.home_logs) {
            await insertOwnedRow('home_logs', {
                user_id: userAId,
                exercise_id: homeExerciseId,
                sets: 2,
                reps: 8,
            })
        }
        await insertOwnedRow('planned_sessions', {
            user_id: userAId,
            activity_type_id: aActivityTypeId,
            planned_date: '2026-01-12',
        })
        await insertOwnedRow('google_calendar_credentials', {
            user_id: userAId,
            refresh_token: `refresh-${stamp}`,
        })
        await insertOwnedRow('planner_settings', {
            user_id: userAId,
        })
        await insertOwnedRow('push_subscriptions', {
            user_id: userAId,
            endpoint: `https://fcm.googleapis.com/fcm/send/own-a-${stamp}`,
            p256dh: `p256dh-a-${stamp}`,
            auth: `auth-a-${stamp}`,
        })
        await insertOwnedRow('garmin_credentials', {
            user_id: userAId,
            tokens_encrypted: `enc-a-${stamp}`,
            status: 'connected',
        })
        await insertOwnedRow('garmin_daily_metrics', {
            user_id: userAId,
            date: '2026-01-10',
            steps: 1000,
        })
        await insertOwnedRow('garmin_activities', {
            user_id: userAId,
            garmin_activity_id: stamp,
            started_at: '2026-01-10T07:00:00Z',
            name: `Ownership Run ${stamp}`,
        })
        await insertOwnedRow('planner_runs', {
            user_id: userAId,
            run_date: '2026-01-10',
            trigger: 'schedule',
            status: 'done',
        })
        // The lap points at A's activity, `stamp`, which the `garmin_activities` fixture just created.
        await insertOwnedRow('garmin_activity_laps', {
            user_id: userAId,
            garmin_activity_id: stamp,
            lap_index: 1,
            distance_m: 1000,
        })
        await insertOwnedRow('running_reviews', {
            user_id: userAId,
            run_date: '2026-01-10',
            status: 'no_plan',
        })
        await insertOwnedRow('running_plans', {
            user_id: userAId,
            kind: 'maintenance',
            start_week: '2026-01-05',
            fitness: FITNESS,
        })
        // The workout belongs to A's plan, which the running_plans fixture just created.
        await insertOwnedRow('running_workouts', {
            user_id: userAId,
            plan_id: aRowId.running_plans,
            week_start: '2026-01-05',
            slot: 1,
            ...WORKOUT,
        })
        // The entry belongs to A's workout, which the running_workouts fixture just created.
        await insertOwnedRow('treadmill_belt_entries', {
            user_id: userAId,
            running_workout_id: aRowId.running_workouts,
            steps: [],
        })
        // A second workout of A's, so anon's attempt below names a fresh unique key.
        const spareWorkout = await admin.from('running_workouts')
            .insert({ user_id: userAId, plan_id: aRowId.running_plans, week_start: '2026-01-12', slot: 1, ...WORKOUT })
            .select('id').single()
        expect(spareWorkout.error).toBeNull()
        spareWorkoutId = spareWorkout.data!.id as string

        // profiles: no manual insert. public.handle_new_user() already
        // created the row when the auth user above was created.
        const profile = await admin.from('profiles').select('*').eq('id', userAId).single()
        if (profile.error || !profile.data) {
            setupError.profiles = profile.error?.message ?? 'profile row not found after signup'
        } else {
            aRowId.profiles = userAId
            original.profiles = profile.data
        }

        // User B's own activity type — needed by the
        // sessions_own_activity_type trigger tests below (Task C2), to prove
        // a session pointing at the caller's OWN activity type still works,
        // and by every owner-write row user B inserts for itself.
        const bActivityType = await admin
            .from('activity_types')
            .insert({ user_id: userBId, name: `Ownership Type B ${stamp}`, has_distance: false })
            .select('id')
            .single()
        expect(bActivityType.error).toBeNull()
        bActivityTypeId = bActivityType.data!.id

        // A bare competition row — needed only as a valid UUID argument for
        // the is_competition_member() REVOKE test below (Task C2). No
        // membership rows: the test only proves anon cannot call the
        // function at all, not anything about its membership logic, which
        // is competition-rls.test.ts's job.
        const competition = await admin
            .from('competitions')
            .insert({ name: `Ownership Test Arena ${stamp}` })
            .select('id')
            .single()
        expect(competition.error).toBeNull()
        competitionId = competition.data!.id

        // Rows user B writes as itself. Every unique key differs from user
        // A's fixture row above and from anon's payloads below, so nothing
        // here can pass or fail for a collision reason.
        bWrite.sessions = bSessionRow({ date: '2026-02-02' })
        bWrite.activity_types = { user_id: userBId, name: `Owner Write B ${stamp}`, has_distance: false }
        bWrite.weekly_goals = {
            user_id: userBId, year: 2021, week: 5, duration_target_minutes: 60, load_target: 100,
        }
        bWrite.weight_logs = { user_id: userBId, date: '2026-02-02', weight_kg: 80.0 }
        bWrite.gym_logs = { user_id: userBId, exercise_id: gymExerciseId, sets: 1, reps: 1, weight_kg: 10 }
        bWrite.home_logs = { user_id: userBId, exercise_id: homeExerciseId, sets: 1, reps: 1 }
        bWrite.planned_sessions = {
            user_id: userBId, activity_type_id: bActivityTypeId, planned_date: '2026-02-03',
        }
        // Both of these are UNIQUE(user_id) singletons, and user B has
        // neither yet — user A's fixture rows are what the denial tests use.
        bWrite.google_calendar_credentials = { user_id: userBId, refresh_token: `refresh-b-${stamp}` }
        bWrite.planner_settings = { user_id: userBId }
        bWrite.push_subscriptions = {
            user_id: userBId,
            endpoint: `https://fcm.googleapis.com/fcm/send/own-b-${stamp}`,
            p256dh: `p256dh-b-${stamp}`,
            auth: `auth-b-${stamp}`,
        }
        // garmin_credentials is a UNIQUE(user_id) singleton like the two above.
        bWrite.garmin_credentials = { user_id: userBId, tokens_encrypted: `enc-b-${stamp}`, status: 'connected' }
        bWrite.garmin_daily_metrics = { user_id: userBId, date: '2026-02-02', steps: 2000 }
        bWrite.garmin_activities = {
            user_id: userBId, garmin_activity_id: stamp + 1, started_at: '2026-02-02T07:00:00Z',
        }
        bWrite.planner_runs = { user_id: userBId, run_date: '2026-02-02', trigger: 'manual', status: 'done' }

        // B's lap needs a parent activity of B's own that no other test deletes.
        const bLapParent = await admin.from('garmin_activities').insert({
            user_id: userBId, garmin_activity_id: stamp + 3, started_at: '2026-02-04T07:00:00Z',
        })
        expect(bLapParent.error).toBeNull()
        bWrite.garmin_activity_laps = {
            user_id: userBId, garmin_activity_id: stamp + 3, lap_index: 1, distance_m: 1000,
        }
        bWrite.running_reviews = { user_id: userBId, run_date: '2026-02-02', status: 'no_plan' }
        // running_plans is one row per user, so B's plan for its workout is made
        // inside the owner-write test, after the running_plans block has deleted its own.
        bWrite.running_plans = { id: bPlanId, user_id: userBId, kind: 'maintenance', start_week: '2026-02-02', fitness: FITNESS }
        bWrite.running_workouts = { user_id: userBId, plan_id: bPlanId, week_start: '2026-02-02', slot: 1, ...WORKOUT }
        // B's entry needs B's own plan and workout; the owner-write test makes both, then removes them.
        bWrite.treadmill_belt_entries = { user_id: userBId, running_workout_id: bWorkoutId, steps: [] }

        // Rows anon attempts. Fresh ids and fresh unique keys throughout: the
        // point of these payloads is that nothing but the missing privilege
        // can be what rejects them.
        anonWrite.sessions = {
            user_id: userAId, activity_type_id: aActivityTypeId,
            date: '2026-03-03', time: '09:00', duration_minutes: 15, load: 5,
        }
        anonWrite.activity_types = { user_id: userAId, name: `Anon Write ${stamp}`, has_distance: false }
        anonWrite.weekly_goals = {
            user_id: userAId, year: 2022, week: 9, duration_target_minutes: 30, load_target: 30,
        }
        anonWrite.weight_logs = { user_id: userAId, date: '2026-03-03', weight_kg: 60.0 }
        anonWrite.gym_logs = { user_id: userAId, exercise_id: gymExerciseId, sets: 1, reps: 1, weight_kg: 5 }
        anonWrite.home_logs = { user_id: userAId, exercise_id: homeExerciseId, sets: 1, reps: 1 }
        anonWrite.planned_sessions = {
            user_id: userAId, activity_type_id: aActivityTypeId, planned_date: '2026-03-04',
        }
        anonWrite.google_calendar_credentials = { user_id: userBId, refresh_token: `anon-${stamp}` }
        anonWrite.planner_settings = { user_id: userBId }
        anonWrite.push_subscriptions = {
            user_id: userAId,
            endpoint: `https://fcm.googleapis.com/fcm/send/anon-${stamp}`,
            p256dh: `p256dh-anon-${stamp}`,
            auth: `auth-anon-${stamp}`,
        }
        anonWrite.garmin_credentials = { user_id: userBId, tokens_encrypted: `enc-anon-${stamp}`, status: 'connected' }
        anonWrite.garmin_daily_metrics = { user_id: userAId, date: '2026-03-03', steps: 3000 }
        anonWrite.garmin_activities = {
            user_id: userAId, garmin_activity_id: stamp + 2, started_at: '2026-03-03T07:00:00Z',
        }
        anonWrite.planner_runs = { user_id: userAId, run_date: '2026-03-03', trigger: 'schedule', status: 'done' }
        anonWrite.garmin_activity_laps = {
            user_id: userAId, garmin_activity_id: stamp, lap_index: 99,
        }
        anonWrite.running_reviews = { user_id: userAId, run_date: '2026-03-03', status: 'no_plan' }
        anonWrite.running_plans = { user_id: userBId, kind: 'maintenance', start_week: '2026-03-02', fitness: FITNESS }
        anonWrite.running_workouts = { user_id: userAId, plan_id: aRowId.running_plans, week_start: '2026-03-02', slot: 1, ...WORKOUT }
        anonWrite.treadmill_belt_entries = { user_id: userAId, running_workout_id: spareWorkoutId, steps: [] }
        // profiles is the one payload that could not succeed even with the
        // privilege: `id` must reference an auth.users row, and every such
        // row already has a profile (handle_new_user creates it), so any id
        // is either a foreign-key violation (23503) or a duplicate key
        // (23505). Asserting the code — 42501, and nothing else — is exactly
        // what stops that quietly satisfying the test.
        anonWrite.profiles = { id: crypto.randomUUID(), display_name: `Anon ${stamp}` }

        userA = await signIn(emailA)
        userB = await signIn(emailB)
        anonClient = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
    })

    afterAll(async () => {
        if (competitionId) await admin.from('competitions').delete().eq('id', competitionId)
        for (const id of [userAId, userBId]) {
            if (id) await admin.auth.admin.deleteUser(id)
        }
    })

    describe.each(OWNED_TABLES)('%s', (table) => {
        it('fixture row was created (setup did not error)', () => {
            expect(setupError[table], setupError[table]).toBeUndefined()
        })

        it('user B cannot SELECT user A rows', async () => {
            requireFixture(table)
            const { data, error } = await userB.from(table).select('*').eq('id', aRowId[table])
            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('user B cannot UPDATE user A rows', async () => {
            requireFixture(table)
            const { data } = await userB.from(table).update(TOUCH[table]).eq('id', aRowId[table]).select()
            expect(data ?? []).toEqual([])

            // And prove it really did not change.
            const { data: after } = await admin.from(table).select('*').eq('id', aRowId[table]).single()
            expect(after).toMatchObject(original[table])
        })

        it('user B cannot DELETE user A rows', async () => {
            requireFixture(table)
            await userB.from(table).delete().eq('id', aRowId[table])
            const { data } = await admin.from(table).select('id').eq('id', aRowId[table])
            expect(data).toHaveLength(1)
        })

        // The fourth ownership vector, and the one a denial matrix built only
        // from SELECT/UPDATE/DELETE leaves out: forging ownership of a NEW
        // row. Nothing above would notice if an INSERT policy's
        // WITH CHECK (auth.uid() = user_id) were loosened, because every test
        // above addresses a row that already exists.
        //
        // The assertion is deliberately exact. Postgres evaluates the RLS
        // WITH CHECK before it inserts the tuple and therefore before any
        // unique index is touched, so the honest answer here is always 42501
        // *with the row-level-security message* — never a duplicate key, even
        // on google_calendar_credentials, planner_settings and profiles, where
        // user A's fixture row means the forged row would also collide. Naming
        // the message is what keeps a future 23505 (or an ACL-level
        // "permission denied", a different failure entirely) from passing as
        // if the policy had held.
        it('user B cannot INSERT a row owned by user A', async () => {
            requireFixture(table)
            const ownerColumn = table === 'profiles' ? 'id' : 'user_id'
            const before = await admin.from(table).select('id').eq(ownerColumn, userAId)
            expect(before.error).toBeNull()

            // The forged row has to be internally consistent, not merely
            // stamped with user A's id. On sessions and planned_sessions that
            // means user A's activity type as well — and on sessions it is
            // load-bearing: a BEFORE ROW trigger fires *before* the RLS
            // WITH CHECK is evaluated, so a forged row still pointing at user
            // B's own type is rejected by sessions_own_activity_type (P0001)
            // and never reaches the policy at all. That version of this test
            // would prove the trigger works and say nothing whatsoever about
            // the INSERT policy it is here to pin. (Observed, not assumed —
            // it is what the first run of this test did.)
            const forged = table === 'profiles'
                ? { id: userAId, display_name: `Forged ${stamp}` }
                : {
                      ...bWrite[table],
                      user_id: userAId,
                      ...('activity_type_id' in bWrite[table]
                          ? { activity_type_id: aRowId.activity_types }
                          : {}),
                  }

            // No .select() here, and that is the whole test. PostgREST's
            // `return=representation` runs the INSERT with RETURNING, which
            // re-checks the row against the SELECT policy — so with .select()
            // a forged row is refused even when the INSERT WITH CHECK has been
            // loosened, and this test would pass on a table that is genuinely
            // open to forgery. (Confirmed by mutation: WITH CHECK (true) on
            // weight_logs was invisible to the .select() version of this test
            // and fails loudly without it.) A bare insert leaves the INSERT
            // policy as the only thing that can refuse the row, which is
            // exactly what this is here to pin.
            const { error } = await userB.from(table).insert(forged)
            expect(error?.code, `${table}: forged INSERT — ${JSON.stringify(error)}`).toBe(PG_PERMISSION_DENIED)
            expect(error?.message, `${table}: forged INSERT`).toContain('row-level security policy')

            // ...and user A gained nothing.
            const after = await admin.from(table).select('id').eq(ownerColumn, userAId)
            expect(after.data, `${table}: user A gained a row they did not write`).toHaveLength(
                before.data!.length,
            )
        })

        // Not padding: an over-tight fix that also locks the owner out of
        // their own data is a failed implementation, and without this test
        // the suite above would pass equally well on a table nobody can
        // read at all — see the "fixture row was created" test, which is
        // exactly the case where that would otherwise go unnoticed.
        it('user A CAN read their own rows', async () => {
            requireFixture(table)
            const { data } = await userA.from(table).select('*').eq('id', aRowId[table])
            expect(data).toHaveLength(1)
        })

        // The other half of the positive proof. The read test above covers
        // SELECT only; without this, a policy or a REVOKE that locked every
        // owner out of *writing* their own data would sail through the entire
        // matrix unnoticed — and "additive-safe", the claim
        // 20260820010000_privacy_hardening.sql rests on, would be unproven
        // for three of the four statements a user actually issues.
        //
        // Run as user B on rows user B creates for itself, so it can never
        // disturb the user A fixture row the denial tests above compare
        // against.
        it('the owner CAN INSERT, UPDATE and DELETE their own rows', async () => {
            if (table === 'profiles') {
                // profiles has no owner INSERT or DELETE path, by design and
                // not by oversight: handle_new_user() already created the row
                // (an owner INSERT is a primary-key conflict, not a permission
                // question) and 20260819000000_profiles.sql deliberately omits
                // a DELETE policy — the profile dies with the auth user via ON
                // DELETE CASCADE. UPDATE is the only owner write it has, and
                // 20260819010000_profiles_tier.sql narrows even that to the
                // display_name column.
                const updated = await userB
                    .from('profiles')
                    .update({ display_name: `Owner Write ${stamp}` })
                    .eq('id', userBId)
                    .select('display_name')
                expect(updated.error, 'owner UPDATE of their own profile was rejected').toBeNull()
                expect(updated.data).toHaveLength(1)
                expect(updated.data![0].display_name).toBe(`Owner Write ${stamp}`)
                return
            }

            requireFixture(table)
            if (table === 'running_workouts') {
                const plan = await admin.from('running_plans').insert(bWrite.running_plans).select('id').single()
                expect(plan.error, "B's plan for its workout").toBeNull()
            }
            if (table === 'treadmill_belt_entries') {
                const plan = await admin.from('running_plans').insert(bWrite.running_plans).select('id').single()
                expect(plan.error, "B's plan for its belt entry").toBeNull()
                const workout = await admin.from('running_workouts').insert({ ...bWrite.running_workouts, id: bWorkoutId }).select('id').single()
                expect(workout.error, "B's workout for its belt entry").toBeNull()
            }

            const inserted = await userB.from(table).insert(bWrite[table]).select('*').single()
            expect(inserted.error, `${table}: owner INSERT was rejected`).toBeNull()
            const rowId = inserted.data!.id

            const updated = await userB.from(table).update(TOUCH[table]).eq('id', rowId).select('*')
            expect(updated.error, `${table}: owner UPDATE was rejected`).toBeNull()
            expect(updated.data, `${table}: owner UPDATE matched no row`).toHaveLength(1)
            for (const [column, value] of Object.entries(TOUCH[table])) {
                // Compared as strings so a NUMERIC column that comes back as
                // "999.9" rather than 999.9 cannot fail this for a
                // serialisation reason instead of a permission one.
                const row = updated.data![0] as Record<string, unknown>
                expect(String(row[column]), `${table}.${column} did not take the owner's update`).toBe(String(value))
            }

            const deleted = await userB.from(table).delete().eq('id', rowId)
            expect(deleted.error, `${table}: owner DELETE was rejected`).toBeNull()
            const { data: after } = await admin.from(table).select('id').eq('id', rowId)
            expect(after, `${table}: owner DELETE left the row behind`).toEqual([])
            if (table === 'running_workouts') await admin.from('running_plans').delete().eq('id', bPlanId)
            if (table === 'treadmill_belt_entries') await admin.from('running_plans').delete().eq('id', bPlanId)
        })
    })

    // ─── 20261119000000: garmin_activity_laps' composite foreign key ──────
    //
    // The FK is on (user_id, garmin_activity_id), not on the activity id alone.
    // A lap that claims its own user_id but points at another user's activity
    // therefore has no parent row and fails on the constraint. This is the
    // check RLS alone cannot make, because the lap's own user_id is the
    // caller's.

    describe('garmin_activity_laps composite foreign key', () => {
        it('rejects a lap that points at another user\'s activity', async () => {
            requireFixture('garmin_activities')
            const { error } = await userB.from('garmin_activity_laps').insert({
                user_id: userBId, garmin_activity_id: stamp, lap_index: 7,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('deletes an activity\'s laps with the activity', async () => {
            const parent = await admin.from('garmin_activities').insert({
                user_id: userBId, garmin_activity_id: stamp + 4, started_at: '2026-02-05T07:00:00Z',
            })
            expect(parent.error).toBeNull()
            const lap = await userB.from('garmin_activity_laps')
                .insert({ user_id: userBId, garmin_activity_id: stamp + 4, lap_index: 1 })
                .select('id').single()
            expect(lap.error).toBeNull()

            const deleted = await userB.from('garmin_activities').delete()
                .eq('user_id', userBId).eq('garmin_activity_id', stamp + 4)
            expect(deleted.error).toBeNull()

            const after = await admin.from('garmin_activity_laps').select('id').eq('id', lap.data!.id)
            expect(after.data).toEqual([])
        })
    })

    // ─── 20261119000400–600: the running plan's composite foreign keys ────
    //
    // running_workouts keys its plan and its activity on (user_id, …), and
    // planned_sessions keys its workout the same way, so no row can point at
    // another user's plan, activity or workout. RLS cannot make that check:
    // the row's own user_id is the caller's. Each test that needs B's plan
    // makes it and removes it, because running_plans is one row per user.

    describe('running plan constraints', () => {
        async function withBPlan(run: (planId: string) => Promise<void>): Promise<void> {
            const plan = await admin.from('running_plans')
                .insert({ user_id: userBId, kind: 'maintenance', start_week: '2026-04-06', fitness: FITNESS })
                .select('id').single()
            expect(plan.error).toBeNull()
            try {
                await run(plan.data!.id as string)
            } finally {
                await admin.from('running_plans').delete().eq('id', plan.data!.id)
            }
        }

        it('rejects a workout that points at another user\'s plan', async () => {
            requireFixture('running_plans')
            const { error } = await userB.from('running_workouts').insert({
                user_id: userBId, plan_id: aRowId.running_plans, week_start: '2026-04-06', slot: 1, ...WORKOUT,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('rejects a workout that points at another user\'s activity', async () => {
            requireFixture('garmin_activities')
            await withBPlan(async planId => {
                const { error } = await userB.from('running_workouts').insert({
                    user_id: userBId, plan_id: planId, week_start: '2026-04-06', slot: 1, ...WORKOUT,
                    status: 'completed', garmin_activity_id: stamp,
                })
                expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
            })
        })

        it('clears only garmin_activity_id when the matched activity is deleted', async () => {
            await withBPlan(async planId => {
                const parent = await admin.from('garmin_activities').insert({
                    user_id: userBId, garmin_activity_id: stamp + 5, started_at: '2026-04-07T07:00:00Z',
                })
                expect(parent.error).toBeNull()
                const workout = await userB.from('running_workouts').insert({
                    user_id: userBId, plan_id: planId, week_start: '2026-04-06', slot: 1, ...WORKOUT,
                    status: 'completed', garmin_activity_id: stamp + 5,
                }).select('id').single()
                expect(workout.error).toBeNull()

                const deleted = await userB.from('garmin_activities').delete()
                    .eq('user_id', userBId).eq('garmin_activity_id', stamp + 5)
                expect(deleted.error).toBeNull()

                const after = await admin.from('running_workouts').select('status, garmin_activity_id').eq('id', workout.data!.id).single()
                expect(after.data).toEqual({ status: 'completed', garmin_activity_id: null })
            })
        })

        it('rejects a planned session that points at another user\'s workout', async () => {
            requireFixture('running_workouts')
            const { error } = await userB.from('planned_sessions').insert({
                user_id: userBId, activity_type_id: bActivityTypeId, planned_date: '2026-04-08',
                running_workout_id: aRowId.running_workouts,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('holds a workout to one live session, and frees the session when the workout goes', async () => {
            await withBPlan(async planId => {
                const workout = await userB.from('running_workouts')
                    .insert({ user_id: userBId, plan_id: planId, week_start: '2026-04-13', slot: 2, ...WORKOUT })
                    .select('id').single()
                expect(workout.error).toBeNull()
                const session = { user_id: userBId, activity_type_id: bActivityTypeId, running_workout_id: workout.data!.id }
                const first = await userB.from('planned_sessions').insert({ ...session, planned_date: '2026-04-14' }).select('id').single()
                expect(first.error).toBeNull()
                const second = await userB.from('planned_sessions').insert({ ...session, planned_date: '2026-04-15' })
                expect(second.error?.code, JSON.stringify(second.error)).toBe(PG_UNIQUE_VIOLATION)

                const gone = await userB.from('running_workouts').delete().eq('user_id', userBId).eq('id', workout.data!.id)
                expect(gone.error).toBeNull()
                const after = await admin.from('planned_sessions').select('running_workout_id').eq('id', first.data!.id).single()
                expect(after.data).toEqual({ running_workout_id: null })
                await admin.from('planned_sessions').delete().eq('id', first.data!.id)
            })
        })

        it('ties distance, goal and race date to the plan\'s kind', async () => {
            const { error } = await userB.from('running_plans').insert({
                user_id: userBId, kind: 'maintenance', distance: 'half', start_week: '2026-04-06', fitness: FITNESS,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_CHECK_VIOLATION)
        })

        it('rejects a belt entry that points at another user\'s workout', async () => {
            requireFixture('running_workouts')
            const { error } = await userB.from('treadmill_belt_entries').insert({
                user_id: userBId, running_workout_id: aRowId.running_workouts, steps: [],
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('refuses a lap belt speed outside 3–25 km/h', async () => {
            requireFixture('garmin_activity_laps')
            const { error } = await admin.from('garmin_activity_laps').update({ belt_speed_mps: 7.5 }).eq('id', aRowId.garmin_activity_laps)
            expect(error?.code, JSON.stringify(error)).toBe(PG_CHECK_VIOLATION)
        })
    })

    // ─── 20260820010000: the sessions_own_activity_type trigger ──────────
    //
    // The trigger is BEFORE INSERT **OR UPDATE**, so it needs four tests, not
    // two. src/app/session/actions.ts's updateSession sends a client-supplied
    // activity_type_id on every single edit, which makes the UPDATE path the
    // live one — an INSERT-only pair would leave the attack it exists to stop
    // completely unproven, in both the reject and the accept direction.

    describe('sessions_own_activity_type trigger', () => {
        it('rejects an INSERT pointing at another user\'s activity type', async () => {
            requireFixture('activity_types')
            const { error } = await userB.from('sessions').insert(
                bSessionRow({ activity_type_id: aRowId.activity_types, date: '2026-08-20' }),
            )
            // The code, not merely "an error": P0001 is the trigger's own
            // RAISE EXCEPTION. Without this, a missing grant or a bad payload
            // would satisfy the test just as well as the check firing.
            expect(error?.code, JSON.stringify(error)).toBe(PG_RAISE_EXCEPTION)
            expect(error?.message).toContain('does not belong to user')
        })

        it('still accepts an INSERT pointing at the user\'s own activity type', async () => {
            const { data, error } = await userB
                .from('sessions')
                .insert(bSessionRow({ date: '2026-08-20' }))
                .select('id')
                .single()
            expect(error).toBeNull()
            expect(data?.id).toBeTruthy()
        })

        it('rejects an UPDATE that repoints a session at another user\'s activity type', async () => {
            requireFixture('activity_types')
            const own = await userB
                .from('sessions')
                .insert(bSessionRow({ date: '2026-08-21' }))
                .select('id')
                .single()
            expect(own.error).toBeNull()

            const { error } = await userB
                .from('sessions')
                .update({ activity_type_id: aRowId.activity_types })
                .eq('id', own.data!.id)
            expect(error?.code, JSON.stringify(error)).toBe(PG_RAISE_EXCEPTION)

            // RLS lets this UPDATE through — user B owns the row — so the
            // trigger is the only thing between the attack and a committed
            // cross-user reference. Prove nothing moved.
            const after = await admin
                .from('sessions')
                .select('activity_type_id')
                .eq('id', own.data!.id)
                .single()
            expect(after.data!.activity_type_id).toBe(bActivityTypeId)
        })

        it('still accepts an owner UPDATE of their own session', async () => {
            // Additive safety for the UPDATE half. This is the exact statement
            // shape updateSession sends: every field, activity_type_id
            // included and unchanged. If the trigger rejected this, every
            // session edit in the app would be broken.
            const own = await userB
                .from('sessions')
                .insert(bSessionRow({ date: '2026-08-22' }))
                .select('id')
                .single()
            expect(own.error).toBeNull()

            const { data, error } = await userB
                .from('sessions')
                .update({ activity_type_id: bActivityTypeId, duration_minutes: 45, load: 60 })
                .eq('id', own.data!.id)
                .select('duration_minutes')
            expect(error, JSON.stringify(error)).toBeNull()
            expect(data).toHaveLength(1)
            expect(data![0].duration_minutes).toBe(45)
        })

        it('does not re-validate an UPDATE that leaves the reference unchanged', async () => {
            // The lock-out the IS DISTINCT FROM gate exists to prevent. A row
            // that already violates the invariant — if production has one —
            // must not cost its owner the ability to edit that session at all.
            // An ungated BEFORE UPDATE trigger would reject every edit to it
            // forever, on any field, while DELETE (which the trigger does not
            // cover) kept working: the worst possible shape.
            //
            // The only way to manufacture such a row through the API is to
            // create a legal one and then move its activity type to the other
            // user — which is also how a real one would arise.
            const orphan = await admin
                .from('activity_types')
                .insert({ user_id: userBId, name: `Orphan Type ${stamp}`, has_distance: false })
                .select('id')
                .single()
            expect(orphan.error).toBeNull()
            const orphanTypeId = orphan.data!.id

            const session = await admin
                .from('sessions')
                .insert(bSessionRow({ activity_type_id: orphanTypeId, date: '2026-08-23' }))
                .select('id')
                .single()
            expect(session.error).toBeNull()

            const reowned = await admin
                .from('activity_types')
                .update({ user_id: userAId })
                .eq('id', orphanTypeId)
                .select('id')
            expect(reowned.error).toBeNull()
            expect(reowned.data).toHaveLength(1)

            const { data, error } = await userB
                .from('sessions')
                .update({ duration_minutes: 61 })
                .eq('id', session.data!.id)
                .select('duration_minutes')
            expect(
                error,
                `a pre-existing violating row must not lock its owner out of unrelated edits: ${JSON.stringify(error)}`,
            ).toBeNull()
            expect(data).toHaveLength(1)
            expect(data![0].duration_minutes).toBe(61)

            // ...and repointing it is still refused, gate or no gate.
            const repoint = await userB
                .from('sessions')
                .update({ activity_type_id: aRowId.activity_types })
                .eq('id', session.data!.id)
            expect(repoint.error?.code, JSON.stringify(repoint.error)).toBe(PG_RAISE_EXCEPTION)

            // Hand the type back, so afterAll's user delete is not blocked by
            // sessions.activity_type_id's ON DELETE RESTRICT.
            await admin.from('activity_types').update({ user_id: userBId }).eq('id', orphanTypeId)
        })
    })

    // ─── 20260820010000: the anon boundary ───────────────────────────────
    //
    // Every assertion below checks the Postgres error CODE. 42501 is
    // insufficient_privilege — the table ACL refusing the statement outright.
    // An earlier version of this test re-submitted user A's own row, primary
    // key and all, so a duplicate-key 23505 satisfied it just as well: it
    // could not tell denial from a collision, and would have gone on passing
    // even if anon regained INSERT tomorrow. Fresh payloads and an exact code
    // are what make these able to fail for the reason they name.
    //
    // Note the shape of the regression each one catches: if anon regained the
    // table grant, RLS would still filter the row and PostgREST would answer
    // with no error at all — so `error?.code` would be undefined and these
    // would fail, which is the point.

    describe('anon has no reach into any owned table', () => {
        it('anon cannot INSERT into any owned table', async () => {
            for (const table of OWNED_TABLES) {
                const { error } = await anonClient.from(table).insert(anonWrite[table])
                expect(error?.code, `${table}: anon INSERT — ${JSON.stringify(error)}`).toBe(PG_PERMISSION_DENIED)
                // The message too, and not for decoration: an INSERT blocked
                // by RLS reports 42501 as well ("new row violates row-level
                // security policy"). Only the ACL refusal says "permission
                // denied for table", so this is the half of the assertion that
                // actually pins the REVOKE rather than the policy behind it.
                expect(error?.message, `${table}: anon INSERT`).toContain('permission denied')
            }
        })

        it('anon cannot UPDATE any owned table', async () => {
            for (const table of OWNED_TABLES) {
                requireFixture(table)
                const { error } = await anonClient.from(table).update(TOUCH[table]).eq('id', aRowId[table])
                expect(error?.code, `${table}: anon UPDATE — ${JSON.stringify(error)}`).toBe(PG_PERMISSION_DENIED)
                expect(error?.message, `${table}: anon UPDATE`).toContain('permission denied')
            }
        })

        it('anon cannot DELETE from any owned table', async () => {
            for (const table of OWNED_TABLES) {
                requireFixture(table)
                const { error } = await anonClient.from(table).delete().eq('id', aRowId[table])
                expect(error?.code, `${table}: anon DELETE — ${JSON.stringify(error)}`).toBe(PG_PERMISSION_DENIED)
                expect(error?.message, `${table}: anon DELETE`).toContain('permission denied')

                const { data } = await admin.from(table).select('id').eq('id', aRowId[table])
                expect(data, `${table}: anon DELETE removed the row`).toHaveLength(1)
            }
        })

        it('anon cannot SELECT google_calendar_credentials', async () => {
            // The single most security-relevant statement in
            // 20260820010000_privacy_hardening.sql. This table holds Google
            // OAuth refresh tokens, and anon is the role the browser-facing
            // publishable key resolves to: REVOKE SELECT ... FROM anon is what
            // keeps a leaked publishable key from being enough to read them.
            //
            // Honest about what this proves: on a fresh local reset anon never
            // held SELECT here to begin with (see 20260820005000's header), so
            // this pins the invariant rather than demonstrating the REVOKE
            // flipping a bit. Production is where the REVOKE does work — and
            // this is the test that fails if a later migration hands the grant
            // back, in either place.
            const { data, error } = await anonClient.from('google_calendar_credentials').select('*')
            expect(error?.code, JSON.stringify(error)).toBe(PG_PERMISSION_DENIED)
            expect(error?.message).toContain('permission denied')
            expect(data).toBeNull()
        })

        it('anon cannot execute is_competition_member', async () => {
            const { error } = await anonClient.rpc('is_competition_member', { target: competitionId })
            expect(error, 'anon must not be able to call is_competition_member').not.toBeNull()
            expect(error?.code, JSON.stringify(error)).toBe(PG_PERMISSION_DENIED)
        })
    })
})

describe.skipIf(!stackIsUp)('shared lookup tables are read-only to the API', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()

    let readerId = ''
    let reader: SupabaseClient

    // Valid, constraint-satisfying payloads per table, so a rejected insert
    // proves the ownership/grant boundary rather than a CHECK constraint on
    // exercise_type (gym_exercises and home_exercises use different allowed
    // values for that column).
    const INSERT_PAYLOAD = {
        gym_exercises: { name: `Hacked Exercise ${stamp}`, exercise_type: 'sets_reps_kg' },
        home_exercises: { name: `Hacked Exercise ${stamp}`, exercise_type: 'sets_reps' },
    } as const

    beforeAll(async () => {
        const email = `own-lookup-${stamp}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        readerId = created.data.user!.id

        reader = await signIn(email)
    })

    afterAll(async () => {
        if (readerId) await admin.auth.admin.deleteUser(readerId)
    })

    describe.each(['gym_exercises', 'home_exercises'] as const)('%s', (table) => {
        it('an authenticated user can read it', async () => {
            const { data, error } = await reader.from(table).select('*').limit(1)
            expect(error).toBeNull()
            expect(data!.length).toBeGreaterThan(0)
        })

        it('an authenticated user cannot INSERT', async () => {
            const { error } = await reader.from(table).insert(INSERT_PAYLOAD[table])
            expect(error?.code, JSON.stringify(error)).toBe(PG_PERMISSION_DENIED)
            expect(error?.message).toContain('permission denied')
        })

        it('an authenticated user cannot UPDATE', async () => {
            const existing = await admin.from(table).select('id').limit(1).single()
            expect(existing.error).toBeNull()

            const { data } = await reader
                .from(table)
                .update({ sort_order: 999 })
                .eq('id', existing.data!.id)
                .select()
            expect(data ?? []).toEqual([])
        })
    })
})
