# Arena Wave 2 — Opponent data access (aggregate-only RPC layer)

- **Date**: 2026-08-19
- **Feature**: `arena-04` (opponent data access)
- **Feature request**: `docs/ai/feature-requests/2026-08-18-arena-04-opponent-data-access.md`
- **Parent spec**: `docs/competition_ui_spec.md` §8, enabling §4
- **Predecessor**: `docs/superpowers/specs/2026-08-19-arena-wave-1-design.md`
- **Branch**: `arena-wave-2`, based on `main` at `0594853`
- **Status**: design approved, ready for implementation planning

## 1. Scope

The security boundary of the entire Arena. Every existing table in this app is locked to
`auth.uid() = user_id`; a 1v1 competition needs *some* cross-user read. This feature adds
that read as three `SECURITY DEFINER` functions that verify membership internally and
return only aggregated, non-identifying data, plus a typed server-side wrapper that
composes their output with Wave 1's pure scoring logic.

**No existing RLS policy is modified, added, or dropped.** The opponent's raw `sessions`
rows never leave the database. No UI, no routes, no components.

Blocks features 06, 07, 08, 09 and 11.

## 2. Decisions

Taken during brainstorming on 2026-08-19 and confirmed by the owner.

| # | Decision | Rationale |
|---|---|---|
| D1 | Built by **two parallel workers** against a frozen contract, not one serial worker | The SQL and the TypeScript meet at a fixed row shape, and the wrapper is pure enough to test with no database at all. The index's "one worker" note protects review quality, which §6 preserves by keeping the whole security review in one pass over Worker A's output. |
| D2 | `get_my_competition` returns **`is_me boolean`**, never `user_id` | The feature request contradicts itself: an acceptance criterion forbids returning `user_id` while the SQL surface lists it. `is_me` satisfies the criterion literally instead of arguing around it, and no uuid crosses this RPC boundary. This is narrower than "no uuid crosses the boundary at all": Wave 1's `"Members can view co-members"` policy on `competition_members` already lets a member `select user_id` directly and read their opponent's raw uuid (`competition-rls.test.ts` asserts exactly that) — unchanged by this feature, and with no security consequence, since the uuid unlocks nothing and RLS still gates every row it could be used to look up. The FR's acceptance criterion is about this RPC's payload, and is met. |
| D3 | `sessions.date` is taken at **face value** — no timezone conversion | The FR says to derive the day and ISO week "in the competition's timezone", but `sessions.date` is a bare `DATE` with no instant to shift. Converting it is a no-op at best and an off-by-one at worst. The stored date is already the wall-clock day the user picked. |
| D4 | The competition timezone still governs **which week is current** | That *is* an instant question. `week.ts` already answers it, tested, and stays the only place it is answered. |
| D5 | Migration is `20260819040000_competition_rpcs.sql` | The FR proposes `20260818030000`, which sorts *before* `20260819020000_competition_foundation.sql` — the migration that creates the tables these functions read. On a fresh `db reset` the functions would be created before their tables. Same defect Wave 1 found and fixed. |
| D6 | SQL aggregates; **TypeScript densifies** | A week where neither player logged anything produces no SQL rows, but `YearGrid.weeks` must still contain it. Filling gaps is a range calculation, not an aggregate, and it needs `started_on` and "today" — both already in the wrapper's hands. |
| D7 | `WeekOutcome` gains an **`'empty'`** variant, resolved inside `resolveOutcome` | Owner's call: a week nobody played is blacked out in the year grid, not shown as a draw. Both-zero is the only way to reach 0–0, so the distinction is derivable — but deriving it in the panel would put the win/tie rules in two places, which feature 09 explicitly forbids. **This supersedes feature 09's edge-case bullet claiming such a week "is a draw, not an empty week".** That bullet is struck by this spec. |
| D8 | The two parameterised functions are `LANGUAGE plpgsql` | The FR's security section requires the membership check to be "the first statement in each function body". A `LANGUAGE sql` function has no statements — only a `WHERE` clause. plpgsql makes the boundary literal and lets it `RETURN` early. |
| D9 | `daysFromCounts()` is added rather than reusing `buildDayEntries()` | Wave 1's `buildDayEntries` takes raw `SessionRow[]`. The RPC returns aggregates by design, so it is the wrong shape. `buildDayEntries` keeps its tests and its Wave 1 home; it simply is not this feature's composer. |

## 3. The frozen contract

This section is the seam between the two workers. Neither may change it unilaterally.

### 3.1 SQL surface

```sql
public.get_my_competition()
  RETURNS TABLE (competition_id uuid, timezone text, started_on date,
                 slot text, is_me boolean, accent text, display_name text)
```

Returns **exactly 0 rows** (caller is in no competition, or is unauthenticated) or
**exactly 2 rows**, ordered by `slot`. Exactly one row has `is_me = true`.

