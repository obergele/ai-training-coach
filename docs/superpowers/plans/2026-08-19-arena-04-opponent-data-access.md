# Arena Wave 2 — Opponent Data Access Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let each player see which category their opponent trained on which day, and how many — and nothing else — through three `SECURITY DEFINER` RPCs and a typed server-side wrapper.

**Architecture:** Two independent tracks against a frozen row contract. Track A adds one migration holding three `SECURITY DEFINER STABLE` functions that check competition membership before returning aggregates, plus integration tests against the local Supabase stack. Track B adds pure composition helpers and a server-only wrapper that turns those rows into `WeekScore` / `YearGrid`, tested with fake rows and no database. The two tracks share no files. Track C is a serial review that runs Track B's wrapper against Track A's applied migration, because neither track alone can catch a column-name mismatch.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres + RLS, `@supabase/ssr`, `@supabase/supabase-js`), `date-fns` 4.1.0 + `date-fns-tz` 3, Vitest + jsdom, Supabase CLI against Docker.

**Spec:** `docs/superpowers/specs/2026-08-19-arena-04-opponent-data-access-design.md`

## Global Constraints

- Branch is `arena-wave-2`, already created from `main` at `0594853` and already holding the spec commit `4b296e4`. Do not create it again.
- TypeScript strict. No `any` unless suppressing a third-party type issue, with a comment explaining why.
- Use the `@/` import alias for everything under `src/`.
- **Do not add dependencies.** Everything needed is installed: `date-fns`, `date-fns-tz`, `zod`, `@supabase/supabase-js`, `@supabase/ssr`.
- Tests live next to their source with a `*.test.ts` extension.
- `src/lint-gate.test.ts` runs ESLint across the project as a test, so every file you add must be lint-clean or the suite fails. **An unused import is a test failure, not a warning.**
- `tsconfig.json` includes `**/*.ts`, so test files are type-checked. They must compile under strict mode.
- The local Supabase stack uses **remapped ports**: API on `55321`, database on `55322`. The `5432x` defaults belong to an unrelated project on this machine.
- Every migration must be idempotent: `DROP FUNCTION IF EXISTS` before `CREATE OR REPLACE FUNCTION`, `CREATE INDEX IF NOT EXISTS`.
- **Never deploy a migration.** This plan runs migrations locally only. Production deploys need explicit human approval per `AGENTS.md`, and a `PreToolUse` hook enforces it. Never pass `--linked`, `--db-url` or `--project-ref` to `db reset`.
- Every Supabase call checks the `error` field. Never log an email address, token, or session value.
- Files use **LF** line endings. If your editor writes CRLF, run `perl -pi -e 's/\r\n/\n/g' <file>` before committing — this has bitten the repo twice.
- **No existing RLS policy may be modified, added, or dropped.** If you find yourself editing a policy on `sessions` or `activity_types`, stop: you have misread the plan.

### Local stack commands

```bash
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime
npx supabase db reset    # replays every migration from scratch, locally
npx supabase stop
```

### Verification commands

```bash
npm run test        # vitest run
npm run lint        # eslint
npm run typecheck   # tsc --noEmit
```

---

## File Structure

**Track A owns these and nothing else:**

| File | Responsibility |
|---|---|
| `supabase/migrations/20260819040000_competition_rpcs.sql` | Create the three functions, revoke/grant `EXECUTE`, add one index. Purely additive. |
| `src/utils/competition/competition-rpc.test.ts` | Integration tests against the local stack. Proves the membership boundary and that nothing outside the documented signatures leaks. |

**Track B owns these and nothing else:**

| File | Responsibility |
|---|---|
| `src/utils/competition/types.ts` *(modify)* | Add `'empty'` to `WeekOutcome`; add `CompetitionContext`, `YearWeek`, `YearGrid`. |
| `src/utils/competition/score.ts` *(modify)* | Narrow `resolveOutcome`'s parameters; add the `'empty'` branch. |
| `src/utils/competition/score.test.ts` *(modify)* | Cases for the new branch. |
| `src/utils/profile/profile.ts` *(modify)* | Extract `displayNameOrFallback` from `resolveDisplayName`. |
| `src/utils/profile/profile.test.ts` *(modify)* | Cases for the extracted helper. |
| `src/utils/competition/compose.ts` *(create)* | Pure. RPC row types, `toContext`, `daysFromCounts`, `buildWeekScore`, `buildYearGrid`. No I/O, no `new Date()`. |
| `src/utils/competition/compose.test.ts` *(create)* | Unit tests with fake rows. |
| `src/utils/competition/queries.ts` *(create)* | Server-only I/O. Calls the RPCs, hands rows to `compose.ts`, returns `null` on any error. |
| `src/utils/competition/queries.test.ts` *(create)* | Unit tests with the Supabase client mocked. |

**Why `compose.ts` is split from `queries.ts`:** everything worth testing is the composition, and it is pure. Keeping it out of the file that touches `cookies()` means Track B needs no database, no mock of `next/headers`, and no fake timers — `now` is a parameter.

---

## Track A and Track B are independent

They share no file. Dispatch them concurrently. Track C runs only after both are merged.

---

# TRACK A — SQL migration and the security boundary

## Task A1: `get_my_competition`

**Files:**
- Create: `supabase/migrations/20260819040000_competition_rpcs.sql`
- Test: `src/utils/competition/competition-rpc.test.ts`

**Interfaces:**
- Consumes: `public.competitions`, `public.competition_members`, `public.profiles` from `20260819020000_competition_foundation.sql` and `20260819000000_profiles.sql`.
- Produces: `public.get_my_competition() RETURNS TABLE (competition_id uuid, timezone text, started_on date, slot text, is_me boolean, accent text, display_name text)`.

- [ ] **Step 1: Confirm the local stack is running**

```bash
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime
curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:55321/rest/v1/
```

Expected: `200`. If Docker is not running, start it first. Every test below self-skips when the stack is unreachable, so a skipped suite is **not** a pass.

- [ ] **Step 2: Write the failing test file**

Create `src/utils/competition/competition-rpc.test.ts`. The credentials and the `stackIsUp` probe are copied from the existing `src/utils/competition/competition-rls.test.ts` — these are the CLI's published local development keys, never production credentials.

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'

// Local development values, published by the CLI — never production credentials.
const API_URL = process.env.SUPABASE_LOCAL_URL ?? 'http://127.0.0.1:55321'
const ANON_KEY =
    process.env.SUPABASE_LOCAL_ANON_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0'
const SERVICE_ROLE_KEY =
    process.env.SUPABASE_LOCAL_SERVICE_ROLE_KEY ??
    'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU'

const PASSWORD = 'password123!'

// ISO week 24 of 2026 runs Monday 2026-06-08 to Sunday 2026-06-14. Fixed dates
// in the past, so the week is always complete no matter when the suite runs.
const MONDAY = '2026-06-08'
const TUESDAY = '2026-06-09'
const SUNDAY = '2026-06-14'
const ISO_YEAR = 2026
const ISO_WEEK = 24

const stackIsUp = await fetch(`${API_URL}/rest/v1/`, {
    headers: { apikey: ANON_KEY },
    signal: AbortSignal.timeout(2000),
})
    .then(() => true)
    .catch(() => false)

