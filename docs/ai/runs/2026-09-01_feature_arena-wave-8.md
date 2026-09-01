# Arena Wave 8 — session detail on the week screens

Features 14, 15 and 16. Built 2026-08-31/2026-09-01 on branch `arena-wave-8` off `main` at
`1cd9637`.

- **Spec**: `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md`
- **Plan**: `docs/superpowers/plans/2026-08-31-arena-wave-8-session-detail.md`
- **Feature requests**: `2026-08-31-arena-14-session-detail-access.md`,
  `-15-box-face-numbers.md`, `-16-session-detail-sheet.md`
- **Shape**: serial, one track, nine tasks, subagent-driven (fresh implementer per task,
  task review after each, whole-branch review at the end)
- **Status**: built, verified locally and in a real browser as both players, **PR #28
  open**. **The migration is NOT deployed.**

The first wave to widen the Arena's cross-user boundary since it was drawn in Wave 2.

## What this wave is

Two screen changes and one data-access change under them. Every workout box on This Week
and Last Week shows that day's total duration and, where the day has one, its total
distance. Tapping a box with real workouts opens a read-only bottom sheet listing every
session that player logged that day — activity name, date, time, duration, distance,
aerobic TE, anaerobic TE, load. Both visible to both players.

26 commits, 34 files, +4720/-156.

## The boundary change