```sql
public.get_competition_week(p_competition_id uuid, p_iso_year int, p_iso_week int)
  RETURNS TABLE (slot text, day_index int, category text, workout_count int)
```

`day_index` is 0=Monday … 6=Sunday. Only rows with a non-zero count are returned. Only
sessions whose `activity_types.scores_points` is true are counted.

```sql
public.get_competition_year(p_competition_id uuid, p_iso_year int)
  RETURNS TABLE (iso_week int, slot text, points int, run_count int, gym_count int)
```

One row per (week, slot) that logged at least one scoring session. Weeks where a slot
logged nothing are **absent**, and the wrapper fills them.

### 3.2 TypeScript surface

`src/utils/competition/queries.ts`, all server-only, all using `createClient()` from
`@/utils/supabase/server`:

```ts
loadMyCompetition(): Promise<CompetitionContext | null>
loadWeekScore(isoYear: number, isoWeek: number): Promise<WeekScore | null>
loadCurrentWeekScore(): Promise<WeekScore | null>
loadYearGrid(isoYear: number): Promise<YearGrid | null>
```

New types in `src/utils/competition/types.ts`:

```ts
export type CompetitionContext = {
    competitionId: string
    timezone: string
    startedOn: string          // 'yyyy-MM-dd'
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
    weeks: YearWeek[]
}
```

Amended in `types.ts`:

```ts
export type WeekOutcome =
    | 'p1' | 'p2' | 'draw' | 'tie-condition' | 'in-progress' | 'empty'
```

## 4. Worker A — SQL migration and the security boundary

**Owns**: `supabase/migrations/20260819040000_competition_rpcs.sql`,
`src/utils/competition/competition-rpc.test.ts`. Touches nothing else.

### 4.1 Requirements on every function

1. `SECURITY DEFINER STABLE` with `SET search_path = ''` and every identifier
   schema-qualified.
2. The membership check is the first thing that runs. For the two parameterised
   functions:

   ```sql
   IF NOT EXISTS (
       SELECT 1 FROM public.competition_members m
       WHERE m.competition_id = p_competition_id AND m.user_id = auth.uid()
   ) THEN
       RETURN;
   END IF;
   ```

   `get_my_competition` takes no competition id, so its boundary is the
   `m.user_id = auth.uid()` restriction in its own `WHERE` clause. An unauthenticated
   caller has a null `auth.uid()`, which matches nothing — zero rows, no error.
3. Joins `activity_types.category`, **never** `activity_types.name`.
4. `COALESCE(category, 'OTHER')` rather than dropping the row.
5. Explicit grants, in this order:

   ```sql
   REVOKE EXECUTE ON FUNCTION public.<name>(<args>) FROM PUBLIC, anon;
   GRANT  EXECUTE ON FUNCTION public.<name>(<args>) TO authenticated;
   ```

   The `REVOKE` is not optional: Postgres grants `EXECUTE` to `PUBLIC` by default at
   creation time, so `GRANT … TO authenticated` alone leaves the function world-callable.

### 4.2 Date handling (D3)

- `day_index` is `EXTRACT(ISODOW FROM s.date)::int - 1` (ISODOW is 1=Mon … 7=Sun).
- The week filter is `EXTRACT(ISOYEAR FROM s.date)::int = p_iso_year AND
  EXTRACT(WEEK FROM s.date)::int = p_iso_week`.

Postgres's `WEEK` field is the ISO 8601 week number, so it agrees with date-fns'
`getISOWeek` exactly — the wrapper and the database cannot disagree about which week a
date belongs to. Worker A's `day_index` test pins this empirically rather than trusting
the documentation.

### 4.3 Known Postgres trap

`RETURNS TABLE (...)` declares output parameters whose names shadow column names of the
same spelling — `slot`, `category`, `timezone`, `started_on`. In plpgsql an unqualified
reference to one of these raises `column reference "..." is ambiguous` at runtime, not at
creation time, so it will not surface until a test calls the function. **Every column
reference inside every function body must be alias-qualified.** Prefer ordinal
`GROUP BY 1, 2, 3` over repeating expressions.

Alias `activity_types` as `atype`, not `at` — `AT` is a SQL keyword (`AT TIME ZONE`).

### 4.4 Index

```sql
CREATE INDEX IF NOT EXISTS sessions_user_id_date_idx ON public.sessions (user_id, date);
```

Additive and cheap. The `EXTRACT` predicates cannot use it for the date range, but the
`user_id` join does. Revisit only if the plan ever justifies it.

### 4.5 Tests

`src/utils/competition/competition-rpc.test.ts`, following the existing
`competition-rls.test.ts` harness exactly: local CLI credentials,
`describe.skipIf(!stackIsUp)`, service-role fixtures built and torn down in
`beforeAll`/`afterAll`. The local stack is up on `55321`/`55322`.

