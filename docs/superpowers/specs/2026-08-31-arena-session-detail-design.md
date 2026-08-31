# Arena Wave 8 — Session detail on the week screens

- **Date**: 2026-08-31
- **Features**: `arena-14` (opponent session detail access), `arena-15` (box face numbers), `arena-16` (session detail sheet)
- **Feature requests**:
  - `docs/ai/feature-requests/2026-08-31-arena-14-session-detail-access.md`
  - `docs/ai/feature-requests/2026-08-31-arena-15-box-face-numbers.md`
  - `docs/ai/feature-requests/2026-08-31-arena-16-session-detail-sheet.md`
- **Predecessor**: `docs/superpowers/specs/2026-08-19-arena-04-opponent-data-access-design.md`
- **Branch**: `arena-wave-8`, based on `main` at `1cd9637`
- **Status**: design approved by the owner on 2026-08-31, ready for implementation planning

## 1. Scope

Two changes to the This Week and Last Week screens, and one data-access change underneath
them:

1. Every workout box on those two screens shows the **total duration** and, where the day
   had one, the **total distance** for that player on that day.
2. Tapping a box with real workouts opens a bottom sheet listing **every session that
   player logged that day**, each with activity name, date, time, duration, distance,
   aerobic TE, anaerobic TE and load.

Both are visible to both players, for both players.

**This widens the Arena's cross-user boundary.** That is the point of the feature, not a
side effect, and §2 and §3 exist to make the new boundary as explicit as the old one was.

Blocks nothing. Depends on features 04, 07 and 08, all built.

## 2. The boundary change, stated plainly

Three documents currently assert that the Arena's cross-user reads are aggregate-only:

| Document | What it says today |
|---|---|
| `supabase/migrations/20260819040000_competition_rpcs.sql`, header | the RPCs return "never a session id, a user id, a duration, a distance, a load, a training effect, a time of day, or an email" |
| `AGENTS.md`, multi-user rule 6 | "aggregate-only `SECURITY DEFINER` RPCs ... Raw rows never cross between users." |
| `docs/ai/feature-requests/2026-08-18-arena-00-index.md`, decisions table | "**Aggregate-only via `SECURITY DEFINER` RPCs.** ... Raw `sessions` rows never cross between users." |

After this feature all three are false. **Feature 14 corrects all three in the same
change that makes them false.** A migration header that describes a boundary the code no
longer has is worse than no header, because the next person to touch this reads it and
believes it.

The replacement wording, in all three places, is the same claim narrowed rather than
abandoned: cross-user reads go through `SECURITY DEFINER` RPCs that verify competition
membership, are floored at `started_on`, are limited to sessions that score points, and
return **a fixed, tested column list that excludes the session id, the user id and the
email**. What crosses is now per-session rather than aggregate. What does not cross is
still enumerated, and is now enforced by a test rather than by a comment.

### 2.1 What crosses that did not before

`activity_name`, `session_date`, `session_time`, `duration_minutes`, `distance_km`,
`aerobic_te`, `anaerobic_te`, `load` — per session, not per day.

`activity_name` deserves its own line: `activity_types.name` is **free text either player
typed**, unvalidated, and never previously shared. It renders as text in the other
player's sheet. The owner accepted this on 2026-08-31 in preference to showing the
category, which the box face already carries and which would have made the row redundant.

### 2.2 What still does not cross

The **session id**, the **user id** and the **email**. The session id is not withheld
because exposing it would be dangerous — RLS still gates every row it could address — but
because nothing needs it: `(slot, session_date, session_time)` orders the list and keys
the React elements. Returning an identifier with no consumer only enlarges the surface a
future reviewer has to reason about.

### 2.3 What this feature does not fix

Wave 7's open item — `get_competition_week` has a `started_on` floor but no future-date
ceiling, and `activity-form.tsx` has no `max` on its date input — **remains open, and its
consequence grows**: a future-dated session was previously visible to the opponent as an
aggregate, and after this feature is visible in full detail. The owner declined to bundle
the fix on 2026-08-31. The index entry is updated to record the widened consequence so it
is not rediscovered from scratch.

## 3. Decisions

Taken during brainstorming on 2026-08-31 and confirmed by the owner.

