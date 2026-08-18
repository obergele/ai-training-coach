# Feature: Opponent data access — aggregate-only RPC layer

- **Spec source**: `docs/competition_ui_spec.md` §8 (data privacy), enabling §4
- **Depends on**: Competition foundation (03)
- **Parallel with**: Arena design system (05)
- **Blocks**: Arena shell (06), This Week (07), Last Week (08), All-Time (09),
  Competition events (11)

## Goal
Let each player see exactly enough of their opponent's activity to render the Arena —
which category was trained on which day, and how many — and nothing more.

## User problem
Every table in this app is locked to `auth.uid() = user_id`. A competition is
impossible without some cross-user read. Simply relaxing the `sessions` policies would
hand the opponent duration, distance, load, aerobic/anaerobic TE, exact times, and
session ids — none of which the spec's screens need.

## Chosen approach
Keep all existing RLS **untouched**. Add `SECURITY DEFINER` Postgres functions that
verify competition membership internally and return only aggregated, non-identifying
data. The opponent's raw `sessions` rows never leave the database.

## Desired behavior
Three RPCs backed by a thin, typed server-side wrapper. Any caller who is not a member
of the requested competition gets an empty result — never an error that confirms the
competition exists, and never another user's data.

## Acceptance criteria
- [ ] `get_my_competition()` returns the caller's competition, both slots, both accents,
      and both display names — or no rows if the caller is in no competition
- [ ] `get_competition_week()` returns per-slot, per-day, per-category workout counts
- [ ] `get_competition_year()` returns per-week points and secured flags for a whole year
- [ ] No RPC returns `duration_minutes`, `distance_km`, `load`, `aerobic_te`,
      `anaerobic_te`, `time`, session `id`, `user_id`, or any email address
- [ ] A caller who is not a member of the passed competition id receives zero rows
- [ ] Every function is `SECURITY DEFINER` with a pinned `search_path`
- [ ] `EXECUTE` is revoked from `public` and `anon`, granted to `authenticated` only
- [ ] The existing ownership policies on `sessions` and `activity_types` are unchanged
- [ ] A test proves player A cannot read player B's raw `sessions` rows directly
- [ ] `loadWeekScore()` composes the RPC output with feature 03's scoring functions and
      returns a fully-populated `WeekScore`

## Main user flow
No direct user flow. Every Arena screen calls `loadWeekScore()` or `loadYearGrid()`
from a Server Component.

## Interfaces produced

`src/utils/competition/queries.ts` — all server-only, all using
`createClient()` from `@/utils/supabase/server`:

```ts
loadMyCompetition(): Promise<CompetitionContext | null>

loadWeekScore(isoYear: number, isoWeek: number): Promise<WeekScore | null>

loadCurrentWeekScore(): Promise<WeekScore | null>      // convenience: current ISO week

loadYearGrid(isoYear: number): Promise<YearGrid | null>
```

```ts
export type CompetitionContext = {
  competitionId: string
  timezone: string
  startedOn: string          // 'yyyy-MM-dd'
  me: PlayerSlot             // which slot the caller occupies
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
  weeks: YearWeek[]          // one entry per ISO week that has started
}
```

## SQL surface

```sql
public.get_my_competition()
  RETURNS TABLE (competition_id uuid, timezone text, started_on date,
                 slot text, user_id uuid, accent text, display_name text)

public.get_competition_week(p_competition_id uuid, p_iso_year int, p_iso_week int)
  RETURNS TABLE (slot text, day_index int, category text, workout_count int)

public.get_competition_year(p_competition_id uuid, p_iso_year int)
  RETURNS TABLE (iso_week int, slot text, points int,
                 run_count int, gym_count int)
```

Every function must:

1. Be declared `SECURITY DEFINER STABLE` with `SET search_path = ''` and fully
   qualified table names.
2. Return early (zero rows) unless
   `EXISTS (SELECT 1 FROM public.competition_members m WHERE m.competition_id = p_competition_id AND m.user_id = auth.uid())`.
3. Compute `day_index` and the ISO week from `sessions.date` in the **competition's**
   timezone, not the server's and not the caller's.
4. Join `activity_types.category`, never `activity_types.name`.
5. `REVOKE EXECUTE ... FROM PUBLIC, anon;` then `GRANT EXECUTE ... TO authenticated;`

`get_my_competition` reads `profiles.display_name` for both members. This is the one
place a user learns another user's display name, and it is why `profiles` keeps
ownership-only RLS in feature 01 — the RPC is the deliberate, audited exception.

## Edge cases
- Caller is in no competition → `loadMyCompetition()` returns `null`; callers render an
  empty state rather than crashing
- Caller passes a competition id they are not a member of → zero rows, no error leak
- A requested week before `competitions.started_on` → zero rows; the grid renders it as
  a future/empty box
- A future week → zero rows
- Opponent has logged nothing this week → all seven days empty, points 0
- An opponent session whose `activity_type` was deleted → cannot happen
  (`ON DELETE RESTRICT` on `sessions.activity_type_id`), but the RPC should still
  `COALESCE` the category to `'OTHER'` rather than drop the row
- Unauthenticated call (`auth.uid()` is null) → zero rows

## Data requirements
No new tables and no new columns. Functions only, plus grants. No existing RLS policy
is modified, added, or dropped.

## UI requirements
None. This feature adds no components and no routes.

## Non-functional requirements
- Performance: one RPC round-trip per Arena screen load. Add an index on
  `sessions (user_id, date)` if the query plan needs it
- Accessibility: N/A
- Responsive: N/A

## Security/permissions
- Auth: `authenticated` role only
- Data visibility: aggregate category counts per day, plus display names. Nothing else.
- Input validation: the RPC parameters are integers and a uuid; the membership check is
  the authorization boundary and must be the first statement in each function body
- **This is the security-critical feature of the whole Arena.** It should get the most
  careful review pass, and the reviewer must specifically verify that no column outside
  the documented return signature can leak.
- **Pipeline escalation rule #3 applies**: human approval required before this runs
  against production.

## Migration plan
`supabase/migrations/20260818030000_competition_rpcs.sql`. Purely additive — creates
functions and grants. Rolling back means dropping the three functions; no data is
touched.

## Out of scope
- Any UI
- Realtime subscriptions and the `competition_events` table (feature 11)
- Letting a player see the opponent's session detail, notes, distances, or load —
  explicitly and permanently rejected