Fixtures: three users (member A, member B, outsider), one competition, and seeded
`sessions` rows for both members covering a known Monday, a known Sunday, a `RUN`, a
`GYM`, and one session on a `scores_points = false` activity type.

| # | Test |
|---|---|
| A1 | Member A gets exactly 2 rows from `get_my_competition`, exactly one with `is_me = true` |
| A2 | The returned column set is exactly the documented seven — asserted with `Object.keys` |
| A3 | An outsider gets 0 rows from `get_my_competition` |
| A4 | An outsider passing the real competition id gets 0 rows **and no error** from `get_competition_week` and `get_competition_year` |
| A5 | The `anon` role is denied all three functions |
| A6 | No payload from any of the three contains `@`, `duration_minutes`, `distance_km`, `load`, `aerobic_te`, `anaerobic_te`, `time`, a session id, or a `user_id` |
| A7 | Player A cannot `select` player B's raw `sessions` rows directly — the explicit acceptance criterion |
| A8 | A `scores_points = false` session never appears in either aggregate |
| A9 | A seeded Monday yields `day_index = 0` and a seeded Sunday yields `day_index = 6` |
| A10 | A week before `started_on` and a future week both yield 0 rows |
| A11 | Member A sees member B's counts — the feature actually works |

## 5. Worker B — composition and the typed wrapper

**Owns**: `src/utils/competition/compose.ts` (+ test), `src/utils/competition/queries.ts`
(+ test), the `WeekOutcome` and new-type edits in `types.ts`, the `resolveOutcome`
narrowing in `score.ts`, the fallback helper in `src/utils/profile/profile.ts`. Touches
no migration and no test that needs a database.

### 5.1 Pure composition — `compose.ts`

Row types mirroring the frozen contract, then:

```ts
daysFromCounts(rows: WeekCountRow[], slot: PlayerSlot): DayEntry[]
buildWeekScore(members, counts, isoYear, isoWeek, now: Date): WeekScore | null
buildYearGrid(members, counts, isoYear, now: Date): YearGrid | null
```

`now` is a parameter, not `new Date()`, so these are pure and testable without fake
timers.

`daysFromCounts` expands `workout_count` into that many repeated category entries, so a
day with two runs yields `['RUN', 'RUN']` and `countPoints` scores it as 2. Always seven
entries, Monday first, empty arrays where nothing was logged.

Everything downstream is Wave 1 code, unchanged: `countPoints`, `countCategory`,
`isSafetyNetSecured`, `resolveOutcome`. `weekStart` comes from `getWeekStartFor()`.
`isComplete` is `(isoYear, isoWeek)` strictly before `getCompetitionWeek(now, timezone)`.

### 5.2 Year-grid densification (D6)

`weeks[]` covers the ISO week containing `started_on` through the current ISO week, with
no gaps. Weeks outside that range are **absent from the array entirely** — that is how
feature 09 tells "before the competition started / still in the future" apart from
"nobody trained".

Let `startYear` be the ISO year of `started_on`, `startWeek` its ISO week, and `current` the
result of `getCompetitionWeek(now, timezone)`. Then:

```
if (isoYear < startYear || isoYear > current.isoYear) return { ...ctx, weeks: [] }

firstWeek = isoYear === startYear      ? startWeek        : 1
lastWeek  = isoYear === current.isoYear ? current.isoWeek  : getISOWeeksInYear(isoYear)
```

Every week from `firstWeek` to `lastWeek` inclusive gets an entry. A (week, slot) pair with
no SQL row contributes zeros. `getISOWeeksInYear` is exported by date-fns 4.1.0 and
returns 53 for both 2026 and 2020 — verified, not assumed.

`p1Secured` / `p2Secured` come straight from `run_count >= 3 && gym_count >= 1`, which is
why the year RPC returns those two counts rather than a full day breakdown.

The first week of a competition is scored on fewer than seven days whenever `started_on`
falls after Monday: the RPC floors on `s.date >= c.started_on` (a date), and this
densification starts the grid at the ISO week *containing* `started_on`, not at the next
full week. A competition starting on a Friday renders a full seven-day week box for
its first week, scored from three days of eligible sessions — Friday, Saturday and
Sunday. The week view and the year view agree on this — both derive from the same floor — so it is self-consistent and intended,
not a bug to fix later.

### 5.3 The `resolveOutcome` change

`resolveOutcome` currently takes two `PlayerWeek`s but reads only `.points` and
`.safetyNetSecured`. The year grid has counts, not days. Narrow the parameters to that
structural minimum — `PlayerWeek` stays assignable, and the function has **zero call
sites today**, so nothing can break.

Add the `'empty'` branch, in this precedence order:

1. Both secured → `'tie-condition'` (unreachable at 0 points: it needs 3 RUN + 1 GYM)
2. Not complete → `'in-progress'` — so the current week with nothing logged yet is
   in-progress, *not* empty
