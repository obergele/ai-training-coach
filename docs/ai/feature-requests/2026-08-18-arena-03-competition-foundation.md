# Feature: Competition foundation — schema, categories, week & scoring rules

- **Spec source**: `docs/competition_ui_spec.md` §1, §5 (tie condition)
- **Depends on**: Profiles (01)
- **Parallel with**: User tiers (02), Arena design system (05)
- **Blocks**: Opponent data access (04), and through it every Arena screen

## Goal
Establish the data model and the pure business logic for a two-person weekly
competition: who is competing, which week it is, what scores a point, and when the
tie condition fires. No UI.

## User problem
Nothing in the schema expresses "these two users are competing". `activity_types` is
per-user free text, so there is no reliable way to know that one user's "Run" and the
other's are the same thing — which the "3 Runs + 1 Gym" rule requires.

## Desired behavior
A competition row links exactly two members, each with a fixed slot (`p1`/`p2`) and
a neon accent. Every activity type carries a normalized category. A set of pure,
unit-tested functions turns a week's workouts into points, safety-net progress, a
tug-of-war position, and a weekly outcome.

## Decision: what scores a point
**One `sessions` row = one point.** `gym_logs` and `home_logs` are per-exercise logs
and do **not** score. A user who trains at the gym must also log a session on `/log`
for it to count. This is deliberate — see "Out of scope".

## Decision: week boundaries
ISO weeks, Monday start (matching the spec's M T W T F S S column order and the
existing `getISOWeek` / `startOfISOWeek` usage in `src/app/goals/page.tsx`).

The per-user `tz` cookie used by the Weekly Planner (`google-actions.ts`) is **not**
suitable here: two players in different time zones would disagree about the score.
The competition therefore stores its own `timezone`, and both players' weeks are
computed in it. **Confirmed by the owner: the column defaults to `Europe/Helsinki`,
and both players' weeks are computed in that zone regardless of where either player
is.** The per-user `tz` cookie must not be read anywhere in this feature.

## Decision: the safety net rule
Spec §5 says a tie fires when both players complete "**exactly** 3 Runs and 1 Gym",
but §6's notification copy says the shield activates on the "3rd RUN", and the pip UI
fills up as you go. Read literally, a 4th run would *un-secure* an already-locked
shield, which contradicts "glowing locked shield".

**Confirmed by the owner: the rule is _at least_ 3 RUN and _at least_ 1 GYM.**

```ts
isSafetyNetSecured(days) === (countCategory(days, 'RUN') >= 3
                           && countCategory(days, 'GYM') >= 1)
```

Because both counts are monotonic within a week, "once secured, stays secured" follows
automatically — no separate latch or stored flag is needed. A test must assert that a
4th run keeps the net secured rather than clearing it.

## Acceptance criteria
- [ ] `competitions` and `competition_members` tables exist with RLS
- [ ] A competition holds exactly two members; a third insert is rejected
- [ ] The two members of a competition have distinct slots and distinct accents
- [ ] `activity_types.category` exists and every seeded type is backfilled
- [ ] `getCompetitionWeek()` returns the correct ISO year/week/start/end for a given timezone
- [ ] `getWeekReset()` returns a correct countdown across a DST boundary
- [ ] `countPoints()` returns one point per workout, including two on a double day
- [ ] `isSafetyNetSecured()` returns true at >= 3 RUN and >= 1 GYM
- [ ] A 4th run does not un-secure an already-secured safety net
- [ ] `resolveOutcome()` returns `tie-condition` when both are secured, regardless of points
- [ ] `tugOfWarPosition()` returns 0 at equal scores and is clamped to -1…1
- [ ] Every function above has unit tests; no UI is added by this feature

## Main user flow
No user-facing flow. This feature is consumed by 04 and every Arena screen.

## Interfaces produced (other features depend on these exact names)

`src/utils/competition/types.ts`

```ts
export type WorkoutCategory =
  | 'RUN' | 'GYM' | 'TENNIS' | 'CYCLING' | 'SWIM' | 'SKATING' | 'TREADMILL' | 'OTHER'
export type DayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6        // 0 = Monday … 6 = Sunday
export type PlayerSlot = 'p1' | 'p2'
export type PlayerAccent = 'cyan' | 'orange'
export type WeekOutcome = 'p1' | 'p2' | 'draw' | 'tie-condition' | 'in-progress'

export type DayEntry = { day: DayIndex; categories: WorkoutCategory[] }

export type PlayerWeek = {
  slot: PlayerSlot
  displayName: string
  accent: PlayerAccent
  days: DayEntry[]          // always length 7, categories may be empty
  points: number
  runCount: number
  gymCount: number
  safetyNetSecured: boolean
}

export type WeekScore = {
  competitionId: string
  isoYear: number
  isoWeek: number
  weekStart: string         // 'yyyy-MM-dd' in the competition timezone
  timezone: string
  p1: PlayerWeek
  p2: PlayerWeek
  outcome: WeekOutcome
}
```