| # | Decision | Rationale |
|---|---|---|
| D1 | **One box per day, showing that day's totals** — not one box per session, and not per-session lines inside the box | Owner's call. Preserves the grid's seven-row rhythm and keeps the left and right columns aligned, which one-box-per-session would break. A day with two workouts stays the existing double-border variant. |
| D2 | The detail row labelled "Activity" shows the **activity type's own name**, for both players | Owner's call. The category is already on the box face, so a category-only row would restate what the user just tapped. See §2.1 — this is the free-text exposure, taken deliberately. |
| D3 | The detail opens as a **bottom sheet** over the Arena | Owner's call. Inline expansion pushes the rest of the week below the fold at 360 px; a full-screen overlay leaves the grid entirely, so comparing two days costs two round trips. |
| D4 | **Only boxes with real workouts are tappable.** Ghost and empty boxes stay inert | Owner's call. The ghost box sits in the viewer's own column and represents their *absence*; the rival's numbers for that day are already visible one column over on the same row, so a tappable ghost would be a second door to data already on screen — and would make the viewer's empty day carry someone else's stats. |
| D5 | **One new per-session RPC; all detail arrives with the page render** | Rejected the on-demand alternative. Once D1 puts duration and distance on the box face, the totals cross at page load anyway, so deferring the remaining columns buys little privacy and costs a loading state and an error state inside a sheet, plus a second authorization boundary to review and test. A week is at most a few dozen rows. |
| D6 | The new function gets a **new name** (`get_competition_week_detail`); `get_competition_week` is left in place | Reshaping the existing function in place keeps its name and argument list identical while changing its `RETURNS TABLE`. Between the migration and the Vercel deploy the running app would call it, read columns it does not recognise as `undefined`, and render **both players as having trained zero times** — silently, with no error. A new name makes the migration purely additive and the deploy order irrelevant. |
| D7 | `DayEntry.categories` is **kept and derived from the sessions**, not replaced | `variantFor`, `countPoints`, `countCategory`, `isSafetyNetSecured` and `cellLabel` all read it. Scoring, the safety net and the ghost-box rules are not in this feature's scope and must not be reopened by it. Deriving `categories` from `sessions` in one place stops the two drifting. |
| D8 | Every numeric detail field is typed `\| null`, **including duration and load** | Wave 5 recorded that production has `time`, `duration_minutes`, `load` and `distance_km` all nullable while `20260303000000_init.sql` declares three of them `NOT NULL` — production's early migrations were applied by hand. A local stack cannot produce a null duration, so the types carry the possibility and the unit tests assert it directly. |
| D9 | Built **serially by one worker**, in the order 14 → 15 → 16 | Features 15 and 16 both edit `daily-showdown.tsx` — exactly the collision the index's merge-conflict table exists to warn about. AGENTS.md Rule 3 records Wave 5's measurement that parallelism was roughly break-even on speed while adding four coordination failures. At this size a second worktree would spend its time waiting. Three feature requests are the unit of *specification and review*, not of parallelism. |
| D10 | `supabase/seed.sql`, `src/test/competition-fixtures.ts` and `src/test/arena-fixtures.ts` **gain distances and training effects** as part of feature 14 | None of the three sets `distance_km`, `aerobic_te` or `anaerobic_te` today. Without this, every card in the new sheet shows three dashes and no box face ever shows a distance — three of the four things this feature exists to display would be unverifiable in a browser. AGENTS.md already records this exact failure for Wave 3. |

## 4. The frozen contract

Feature 14 seeds these. Features 15 and 16 consume them and change neither.

### 4.1 SQL surface

```sql
public.get_competition_week_detail(
    p_competition_id UUID,
    p_iso_year INT,
    p_iso_week INT
) RETURNS TABLE (
    slot            TEXT,
    day_index       INT,     -- 0 = Monday, matching DayEntry.day
    category        TEXT,
    activity_name   TEXT,
    session_date    DATE,
    session_time    TIME,
    duration_minutes INT,
    distance_km     NUMERIC,
    aerobic_te      NUMERIC,
    anaerobic_te    NUMERIC,
    load            INT
)
```

One row per scoring session. `ORDER BY slot, session_date, session_time` so the wrapper
never has to sort and the sheet lists a day chronologically.