Until this wave, the Arena's cross-user reads were aggregate-only: three `SECURITY
DEFINER` RPCs returning counts. Three documents said so — the header of
`20260819040000_competition_rpcs.sql`, AGENTS.md multi-user rule 6, and the decisions
table in the Arena index.

**Feature 14 corrects all three in the same change that falsifies them.** A migration
header describing a boundary the code no longer has is worse than no header, because the
next person reads it and believes it.

| | |
|---|---|
| **Now crosses, per session** | activity name, date, time of day, duration, distance, aerobic TE, anaerobic TE, load |
| **Still never crosses** | session id, user id, email |
| **Unchanged** | membership check first in the body, `started_on` floor, `scores_points` filter, `search_path = ''`, `REVOKE ... FROM PUBLIC, anon` before `GRANT` |

The session id is withheld not because exposing it would be dangerous — RLS gates every
row it could address — but because nothing needs it: `(slot, session_date, session_time)`
orders the list and keys the React elements. Returning an identifier with no consumer only
enlarges what a future reviewer has to reason about.

`activity_types.name` is free text either player typed, unvalidated, never previously
shared. Accepted deliberately over showing the category, which the box face already
carries.

**All four RPCs are now held to an exact column list by test** (`competition-rpc.test.ts`,
one `Object.keys(...).sort()` assertion each), so adding a column fails a test rather than
shipping. That replaced a comment.

### Why a new function name rather than a reshaped one

`get_competition_week` was left alone until its last caller went away, and
`get_competition_week_detail` added beside it.

Reshaping the existing function in place would have kept its name and argument list
identical while changing its returned columns. Between the migration and the Vercel deploy
the running app would have read the columns it expected as `undefined` and rendered **both
players as having trained zero times** — silently, with no error anywhere. The new name
makes the deploy order irrelevant.

`get_competition_week` is now dead. A separate contract migration should drop it once
nothing has referenced it through a full release — **not** bundled here.

## The thing that lives nowhere else: fourteen defects, eleven of one shape

**Eleven of the fourteen were a test or fixture asserting something other than what it
claims.** Four were in the plan text, caught before any code was written. This is the same
lesson Wave 5 recorded ("tests that pass for the wrong reason", five instances) — it did
not stay learned, and a wave built from a document written by the same process reproduced
it at more than double the rate.

**What worked against it:** naming the pattern explicitly in every implementer and
reviewer dispatch, and requiring mutation testing for any assertion guarding a boundary.
Implementers found and fixed four of these themselves after being told to look; reviewers
re-ran the implementers' mutation tests rather than trusting the reports, and caught more.

The three that mattered most:

### 1. `session_time` — the one production-nullable column left unguarded

Decision D8 makes duration and load nullable *because* production has `time`,
`duration_minutes`, `load` and `distance_km` all nullable (queried directly 2026-08-21;
`init.sql` declares three of them `NOT NULL` because production's early migrations were
applied by hand). Three of those four got `| null` types, em-dash formatters and tests.
**`time` — same sentence, same query — got a non-nullable type and an unguarded
`.slice(0, 5)`.**

A null time would throw inside `daysFromSessions` → `buildWeekScore` → `weekScoreFor`
(which checks the RPC's `error` but never catches) → the `Promise.all` in
`loadArenaScreen` rejects → `/arena` falls to `error.tsx`. And because the RPC returns
both players' rows in one payload, **one player's bad row takes the other player's Arena
down too.**

Not reachable today: `activity-form.tsx` nulls those fields only for an activity named
"sick", and `20260819020000` backfilled `scores_points = false` for exactly that name, so
a null-time row cannot currently also be a scoring row. But that rests on a name-matched
one-time backfill plus the absence of a UI, and **`scores_points` defaults to `true`**.
Fixed rather than argued: `string | null` end to end, plus `formatTime`.

Found only by the whole-branch review. No per-task review could have seen it — each task
was correct against its own brief.

### 2. A membership-guard mutation that survived the entire suite

Deleting `AND m.competition_id = p_competition_id` from the guard let **any Arena member
read any other competition's per-session detail**, with every test still green.

The cause: `fixture.outsider` belongs to no competition, so it cannot distinguish the two
halves of that `AND`. The suite tested "a non-member gets nothing" and never "a member of
a *different* competition gets nothing".

Closed with a second competition in the fixture, a positive control (the same caller
against their own competition returns rows, so a zero is a denial rather than absent
data), and a mutation test that was actually executed: with the predicate stripped, member
A received the other competition's session.

This gap is **pre-existing for the three aggregate RPCs** and still is. The widened payload
is what raised its cost enough to close it here.

### 3. The totals line rendered `8.2 KM`

`workoutBox`'s cva base sets `uppercase`, and `text-transform` is inherited. The category
span never notices — `RUN` is already uppercase. The new totals span did.

**No unit test could ever have caught this.** `toHaveTextContent` matches `textContent`,
which `text-transform` does not affect. It also silently made the rendered string wider
than the lowercase worst case the width analysis reasoned about, at the ~148 px column the
whole feature was designed around. Found by review inspection, fixed with `normal-case`,
and confirmed lowercase on real layout in the browser pass.

## Two plan defects, ruled on rather than worked around

Both were mine, in the plan document, and both were found by implementers hitting them.

**Task 2 was told to delete the aggregate composition path** whose only caller lived two
tasks later. The implementer correctly hit the wall and bridged it with a
`sessionsFromCounts` adapter — ~40 lines of production code built to be deleted,
duplicated verbatim into a test file, pushing rows with `session_date: ''` and null
everything through a production loader. Rejected. Task 2 became purely additive
(`daysFromCounts` stays, filling the new `DayEntry` fields as empty/null, which is the
honest representation of a payload carrying no sessions) and the deletion moved to Task 4,
where the caller actually goes away.

**Task 5's verification used bare `psql`**, which is not on this machine's PATH — it would
have failed at exactly the point it was meant to prove the seed had loaded. Rerouted
through `docker exec supabase_db_Sport-tracker psql -U postgres`.

## The seed had to change before the browser pass meant anything

`supabase/seed.sql` set only `duration_minutes` and `load`. Without distances and training
effects, **three of the four things this feature displays would have rendered as dashes
locally**, and the browser pass would have verified nothing.

This is the identical failure AGENTS.md already records for Wave 3, whose four browser
checks went unperformed because the local stack had nothing to render. It was caught here
during planning rather than during verification, and made Task 5 rather than a footnote.

## Verification

**Automated, all green at `c004113`:** `npm run lint`, `npm run typecheck`, `npm run test`
(70 files / 875 tests), `npm run build`, `npx supabase db reset`.

`npm run build` is load-bearing here, not ceremony: `daily-showdown.tsx` became a client
component inside the server-rendered `LastWeekPanel`. vitest uses `createRoot` and never
exercises that boundary — Wave 6 shipped a bug through exactly that gap with 800 tests
passing.

**Browser pass — done, 2026-09-01.** Playwright at 360×800, two authenticated contexts, as
**both** `ada@arena.test` and `linus@arena.test`. 31 checks. The dev server had to be
pointed at the local stack with process env vars, because `.env.local` addresses
production (see below).

- Ada's Monday: `1h 15m · 13.3 km` (two runs, 45+30 min, 8.20+5.10 km)
- Wednesday gym: a duration and **no `km` at all** — not `0 km`
- Linus's Thursday cycle: `1h 15m · 32.6 km`, the widest value the seed produces, on one
  line with no clipping and **genuinely lowercase** (`text-transform: none` confirmed on
  real layout — the thing jsdom cannot see)
- No horizontal scrollbar anywhere; ghost and empty boxes inert; sheet opens with the right
  cards and closes by Escape, backdrop and close control; Last Week symmetric and correctly
  desaturated for both viewers

**The security boundary was verified against the live database**, not inferred from the
SQL: `prosecdef = t`, `provolatile = s`, `proconfig = {"search_path=\"\""}`, ACL
`postgres=X/postgres | authenticated=X/postgres` — no `anon`, no `PUBLIC`. The final
reviewer also created an `evil` schema holding shadowing `activity_types`,
`competition_members` and an `evil.uid()`, granted it to `authenticated`, set the caller's
`search_path` to it, and called the function: it still resolved to `public`/`auth` and
returned the correct row.

## `.env.local` points at production

`npm run dev` talks to the **linked production project**. AGENTS.md documented the
remapped local ports but never said which project `.env.local` addresses.

This wave sharpened that: a dev server against production now renders the opponent's full
session detail, and the new tap targets sit one mis-click from production writes. There is
now a warning in AGENTS.md's environment section and an `npm run dev:local` script pinning
`NEXT_PUBLIC_SUPABASE_URL` to `http://127.0.0.1:55321`. Verified that Next.js does not let
`.env.local` override a value already present in `process.env`.