3. Both at 0 points → `'empty'`
4. Otherwise compare points → `'p1'` / `'p2'` / `'draw'`

### 5.4 Display names

`profiles.display_name` is `TEXT NOT NULL DEFAULT ''`, so the fallback is an
empty-string check, not a null check. Extract from the existing `resolveDisplayName`:

```ts
export function displayNameOrFallback(name: string | null | undefined): string {
    const trimmed = name?.trim() ?? ''
    return trimmed.length > 0 ? trimmed : FALLBACK_DISPLAY_NAME
}

export function resolveDisplayName(profile: Profile | null): string {
    return displayNameOrFallback(profile?.display_name)
}
```

No behaviour change; `FALLBACK_DISPLAY_NAME` stays `'PLAYER'` and an email address is
never a fallback (AGENTS.md § Sensitive Data).

### 5.5 I/O wrapper — `queries.ts`

Each function calls `supabase.rpc(...)`, and on error logs and returns `null`, matching
`getMyProfile()`. Callers render an empty state rather than crashing. `loadWeekScore` and
`loadYearGrid` each call `get_my_competition` first for the competition id and timezone,
then the aggregate RPC — two round trips per screen, which the FR's one-round-trip target
covers per *aggregate*, not per screen.

### 5.6 Tests

| # | Test |
|---|---|
| B1 | `daysFromCounts` yields 7 days, expands counts, and maps slots independently |
| B2 | `buildWeekScore` produces correct points, runCount, gymCount and secured flags from fake rows |
| B3 | A complete week with both at zero resolves to `'empty'` |
| B4 | The current week with both at zero resolves to `'in-progress'`, not `'empty'` |
| B5 | A genuine 3–3 finished week resolves to `'draw'`, not `'empty'` |
| B6 | `buildYearGrid` fills gap weeks with zeros and `'empty'` |
| B7 | `buildYearGrid` excludes weeks before `started_on` and after the current week |
| B8 | `buildYearGrid` returns `weeks: []` for a year outside the competition's life |
| B9 | A 53-week ISO year is filled to week 53 |
| B10 | Empty member rows → `null` from every `build*` function |
| B11 | `queries.ts` returns `null` and logs on an RPC error, with the Supabase client mocked |

## 6. What the split cannot catch

Worker B never touches a database, so a mismatch between A's actual column names and B's
row types would pass both test suites. This is closed in review, not by either worker:
B's wrapper is run against A's applied migration on the local stack before anything
merges. That is also the single careful security pass the build order asks for — the
review is serialised even though the build is not.

## 7. Deviations from the feature request

| FR says | This spec | Why |
|---|---|---|
| `20260818030000_competition_rpcs.sql` | `20260819040000_competition_rpcs.sql` | Sorts before its dependencies (D5) |
| `get_my_competition` returns `user_id` | Returns `is_me boolean` | The FR's own acceptance criteria forbid `user_id` (D2) |
| Derive day/week "in the competition's timezone" | Face value on the bare `DATE` (D3) | A `DATE` has no instant to convert |
| `loadWeekScore()` composes via feature 03's functions | Still true, but through `daysFromCounts`, not `buildDayEntries` | The RPC returns aggregates, not rows (D9) |
| One RPC round-trip per Arena screen | Two — context, then aggregate | The context RPC is what supplies the competition id |
| Edge case: "A future week → zero rows" | Unmet — `get_competition_week` and `get_competition_year` have no ceiling on `s.date`, only the `s.date >= c.started_on` floor | A `CURRENT_DATE` ceiling would resolve "today" in the server's timezone, contradicting D3/D4's deliberate face-value reading of `sessions.date`. A future-dated session is therefore visible to the opponent through the RPC (aggregate only, same as any other row). In practice this is not reachable through the UI: `buildYearGrid` clips `weeks[]` at the current ISO week, so a future week never renders in the year grid regardless |

Feature 09's edge case "a finished week where both players logged nothing is a draw, not
an empty week" is **superseded** (D7). Its feature request is amended in the same commit.

## 8. Out of scope

- Any UI, component or route
- Realtime subscriptions and `competition_events` (feature 11)
- Opponent session detail, notes, distances or load — explicitly and permanently rejected
- Running the migration against production. **Pipeline escalation rule #3 applies:**
  human approval required first.

## 9. Verification checklist

- [ ] `npm run test` green, including the new RPC integration tests against the local stack
- [ ] `npm run lint` and `npm run typecheck` clean
- [ ] `supabase db reset` succeeds from empty — proves the migration ordering fix
- [ ] Every acceptance criterion in the feature request maps to a passing test
- [ ] Reviewer has confirmed no column outside the three documented signatures can leak
- [ ] `sessions` and `activity_types` policies verified unchanged by `git diff`