describe.skipIf(!stackIsUp)('competition RPCs', () => {
    const admin = createClient(API_URL, SERVICE_ROLE_KEY, { auth: { persistSession: false } })
    const stamp = Date.now()

    let memberAId = ''
    let memberBId = ''
    let outsiderId = ''
    let competitionId = ''
    let memberA: SupabaseClient
    let outsider: SupabaseClient

    async function signIn(email: string): Promise<SupabaseClient> {
        const client = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })
        const { error } = await client.auth.signInWithPassword({ email, password: PASSWORD })
        expect(error).toBeNull()
        return client
    }

    async function addActivityType(
        userId: string,
        name: string,
        category: string,
        scoresPoints = true,
    ): Promise<string> {
        const { data, error } = await admin
            .from('activity_types')
            .insert({ user_id: userId, name, has_distance: false, category, scores_points: scoresPoints })
            .select('id')
            .single()
        expect(error).toBeNull()
        return data!.id
    }

    async function addSession(userId: string, activityTypeId: string, date: string) {
        const { error } = await admin.from('sessions').insert({
            user_id: userId,
            activity_type_id: activityTypeId,
            date,
            time: '07:30',
            duration_minutes: 45,
            load: 100,
        })
        expect(error).toBeNull()
    }

    beforeAll(async () => {
        const emails = [
            `rpc-a-${stamp}@example.test`,
            `rpc-b-${stamp}@example.test`,
            `rpc-c-${stamp}@example.test`,
        ]
        const ids: string[] = []
        for (const email of emails) {
            const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
            expect(created.error).toBeNull()
            ids.push(created.data.user!.id)
        }
        ;[memberAId, memberBId, outsiderId] = ids

        for (const [id, name] of [[memberAId, 'Ada'], [memberBId, 'Linus']] as const) {
            const { error } = await admin.from('profiles').upsert({ id, display_name: name })
            expect(error).toBeNull()
        }

        const competition = await admin
            .from('competitions')
            .insert({ name: 'RPC Arena', started_on: '2026-01-05' })
            .select('id')
            .single()
        expect(competition.error).toBeNull()
        competitionId = competition.data!.id

        const members = await admin.from('competition_members').insert([
            { competition_id: competitionId, user_id: memberAId, slot: 'p1', accent: 'cyan' },
            { competition_id: competitionId, user_id: memberBId, slot: 'p2', accent: 'lime' },
        ])
        expect(members.error).toBeNull()

        // Player A: 2 runs on Monday, 1 gym on Sunday, 1 non-scoring Sick session.
        const aRun = await addActivityType(memberAId, `Run ${stamp}`, 'RUN')
        const aGym = await addActivityType(memberAId, `Gym ${stamp}`, 'GYM')
        const aSick = await addActivityType(memberAId, `Sick ${stamp}`, 'OTHER', false)
        await addSession(memberAId, aRun, MONDAY)
        await addSession(memberAId, aRun, MONDAY)
        await addSession(memberAId, aGym, SUNDAY)
        await addSession(memberAId, aSick, TUESDAY)

        // Player B: 1 run on Tuesday.
        const bRun = await addActivityType(memberBId, `Run ${stamp}`, 'RUN')
        await addSession(memberBId, bRun, TUESDAY)

        memberA = await signIn(emails[0])
        outsider = await signIn(emails[2])
    })

    afterAll(async () => {
        await admin.from('competitions').delete().eq('id', competitionId)
        for (const id of [memberAId, memberBId, outsiderId]) {
            if (id) await admin.auth.admin.deleteUser(id)
        }
    })

    describe('get_my_competition', () => {
        it('returns both members with exactly one is_me', async () => {
            const { data, error } = await memberA.rpc('get_my_competition')

            expect(error).toBeNull()
            expect(data).toHaveLength(2)
            expect(data!.filter((row: { is_me: boolean }) => row.is_me)).toHaveLength(1)
            expect(data!.map((row: { slot: string }) => row.slot)).toEqual(['p1', 'p2'])
        })

        it('returns exactly the documented columns', async () => {
            const { data } = await memberA.rpc('get_my_competition')

            expect(Object.keys(data![0]).sort()).toEqual(
                ['accent', 'competition_id', 'display_name', 'is_me', 'slot', 'started_on', 'timezone'].sort(),
            )
        })

        it('shows the caller their opponent display name', async () => {
            const { data } = await memberA.rpc('get_my_competition')
            const names = data!.map((row: { display_name: string }) => row.display_name)

            expect(names).toContain('Ada')
            expect(names).toContain('Linus')
        })

        it('returns nothing to someone in no competition', async () => {
            const { data, error } = await outsider.rpc('get_my_competition')

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run src/utils/competition/competition-rpc.test.ts`

Expected: FAIL. PostgREST reports `PGRST202` — "Could not find the function `public.get_my_competition` without parameters in the schema cache". If instead every test is *skipped*, the stack is down — go back to Step 1.

- [ ] **Step 4: Write the migration**

Create `supabase/migrations/20260819040000_competition_rpcs.sql`.

Note the timestamp. The feature request proposes `20260818030000`, which sorts *before* `20260819020000_competition_foundation.sql` — the migration that creates the tables these functions read. On a fresh `db reset` the functions would be created before their tables exist.

```sql
-- RLS intent: this migration relaxes NOTHING. Every ownership policy on
-- sessions and activity_types is untouched. The only cross-user read in this
-- app happens through the three SECURITY DEFINER functions below, each of
-- which verifies competition membership before returning a single row, and
-- each of which returns aggregates only — never a session id, a user id, a
-- duration, a distance, a load, a training effect, a time of day, or an email.
--
-- SECURITY DEFINER means these run as the migration owner and bypass RLS
-- entirely. The membership check is therefore not a convenience: it is the
-- whole authorization boundary. search_path is emptied so every identifier is
-- schema-qualified and no caller-controlled schema can shadow a table.

-- DROP before CREATE OR REPLACE: changing a RETURNS TABLE signature is not a
-- "replace" to Postgres, it is an error. Dropping first keeps the migration
-- re-runnable while the signature is still being iterated on.
DROP FUNCTION IF EXISTS public.get_my_competition();

-- No competition id parameter, so the boundary is the auth.uid() restriction
-- in the WHERE clause. An unauthenticated caller has a null auth.uid(), which
-- matches nothing — zero rows, and no error that would confirm a competition
-- exists.
--
-- is_me replaces the user_id the feature request originally proposed. The
-- wrapper only needs to know which of the two rows belongs to the caller, and
-- a boolean answers that without a uuid ever crossing the boundary.
CREATE OR REPLACE FUNCTION public.get_my_competition()
RETURNS TABLE (
    competition_id UUID,
    timezone TEXT,
    started_on DATE,
    slot TEXT,
    is_me BOOLEAN,
    accent TEXT,
    display_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
    SELECT c.id,
           c.timezone,
           c.started_on,
           m.slot,
           COALESCE(m.user_id = auth.uid(), false),
           m.accent,
           COALESCE(p.display_name, '')
    FROM public.competitions c
    JOIN public.competition_members m ON m.competition_id = c.id
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE c.id IN (
        SELECT mine.competition_id
        FROM public.competition_members mine
        WHERE mine.user_id = auth.uid()
    )
    ORDER BY m.slot;
$fn$;

-- Postgres grants EXECUTE to PUBLIC by default when a function is created, so
-- the REVOKE is not optional — without it, GRANT ... TO authenticated leaves
-- the function callable by every role including anon.
REVOKE EXECUTE ON FUNCTION public.get_my_competition() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_competition() TO authenticated;
```

- [ ] **Step 5: Apply the migration and run the test**

```bash
npx supabase db reset
npx vitest run src/utils/competition/competition-rpc.test.ts
```

Expected: PASS, 4 tests.

`db reset` replaying cleanly is itself the proof that the timestamp fix is correct — if the file were still named `20260818030000`, this step would fail with "relation public.competitions does not exist".

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20260819040000_competition_rpcs.sql src/utils/competition/competition-rpc.test.ts
git commit -m "feat(arena-04): add get_my_competition aggregate RPC"
```

---

## Task A2: `get_competition_week`

**Files:**
- Modify: `supabase/migrations/20260819040000_competition_rpcs.sql` (append)
- Modify: `src/utils/competition/competition-rpc.test.ts` (append a `describe` block)

**Interfaces:**
- Consumes: the fixtures and helpers from Task A1's test file.
- Produces: `public.get_competition_week(p_competition_id uuid, p_iso_year int, p_iso_week int) RETURNS TABLE (slot text, day_index int, category text, workout_count int)`. `day_index` is 0=Monday … 6=Sunday.

- [ ] **Step 1: Write the failing tests**

Append this `describe` block inside the top-level `describe.skipIf(...)` in `src/utils/competition/competition-rpc.test.ts`:

```ts
    describe('get_competition_week', () => {
        async function week(client: SupabaseClient, isoYear = ISO_YEAR, isoWeek = ISO_WEEK) {
            return client.rpc('get_competition_week', {
                p_competition_id: competitionId,
                p_iso_year: isoYear,
                p_iso_week: isoWeek,
            })
        }

        it('returns exactly the documented columns', async () => {
            const { data, error } = await week(memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                ['category', 'day_index', 'slot', 'workout_count'].sort(),
            )
        })

        it('maps Monday to day_index 0 and Sunday to 6', async () => {
            const { data } = await week(memberA)
            const monday = data!.find(
                (r: { slot: string; category: string }) => r.slot === 'p1' && r.category === 'RUN',
            )
            const sunday = data!.find(
                (r: { slot: string; category: string }) => r.slot === 'p1' && r.category === 'GYM',
            )

            expect(monday.day_index).toBe(0)
            expect(monday.workout_count).toBe(2)
            expect(sunday.day_index).toBe(6)
            expect(sunday.workout_count).toBe(1)
        })

        it('lets a member see the opponent counts', async () => {
            const { data } = await week(memberA)
            const opponent = data!.filter((r: { slot: string }) => r.slot === 'p2')

            expect(opponent).toHaveLength(1)
            expect(opponent[0]).toMatchObject({ day_index: 1, category: 'RUN', workout_count: 1 })
        })

        it('excludes a session whose activity type does not score', async () => {
            const { data } = await week(memberA)

            // The Sick session sits on Tuesday for p1. Only p2 trained that day.
            expect(
                data!.filter((r: { slot: string; day_index: number }) => r.slot === 'p1' && r.day_index === 1),
            ).toEqual([])
        })

        it('returns zero rows and no error to a non-member', async () => {
            const { data, error } = await week(outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a week nobody trained in', async () => {
            const { data, error } = await week(memberA, 2026, 25)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a future week', async () => {
            const { data, error } = await week(memberA, 2099, 1)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/competition-rpc.test.ts`

Expected: FAIL with `PGRST202` — the function does not exist. The four Task A1 tests still pass.

- [ ] **Step 3: Append the function to the migration**

Append to `supabase/migrations/20260819040000_competition_rpcs.sql`:

```sql
DROP FUNCTION IF EXISTS public.get_competition_week(UUID, INT, INT);

-- Aliased as atype, never at: AT is a SQL keyword (AT TIME ZONE).
--
-- sessions.date is a bare DATE. It carries no instant, so there is nothing to
-- convert into the competition's timezone — it is already the wall-clock day
-- the user picked when logging. Both players' dates are compared like for
-- like. The competition timezone still decides which week is *current*, but
-- that question is answered in week.ts, not here.
CREATE OR REPLACE FUNCTION public.get_competition_week(
    p_competition_id UUID,
    p_iso_year INT,
    p_iso_week INT
)
RETURNS TABLE (
    slot TEXT,
    day_index INT,
    category TEXT,
    workout_count INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    -- The authorization boundary. Everything past this point reads both
    -- players' rows with RLS bypassed, so it stays the first statement.
    IF NOT EXISTS (
        SELECT 1
        FROM public.competition_members m
        WHERE m.competition_id = p_competition_id
          AND m.user_id = auth.uid()
    ) THEN
        RETURN;
    END IF;

    -- Every column reference is alias-qualified on purpose: RETURNS TABLE
    -- declares output parameters named slot, day_index, category and
    -- workout_count, and in plpgsql an unqualified reference to one of those
    -- raises "column reference is ambiguous" at call time, not at creation.
    -- GROUP BY uses ordinals for the same reason.
    RETURN QUERY
    SELECT m.slot,
           (EXTRACT(ISODOW FROM s.date)::INT - 1),
           COALESCE(atype.category, 'OTHER'),
           COUNT(*)::INT
    FROM public.competition_members m
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
      AND EXTRACT(WEEK FROM s.date)::INT = p_iso_week
    GROUP BY 1, 2, 3;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_competition_week(UUID, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_week(UUID, INT, INT) TO authenticated;
```

`EXTRACT(ISODOW ...)` is 1=Monday … 7=Sunday, hence the `- 1`. `EXTRACT(WEEK ...)` is the ISO 8601 week number in Postgres, which is what makes it agree with `date-fns`' `getISOWeek`.

- [ ] **Step 4: Apply and run**

```bash
npx supabase db reset
npx vitest run src/utils/competition/competition-rpc.test.ts
```

Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260819040000_competition_rpcs.sql src/utils/competition/competition-rpc.test.ts
git commit -m "feat(arena-04): add get_competition_week aggregate RPC"
```

---

## Task A3: `get_competition_year`

**Files:**
- Modify: `supabase/migrations/20260819040000_competition_rpcs.sql` (append)
- Modify: `src/utils/competition/competition-rpc.test.ts` (append a `describe` block)

**Interfaces:**
- Produces: `public.get_competition_year(p_competition_id uuid, p_iso_year int) RETURNS TABLE (iso_week int, slot text, points int, run_count int, gym_count int)`.

- [ ] **Step 1: Write the failing tests**

Append inside the top-level `describe.skipIf(...)`:

```ts
    describe('get_competition_year', () => {
        async function year(client: SupabaseClient, isoYear = ISO_YEAR) {
            return client.rpc('get_competition_year', {
                p_competition_id: competitionId,
                p_iso_year: isoYear,
            })
        }

        it('returns exactly the documented columns', async () => {
            const { data, error } = await year(memberA)

            expect(error).toBeNull()
            expect(Object.keys(data![0]).sort()).toEqual(
                ['gym_count', 'iso_week', 'points', 'run_count', 'slot'].sort(),
            )
        })

        it('aggregates points and category counts per slot per week', async () => {
            const { data } = await year(memberA)
            const p1 = data!.find(
                (r: { iso_week: number; slot: string }) => r.iso_week === ISO_WEEK && r.slot === 'p1',
            )
            const p2 = data!.find(
                (r: { iso_week: number; slot: string }) => r.iso_week === ISO_WEEK && r.slot === 'p2',
            )

            // p1: 2 runs + 1 gym = 3 points. The Sick session does not count.
            expect(p1).toMatchObject({ points: 3, run_count: 2, gym_count: 1 })
            expect(p2).toMatchObject({ points: 1, run_count: 1, gym_count: 0 })
        })

        it('omits weeks with no activity rather than returning zeros', async () => {
            const { data } = await year(memberA)

            expect(data!.every((r: { iso_week: number }) => r.iso_week === ISO_WEEK)).toBe(true)
        })

        it('returns zero rows and no error to a non-member', async () => {
            const { data, error } = await year(outsider)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('returns zero rows for a year with no activity', async () => {
            const { data, error } = await year(memberA, 2099)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/competition-rpc.test.ts`

Expected: FAIL with `PGRST202`.

- [ ] **Step 3: Append the function to the migration**

```sql
DROP FUNCTION IF EXISTS public.get_competition_year(UUID, INT);

-- points is the total of scoring sessions in the week: one sessions row is one
-- point. run_count and gym_count are returned so the wrapper can evaluate the
-- 3-runs-and-1-gym safety net without a full day-by-day breakdown, which the
-- year grid never renders.
CREATE OR REPLACE FUNCTION public.get_competition_year(
    p_competition_id UUID,
    p_iso_year INT
)
RETURNS TABLE (
    iso_week INT,
    slot TEXT,
    points INT,
    run_count INT,
    gym_count INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.competition_members m
        WHERE m.competition_id = p_competition_id
          AND m.user_id = auth.uid()
    ) THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT EXTRACT(WEEK FROM s.date)::INT,
           m.slot,
           COUNT(*)::INT,
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') = 'RUN')::INT,
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') = 'GYM')::INT
    FROM public.competition_members m
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
    GROUP BY 1, 2;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_competition_year(UUID, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_year(UUID, INT) TO authenticated;
```

- [ ] **Step 4: Apply and run**

```bash
npx supabase db reset
npx vitest run src/utils/competition/competition-rpc.test.ts
```

Expected: PASS, 16 tests.

- [ ] **Step 5: Commit**

```bash
git add supabase/migrations/20260819040000_competition_rpcs.sql src/utils/competition/competition-rpc.test.ts
git commit -m "feat(arena-04): add get_competition_year aggregate RPC"
```

---

## Task A4: Leak proofs, role denial, and the index

This is the task the whole feature exists for. Everything above proves the RPCs *work*; this proves they do not give away anything else.

**Files:**
- Modify: `supabase/migrations/20260819040000_competition_rpcs.sql` (append the index)
- Modify: `src/utils/competition/competition-rpc.test.ts` (append a `describe` block)

- [ ] **Step 1: Write the failing tests**

Append inside the top-level `describe.skipIf(...)`:

```ts
    describe('privacy boundary', () => {
        // Every column the spec forbids crossing the boundary, plus the two
        // identifiers. A single sweep over all three payloads catches a column
        // added later by someone who did not read the spec.
        const FORBIDDEN = [
            'duration_minutes',
            'distance_km',
            'load',
            'aerobic_te',
            'anaerobic_te',
            'user_id',
            'session_id',
            'email',
        ]

        async function allPayloads(): Promise<string> {
            const mine = await memberA.rpc('get_my_competition')
            const week = await memberA.rpc('get_competition_week', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await memberA.rpc('get_competition_year', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
            })

            return JSON.stringify([mine.data, week.data, year.data])
        }

        it('leaks no forbidden column through any RPC', async () => {
            const payload = await allPayloads()

            for (const column of FORBIDDEN) {
                expect(payload).not.toContain(column)
            }
        })

        it('leaks no email address through any RPC', async () => {
            const payload = await allPayloads()

            expect(payload).not.toContain('@')
        })

        it('leaks no session id through any RPC', async () => {
            const { data: sessions } = await admin.from('sessions').select('id').eq('user_id', memberBId)
            const payload = await allPayloads()

            expect(sessions!.length).toBeGreaterThan(0)
            for (const session of sessions!) {
                expect(payload).not.toContain(session.id)
            }
        })

        it('does not let one player read the other raw sessions rows', async () => {
            const { data, error } = await memberA.from('sessions').select('*').eq('user_id', memberBId)

            expect(error).toBeNull()
            expect(data).toEqual([])
        })

        it('denies the anon role every RPC', async () => {
            const anon = createClient(API_URL, ANON_KEY, { auth: { persistSession: false } })

            const mine = await anon.rpc('get_my_competition')
            const week = await anon.rpc('get_competition_week', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
                p_iso_week: ISO_WEEK,
            })
            const year = await anon.rpc('get_competition_year', {
                p_competition_id: competitionId,
                p_iso_year: ISO_YEAR,
            })

            expect(mine.error).not.toBeNull()
            expect(week.error).not.toBeNull()
            expect(year.error).not.toBeNull()
        })
    })
```

- [ ] **Step 2: Run the tests**

Run: `npx vitest run src/utils/competition/competition-rpc.test.ts`

Expected: the four leak tests PASS already (the functions were written correctly), and `denies the anon role every RPC` PASSES because Task A1–A3 each included the `REVOKE`.

**If any test fails, that is a real defect — fix the migration, not the test.** In particular, if the anon test fails, a `REVOKE EXECUTE ... FROM PUBLIC, anon` line is missing or misspelled: Postgres grants `EXECUTE` to `PUBLIC` at creation time, so a missing revoke leaves the function world-callable.

- [ ] **Step 3: Append the index to the migration**

```sql
-- Additive and cheap. The EXTRACT predicates above cannot use it for the date
-- range, but every one of these functions joins sessions on user_id.
CREATE INDEX IF NOT EXISTS sessions_user_id_date_idx ON public.sessions (user_id, date);
```

- [ ] **Step 4: Verify the migration replays from empty and the whole suite is green**

```bash
npx supabase db reset
npm run test
npm run lint
npm run typecheck
```

Expected: `db reset` replays all 14 migrations without error. All tests pass, including `src/lint-gate.test.ts`.

- [ ] **Step 5: Confirm no existing policy was touched**

```bash
git diff main --stat -- supabase/migrations/
git diff main -- supabase/migrations/ | grep -E "^\+.*(POLICY|ALTER TABLE)" || echo "no policy or table changes — correct"
```

Expected: exactly one new migration file, and no added `POLICY` or `ALTER TABLE` line. If either appears, the change is out of scope — remove it.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20260819040000_competition_rpcs.sql src/utils/competition/competition-rpc.test.ts
git commit -m "test(arena-04): prove the RPC privacy boundary and add the sessions index"
```

---

# TRACK B — Composition and the typed wrapper

## Task B1: `'empty'` outcome and the narrowed `resolveOutcome`

**Files:**
- Modify: `src/utils/competition/types.ts`
- Modify: `src/utils/competition/score.ts:32-42`
- Test: `src/utils/competition/score.test.ts`

**Interfaces:**
- Produces: `WeekOutcome` gains `'empty'`. `OutcomeInput = { points: number; safetyNetSecured: boolean }`. `resolveOutcome(p1: OutcomeInput, p2: OutcomeInput, isComplete: boolean): WeekOutcome`. Types `CompetitionContext`, `YearWeek`, `YearGrid` — consumed by Tasks B4, B5, B6.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/competition/score.test.ts`. `resolveOutcome` now accepts the narrow shape, so the tests no longer need to build whole `PlayerWeek` objects:

```ts
describe('resolveOutcome — empty weeks', () => {
    const nobody = { points: 0, safetyNetSecured: false }

    it('reports a finished week nobody played as empty, not a draw', () => {
        expect(resolveOutcome(nobody, nobody, true)).toBe('empty')
    })

    it('reports the current week nobody has played yet as in-progress', () => {
        expect(resolveOutcome(nobody, nobody, false)).toBe('in-progress')
    })

    it('still reports a contested equal week as a draw', () => {
        const three = { points: 3, safetyNetSecured: false }

        expect(resolveOutcome(three, three, true)).toBe('draw')
    })

    it('prefers the tie condition over every other result', () => {
        const secured = { points: 4, safetyNetSecured: true }

        expect(resolveOutcome(secured, secured, true)).toBe('tie-condition')
        expect(resolveOutcome(secured, secured, false)).toBe('tie-condition')
    })

    it('still picks a winner when only one player played', () => {
        expect(resolveOutcome({ points: 1, safetyNetSecured: false }, nobody, true)).toBe('p1')
        expect(resolveOutcome(nobody, { points: 1, safetyNetSecured: false }, true)).toBe('p2')
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/score.test.ts`

Expected: FAIL — `expected 'draw' to be 'empty'` on the first test.

- [ ] **Step 3: Add the types**

In `src/utils/competition/types.ts`, replace the `WeekOutcome` line with:

```ts
export type WeekOutcome =
    | 'p1'
    | 'p2'
    | 'draw'
    | 'tie-condition'
    | 'in-progress'
    /**
     * Nobody trained. Only reachable at 0–0, which is why it can be derived
     * rather than stored. The year grid blacks it out instead of showing it as
     * a draw — see the 2026-08-19 decision in the arena-04 design doc, which
     * supersedes feature 09's original "this is a draw" edge case.
     */
    | 'empty'
```

Then append to the same file:

```ts
export type CompetitionContext = {
    competitionId: string
    timezone: string
    startedOn: string // 'yyyy-MM-dd'
    /** Which slot the caller occupies. Screens put this player on the left. */
    me: PlayerSlot
    p1: { displayName: string; accent: PlayerAccent }
    p2: { displayName: string; accent: PlayerAccent }
}

export type YearWeek = {
    isoWeek: number
    p1Points: number
    p2Points: number
    p1Secured: boolean
    p2Secured: boolean
    outcome: WeekOutcome
}

export type YearGrid = {
    competitionId: string
    isoYear: number
    /**
     * One entry per ISO week from the competition's start through the current
     * week, with no gaps. Weeks outside that range are absent entirely — that
     * is how a screen tells "not yet started / still in the future" apart from
     * "nobody trained", which is an entry with outcome 'empty'.
     */
    weeks: YearWeek[]
}
```

- [ ] **Step 4: Narrow `resolveOutcome` and add the branch**

In `src/utils/competition/score.ts`, replace the `resolveOutcome` function with:

```ts
/**
 * The only part of a week's result that decides the outcome. PlayerWeek
 * satisfies it structurally, so week screens pass their PlayerWeek unchanged
 * while the year grid passes raw counts.
 */
export type OutcomeInput = { points: number; safetyNetSecured: boolean }

/**
 * The tie condition outranks points, and it outranks them mid-week too: it can
 * only ever become true, so reporting it early can never be contradicted later.
 */
export function resolveOutcome(p1: OutcomeInput, p2: OutcomeInput, isComplete: boolean): WeekOutcome {
    if (p1.safetyNetSecured && p2.safetyNetSecured) return 'tie-condition'
    if (!isComplete) return 'in-progress'
    // Both at zero is only reachable when neither player logged anything, so
    // this is an unplayed week rather than a contested draw.
    if (p1.points === 0 && p2.points === 0) return 'empty'
    if (p1.points > p2.points) return 'p1'
    if (p2.points > p1.points) return 'p2'
    return 'draw'
}
```

**Then fix the import.** `PlayerWeek` is no longer referenced in `score.ts`, and `src/lint-gate.test.ts` fails the whole suite on an unused import. Line 2 must become:

```ts
import type { DayEntry, DayIndex, WeekOutcome, WorkoutCategory } from './types'
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/utils/competition/`

Expected: PASS. The pre-existing `score.test.ts` cases still pass — `PlayerWeek` is structurally assignable to `OutcomeInput`, so no existing call needed changing.

- [ ] **Step 6: Commit**

```bash
git add src/utils/competition/types.ts src/utils/competition/score.ts src/utils/competition/score.test.ts
git commit -m "feat(arena-04): distinguish an unplayed week from a contested draw"
```

---

## Task B2: `displayNameOrFallback`

**Files:**
- Modify: `src/utils/profile/profile.ts:22-25`
- Test: `src/utils/profile/profile.test.ts`

**Interfaces:**
- Produces: `displayNameOrFallback(name: string | null | undefined): string` — consumed by Task B3.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/profile/profile.test.ts`:

```ts
describe('displayNameOrFallback', () => {
    it('returns a trimmed name', () => {
        expect(displayNameOrFallback('  Ada  ')).toBe('Ada')
    })

    it('falls back on an empty string', () => {
        expect(displayNameOrFallback('')).toBe(FALLBACK_DISPLAY_NAME)
    })

    it('falls back on a whitespace-only name', () => {
        expect(displayNameOrFallback('   ')).toBe(FALLBACK_DISPLAY_NAME)
    })

    it('falls back on null and undefined', () => {
        expect(displayNameOrFallback(null)).toBe(FALLBACK_DISPLAY_NAME)
        expect(displayNameOrFallback(undefined)).toBe(FALLBACK_DISPLAY_NAME)
    })
})
```

Add `displayNameOrFallback` to the existing import from `./profile` at the top of the file.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/profile/profile.test.ts`

Expected: FAIL — `displayNameOrFallback is not a function`.

- [ ] **Step 3: Extract the helper**

In `src/utils/profile/profile.ts`, replace `resolveDisplayName` with:

```ts
/**
 * The fallback rule for a bare name string. `profiles.display_name` is
 * NOT NULL DEFAULT '', so the empty string — not null — is the common case.
 * Never fall back to an email address (AGENTS.md § Sensitive Data).
 */
export function displayNameOrFallback(name: string | null | undefined): string {
    const trimmed = name?.trim() ?? ''
    return trimmed.length > 0 ? trimmed : FALLBACK_DISPLAY_NAME
}

export function resolveDisplayName(profile: Profile | null): string {
    return displayNameOrFallback(profile?.display_name)
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/profile/`

Expected: PASS, including the pre-existing `resolveDisplayName` cases — behaviour is unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/utils/profile/profile.ts src/utils/profile/profile.test.ts
git commit -m "refactor(arena-04): extract displayNameOrFallback for RPC display names"
```

---

## Task B3: RPC row types, `toContext`, and `daysFromCounts`

**Files:**
- Create: `src/utils/competition/compose.ts`
- Test: `src/utils/competition/compose.test.ts`

**Interfaces:**
- Consumes: `displayNameOrFallback` (B2); `CompetitionContext`, `DayEntry`, `DayIndex`, `PlayerAccent`, `PlayerSlot`, `WorkoutCategory` from `./types`.
- Produces: types `MemberRow`, `WeekCountRow`, `YearCountRow`; functions `toContext(rows: MemberRow[]): CompetitionContext | null` and `daysFromCounts(rows: WeekCountRow[], slot: PlayerSlot): DayEntry[]` — consumed by Tasks B4, B5, B6.

**These row types are the frozen contract with Track A. The field names are snake_case because they are exactly what PostgREST returns. Do not rename them.**

- [ ] **Step 1: Write the failing tests**

Create `src/utils/competition/compose.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { daysFromCounts, toContext, type MemberRow, type WeekCountRow } from './compose'

const members: MemberRow[] = [
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p1',
        is_me: true,
        accent: 'cyan',
        display_name: 'Ada',
    },
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p2',
        is_me: false,
        accent: 'lime',
        display_name: '',
    },
]

describe('toContext', () => {
    it('reads the caller slot from is_me', () => {
        expect(toContext(members)?.me).toBe('p1')
    })

    it('reads the caller slot when the caller is p2', () => {
        const flipped = members.map((row) => ({ ...row, is_me: row.slot === 'p2' }))

        expect(toContext(flipped)?.me).toBe('p2')
    })

    it('carries both players, applying the display-name fallback', () => {
        const context = toContext(members)!

        expect(context.p1).toEqual({ displayName: 'Ada', accent: 'cyan' })
        expect(context.p2).toEqual({ displayName: 'PLAYER', accent: 'lime' })
    })

    it('carries the competition identity', () => {
        expect(toContext(members)).toMatchObject({
            competitionId: 'comp-1',
            timezone: 'Europe/Helsinki',
            startedOn: '2026-01-05',
        })
    })

    it('returns null when the caller is in no competition', () => {
        expect(toContext([])).toBeNull()
    })

    it('returns null when a slot is missing', () => {
        expect(toContext([members[0]])).toBeNull()
    })
})

describe('daysFromCounts', () => {
    const counts: WeekCountRow[] = [
        { slot: 'p1', day_index: 0, category: 'RUN', workout_count: 2 },
        { slot: 'p1', day_index: 6, category: 'GYM', workout_count: 1 },
        { slot: 'p2', day_index: 1, category: 'RUN', workout_count: 1 },
    ]

    it('always returns seven days, Monday first', () => {
        const days = daysFromCounts(counts, 'p1')

        expect(days).toHaveLength(7)
        expect(days.map((day) => day.day)).toEqual([0, 1, 2, 3, 4, 5, 6])
    })

    it('expands a count into that many entries', () => {
        expect(daysFromCounts(counts, 'p1')[0].categories).toEqual(['RUN', 'RUN'])
    })

    it('ignores the other player rows', () => {
        expect(daysFromCounts(counts, 'p1')[1].categories).toEqual([])
        expect(daysFromCounts(counts, 'p2')[1].categories).toEqual(['RUN'])
    })

    it('leaves untrained days empty', () => {
        const days = daysFromCounts(counts, 'p1')

        expect(days[2].categories).toEqual([])
        expect(days[6].categories).toEqual(['GYM'])
    })

    it('returns seven empty days for a player with no rows', () => {
        expect(daysFromCounts([], 'p1').every((day) => day.categories.length === 0)).toBe(true)
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/compose.test.ts`

Expected: FAIL — cannot resolve `./compose`.

- [ ] **Step 3: Create `compose.ts`**

```ts
import { displayNameOrFallback } from '@/utils/profile/profile'
import type {
    CompetitionContext,
    DayEntry,
    DayIndex,
    PlayerAccent,
    PlayerSlot,
    WorkoutCategory,
} from './types'

/**
 * Pure composition of the arena-04 RPC payloads. Nothing here does I/O and
 * nothing here reads the clock — `now` is always a parameter — so every rule
 * below is testable without a database and without fake timers.
 *
 * The row types mirror `20260819040000_competition_rpcs.sql` exactly. Their
 * fields are snake_case because that is what PostgREST returns; renaming one
 * silently breaks the wrapper at runtime, where TypeScript cannot see it.
 */

/** One row of `public.get_my_competition()`. */
export type MemberRow = {
    competition_id: string
    timezone: string
    started_on: string
    slot: PlayerSlot
    is_me: boolean
    accent: PlayerAccent
    display_name: string
}

/** One row of `public.get_competition_week()`. */
export type WeekCountRow = {
    slot: PlayerSlot
    day_index: number
    category: WorkoutCategory
    workout_count: number
}

/** One row of `public.get_competition_year()`. */
export type YearCountRow = {
    iso_week: number
    slot: PlayerSlot
    points: number
    run_count: number
    gym_count: number
}

/**
 * Null whenever the caller is in no competition, or the RPC returned something
 * that is not a complete two-player competition. Callers render an empty state.
 */
export function toContext(rows: MemberRow[]): CompetitionContext | null {
    const p1 = rows.find((row) => row.slot === 'p1')
    const p2 = rows.find((row) => row.slot === 'p2')
    const me = rows.find((row) => row.is_me)
    if (!p1 || !p2 || !me) return null

    return {
        competitionId: p1.competition_id,
        timezone: p1.timezone,
        startedOn: p1.started_on,
        me: me.slot,
        p1: { displayName: displayNameOrFallback(p1.display_name), accent: p1.accent },
        p2: { displayName: displayNameOrFallback(p2.display_name), accent: p2.accent },
    }
}

/**
 * Seven days, Monday first, for one player. The RPC returns aggregates, so a
 * count of 2 becomes two entries — that is what makes `countPoints` score a
 * double session correctly.
 */
export function daysFromCounts(rows: WeekCountRow[], slot: PlayerSlot): DayEntry[] {
    const days: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
        day: day as DayIndex,
        categories: [],
    }))

    for (const row of rows) {
        if (row.slot !== slot) continue
        if (row.day_index < 0 || row.day_index > 6) continue

        for (let n = 0; n < row.workout_count; n += 1) {
            days[row.day_index].categories.push(row.category)
        }
    }

    return days
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/competition/compose.test.ts`

Expected: PASS, 11 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/competition/compose.ts src/utils/competition/compose.test.ts
git commit -m "feat(arena-04): add RPC row types and pure day composition"
```

---

## Task B4: `buildWeekScore`

**Files:**
- Modify: `src/utils/competition/compose.ts` (append)
- Test: `src/utils/competition/compose.test.ts` (append)

**Interfaces:**
- Consumes: `toContext`, `daysFromCounts` (B3); `countPoints`, `countCategory`, `isSafetyNetSecured`, `resolveOutcome` from `./score`; `getCompetitionWeek`, `getWeekStartFor` from `./week`.
- Produces: `buildWeekScore(members: MemberRow[], counts: WeekCountRow[], isoYear: number, isoWeek: number, now: Date): WeekScore | null`.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/competition/compose.test.ts`, and add `buildWeekScore` to the import from `./compose`:

```ts
describe('buildWeekScore', () => {
    // ISO week 24 of 2026 is Mon 2026-06-08 to Sun 2026-06-14.
    const DURING_WEEK_24 = new Date('2026-06-10T12:00:00Z')
    const AFTER_WEEK_24 = new Date('2026-08-19T12:00:00Z')

    const counts: WeekCountRow[] = [
        { slot: 'p1', day_index: 0, category: 'RUN', workout_count: 2 },
        { slot: 'p1', day_index: 2, category: 'RUN', workout_count: 1 },
        { slot: 'p1', day_index: 6, category: 'GYM', workout_count: 1 },
        { slot: 'p2', day_index: 1, category: 'RUN', workout_count: 1 },
    ]

    it('counts points, categories and the safety net per player', () => {
        const score = buildWeekScore(members, counts, 2026, 24, AFTER_WEEK_24)!

        expect(score.p1).toMatchObject({
            points: 4,
            runCount: 3,
            gymCount: 1,
            safetyNetSecured: true,
            displayName: 'Ada',
            accent: 'cyan',
        })
        expect(score.p2).toMatchObject({ points: 1, runCount: 1, gymCount: 0, safetyNetSecured: false })
    })

    it('carries the competition identity and the week start', () => {
        const score = buildWeekScore(members, counts, 2026, 24, AFTER_WEEK_24)!

        expect(score).toMatchObject({
            competitionId: 'comp-1',
            isoYear: 2026,
            isoWeek: 24,
            weekStart: '2026-06-08',
            timezone: 'Europe/Helsinki',
        })
    })

    it('reports a finished week as won', () => {
        expect(buildWeekScore(members, counts, 2026, 24, AFTER_WEEK_24)!.outcome).toBe('p1')
    })

    it('reports the current week as in-progress', () => {
        expect(buildWeekScore(members, counts, 2026, 24, DURING_WEEK_24)!.outcome).toBe('in-progress')
    })

    it('reports a finished week nobody played as empty', () => {
        expect(buildWeekScore(members, [], 2026, 24, AFTER_WEEK_24)!.outcome).toBe('empty')
    })

    it('gives an unplayed week seven empty days rather than crashing', () => {
        const score = buildWeekScore(members, [], 2026, 24, AFTER_WEEK_24)!

        expect(score.p1.days).toHaveLength(7)
        expect(score.p1.points).toBe(0)
    })

    it('returns null when the caller is in no competition', () => {
        expect(buildWeekScore([], counts, 2026, 24, AFTER_WEEK_24)).toBeNull()
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/compose.test.ts`

Expected: FAIL — `buildWeekScore is not a function`.

- [ ] **Step 3: Append the implementation**

Add these imports to the top of `src/utils/competition/compose.ts`:

```ts
import { countCategory, countPoints, isSafetyNetSecured, resolveOutcome } from './score'
import { getCompetitionWeek, getWeekStartFor } from './week'
```

Add `PlayerWeek` and `WeekScore` to the existing `import type { ... } from './types'` list, then append:

```ts
/**
 * True when the requested week has finished in the competition's timezone.
 * The current week is never complete, so its outcome stays 'in-progress'.
 */
function isWeekComplete(isoYear: number, isoWeek: number, timezone: string, now: Date): boolean {
    const current = getCompetitionWeek(now, timezone)

    return isoYear < current.isoYear || (isoYear === current.isoYear && isoWeek < current.isoWeek)
}

export function buildWeekScore(
    members: MemberRow[],
    counts: WeekCountRow[],
    isoYear: number,
    isoWeek: number,
    now: Date,
): WeekScore | null {
    const context = toContext(members)
    if (!context) return null

    const player = (slot: PlayerSlot): PlayerWeek => {
        const days = daysFromCounts(counts, slot)

        return {
            slot,
            displayName: context[slot].displayName,
            accent: context[slot].accent,
            days,
            points: countPoints(days),
            runCount: countCategory(days, 'RUN'),
            gymCount: countCategory(days, 'GYM'),
            safetyNetSecured: isSafetyNetSecured(days),
        }
    }

    const p1 = player('p1')
    const p2 = player('p2')

    return {
        competitionId: context.competitionId,
        isoYear,
        isoWeek,
        weekStart: getWeekStartFor(isoYear, isoWeek, context.timezone),
        timezone: context.timezone,
        p1,
        p2,
        outcome: resolveOutcome(p1, p2, isWeekComplete(isoYear, isoWeek, context.timezone, now)),
    }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/competition/compose.test.ts`

Expected: PASS, 18 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/competition/compose.ts src/utils/competition/compose.test.ts
git commit -m "feat(arena-04): compose a WeekScore from the week RPC payload"
```

---

## Task B5: `buildYearGrid`

**Files:**
- Modify: `src/utils/competition/compose.ts` (append)
- Test: `src/utils/competition/compose.test.ts` (append)

**Interfaces:**
- Consumes: `toContext` (B3), `isWeekComplete` (B4), `resolveOutcome` from `./score`, `getCompetitionWeek` from `./week`.
- Produces: `buildYearGrid(members: MemberRow[], counts: YearCountRow[], isoYear: number, now: Date): YearGrid | null`.

**This is the task the owner's decision lands in.** A week inside the competition's life that neither player played must appear in `weeks[]` with `outcome: 'empty'`. Weeks outside that range must be absent from the array entirely.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/competition/compose.test.ts`, adding `buildYearGrid` and `type YearCountRow` to the `./compose` import:

```ts
describe('buildYearGrid', () => {
    // members starts the competition on 2026-01-05, which is ISO week 2 of 2026.
    const NOW = new Date('2026-08-19T12:00:00Z') // ISO week 34 of 2026
    const counts: YearCountRow[] = [
        { iso_week: 24, slot: 'p1', points: 4, run_count: 3, gym_count: 1 },
        { iso_week: 24, slot: 'p2', points: 1, run_count: 1, gym_count: 0 },
        { iso_week: 25, slot: 'p2', points: 2, run_count: 2, gym_count: 0 },
    ]

    it('starts at the competition start week, not week 1', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks[0].isoWeek).toBe(2)
    })

    it('ends at the current week', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks[grid.weeks.length - 1].isoWeek).toBe(34)
    })

    it('has no gaps', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks.map((week) => week.isoWeek)).toEqual(
            Array.from({ length: 33 }, (_, index) => index + 2),
        )
    })

    it('marks a week neither player played as empty', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!
        const week10 = grid.weeks.find((week) => week.isoWeek === 10)!

        expect(week10).toMatchObject({
            p1Points: 0,
            p2Points: 0,
            p1Secured: false,
            p2Secured: false,
            outcome: 'empty',
        })
    })

    it('scores a contested week and its safety net', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!
        const week24 = grid.weeks.find((week) => week.isoWeek === 24)!

        expect(week24).toMatchObject({
            p1Points: 4,
            p2Points: 1,
            p1Secured: true,
            p2Secured: false,
            outcome: 'p1',
        })
    })

    it('scores a week only one player played', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks.find((week) => week.isoWeek === 25)!.outcome).toBe('p2')
    })

    it('marks the current week in-progress, not empty', () => {
        const grid = buildYearGrid(members, counts, 2026, NOW)!

        expect(grid.weeks.find((week) => week.isoWeek === 34)!.outcome).toBe('in-progress')
    })

    it('returns no weeks for a year before the competition started', () => {
        expect(buildYearGrid(members, counts, 2025, NOW)!.weeks).toEqual([])
    })

    it('returns no weeks for a year after the current one', () => {
        expect(buildYearGrid(members, counts, 2027, NOW)!.weeks).toEqual([])
    })

    it('fills a whole past year, including a 53rd week', () => {
        // 2026 has 53 ISO weeks. Viewed from 2027, all of it is history.
        const grid = buildYearGrid(members, [], 2026, new Date('2027-03-01T12:00:00Z'))!

        expect(grid.weeks[0].isoWeek).toBe(2)
        expect(grid.weeks[grid.weeks.length - 1].isoWeek).toBe(53)
    })

    it('returns null when the caller is in no competition', () => {
        expect(buildYearGrid([], counts, 2026, NOW)).toBeNull()
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/compose.test.ts`

Expected: FAIL — `buildYearGrid is not a function`.

- [ ] **Step 3: Append the implementation**

Add to the `date-fns` imports at the top of `src/utils/competition/compose.ts`:

```ts
import { getISOWeek, getISOWeekYear, getISOWeeksInYear, parseISO } from 'date-fns'
```

Add `YearGrid` and `YearWeek` to the `import type { ... } from './types'` list, then append:

```ts
export function buildYearGrid(
    members: MemberRow[],
    counts: YearCountRow[],
    isoYear: number,
    now: Date,
): YearGrid | null {
    const context = toContext(members)
    if (!context) return null

    // started_on is a bare 'yyyy-MM-dd', so it is read at face value for the
    // same reason the RPC reads sessions.date at face value: there is no
    // instant to convert. The timezone only decides which week is current.
    const startedOn = parseISO(context.startedOn)
    const startYear = getISOWeekYear(startedOn)
    const current = getCompetitionWeek(now, context.timezone)

    if (isoYear < startYear || isoYear > current.isoYear) {
        return { competitionId: context.competitionId, isoYear, weeks: [] }
    }

    const firstWeek = isoYear === startYear ? getISOWeek(startedOn) : 1
    const lastWeek =
        isoYear === current.isoYear
            ? current.isoWeek
            // Any mid-year date resolves the ISO year unambiguously.
            : getISOWeeksInYear(new Date(Date.UTC(isoYear, 5, 1)))

    const bySlotAndWeek = new Map<string, YearCountRow>()
    for (const row of counts) bySlotAndWeek.set(`${row.iso_week}:${row.slot}`, row)

    const weeks: YearWeek[] = []
    for (let isoWeek = firstWeek; isoWeek <= lastWeek; isoWeek += 1) {
        const p1 = bySlotAndWeek.get(`${isoWeek}:p1`)
        const p2 = bySlotAndWeek.get(`${isoWeek}:p2`)

        // The same floor the week screens use: at least 3 runs and at least
        // 1 gym. Derived from counts here because the year grid never needs
        // the day-by-day breakdown.
        const p1Secured = (p1?.run_count ?? 0) >= 3 && (p1?.gym_count ?? 0) >= 1
        const p2Secured = (p2?.run_count ?? 0) >= 3 && (p2?.gym_count ?? 0) >= 1

        weeks.push({
            isoWeek,
            p1Points: p1?.points ?? 0,
            p2Points: p2?.points ?? 0,
            p1Secured,
            p2Secured,
            outcome: resolveOutcome(
                { points: p1?.points ?? 0, safetyNetSecured: p1Secured },
                { points: p2?.points ?? 0, safetyNetSecured: p2Secured },
                isWeekComplete(isoYear, isoWeek, context.timezone, now),
            ),
        })
    }

    return { competitionId: context.competitionId, isoYear, weeks }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/competition/compose.test.ts`

Expected: PASS, 29 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/competition/compose.ts src/utils/competition/compose.test.ts
git commit -m "feat(arena-04): build a gap-free year grid that blacks out unplayed weeks"
```

---

## Task B6: The server-only wrapper

**Files:**
- Create: `src/utils/competition/queries.ts`
- Test: `src/utils/competition/queries.test.ts`

**Interfaces:**
- Consumes: `createClient` from `@/utils/supabase/server`; everything from `./compose`; `getCompetitionWeek` from `./week`.
- Produces: `loadMyCompetition()`, `loadWeekScore(isoYear, isoWeek)`, `loadCurrentWeekScore()`, `loadYearGrid(isoYear)` — the interface every Arena screen consumes.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/competition/queries.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

const rpc = vi.fn()

vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({ rpc })),
}))

const { loadCurrentWeekScore, loadMyCompetition, loadWeekScore, loadYearGrid } = await import('./queries')

const memberRows = [
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p1',
        is_me: true,
        accent: 'cyan',
        display_name: 'Ada',
    },
    {
        competition_id: 'comp-1',
        timezone: 'Europe/Helsinki',
        started_on: '2026-01-05',
        slot: 'p2',
        is_me: false,
        accent: 'lime',
        display_name: 'Linus',
    },
]

describe('competition queries', () => {
    beforeEach(() => {
        rpc.mockReset()
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })

    it('loads the competition context', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })

        expect(await loadMyCompetition()).toMatchObject({ competitionId: 'comp-1', me: 'p1' })
    })

    it('returns null when the caller is in no competition', async () => {
        rpc.mockResolvedValueOnce({ data: [], error: null })

        expect(await loadMyCompetition()).toBeNull()
    })

    it('returns null and logs when the context RPC errors', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

        expect(await loadMyCompetition()).toBeNull()
        expect(console.error).toHaveBeenCalled()
    })

    it('passes the competition id and week to the week RPC', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: [], error: null })

        await loadWeekScore(2026, 24)

        expect(rpc).toHaveBeenNthCalledWith(2, 'get_competition_week', {
            p_competition_id: 'comp-1',
            p_iso_year: 2026,
            p_iso_week: 24,
        })
    })

    it('composes a WeekScore from the week RPC payload', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({
            data: [{ slot: 'p1', day_index: 0, category: 'RUN', workout_count: 2 }],
            error: null,
        })

        const score = await loadWeekScore(2026, 24)

        expect(score).toMatchObject({ isoYear: 2026, isoWeek: 24 })
        expect(score!.p1.points).toBe(2)
    })

    it('returns null and logs when the week RPC errors', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

        expect(await loadWeekScore(2026, 24)).toBeNull()
        expect(console.error).toHaveBeenCalled()
    })

    it('never calls the week RPC when there is no competition', async () => {
        rpc.mockResolvedValueOnce({ data: [], error: null })

        expect(await loadWeekScore(2026, 24)).toBeNull()
        expect(rpc).toHaveBeenCalledTimes(1)
    })

    it('resolves the current week itself', async () => {
        // Only this test touches the clock, so the fake timer is installed and
        // torn down inside it — every other test stays on the real one.
        vi.useFakeTimers()
        vi.setSystemTime(new Date('2026-06-10T12:00:00Z')) // ISO week 24 of 2026
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: [], error: null })

        try {
            const score = await loadCurrentWeekScore()

            expect(score).toMatchObject({ isoYear: 2026, isoWeek: 24 })
        } finally {
            vi.useRealTimers()
        }
    })

    it('passes the competition id and year to the year RPC', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: [], error: null })

        await loadYearGrid(2026)

        expect(rpc).toHaveBeenNthCalledWith(2, 'get_competition_year', {
            p_competition_id: 'comp-1',
            p_iso_year: 2026,
        })
    })

    it('returns null and logs when the year RPC errors', async () => {
        rpc.mockResolvedValueOnce({ data: memberRows, error: null })
        rpc.mockResolvedValueOnce({ data: null, error: { message: 'boom' } })

        expect(await loadYearGrid(2026)).toBeNull()
        expect(console.error).toHaveBeenCalled()
    })
})
```

The `try`/`finally` matters: if the assertion throws, an un-restored fake timer leaks into every test that runs after it, and the failures it causes look nothing like the real cause.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/competition/queries.test.ts`

Expected: FAIL — cannot resolve `./queries`.

- [ ] **Step 3: Create `queries.ts`**

```ts
import { createClient } from '@/utils/supabase/server'
import {
    buildWeekScore,
    buildYearGrid,
    toContext,
    type MemberRow,
    type WeekCountRow,
    type YearCountRow,
} from './compose'
import type { CompetitionContext, WeekScore, YearGrid } from './types'
import { getCompetitionWeek } from './week'

/**
 * Server-only. Every Arena screen reaches its opponent's data through these
 * four functions and through nothing else.
 *
 * Each returns null on any failure rather than throwing: a screen that cannot
 * read the competition renders an empty state, it does not crash. Every RPC
 * result is checked for `error` before its `data` is used.
 *
 * Two round trips per screen is deliberate. The context RPC is what supplies
 * the competition id, and passing that id explicitly is what makes the
 * membership check in each aggregate function the authorization boundary.
 */
async function loadMembers(): Promise<MemberRow[] | null> {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('get_my_competition')

    if (error) {
        console.error('Failed to load competition:', error.message)
        return null
    }

    return (data ?? []) as MemberRow[]
}

async function loadContext(): Promise<{ members: MemberRow[]; context: CompetitionContext } | null> {
    const members = await loadMembers()
    if (!members) return null

    const context = toContext(members)
    if (!context) return null

    return { members, context }
}

export async function loadMyCompetition(): Promise<CompetitionContext | null> {
    return (await loadContext())?.context ?? null
}

async function weekScoreFor(
    members: MemberRow[],
    context: CompetitionContext,
    isoYear: number,
    isoWeek: number,
): Promise<WeekScore | null> {
    const supabase = await createClient()
    const { data, error } = await supabase.rpc('get_competition_week', {
        p_competition_id: context.competitionId,
        p_iso_year: isoYear,
        p_iso_week: isoWeek,
    })

    if (error) {
        console.error('Failed to load competition week:', error.message)
        return null
    }

    return buildWeekScore(members, (data ?? []) as WeekCountRow[], isoYear, isoWeek, new Date())
}

export async function loadWeekScore(isoYear: number, isoWeek: number): Promise<WeekScore | null> {
    const loaded = await loadContext()
    if (!loaded) return null

    return weekScoreFor(loaded.members, loaded.context, isoYear, isoWeek)
}

export async function loadCurrentWeekScore(): Promise<WeekScore | null> {
    const loaded = await loadContext()
    if (!loaded) return null

    const { isoYear, isoWeek } = getCompetitionWeek(new Date(), loaded.context.timezone)

    return weekScoreFor(loaded.members, loaded.context, isoYear, isoWeek)
}

export async function loadYearGrid(isoYear: number): Promise<YearGrid | null> {
    const loaded = await loadContext()
    if (!loaded) return null

    const supabase = await createClient()
    const { data, error } = await supabase.rpc('get_competition_year', {
        p_competition_id: loaded.context.competitionId,
        p_iso_year: isoYear,
    })

    if (error) {
        console.error('Failed to load competition year:', error.message)
        return null
    }

    return buildYearGrid(loaded.members, (data ?? []) as YearCountRow[], isoYear, new Date())
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/competition/queries.test.ts`

Expected: PASS, 10 tests.

- [ ] **Step 5: Run the whole suite and the gates**

```bash
npm run test
npm run lint
npm run typecheck
```

Expected: all green. If `lint-gate` fails on an unused import in `score.ts`, revisit Task B1 Step 4.

- [ ] **Step 6: Commit**

```bash
git add src/utils/competition/queries.ts src/utils/competition/queries.test.ts
git commit -m "feat(arena-04): add the server-only competition query wrapper"
```

---

# TRACK C — Contract verification and sign-off

**Runs only after both tracks are merged.** Neither track can catch a mismatch between Track A's real column names and Track B's row types, because Track B never touches a database.

## Task C1: Prove the two halves fit

**Files:**
- Create: `src/utils/competition/contract.test.ts`

- [ ] **Step 1: Write the contract test**

This is the only test that exercises Track B's composition against Track A's actual migration. It reuses the RPC fixtures pattern from Task A1.

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import { createClient, type SupabaseClient } from '@supabase/supabase-js'
import { buildWeekScore, buildYearGrid, toContext, type MemberRow, type WeekCountRow, type YearCountRow } from './compose'
```

Build the same three users, competition and sessions as Task A1, sign in as member A, then:

```ts
    it('composes a WeekScore from the real RPC payloads', async () => {
        const members = await memberA.rpc('get_my_competition')
        const counts = await memberA.rpc('get_competition_week', {
            p_competition_id: competitionId,
            p_iso_year: 2026,
            p_iso_week: 24,
        })

        expect(members.error).toBeNull()
        expect(counts.error).toBeNull()

        const score = buildWeekScore(
            members.data as MemberRow[],
            counts.data as WeekCountRow[],
            2026,
            24,
            new Date('2026-08-19T12:00:00Z'),
        )

        // Every field populated means every column name matched. A rename on
        // either side lands here as an undefined, not as a type error.
        expect(score).not.toBeNull()
        expect(score!.competitionId).toBe(competitionId)
        expect(score!.p1.displayName).toBe('Ada')
        expect(score!.p2.displayName).toBe('Linus')
        expect(score!.p1.points).toBe(3)
        expect(score!.p2.points).toBe(1)
        expect(score!.outcome).toBe('p1')
    })

    it('composes a YearGrid from the real RPC payload', async () => {
        const members = await memberA.rpc('get_my_competition')
        const counts = await memberA.rpc('get_competition_year', {
            p_competition_id: competitionId,
            p_iso_year: 2026,
        })

        const grid = buildYearGrid(
            members.data as MemberRow[],
            counts.data as YearCountRow[],
            2026,
            new Date('2026-08-19T12:00:00Z'),
        )

        expect(grid!.weeks.find((week) => week.isoWeek === 24)!.outcome).toBe('p1')
        expect(grid!.weeks.find((week) => week.isoWeek === 10)!.outcome).toBe('empty')
    })

    it('reads the caller slot from the real is_me column', async () => {
        const members = await memberA.rpc('get_my_competition')

        expect(toContext(members.data as MemberRow[])?.me).toBe('p1')
    })
```

- [ ] **Step 2: Run it**

```bash
npx supabase db reset
npx vitest run src/utils/competition/contract.test.ts
```

Expected: PASS. A failure here means a column name differs between the migration and `compose.ts` — fix `compose.ts` to match the migration, since the migration is the contract.

- [ ] **Step 3: Commit**

```bash
git add src/utils/competition/contract.test.ts
git commit -m "test(arena-04): prove the RPC payloads compose into WeekScore and YearGrid"
```

## Task C2: Wave sign-off

- [ ] **Step 1: Full verification from an empty database**

```bash
npx supabase db reset
npm run test
npm run lint
npm run typecheck
npm run build
```

All must pass. `npm run build` is included because `tsconfig.json` covers test files and the RSC boundary is not otherwise exercised by vitest.

- [ ] **Step 2: Confirm the blast radius**

```bash
git diff main --stat
```

Expected: one new migration, four new source files, three new test files, and small edits to `types.ts`, `score.ts`, `profile.ts` and their tests. **No file under `src/app/` and no existing migration.**

- [ ] **Step 3: Walk the feature request acceptance criteria**

Open `docs/ai/feature-requests/2026-08-18-arena-04-opponent-data-access.md` and tick each box against a named passing test. The two criteria that changed are recorded in §7 of the spec — the `user_id` criterion is satisfied by `is_me`, and the migration filename differs.

- [ ] **Step 4: Do not deploy**

The migration stays local. Production needs explicit human approval per `AGENTS.md`, enforced by `.claude/hooks/guard-supabase-deploy.mjs`. Report readiness; do not run `db push`.

---

## Notes for the reviewer

The security review is the point of this wave. Read `20260819040000_competition_rpcs.sql` and check, for each of the three functions:

1. `SECURITY DEFINER`, `STABLE`, and `SET search_path = ''` are all present.
2. The membership check is the first statement, and it compares against `auth.uid()`.
3. The `SELECT` list contains no column outside the documented `RETURNS TABLE`.
4. `activity_types.name` appears nowhere — only `category` and `scores_points`.
5. Both a `REVOKE ... FROM PUBLIC, anon` and a `GRANT ... TO authenticated` exist, with the full argument signature.
6. No `CREATE POLICY`, `DROP POLICY` or `ALTER TABLE` touches `sessions` or `activity_types`.