## Process notes

**roborev reviewed the spec and the plan before any implementation** (AGENTS.md Rule 2).
It found three defects in the plan and one in the plan's own fix — including a
`DISTANCE_CATEGORIES` set that wrongly included `TREADMILL`, which `seedActivities` sets to
`has_distance: false`. That one would have reintroduced, for one category, the exact
fabricated-distance defect the set was added to prevent. Each cost an edit; after dispatch
each would have cost a fix round.

**A concurrent `/roborev-fix` landed `38ce266`** on the branch between Tasks 7 and 8, from
a separate session. Clean, no conflict; Task 8 built on top and every suite stayed green.
Worth knowing that this can happen mid-wave.

**Two reviews needed closing at the end.** Job 133's finding (`openEntry.sessions[0].date`
unguarded) was real and already fixed. **Job 130's stored body was not a review of its
commit at all** — it contained the concurrent roborev-fix session's summary of jobs
114/117/118, with no findings, severities or locations. Closed as not actionable with the
reason recorded rather than a fix invented. If that recurs, re-run `roborev review` on the
commit rather than treating the `F` as a defect.

## Not deployed

`supabase/migrations/20260831000000_competition_week_detail.sql` replays cleanly from empty
locally and is **not applied to production.** Applying it needs the full AGENTS.md approval
sequence and an explicit yes for that specific deploy.

It is purely additive — one new function, no policy added/modified/dropped, no table
touched, no grant on any table — so the Vercel deploy and the migration may go in either
order. That property is the entire reason for the new function name.

**Note it would also carry Wave 5's still-undeployed privacy migrations**
(`20260820005000`, `20260820010000`) if those have not landed since — read that run log
first.

## Follow-ups raised by this wave

- **The future-date ceiling is still open and its consequence has grown.** A future-dated
  session used to reach the opponent as an aggregate; it now reaches them in full detail.
  The owner declined to bundle the `max` on `activity-form.tsx`'s date input on 2026-08-31.
  Recorded in the index.
- **`get_competition_week` is dead code.** Drop it in a contract migration once nothing has
  referenced it through a full release.
- **The member-of-a-different-competition gap is still open for the three aggregate RPCs.**
  Only the detail RPC gained that test. The same fixture now exists, so closing it is cheap.
- **`cellLabel` can read `"…: RUN, —"`** when every session that day has a null duration.
  Consistent with the box face and deliberately left; noted so it is not rediscovered.
- **Backdrop-tap dismissal has no unit test** — Radix owns it and jsdom's pointer-events
  make the test brittle. Covered by the browser pass, and the spec's checklist now says so
  rather than implying the unit suite covers it.