Everything that made `get_competition_week` the authorization boundary is copied
verbatim, in the same order:

- `LANGUAGE plpgsql`, `STABLE`, `SECURITY DEFINER`, `SET search_path = ''`
- the membership check is the **first statement in the body**, returning early
- `s.date >= c.started_on` — the competition lifetime floor
- `atype.scores_points` — non-scoring types (Sick) never appear
- `REVOKE EXECUTE ... FROM PUBLIC, anon` followed by `GRANT EXECUTE ... TO authenticated`
- every column reference alias-qualified, because `RETURNS TABLE` declares output
  parameters of the same names and an unqualified reference raises "column reference is
  ambiguous" at call time rather than at creation

Migration filename: `20260831000000_competition_week_detail.sql`. It creates one function
and nothing else. **No policy is added, modified or dropped. No table is touched.**

### 4.2 TypeScript surface

```ts
// src/utils/competition/types.ts
export type SessionDetail = {
    category: WorkoutCategory
    activityName: string
    date: string   // 'yyyy-MM-dd'
    time: string   // 'HH:mm', trimmed from PostgREST's 'HH:mm:ss'
    durationMinutes: number | null
    distanceKm: number | null
    aerobicTe: number | null
    anaerobicTe: number | null
    load: number | null
}

export type DayEntry = {
    day: DayIndex
    categories: WorkoutCategory[]        // unchanged; now derived from sessions
    sessions: SessionDetail[]            // new; chronological
    totalDurationMinutes: number | null  // new
    totalDistanceKm: number | null       // new
}
```

`PlayerWeek`, `WeekScore` and `CompetitionContext` are unchanged.

`compose.ts` replaces `daysFromCounts` with `daysFromSessions(rows, slot)`, which builds
`sessions` per day, derives `categories` from them, and computes the two totals. `queries
.ts` changes only which RPC name `weekScoreFor` calls; `loadArenaScreen` keeps its three
parallel calls and its per-field null-on-failure behaviour.

### 4.3 Totals

Duration sums the non-null values and is `null` when the day has none. Distance does the
same — so a gym-only day carries no distance rather than a misleading `0.00 km`.
`distance_km` is `NUMERIC(., 2)` at rest; the sum keeps two decimals, the box face renders
one, the sheet renders two.

### 4.4 Formatting

New `src/utils/competition/format.ts`, pure and unit-tested. Nothing formats inline in a
component.

| Function | Output | Null |
|---|---|---|
| `formatDuration(min)` | `45m`, `1h 45m` | `—` |
| `formatDistance(km, decimals)` | `8.2 km`, `8.20 km` | `—` |
| `formatTe(value)` | `3.4` | `—` |
| `formatSessionDate(iso)` | `Tue 25 Aug 2026` | n/a |

## 5. Feature 15 — the box face

`WorkoutBox` takes `totalDurationMinutes` and `totalDistanceKm` and renders them on a
second line beneath the category words. That line is `text-[0.625rem]`, `tabular-nums`,
with tracking reset — it must not inherit the `tracking-wider font-black` that makes the
category line as wide as it is.

The `ghost`, `empty` and `locked` variants render no numbers. `ghost` in particular
represents the viewer's absence, not a workout.

At 360 px a column is roughly 148 px, so `105m · 8.2 km` sits close to the limit. **This
is checked in a browser at 360 px, not asserted.** The existing `min-h-11` already meets
the 44 px touch-target rule and the second line only grows it.

## 6. Feature 16 — the sheet

`Cell` in `daily-showdown.tsx` currently renders `role="img"` with an `aria-label`, which
makes everything inside presentational. For a day with real workouts it becomes a
`<button>` carrying that same label extended with the day's totals, plus
`aria-haspopup="dialog"`. Ghost and empty days keep `role="img"` and stay inert (D4).

New files: `src/components/ui/dialog.tsx` (from the `radix-ui` package already in
`package.json` — **no new dependency**) and `src/app/arena/session-detail-sheet.tsx`.

The sheet's header names the player and the date — `formatSessionDate` output, uppercased
by CSS, not by the formatter. Its body renders one card per session in chronological
order, each with up to eight fields listed in §1 — seven when the session recorded no
distance, since that row is omitted rather than dashed: activity name, date, time,
duration, distance, aerobic TE, anaerobic TE, load. The distance row is omitted rather than
dashed when the session recorded none — a gym session has no distance to report, which is
different from one whose distance went missing. A day with two sessions shows two cards. It
is **read-only for both players** — no edit, no delete, and no link to `/session/[id]` even
for the viewer's own session.