`src/utils/competition/week.ts`

```ts
getCompetitionWeek(now: Date, timezone: string):
  { isoYear: number; isoWeek: number; weekStart: string; weekEnd: string }

getWeekStartFor(isoYear: number, isoWeek: number, timezone: string): string

getWeekReset(now: Date, timezone: string):
  { days: number; hours: number; minutes: number; totalMs: number }
```

`src/utils/competition/score.ts`

```ts
countPoints(days: DayEntry[]): number
countCategory(days: DayEntry[], category: WorkoutCategory): number
isSafetyNetSecured(days: DayEntry[]): boolean
resolveOutcome(p1: PlayerWeek, p2: PlayerWeek, isComplete: boolean): WeekOutcome
tugOfWarPosition(p1Points: number, p2Points: number): number   // -1 … 1
categoryFromName(name: string): WorkoutCategory                // normalization helper
```

## Edge cases
- A user in no competition → callers get `null`, never a crash
- A day with two workouts → 2 points, and the day renders as a "double" box later
- A day with three or more workouts → every one scores; the UI caps display at two categories
- 4 runs and 2 gyms → still secured. The rule is a floor, not an equality
- 3 runs and 0 gyms, or 2 runs and 1 gym → not secured
- Week 53 years, and ISO weeks that straddle a year boundary
- DST transition inside the week → countdown must not drift by an hour. Test the two
  real `Europe/Helsinki` transitions (late March and late October), not a synthetic zone
- An activity type renamed to something unmapped → category `OTHER`: scores a point,
  never counts toward RUN or GYM
- Both players at zero points mid-week → outcome `in-progress`, tug bar centred

## Data requirements
New migration. Two tables plus one column.

**`public.competitions`**

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | |
| `name` | `text NOT NULL DEFAULT 'Arena'` | |
| `timezone` | `text NOT NULL DEFAULT 'Europe/Helsinki'` | IANA name; shared week boundary |
| `started_on` | `date NOT NULL DEFAULT CURRENT_DATE` | first week of the rivalry |
| `created_at` | `timestamptz NOT NULL` | |

**`public.competition_members`**

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | |
| `competition_id` | `uuid NOT NULL` | references `competitions ON DELETE CASCADE` |
| `user_id` | `uuid NOT NULL` | references `auth.users ON DELETE CASCADE` |
| `slot` | `text NOT NULL` | CHECK in (`p1`, `p2`) |
| `accent` | `text NOT NULL` | CHECK in (`cyan`, `orange`) |

Constraints: `UNIQUE (competition_id, slot)`, `UNIQUE (competition_id, user_id)`,
`UNIQUE (competition_id, accent)`.

Two-member cap: a `BEFORE INSERT` trigger rejecting a third member. The UNIQUE
constraint on `slot` already makes a third row impossible, so the trigger is defence
in depth — document that intent in a SQL comment.

**Category column**

```sql
ALTER TABLE public.activity_types
  ADD COLUMN category TEXT NOT NULL DEFAULT 'OTHER'
  CHECK (category IN ('RUN','GYM','TENNIS','CYCLING','SWIM','SKATING','TREADMILL','OTHER'));
```

Backfill from the existing seed names in `src/app/(auth)/actions.ts`:
Run→RUN, Gym→GYM, Tennis→TENNIS, Cycling→CYCLING, Swim→SWIM, Ice Skating→SKATING,
Treadmill→TREADMILL. `seedActivities` must set `category` for new users too.

**RLS**

- `competitions`: SELECT allowed when the caller is a member (subquery on
  `competition_members`). No INSERT / UPDATE / DELETE policy — competitions are
  created by migration, not by the app.
- `competition_members`: SELECT allowed when the caller is a member of the same
  competition. This exposes only `user_id`, `slot`, `accent` — no names, no email.
  Display names come from feature 04's RPC, not from a join here.
- `activity_types`: unchanged, still ownership-based.

The migration also seeds the single real competition row and its two members.

## UI requirements
None. This feature adds no components and no routes.

## Non-functional requirements
- Performance: all scoring functions are pure and operate on at most 7 days × 2 players
- Accessibility: N/A
- Responsive: N/A

## Security/permissions
- Auth: authenticated users only
- Data visibility: membership rows are visible only to members of the same competition.
  **No workout data becomes cross-readable in this feature** — feature 04 owns that.
- Input validation: N/A (no user input)
- **Pipeline escalation rule #3 applies**: this touches RLS and data-ownership rules.
  A human must approve the migration before it runs.

## Migration plan
`supabase/migrations/20260818020000_competition_foundation.sql`. Additive only.
The `activity_types.category` default of `OTHER` keeps existing rows valid before the
backfill statement runs. Nothing in history, stats, or goals reads the new column, so
no existing feature changes behavior.

## Out of scope
- Any UI, route, or component
- Cross-user reads of workout data (feature 04)
- More than two players, or more than one concurrent competition
- Making the Gym / Home Workout pages write `sessions` rows — revisit later if
  logging twice proves annoying