Dismissal: backdrop tap, Escape, and the close control. Focus is trapped while open and
returns to the box that opened it.

`DailyShowdown` gains `'use client'`, which makes it a client component rendered inside
`LastWeekPanel`, a server component. `SessionDetail[]` is plain serializable data, so this
should hold — but **vitest cannot see that boundary at all**, so a real `npm run build` is
an explicit verification step rather than an assumption.

## 7. Out of scope

- The All-Time grid and `get_competition_year` — no numbers on week squares, no tap.
- Scoring, the safety net, the tug-of-war bar, the celebration choreography, push.
- Non-scoring activities. The `scores_points` filter stays, so Sick sessions remain absent
  from every Arena surface.
- Editing or deleting from the sheet, for either player.
- Dropping `get_competition_week`. It becomes dead the moment `queries.ts` stops calling
  it; a separate contract migration removes it later, once nothing has referenced it
  through a full release.
- The future-date ceiling (§2.3).

## 8. Verification checklist

**Integration, against the local stack** — extends `src/utils/competition/competition-rpc.test.ts`:

- [ ] a non-member calling `get_competition_week_detail` receives zero rows
- [ ] `anon` cannot execute it
- [ ] the `started_on` floor holds: a session predating the competition is absent
- [ ] the `scores_points` filter holds: a Sick session is absent
- [ ] **the function returns exactly the documented columns** — the privacy guard. Copies
      the assertion that already exists for `get_my_competition`, so a later change adding
      `user_id` or a session id fails a test instead of shipping.
- [ ] null `distance_km`, `aerobic_te`, `anaerobic_te`, `duration_minutes` and `load`
      survive as nulls

**Unit**:

- [ ] `compose.test.ts` — day totals, null handling, `HH:mm:ss` trimming, chronological
      ordering, and `categories` still correct for one-, two- and three-session days
- [ ] `format.test.ts` — every formatter, including each null path
- [ ] `workout-box.test.tsx` — the second line renders for filled variants and for no
      other variant
- [ ] `daily-showdown.test.tsx` — which boxes are buttons and which remain `role="img"`;
      ghost and empty stay inert; tapping opens the sheet for the right player and day
- [ ] `session-detail-sheet.test.tsx` — up to eight rows per card, a session with no
      distance omits that row rather than dashing it, a two-session day renders two cards,
      Escape and the close control both dismiss it. Backdrop tap is Radix's own behaviour
      and jsdom's pointer-events make it awkward to assert reliably here — it is covered by
      the browser pass below instead, not by this unit suite.

**Whole-app**:

- [ ] `npm run lint`
- [ ] `npm run test`
- [ ] `npm run build` — the RSC boundary, which vitest cannot reach
- [ ] `npx supabase db reset` replays every migration from empty without error
- [ ] browser pass at 360 px, signed in as **both** `ada@arena.test` and
      `linus@arena.test`, confirming each sees the other's numbers and detail, and that a
      backdrop tap dismisses the sheet. Meaningful only after D10 seeds distances and
      training effects.
- [ ] no roborev review left failing and open

**Deploy** — the migration is purely additive (one new function, no policy change, no
table change), so the Vercel deploy and the migration push may happen in either order. It
still requires the full AGENTS.md approval sequence: show the SQL, show the remote's
migration list and the dry run, ask, and wait for an explicit yes.

## 9. Documentation changes owned by feature 14

- [ ] `20260831000000_competition_week_detail.sql` header states the new boundary in the
      terms of §2
- [ ] `20260819040000_competition_rpcs.sql` header — its "never a ... duration, a distance,
      a load, a training effect, a time of day" claim is corrected to describe only the
      functions in that file, with a pointer to the new one
- [ ] `AGENTS.md` multi-user rule 6 — rewritten per §2
- [ ] `docs/ai/feature-requests/2026-08-18-arena-00-index.md` — decisions table row
      superseded, features 14–16 added, Wave 7's future-date item annotated with its
      widened consequence (§2.3)
