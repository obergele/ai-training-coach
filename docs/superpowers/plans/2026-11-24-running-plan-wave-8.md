# Running Plan — Wave 8: the last carry-forward — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Close everything the running plan still carries, so no Wave 9 is needed (the owner's instruction,
2026-11-24: "Solve all problems in this wave"):
- every accepted residual of spec §10.2 that code can close: a shared Google calendar, a copied event, a
  past orphan, two processes refreshing Garmin tokens at once, a lost schedule entry, a process that dies
  mid-send, a run that loses its database after deleting a workout;
- Wave 7's carry list: a sweep failure no longer stops the calendar's passes B and C, and the coverage gaps;
- the four live checks open since Wave 4 (step notes, pace bounds' order, the half's race step, the home
  screen), by a spike with the owner.

**Architecture:**
- **Google (Task 1).** Every inserted event gets an id the planner chooses and two private tags: the
  account (a digest of the user id) and the event's own id. The orphan sweep lists by account and skips
  any event whose tag does not name its own id. It looks back a week, and its failure is reported after
  passes B and C instead of stopping them.
- **Tokens (Task 2).** `syncGarmin` invalidates the connection only while the stored tokens are the ones it
  read. If another process saved tokens meanwhile, it retries once with those.
- **The watch (Task 3).** A new `watch-calendar.ts` reads Garmin's calendar once per run. It reads when the
  morning run asks for the check, or when a row about to leave Garmin holds a workout without an entry id.
  Entries a row never learned go before their workout. On the check, a session whose entry has gone is
  recreated, and an "ST · " entry no row holds is removed.
- **Spike-gated (Task 4).** If Task 0 verifies Garmin's workout library, unscheduled orphan workouts are
  swept. If Garmin wants pace bounds the other way round, the payload swaps them.
- **Task 0** is the spike, run by the controller with the owner. **Task 5** is the hand-over.

No migration, table, column, route, environment variable or dependency.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), `garmin-auth` 0.7, date-fns 4 and date-fns-tz, `node:crypto`, vitest 3.2 with jsdom
and Testing Library. All of them are already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §10.2, **including the "Added by the Wave 8 plan" list, which this plan's commit adds**, and the Wave 5,
  6 and 7 lists above it;
- §10.4 and §10.5;
- §14 item 8 and §16.

Also read the earlier decisions this plan cites:
- Wave 7's T2–T7: `docs/superpowers/plans/2026-11-22-running-plan-wave-7.md`;
- Wave 6's U2–U5: `docs/superpowers/plans/2026-11-22-running-plan-wave-6.md`;
- Wave 4's W2 and W8: `docs/superpowers/plans/2026-11-22-running-plan-wave-4.md`;
- the calendar spike: `docs/superpowers/spikes/2026-11-22-garmin-calendar.md`.

This plan's decisions are numbered **S1–S13**.

## Global Constraints

- Mobile first: 44 px touch targets (`h-11` / `min-h-11`), no horizontal overflow, checked at a phone
  viewport before desktop (AGENTS.md, spec §9). This wave changes no layout and no user-facing string.
- Every new plan-model number lives in `src/utils/running/plan/constants.ts` (spec §6). This wave adds none.
  Its new numbers are not plan-model numbers and live beside their only user (S3's look-back, S10's grace
  and look-back).
- Pure modules take rows and return values. Database reads and writes live in files whose names say so
  (`workout-sync.ts`, `watch-stamps.ts`, `watch-calendar.ts`, `watch-library.ts`, `calendar-sync.ts`,
  `calendar-orphans.ts`, `token-store.ts`).
- Every write names `user_id` and runs under the caller's session. A database error becomes
  `'<table> <step>: <code>'` and is never logged with a payload (spec §12.8; AGENTS.md multi-user rules 2, 3
  and 8).
- Nothing logged contains a Garmin payload, a token, laps, HR or a brief. Only a step name, a status code,
  or a workout's id.
- Garmin calls are sequential, never parallel. `GarminClient` refreshes on a 401 inside each request, with
  no lock.
- **No agent touches the linked production project.** Task 0 is the one step that reads production, run
  by the controller with the owner present, never by an agent.
- No `any`. No new dependency. Files stay under ~300 lines; a file over that is split.
- Every touched file is UTF-8, written with the Write or Edit tools, never PowerShell
  `Set-Content`/`Out-File`. Before each commit, check every touched file:
  `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- Tests sit next to the source as `*.test.ts(x)`. Integration tests against the local stack self-skip when
  it is down (`checkStackIsUp`). Before trusting a green run, check that `docker ps` lists
  `supabase_db_Sport-tracker`. **A suite that skipped has proved nothing.**
- Commits: at least one per task, the message ending with the attribution line the session gives. Never
  `--no-verify`.
- **C: is nearly full on this machine** (6.8 GB free on 2026-11-24). Before the first test run of each task,
  check `df -h /c`. Below 2 GB free, stop and report: tests, builds, Docker and roborev all fail with ENOSPC.

## The gate before any implementation

**roborev reviews this plan before anything else runs** (AGENTS.md, "Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-8`, which starts at `main` (`08f7f8d`).
   The same commit carries the spec's updates (§10.2, §10.4, §14, §16).
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **If it has findings, stop and report them to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 0 start, with the owner.
5. Before dispatching Task 1, measure the machine (rule 1): the per-call shell floor, `docker ps`,
   `roborev status`, `df -h /c`.
6. **Tasks 1–5 are sequential, one implementation agent at a time.** Tasks 1, 2 and 3 run integration
   suites against the one local database, and Tasks 3 and 4 edit the same files. Task 0 finishes, its
   throwaway route deleted, before Task 1 is dispatched, so no agent can commit it.

## Merge order

Nothing is pending: Wave 7 is merged (#46). This wave's PR follows Task 5. No migration, so nothing goes to
production.

## Decisions this plan makes

The spec is binding. Where it is silent, ambiguous, or contradicted by the code, this plan decides. Code
comments cite these numbers.

- **S1 — Scope.** Everything still open, so that this is the last wave (the owner, 2026-11-24). Two of the
  owner's checks after Wave 7 are already answered:
  - **The first morning run's `calendar_synced`, answered from evidence.** The morning runs on 2026-11-23
    and 2026-11-24 both ended `done`, and every later slot answered `already_planned` (GitHub Actions
    logs of `morning-planner.yml`). A `calendar_synced = false` would have made those slots re-run the
    calendar and answer `calendar_retry` (`run.ts:236-261`), so the sweep's Google list call has not
    failed in production.
  - **Whether Google's "Duplicate" copies the private tag** no longer matters after S2.

  | Carried from | Item | Decision | Task |
  |---|---|---|---|
  | Wave 7, accepted | two app accounts sharing one Google calendar sweep each other's events | S2 | 1 |
  | Wave 7, unverified | a copy made with Google's "Duplicate" would carry the tag and be swept | S2 | 1 |
  | Wave 7, accepted | an orphan for today's session survives if no run sweeps it that day | S3 | 1 |
  | Wave 7, consider | a sweep failure stops passes B and C; no test of a list failure | S4 | 1 |
  | Wave 7, coverage | `calendar-orphans.ts`'s error branches and the exact 10-minute boundary | S12 | 1 |
  | Wave 7, coverage | pass B: PATCH ok, but the stamp matches no row | S12 | 1 |
  | Wave 7, coverage | an update sends no `extendedProperties` | S12 | 1 |
  | Wave 7, accepted | two processes refreshing in one window: the later refusal marks valid tokens invalid | S5 | 2 |
  | Wave 7, accepted | a schedule call and its lookup both fail while the call made an entry | S7 | 3 |
  | Wave 7, accepted | a process dies between the schedule call and its stamp (W8) | S7, S9 | 3 |
  | Wave 7, accepted | a forget whose clear and stale mark both fail | S8 | 3 |
  | *owner's decision, 2026-11-24* | a workout deleted by hand on Garmin comes back | S8 | 3 |
  | Wave 7, coverage | `forget` takes `garmin_workout_id!` | S12 | 3 |
  | *found while planning* | a process dies between the workout's create and its first stamp: an unscheduled "ST · " workout no row holds | S10 | 0, 4 |
  | Wave 4 | the owner's live checks: step notes, pace bounds' order, the half's race step, the home screen | S11 | 0, 4 |
  | Wave 7, coverage | `persist-plan.test.ts` restores its spies on each test's last line | S12 | 5 |
  | Wave 7, accepted | events inserted before Wave 7 carry no tag | S13 | none |

- **S2 — Google events carry their account and their own id.** Wave 7 tagged every inserted event with one
  constant property, `sportTracker=planned-session`. That tag cannot tell one account's events from
  another's, nor an event from a copy of it.
  - **The id is chosen by the planner.** Before each insert, `newPlanEventId()` makes a fresh id: a random
    UUID without its dashes, 32 lowercase hex characters. Google accepts client ids of 5–1024 base32hex
    characters (`a–v`, `0–9`), and lowercase hex is a subset. A fresh UUID makes a clash practically
    impossible. A clash would answer 409 and count as a failed insert, as any other insert error does.
  - **Two private properties:**
    - `sportTrackerOwner`: `planOwnerTag(userId)`, the first 32 hex characters of
      `sha256('sport-tracker:' + userId)`. It is a digest, not the id: anyone who can read the calendar can
      read private properties.
    - `sportTrackerEvent`: the event's own id.
  - **The sweep** (`listPlanEvents`) asks Google for the account's events only
    (`privateExtendedProperty=sportTrackerOwner=<tag>`). It keeps only events whose `sportTrackerEvent`
    names their own id. A copy of a planner event gets a new id from Google, so its copied
    `sportTrackerEvent` names the original and the copy is never swept, whatever "Duplicate" copies.
  - **An update** sends neither the id nor the properties. A PATCH leaves fields it does not name alone, so
    the insert's tags stay (S12 tests this).
  - Events tagged by Wave 7 carry neither new property and are no longer listed. Like the untagged events
    before them (S13), they age out: every one is for a session planned before this wave's merge.

- **S3 — The sweep looks back a week.** `ORPHAN_LOOKBACK_DAYS = 7`, beside `ORPHAN_GRACE_MINUTES` in
  `calendar-orphans.ts`. The calendar reconcile lists from local midnight seven days before `today`.
  - **Why a past event is safe to sweep:** only `sweepRetiredRows` deletes a `planned_sessions` row, and only
    a row holding no event (checked: the one `.delete()` on the table in `src/`, `plan-rows.ts:52-58`). An
    event no row holds has therefore lost its row, whatever its date.
  - An orphan for today's session that no run swept that day goes at the next morning's run.
  - Seven days covers a morning that planned nothing, a weekend, or a few failed runs.

- **S4 — A sweep failure no longer stops passes B and C.** `syncPlanToCalendar` remembers the sweep's error
  and runs B and C.
  - If both pass, the result is `error` with the sweep's message and the full counts. So
    `calendar_synced` is false and the retry slots that morning run the calendar again (spec §10.4).
  - A later failure in B or C stops the run as before, and its message follows the sweep's:
    `'<sweep>; <B or C>'`.
  - A failure in pass A's own deletes still stops the run.

- **S5 — Token invalidation compares on what was read.** Two processes may need a refresh in one window. If
  Garmin retires a refresh token once it is used, the later refresh is refused. Today, if that later process
  is the morning sync, it then marks the connection invalid, although the other process has just stored
  valid tokens. The owner would have to re-run `scripts/garmin-login.py` for nothing.
  - `SupabaseTokenStore.loadVersioned()` returns the tokens and their version: the row's `updated_at`.
    Every write of the row moves it: `save`, `connect`, `delete`, and `recordSync`. `load()` becomes
    `loadVersioned()`'s tokens.
  - `invalidateIf(version)` invalidates as `delete()` does, but only while `updated_at` still equals
    `version`. It resolves to whether it landed.
  - `syncGarmin`, meeting a rejection (`isRejection`), calls `invalidateIf` with the version it loaded:
    - **lands:** `disconnected` / `rejected`, as today;
    - **misses:** another process wrote the row since. The sync reloads the stored tokens and starts again
      with a fresh client, **once**. A second rejection invalidates compared on the new version. If that
      also misses, the sync answers `error` (`'tokens: changed during the sync'`), and the next slot tries
      again;
    - **the reload finds no tokens:** `disconnected` / `no_tokens` (another process disconnected).
  - A `recordSync` by another process also moves the version. That costs one needless retry, never a
    wrong invalidation.
  - The other token holders (the lap sync, the coach stage, the watch reconcile) never invalidate. A refusal
    there is reported as that step's error, and the next run loads the newer tokens. `delete()` stays for
    the owner's own disconnect.

- **S6 — The watch reads Garmin's calendar once per run.** `readSnapshot(garmin, today)` in
  `watch-calendar.ts` reads every workout entry dated from `today − WATCH_PRUNE_DAYS` (14) to the window's
  end (`today + 6`). No row holds a workout older than the prune, so nothing older matters.
  - **At most two reads.** The span is 21 days, shorter than any month, so it touches at most two months:
    those of its first and last day.
  - **Filtering.** A month's answer covers its whole grid (Wave 7 spike §4), so each entry is kept by its
    own date, and once by its id.
  - **The month read** moves out of `findScheduleEntry` into `readCalendarMonth` in `watch-garmin.ts`. T7's
    lookup uses it unchanged.
  - **When it is read:**
    - when `WatchSyncOptions.check` is true (the morning run passes `check: true` from both of
      `run.ts`'s watch calls, the plan and the retry);
    - on any run where a row to remove or recreate holds a workout but no entry id (S7).

    The switch, Re-plan without a failure, and a manual plan change read it only in that second case. So
    an on-demand run with nothing to do still makes no Garmin call.
  - **Failure.** A read that fails gives `{ error: 'watch calendar: <status>' }`. The passes still run.
    On a check run the error is reported at the end, as S4 does for Google:
    - `error`, with the full counts;
    - joined before a pass failure's own message.

- **S7 — An entry the row never learned goes before its workout.** Two ways leave a row holding a workout
  W but no entry id while Garmin holds an entry S for W:
  - a schedule call and its T7 lookup both fail after the call made S;
  - a process dies between the schedule call and its second stamp (W8).

  The next run recreates or removes that row. Until now `removeFromGarmin` then deleted only W, and S was
  left on Garmin, orphaned. That is the state that errored on Garmin Connect's home screen after the Wave 1
  spike.
  - `removeFromGarmin(garmin, row, unknownEntries)`: when the row holds no entry id, every entry the
    snapshot holds for W goes first, a 404 counting as gone, then W.
  - Without a snapshot, it behaves as before.
  - Races are no worse than today. An entry another run makes after the snapshot meets that run's own
    compare-and-set stamps (V3, U2, T6), exactly as now.

- **S8 — A session whose entry has gone is sent again (the owner's decision, 2026-11-24).** On a check run,
  a row is recreated in that same run when its entry is missing from the snapshot. It must be:
  - one that `planWatchSync` left alone (not created, recreated or removed);
  - `planned` and one of the plan's runs;
  - dated after today and inside the window;
  - holding an entry id;
  - with the snapshot holding no entry of that id for that workout.

  The rows were read before the snapshot, so a missing entry was already gone when the snapshot was
  taken. The recreate deletes S and W (404 counts as gone) and sends the session afresh, compare-and-set as
  every recreate is.
  - **Why:** the watch mirrors the plan. A workout deleted by hand in Garmin Connect comes back, as a
    Google event deleted by hand does (D15). To skip a run, change the plan.
  - **The double failure it heals:** a run that deletes a row's workout and entry, then fails both to clear
    the row and to mark it stale (Wave 7's last watch residual). That row says "synced" on a workout that
    is gone, and the next check sends it again.
  - **Today is left out:** a workout done today may leave the calendar's workout items once its activity
    is recorded.
  - **What it cannot see:** the T6 race, one failure deeper, where an entry for a deleted workout is still
    listed. Task 0 asks whether Garmin lists an entry whose workout is gone (V5). If it does not, S8 heals
    that case too. If it does, the entry stays until the row next changes. That last case needs another
    run's stamp to land on a workout this run deleted, inside one round trip, while this run's database
    answers neither of its two writes.

- **S9 — Entries no row holds are removed.** On a check run, after the snapshot, the rows holding any of the
  snapshot's "ST · " workouts are read. Every "ST · " entry whose workout no row of the user holds goes,
  entry first, then the workout, a 404 counting as gone.
  - **Only the planner's.** Entries whose title does not start with `WORKOUT_NAME_PREFIX` are never touched:
    they are the athlete's own.
  - **No grace period.** A workout is scheduled only after its first stamp has landed (W8), and a row never
    returns to a workout it has left. So a workout no row holds after the snapshot was taken has been left
    behind for good. The rows are read after the snapshot for exactly this reason.
  - **Count and order.** What it removes counts in `removed`. It runs before the passes, so nothing the
    passes do is mistaken for an orphan.
  - **Failure.** It stops at its first error. The error is reported as S6's is, and the passes still run.

- **S10 — Unscheduled workouts no row holds are removed (if Task 0's V4 passes).** A process that dies
  between a workout's create and its first stamp leaves an "ST · " workout in the library with no entry and
  no row. S9 cannot see it, because it is on no calendar day. On a check run, after S9,
  `sweepOrphanWorkouts` in `watch-library.ts` reads the library's newest page. It deletes every "ST · "
  workout no row holds that was created:
  - at least `LIBRARY_GRACE_MINUTES` (10) ago: a younger one may be a send whose first stamp is on its way;
  - at most `LIBRARY_LOOKBACK_DAYS` (7) ago.

  Any entry such a workout has is dated within its first six days, inside S6's snapshot, so S9 has already
  removed it. Every check run looks, so one missed morning cannot let an orphan age past the look-back. The
  endpoint, its item names, its order and the time zone of its creation time come from Task 0. If any of
  them fails, S10 is dropped, and that orphan becomes the one accepted residual of §10.2 (invisible on the
  watch and the calendar; listed in the Connect library only).

- **S11 — The live checks.** Task 0 answers four questions:
  - **V1, step notes:** the read-back of a workout the reconcile sent, and of a test workout, keeps each
    step's `description`;
  - **V2, pace bounds:** Garmin's canonical order for `pace.zone`. It is judged from the owner's own
    workouts with pace targets, if the library holds any, and from the owner's look at the test workout in
    Garmin Connect. The payload sends `targetValueOne` = the faster speed. Wave 1 saw Garmin echo the order
    unchanged, so the echo alone proves nothing;
  - **V3, the half's race step:** a test workout with the 21,097.5 m step is accepted, and reads back at
    21,097.5;
  - **the home screen:** the owner looks at Garmin Connect's home screen on a day with an "ST · " workout.

  If V2 shows Garmin wants the slower speed first, Task 4 swaps the pace bounds and updates the golden
  file. If V1 or V3 fails, the controller stops and asks the owner, because the fix depends on what
  Garmin does instead.

- **S12 — Small items.**
  - **`forget` is typed.** `HeldRow = WatchRow & { garmin_workout_id: number }` and a guard, `holdsWorkout`,
    in `watch-plan.ts`. `WatchWork.recreate` and `.remove` become `HeldRow[]`, `forget` takes a
    `HeldRow`, and the `!` goes.
  - **Google coverage:**
    - `calendar-orphans.test.ts`, a unit test: the exact grace boundary, a failed list, a failed row read,
      a failed delete;
    - pass B, a PATCH that lands but whose stamp finds the row taken over: counted as skipped;
    - an update's body has neither `id` nor `extendedProperties`.
  - **`persist-plan.test.ts`** restores its console spies in an `afterEach`
    (`vi.restoreAllMocks()`; in vitest 3 it restores `spyOn` spies only and leaves the module `vi.fn()`s
    alone). A failing assertion can then no longer leak a muted `console.error` into later tests.

- **S13 — What stays, and why.**
  - **Events inserted before Wave 7 carry no tag**, and those inserted by Wave 7 carry the old one. Neither
    is ever swept. Both are for sessions planned before this wave's merge: the Morning Coach plans 7 days
    ahead and the weekly planner a week at a time. So within about two weeks of the merge, none is in the
    future any more.
  - **The S8 corner** whose fate Task 0's V5 decides (above).
  - **Owner's decisions not reopened:**
    - `running_reviews.planner_run_id`'s plain foreign key (accepted 2026-11-19, spec §5.1);
    - the Wave 3 backfill migration's hand re-run (W19: an applied migration is immutable).

## File structure

| File | Change | Responsibility |
|---|---|---|
| `src/utils/google/calendar.ts` | modify | event ids, the two tags, the account's list (S2) |
| `src/utils/google/calendar.test.ts` | modify | S2, S12 |
| `src/utils/planner/calendar-orphans.ts` | modify | look-back constant, the account's tag (S2, S3) |
| `src/utils/planner/calendar-orphans.test.ts` | create | the sweep's branches (S12) |
| `src/utils/planner/calendar-sync.ts` | modify | look-back, carry on past a sweep failure, owner tag on insert (S3, S4) |
| `src/utils/planner/calendar-sync.test.ts` | modify | S2–S4, S12 |
| `src/utils/garmin/token-store.ts` | modify | `loadVersioned`, `invalidateIf` (S5) |
| `src/utils/garmin/token-store.test.ts` | modify | S5 |
| `src/utils/garmin/sync.ts` | modify | sign-in that compares before invalidating (S5) |
| `src/utils/garmin/sync.test.ts` | modify | S5 |
| `src/utils/garmin/watch-plan.ts` | modify | `HeldRow`, `holdsWorkout` (S12) |
| `src/utils/garmin/watch-stamps.ts` | modify | `forget(row: HeldRow)` (S12) |
| `src/utils/garmin/watch-garmin.ts` | modify | `readCalendarMonth`, `removeFromGarmin`'s unknown entries (S6, S7) |
| `src/utils/garmin/watch-calendar.ts` | create | snapshot, unknown entries, drift, orphan entries, the check (S6–S9) |
| `src/utils/garmin/watch-calendar.test.ts` | create | the pure parts (S6–S8) |
| `src/utils/garmin/workout-sync.ts` | modify | `check` option; the check before the passes (S6–S9) |
| `src/utils/garmin/workout-sync.test.ts` | modify | S6–S9 |
| `src/utils/planner/agent/run.ts`, `run.test.ts` | modify | `check: true` on the morning's watch calls (S6) |
| `src/utils/garmin/watch-library.ts`, `.test.ts` | create, if V4 passes | S10 |
| `src/utils/garmin/workout-payload.ts`, golden | modify, if V2 says so | S11 |
| `src/app/plan/persist-plan.test.ts` | modify | S12 |
| `AGENTS.md` | modify | the `garmin/` structure line |

---

### Task 0: Spike — the live checks and Garmin's workout library (S10, S11 gates)

**Run by the controller with the owner, never by an agent.** It reads production and writes two test
workouts to the owner's Garmin account, which it deletes again. Nothing from it is committed except the
findings note.

**Files:**
- Create, throwaway, **never committed**: `src/app/api/spike/garmin-wave8/route.ts`
- Create: `docs/superpowers/spikes/<date>-garmin-library-and-live-checks.md` (the run's date)

**Interfaces:**
- Produces, for Task 4 and Task 5, verdicts V1–V5:
  - **V1, step notes:** kept, or not;
  - **V2, pace bounds:** Garmin wants the faster speed first, the slower first, or unknown;
  - **V3, the race step:** accepted at 21,097.5, or not;
  - **V4, the library:** pass, with the path, the item key names (id, name, creation time), newest-first
    yes/no and the creation time's zone; or fail;
  - **V5, an entry whose workout is deleted:** listed by the calendar, with its non-null keys; or not
    listed.
- Also the dry-run counts of S8 and S9 on real data: synced future rows with a missing entry, and "ST · "
  entries no row holds.

- [ ] **Step 1: Confirm with the owner**

The owner said yes to "reads and one test workout" on 2026-11-24. Before running, confirm the two
practical points:
- a local dev server runs against **production**, as `npm run dev` does;
- the owner signs in on `http://localhost:3000` and stays for the `create` → look → `cleanup` sequence.

The probe writes the Garmin tokens back only if a refresh rotated them.

- [ ] **Step 2: Write the throwaway route**

Create `src/app/api/spike/garmin-wave8/route.ts`:

```ts
// THROWAWAY (running plan Wave 8, Task 0). Never committed; deleted at the end of the task.
import { NextResponse, type NextRequest } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import golden from '@/utils/garmin/__fixtures__/watch-payloads.golden.json'
import { clientFromStored, saveIfRefreshed } from '@/utils/garmin/token-persist'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { WATCH_ROW_COLUMNS, type WatchRow } from '@/utils/garmin/watch-plan'
import { toGarminWorkout, type PayloadWorkout } from '@/utils/garmin/workout-payload'
import { createClient } from '@/utils/supabase/server'

type Item = Record<string, unknown>
const ST = 'ST · '
const LIBRARY = (limit: number) => `/workout-service/workouts?start=0&limit=${limit}`

/** A value's shape, never the value: a date keeps its pattern, anything else its type. */
function shape(value: unknown): string {
    if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.replace(/\d/g, '9') : 'string'
    return Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
}
const shapes = (items: Item[]) => {
    const keys = [...new Set(items.flatMap(item => Object.keys(item)))].sort()
    return Object.fromEntries(keys.map(key => [key, shape(items.find(item => item[key] !== null && item[key] !== undefined)?.[key] ?? null)]))
}
const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10)

/** Every executable step, repeat groups opened, in order. */
function stepsOf(workout: unknown): Item[] {
    const out: Item[] = []
    const walk = (list: unknown) => {
        for (const step of (Array.isArray(list) ? list : []) as Item[]) {
            if (step.type === 'RepeatGroupDTO') walk(step.workoutSteps)
            else out.push(step)
        }
    }
    for (const segment of ((workout as { workoutSegments?: Item[] } | null)?.workoutSegments ?? [])) walk(segment.workoutSteps)
    return out
}

/** Sent against stored, step by step: lengths, notes, and each target's bounds as sent, swapped or changed. */
function compare(sent: unknown, stored: unknown) {
    const a = stepsOf(sent)
    const b = stepsOf(stored)
    return {
        steps: [a.length, b.length],
        lengthsKept: a.every((step, i) => b[i]?.endConditionValue === step.endConditionValue),
        lengths: b.map(step => step.endConditionValue),
        notesSent: a.filter(step => typeof step.description === 'string').length,
        notesKept: a.filter((step, i) => typeof step.description === 'string' && b[i]?.description === step.description).length,
        bounds: a.flatMap((step, i) => {
            if (step.targetValueOne === undefined) return []
            const key = (step.targetType as Item | undefined)?.workoutTargetTypeKey
            const back = b[i]
            if (back?.targetValueOne === step.targetValueOne && back?.targetValueTwo === step.targetValueTwo) return [`${key} as sent`]
            if (back?.targetValueOne === step.targetValueTwo && back?.targetValueTwo === step.targetValueOne) return [`${key} swapped`]
            return [`${key} changed`]
        }),
    }
}

/** Calendar workout items dated in [from, to], each once. */
async function calendar(garmin: GarminClient, from: string, to: string): Promise<Item[]> {
    const entries: Item[] = []
    for (const ym of [...new Set([from.slice(0, 7), to.slice(0, 7)])]) {
        const [year, month] = ym.split('-').map(Number)
        const body = await garmin.connectapi<{ calendarItems?: Item[] }>(`/calendar-service/year/${year}/month/${month - 1}`)
        for (const item of body?.calendarItems ?? []) {
            const inside = typeof item.date === 'string' && item.date >= from && item.date <= to
            if (item.itemType === 'workout' && inside && !entries.some(e => e.id === item.id)) entries.push(item)
        }
    }
    return entries
}

async function read(garmin: GarminClient, supabase: SupabaseClient, userId: string) {
    const library = await garmin.connectapi<unknown>(LIBRARY(100))
    const items = (Array.isArray(library) ? library : []) as Item[]
    const ours = items.filter(item => typeof item.workoutName === 'string' && item.workoutName.startsWith(ST))
    const created = items.map(item => item.createdDate).filter((value): value is string => typeof value === 'string')
    const { data } = await supabase.from('planned_sessions').select(WATCH_ROW_COLUMNS).eq('user_id', userId).not('garmin_workout_id', 'is', null)
    const rows = (data ?? []) as WatchRow[]
    const held = new Set(rows.map(row => row.garmin_workout_id))

    // Garmin's own order for pace targets: the owner's own workouts, up to ten of them.
    const own = { ascending: 0, descending: 0, workoutsRead: 0 }
    for (const item of items.filter(item => !ours.includes(item)).slice(0, 10)) {
        const workout = await garmin.connectapi<unknown>(`/workout-service/workout/${item.workoutId}`)
        own.workoutsRead += 1
        for (const step of stepsOf(workout)) {
            if ((step.targetType as Item | undefined)?.workoutTargetTypeKey !== 'pace.zone') continue
            const one = Number(step.targetValueOne)
            const two = Number(step.targetValueTwo)
            if (one < two) own.ascending += 1
            else if (one > two) own.descending += 1
        }
    }

    const today = day(0)
    const from = day(-14)
    const to = day(6)
    const entries = await calendar(garmin, from, to)
    const st = entries.filter(entry => typeof entry.title === 'string' && entry.title.startsWith(ST))
    const synced = rows.filter(row => row.status === 'planned' && row.garmin_schedule_id !== null && row.garmin_synced_at !== null
        && Date.parse(row.updated_at) <= Date.parse(row.garmin_synced_at) && row.planned_date > today && row.planned_date <= to)

    // One synced workout read back against the payload built for it now.
    const next = rows
        .filter(row => row.planned_date >= today && row.running_workout_id !== null && row.garmin_synced_at !== null)
        .sort((x, y) => x.planned_date.localeCompare(y.planned_date))[0]
    let readBack: unknown = 'no synced workout from today on'
    if (next) {
        const { data: workout } = await supabase.from('running_workouts').select('id, kind, environment, structure, title, est_minutes')
            .eq('user_id', userId).eq('id', next.running_workout_id!).single()
        const stored = await garmin.connectapi<unknown>(`/workout-service/workout/${next.garmin_workout_id}`)
        readBack = workout ? { kind: (workout as PayloadWorkout).kind, ...compare(toGarminWorkout(workout as PayloadWorkout, next), stored) } : 'workout row missing'
    }

    return {
        library: {
            topLevel: Array.isArray(library) ? 'array' : shape(library), items: items.length, itemShapes: shapes(items),
            st: ours.length, stHeld: ours.filter(item => held.has(item.workoutId as number)).length,
            newestFirst: created.every((value, k) => k === 0 || created[k - 1] >= value),
        },
        ownPaceOrder: own,
        calendar: {
            workoutItems: entries.length, st: st.length, stUnheld: st.filter(entry => !held.has(entry.workoutId as number)).length,
            syncedFutureRows: synced.length,
            drifted: synced.filter(row => !entries.some(entry => entry.id === row.garmin_schedule_id && entry.workoutId === row.garmin_workout_id)).length,
            stToday: st.some(entry => entry.date === today),
        },
        readBack,
    }
}

async function create(garmin: GarminClient) {
    const payloads = golden as Record<string, Item>
    const before = new Date().toISOString()
    const notes = await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', { ...payloads['time trial treadmill'], workoutName: `${ST}spike notes and pace` })
    const race = await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', { ...payloads.race, workoutName: `${ST}spike race step` })
    const after = new Date().toISOString()
    const ids = [notes?.workoutId, race?.workoutId]
    if (!ids.every(id => typeof id === 'number')) return { created: ids.map(id => typeof id), note: 'a create failed: delete any ST · spike workout by hand' }
    const storedNotes = await garmin.connectapi<unknown>(`/workout-service/workout/${ids[0]}`)
    const storedRace = await garmin.connectapi<unknown>(`/workout-service/workout/${ids[1]}`)
    const library = await garmin.connectapi<unknown>(LIBRARY(20))
    const mine = (Array.isArray(library) ? library : [] as Item[]).filter((item: Item) => ids.includes(item.workoutId as number)) as Item[]
    const date = day(60)
    const scheduled = await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${ids[1]}`, { date })
    return {
        // Throwaway ids, for cleanup only. The findings note records none of them.
        cleanup: { notes: ids[0], race: ids[1], entry: scheduled?.workoutScheduleId ?? null, date },
        notesWorkout: compare(payloads['time trial treadmill'], storedNotes),
        raceWorkout: compare(payloads.race, storedRace),
        library: { found: mine.length, createdDates: mine.map(item => item.createdDate), before, after },
        look: 'Open Garmin Connect: the two ST · spike workouts, and the calendar on cleanup.date. Then call mode=cleanup with the four values.',
    }
}

async function cleanup(garmin: GarminClient, params: URLSearchParams) {
    const notes = Number(params.get('notes'))
    const race = Number(params.get('race'))
    const entry = Number(params.get('entry'))
    const date = String(params.get('date'))
    const [year, month] = date.split('-').map(Number)
    const listed = async () => ((await garmin.connectapi<{ calendarItems?: Item[] }>(`/calendar-service/year/${year}/month/${month - 1}`))
        ?.calendarItems ?? []).find(item => item.id === entry) ?? null
    const status = async (path: string) => {
        try {
            await garmin.delete(path)
            return 'ok'
        } catch (err) {
            return err instanceof Error ? err.message.slice(-3) : 'error'
        }
    }
    const out: Record<string, unknown> = { listedBefore: (await listed()) !== null }
    out.deleteWorkoutOnly = await status(`/workout-service/workout/${race}`) // the entry stays behind (W2)
    const orphan = await listed()
    out.orphanListed = orphan !== null
    out.orphanShape = orphan ? shapes([orphan]) : null
    out.deleteOrphanEntry = await status(`/workout-service/schedule/${entry}`)
    out.entryGone = (await listed()) === null
    out.deleteNotes = await status(`/workout-service/workout/${notes}`)
    const library = await garmin.connectapi<unknown>(LIBRARY(50))
    out.libraryClean = !(Array.isArray(library) ? library : [] as Item[]).some((item: Item) => item.workoutId === notes || item.workoutId === race)
    return out
}

export async function GET(request: NextRequest) {
    const supabase = await createClient()
    const { data: auth } = await supabase.auth.getUser()
    if (!auth.user) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
    const store = new SupabaseTokenStore(supabase, auth.user.id)
    const stored = await store.load()
    if (!stored) return NextResponse.json({ error: 'no Garmin tokens' }, { status: 409 })
    const garmin = clientFromStored(stored)
    const mode = request.nextUrl.searchParams.get('mode') ?? 'read'
    const out: Record<string, unknown> = { mode }
    try {
        if (mode === 'read') Object.assign(out, await read(garmin, supabase, auth.user.id))
        else if (mode === 'create') Object.assign(out, await create(garmin))
        else if (mode === 'cleanup') Object.assign(out, await cleanup(garmin, request.nextUrl.searchParams))
    } catch (err) {
        out.failed = err instanceof Error ? err.message.replace(/\d{6,}/g, '<id>') : 'unknown'
    }
    out.refreshed = await saveIfRefreshed(store, garmin)
    return NextResponse.json(out)
}
```

- [ ] **Step 3: Run it with the owner**

1. `npm run dev` (production env, `.env.local`). The owner signs in on `http://localhost:3000`.
2. The owner opens `http://localhost:3000/api/spike/garmin-wave8?mode=read`. Record its answer, minus any
   value that is not a shape or a count.
3. The owner opens `?mode=create`. Keep `cleanup` from the answer, in the session only.
4. **The owner looks**, in Garmin Connect:
   - at "ST · spike notes and pace": does the treadmill step show the note "Belt 13.7 km/h", and does
     its pace range read 4:18–4:28 /km, as intended?
   - at "ST · spike race step": is its one step 21.1 km at a pace near 4:39–4:49 /km?
   - at the calendar on `cleanup.date`: is the race test workout there?
   - if `read.calendar.stToday` was true: at the home screen. Does today's "ST · " workout show, and does
     it open?
5. The owner opens
   `?mode=cleanup&notes=<notes>&race=<race>&entry=<entry>&date=<date>`, with the values from step 3.
   Expect:
   - `entryGone: true` and `libraryClean: true`;
   - if not, the owner deletes the two "ST · spike" workouts and the entry by hand in Garmin Connect.
6. Stop the dev server. **Delete the route** (`rm -r src/app/api/spike`); `git status` shows nothing under
   `src/app/api/spike`.

- [ ] **Step 4: Write the findings note**

Write `docs/superpowers/spikes/<date>-garmin-library-and-live-checks.md`, in the 2026-11-22 note's format
(paths, key names, shapes and counts only; no id, title, date or value from the owner's account). It
ends with V1–V5 and the two dry-run counts. Decide V2 as follows:
- **slower first:** `ownPaceOrder` is mostly ascending (`targetValueOne < targetValueTwo`), or the owner saw
  the test workout's range reversed or wrong;
- **faster first:** it is mostly descending, or the owner saw 4:18–4:28 and `ownPaceOrder` read no pace
  step;
- **unknown:** anything else. Unknown keeps the payload as it is, and §16 says so.

Decide V4 as a pass only if all of these hold:
- the library answers an array whose items carry a numeric workout id, a name, and a creation time;
- `newestFirst` is true;
- the test workouts' creation times sit between `before` and `after` when read in UTC, or at a known
  fixed offset from them.

- [ ] **Step 5: Commit the note**

```bash
iconv -f UTF-8 -t UTF-8 docs/superpowers/spikes/*-garmin-library-and-live-checks.md >/dev/null || echo "NOT UTF-8"
git add docs/superpowers/spikes/*-garmin-library-and-live-checks.md
git commit -m "docs(spike): Garmin's workout library and the four live checks (running plan Wave 8, Task 0)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 1: Google — the account's tags, the look-back, and a sweep that never blocks (S2, S3, S4, S12)

**Files:**
- Modify: `src/utils/google/calendar.ts`
- Modify: `src/utils/google/calendar.test.ts`
- Modify: `src/utils/planner/calendar-orphans.ts`
- Create: `src/utils/planner/calendar-orphans.test.ts`
- Modify: `src/utils/planner/calendar-sync.ts`
- Modify: `src/utils/planner/calendar-sync.test.ts`

**Interfaces:**
- Produces:
  - `PLAN_EVENT_KEYS: { owner: 'sportTrackerOwner'; event: 'sportTrackerEvent' }`, replacing `PLAN_EVENT_TAG`;
  - `planOwnerTag(userId: string): string`;
  - `newPlanEventId(): string`;
  - `insertCalendarEvent(accessToken: string, event: CalendarEventInput, ownerTag: string): Promise<{ id: string } | { error: string }>`;
  - `listPlanEvents(accessToken: string, ownerTag: string, timeMinISO: string)`, with an unchanged result type;
  - `ORPHAN_LOOKBACK_DAYS = 7` from `calendar-orphans.ts`.

- [ ] **Step 1: Write the failing unit tests in `calendar.test.ts`**

Change the import line to:

```ts
import { toBusyIntervals, fetchBusyIntervals, insertCalendarEvent, updateCalendarEvent, deleteCalendarEvent, listPlanEvents, planOwnerTag } from '@/utils/google/calendar'
```

In `describe('insertCalendarEvent', ...)`, replace the test `"tags the event as the planner's (T4)"` with:

```ts
    it("chooses the event's id, tags it with the account and that id, and answers Google's id (T4, S2)", async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockImplementation(async (_url: string, init: { body: string }) => ({
            ok: true, json: async () => ({ id: JSON.parse(init.body).id }),
        }))
        const result = await insertCalendarEvent('token-123', {
            summary: 'Run', startISO: '2026-07-13T09:00:00+02:00', endISO: '2026-07-13T10:00:00+02:00', timeZone: 'Europe/Berlin',
        }, 'owner-tag')
        const body = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
        expect(body.id).toMatch(/^[0-9a-f]{32}$/)
        expect(body.extendedProperties).toEqual({ private: { sportTrackerOwner: 'owner-tag', sportTrackerEvent: body.id } })
        expect(result).toEqual({ id: body.id })
    })

    it('chooses a fresh id for every event (S2)', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, json: async () => ({ id: 'evt-1' }) })
        const event = { summary: 'Run', startISO: '2026-07-13T09:00:00+02:00', endISO: '2026-07-13T10:00:00+02:00', timeZone: 'Europe/Berlin' }
        await insertCalendarEvent('t', event, 'owner-tag')
        await insertCalendarEvent('t', event, 'owner-tag')
        expect(JSON.parse(mock.mock.calls[0][1].body).id).not.toBe(JSON.parse(mock.mock.calls[1][1].body).id)
    })
```

In the same `describe`, and in `describe('insertCalendarEvent with a description', ...)`, add `'owner-tag'` as
the third argument of every other `insertCalendarEvent(...)` call.

In `describe('updateCalendarEvent', ...)`, add:

```ts
    it('sends neither an id nor the tags, so a PATCH keeps what the insert set (S12)', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
        await updateCalendarEvent('t', 'e', event)
        const body = JSON.parse(mock.mock.calls[0][1].body)
        expect(body).not.toHaveProperty('id')
        expect(body).not.toHaveProperty('extendedProperties')
    })
```

Replace the first test of `describe('listPlanEvents (T4)', ...)` with:

```ts
    it("asks for this account's events only, keeps those whose tag names their own id, and follows every page (S2)", async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        const tagged = (own: string) => ({ extendedProperties: { private: { sportTrackerOwner: 'owner-tag', sportTrackerEvent: own } } })
        mock
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: 'a', created: '2026-07-01T08:00:00.000Z', ...tagged('a') }], nextPageToken: 'p2' }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [
                { id: 'b', created: '2026-07-02T08:00:00.000Z', ...tagged('b') },
                { id: 'c', created: '2026-07-02T09:00:00.000Z', status: 'cancelled', ...tagged('c') },
                // A copy of b, made with "Duplicate": its tag still names b.
                { id: 'copy', created: '2026-07-02T10:00:00.000Z', ...tagged('b') },
                { id: 'bare', created: '2026-07-02T11:00:00.000Z' },
            ] }) })

        expect(await listPlanEvents('token-123', 'owner-tag', '2026-07-13T00:00:00.000Z')).toEqual({
            ok: true,
            events: [{ id: 'a', created: '2026-07-01T08:00:00.000Z' }, { id: 'b', created: '2026-07-02T08:00:00.000Z' }],
        })
        const first = new URL(String(mock.mock.calls[0][0]))
        expect(first.searchParams.get('privateExtendedProperty')).toBe('sportTrackerOwner=owner-tag')
        expect(first.searchParams.get('timeMin')).toBe('2026-07-13T00:00:00.000Z')
        expect(new URL(String(mock.mock.calls[1][0])).searchParams.get('pageToken')).toBe('p2')
        expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer token-123')
    })
```

and change the second test's call to `listPlanEvents('t', 'owner-tag', '2026-07-13T00:00:00.000Z')`.

At the end of the file, add:

```ts
describe('planOwnerTag (S2)', () => {
    it('is 32 hex characters, the same for one account, different for another, and not the id itself', () => {
        const id = '7f1c2e9a-0b3d-4c5e-8f6a-1b2c3d4e5f60'
        expect(planOwnerTag(id)).toMatch(/^[0-9a-f]{32}$/)
        expect(planOwnerTag(id)).toBe(planOwnerTag(id))
        expect(planOwnerTag('another-account')).not.toBe(planOwnerTag(id))
        expect(planOwnerTag(id)).not.toBe(id.replace(/-/g, ''))
    })
})
```

- [ ] **Step 2: Write the failing unit test `calendar-orphans.test.ts`**

Create `src/utils/planner/calendar-orphans.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const listPlanEvents = vi.fn()
const deleteCalendarEvent = vi.fn()
vi.mock('@/utils/google/calendar', () => ({
    listPlanEvents: (...args: unknown[]) => listPlanEvents(...args),
    deleteCalendarEvent: (...args: unknown[]) => deleteCalendarEvent(...args),
    planOwnerTag: (userId: string) => `tag-of-${userId}`,
}))

import { ORPHAN_GRACE_MINUTES, sweepOrphanEvents } from './calendar-orphans'

const NOW = new Date('2026-10-06T09:00:00.000Z')
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const GRACE_MS = ORPHAN_GRACE_MINUTES * 60_000

/** planned_sessions as the sweep reads it: the event ids held, or a failure. */
function rowsHolding(held: string[], error: { code: string } | null = null) {
    const read = vi.fn(async () => ({ data: error ? null : held.map(id => ({ google_event_id: id })), error }))
    const client = { from: () => ({ select: () => ({ eq: () => ({ in: read }) }) }) } as unknown as SupabaseClient
    return { client, read }
}
const sweep = (client: SupabaseClient) => sweepOrphanEvents(client, 'user-1', 'token', { timeMinISO: '2026-09-28T21:00:00.000Z', now: NOW })

beforeEach(() => {
    vi.clearAllMocks()
    deleteCalendarEvent.mockResolvedValue({ ok: true })
})

describe('sweepOrphanEvents (T4, S2, S12)', () => {
    it("lists this account's events, from the time it is given", async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [] })
        expect(await sweep(rowsHolding([]).client)).toEqual({ deleted: 0 })
        expect(listPlanEvents).toHaveBeenCalledWith('token', 'tag-of-user-1', '2026-09-28T21:00:00.000Z')
    })

    it('sweeps an event exactly the grace period old, and not one a second younger', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'old', created: ago(GRACE_MS) }, { id: 'young', created: ago(GRACE_MS - 1000) }] })
        const { client, read } = rowsHolding([])
        expect(await sweep(client)).toEqual({ deleted: 1 })
        expect(read).toHaveBeenCalledWith('google_event_id', ['old'])
        expect(deleteCalendarEvent.mock.calls).toEqual([['token', 'old']])
    })

    it('reads no rows when nothing is old enough', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'young', created: ago(1000) }] })
        const { client, read } = rowsHolding([])
        expect(await sweep(client)).toEqual({ deleted: 0 })
        expect(read).not.toHaveBeenCalled()
    })

    it('keeps an event a row holds', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'held', created: ago(GRACE_MS * 10) }] })
        expect(await sweep(rowsHolding(['held']).client)).toEqual({ deleted: 0 })
        expect(deleteCalendarEvent).not.toHaveBeenCalled()
    })

    it('reports a list that fails, deleting nothing', async () => {
        listPlanEvents.mockResolvedValue({ ok: false, status: 503 })
        expect(await sweep(rowsHolding([]).client)).toEqual({ deleted: 0, error: 'calendar list: 503' })
        expect(deleteCalendarEvent).not.toHaveBeenCalled()
    })

    it('reports a row read that fails, deleting nothing', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'old', created: ago(GRACE_MS * 10) }] })
        expect(await sweep(rowsHolding([], { code: '57014' }).client)).toEqual({ deleted: 0, error: 'planned_sessions read: 57014' })
        expect(deleteCalendarEvent).not.toHaveBeenCalled()
    })

    it('stops at the first delete that fails, counting what went before', async () => {
        listPlanEvents.mockResolvedValue({ ok: true, events: [{ id: 'one', created: ago(GRACE_MS * 10) }, { id: 'two', created: ago(GRACE_MS * 10) }, { id: 'three', created: ago(GRACE_MS * 10) }] })
        deleteCalendarEvent.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, status: 500, error: 'Backend Error' })
        expect(await sweep(rowsHolding([]).client)).toEqual({ deleted: 1, error: 'calendar delete: 500' })
        expect(deleteCalendarEvent).toHaveBeenCalledTimes(2)
    })
})
```

- [ ] **Step 3: Run both unit files to verify they fail**

Run: `npx vitest run src/utils/google/calendar.test.ts src/utils/planner/calendar-orphans.test.ts`
Expected:
- FAIL: `planOwnerTag` is not exported;
- the insert's body has no `id`;
- `listPlanEvents` is called with the wrong arguments.

- [ ] **Step 4: Implement S2 in `calendar.ts`**

At the top of `src/utils/google/calendar.ts`, add the import:

```ts
import { createHash, randomUUID } from 'node:crypto'
```

Replace the `PLAN_EVENT_TAG` block (its comment and the constant) with:

```ts
/**
 * The private properties every event the planner inserts carries (running plan Wave 7 T4, Wave 8 S2), so an
 * event that has lost its row can be found again, by its own account only:
 * - owner: planOwnerTag(userId), so two app accounts sharing one Google calendar never sweep each other's events;
 * - event: the event's own id, which the planner chooses. A copy of the event (Google Calendar's "Duplicate")
 *   gets a new id from Google, so the id its copied tag names is not its own, and it is never swept.
 * Private properties are private to this calendar's copy of the event, and any client that can read the calendar
 * sees them, so the owner tag is a digest, never the account id.
 */
export const PLAN_EVENT_KEYS = { owner: 'sportTrackerOwner', event: 'sportTrackerEvent' } as const

/** S2: the account's tag, 32 hex characters of a SHA-256 of its id. */
export function planOwnerTag(userId: string): string {
    return createHash('sha256').update(`sport-tracker:${userId}`).digest('hex').slice(0, 32)
}

/**
 * S2: a fresh event id. Google accepts 5-1024 characters of base32hex (a-v, 0-9) as a client-chosen id;
 * lowercase hex is a subset, and a random UUID makes a clash practically impossible (one answers 409).
 */
export function newPlanEventId(): string {
    return randomUUID().replace(/-/g, '')
}
```

Replace `eventBody` with:

```ts
/** What an insert adds: the id the planner chose, and the tags (S2). */
type InsertTags = { id: string; owner: string }

function eventBody(event: CalendarEventInput, insert: InsertTags | null): Record<string, unknown> {
    return {
        ...(insert ? { id: insert.id } : {}),
        summary: event.summary,
        // The notes: omitted on insert when absent, cleared on update.
        ...(event.description ? { description: event.description } : insert ? {} : { description: '' }),
        start: { dateTime: event.startISO, timeZone: event.timeZone },
        end: { dateTime: event.endISO, timeZone: event.timeZone },
        // A PATCH leaves the fields it does not name alone, so an update keeps these (S12).
        ...(insert ? { extendedProperties: { private: { [PLAN_EVENT_KEYS.owner]: insert.owner, [PLAN_EVENT_KEYS.event]: insert.id } } } : {}),
    }
}
```

Replace `insertCalendarEvent` with:

```ts
/** Creates a new event on the user's primary Google Calendar, with an id the planner chose and its tags (S2). */
export async function insertCalendarEvent(
    accessToken: string,
    event: CalendarEventInput,
    ownerTag: string,
): Promise<{ id: string } | { error: string }> {
    const response = await fetch(EVENTS_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody(event, { id: newPlanEventId(), owner: ownerTag })),
    })

    const data = await response.json()

    if (!response.ok) {
        return { error: data.error?.message ?? 'Failed to add event to Google Calendar.' }
    }

    return { id: data.id }
}
```

In `updateCalendarEvent`, change `eventBody(event, 'update')` to `eventBody(event, null)`.

Replace `listPlanEvents` (its comment and the function) with:

```ts
/**
 * Every live event from `timeMinISO` on that the planner inserted for the account `ownerTag` names, every page of them
 * (Wave 7 T4, Wave 8 S2). An event whose event tag does not name its own id is a copy, and is left out. A failure
 * answers its status.
 */
export async function listPlanEvents(
    accessToken: string,
    ownerTag: string,
    timeMinISO: string,
): Promise<{ ok: true; events: PlanEvent[] } | { ok: false; status: number }> {
    const events: PlanEvent[] = []
    let pageToken: string | undefined
    do {
        const params = new URLSearchParams({
            timeMin: timeMinISO,
            privateExtendedProperty: `${PLAN_EVENT_KEYS.owner}=${ownerTag}`,
            singleEvents: 'true',
            maxResults: '250',
        })
        if (pageToken) params.set('pageToken', pageToken)
        const response = await fetch(`${EVENTS_URL}?${params.toString()}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (!response.ok) return { ok: false, status: response.status }
        const data = (await response.json()) as {
            items?: { id: string; created?: string; status?: string; extendedProperties?: { private?: Record<string, string> } }[]
            nextPageToken?: string
        }
        for (const item of data.items ?? []) {
            if (item.status === 'cancelled' || !item.created) continue
            if (item.extendedProperties?.private?.[PLAN_EVENT_KEYS.event] !== item.id) continue
            events.push({ id: item.id, created: item.created })
        }
        pageToken = data.nextPageToken
    } while (pageToken)
    return { ok: true, events }
}
```

- [ ] **Step 5: Implement S2 and S3 in `calendar-orphans.ts`**

Change the import to:

```ts
import { deleteCalendarEvent, listPlanEvents, planOwnerTag } from '@/utils/google/calendar'
```

After `ORPHAN_GRACE_MINUTES`, add:

```ts
/**
 * How far back the sweep looks, in days before today (running plan Wave 8 S3). Only sweepRetiredRows deletes a
 * row, and only one holding no event, so an event no row holds has lost its row whatever its date. Looking back
 * catches an orphan for today's session that no run swept after its grace period that day.
 */
export const ORPHAN_LOOKBACK_DAYS = 7
```

In `sweepOrphanEvents`'s comment, replace "Events inserted before Wave 7 carry no tag and are never touched, nor is
anything the planner did not insert." with "Only this account's events are listed, never a copy of one, and never
an event inserted before Wave 8, whose tags are older (S2, S13)." Change its list call to:

```ts
    const listed = await listPlanEvents(accessToken, planOwnerTag(userId), opts.timeMinISO)
```

- [ ] **Step 6: Run the unit files to verify they pass**

Run: `npx vitest run src/utils/google/calendar.test.ts src/utils/planner/calendar-orphans.test.ts`
Expected: PASS. `npx tsc --noEmit` now reports `calendar-sync.ts`'s `insertCalendarEvent` call; Step 8 fixes it.

`calendar.ts` now imports `node:crypto`. Only server code reaches it: `google-actions.ts` (`'use server'`),
the morning job, and `agent/inputs.ts` through `naive-time.ts`. Keep it that way. A client component
importing it would break the build, which Task 5's gate runs.

- [ ] **Step 7: Write the failing integration tests in `calendar-sync.test.ts`**

Change the import `import { PLAN_EVENT_TAG } from '@/utils/google/calendar'` to:

```ts
import { PLAN_EVENT_KEYS, planOwnerTag } from '@/utils/google/calendar'
```

In `fakeGoogle`:
- type `calls` as `{ method: string; id: string | null; body?: Record<string, unknown>; query: Record<string, string> }[]`, and push
  `query: Object.fromEntries(url.searchParams)` with each call;
- add `let listFailure: number | null = null` beside the other `let`s;
- replace the `GET` branch with:

```ts
        if (method === 'GET') {
            const tag = url.searchParams.get('privateExtendedProperty')
            if (tag === null) return json({ items: [...events.values()] })
            if (listFailure !== null) {
                const status = listFailure
                listFailure = null
                return json({ error: { message: 'Backend Error' } }, status)
            }
            const [key, value] = tag.split('=')
            return json({ items: [...events.values()].filter(e => e.extendedProperties?.private?.[key] === value) })
        }
```

- replace the `POST` branch with (Google takes the client's id, and answers 409 to one it already holds):

```ts
        if (method === 'POST') {
            if (postsAllowed-- <= 0) return json({ error: { message: 'Backend Error' } }, 500)
            const id = typeof body?.id === 'string' ? body.id : `evt-${nextId++}`
            if (events.has(id)) return json({ error: { message: 'The requested identifier already exists.' } }, 409)
            const created = { ...(body as Omit<FakeEvent, 'id'>), id, created: new Date().toISOString() }
            events.set(id, created)
            if (afterInsert) await afterInsert()
            return json(created)
        }
```

- add to the returned object:

```ts
        /** The next list of tagged events answers `status`. */
        failNextList(status: number) { listFailure = status },
```

In `'inserts manual and agent rows, ...'`, change `expect(agentRow!.google_event_id).toMatch(/^evt-/)` to
`expect(agentRow!.google_event_id).toMatch(/^[0-9a-f]{32}$/)`.

In `'never sweeps an event a row holds, nor one it did not insert, however old (T4)'`, change the
`extendedProperties` expectation to:

```ts
        expect(google.events.get(held)!.extendedProperties).toEqual({
            private: { [PLAN_EVENT_KEYS.owner]: planOwnerTag(userId), [PLAN_EVENT_KEYS.event]: held },
        })
```

At the end of the `describe`, add:

```ts
    it("never sweeps a copy of a planner event, nor another account's event on the same calendar (S2)", async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const held = (await row(id))!.google_event_id as string
        const at = { start: { dateTime: '2026-10-08T06:00:00.000Z' }, end: { dateTime: '2026-10-08T07:00:00.000Z' }, created: '2026-01-01T00:00:00.000Z' }
        // Google Calendar's "Duplicate", had it copied the private properties: the copy's tag names the original.
        google.events.set('copy0000001', { id: 'copy0000001', ...at, extendedProperties: { private: { ...google.events.get(held)!.extendedProperties!.private } } })
        // An event another app account inserted into the same calendar: none of this account's rows holds it.
        google.events.set('other000001', {
            id: 'other000001', ...at,
            extendedProperties: { private: { [PLAN_EVENT_KEYS.owner]: planOwnerTag('another-account'), [PLAN_EVENT_KEYS.event]: 'other000001' } },
        })

        expect(await syncAt(new Date(Date.now() + 24 * 60 * 60_000))).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect([...google.events.keys()].sort()).toEqual([held, 'copy0000001', 'other000001'].sort())
    })

    it('looks back a week: an orphan of a session already past goes too (S3)', async () => {
        google.events.set('past0000001', {
            id: 'past0000001', start: { dateTime: '2026-10-05T04:00:00.000Z' }, end: { dateTime: '2026-10-05T05:00:00.000Z' },
            created: '2026-10-04T06:00:00.000Z',
            extendedProperties: { private: { [PLAN_EVENT_KEYS.owner]: planOwnerTag(userId), [PLAN_EVENT_KEYS.event]: 'past0000001' } },
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 1, skipped: 0 })
        expect(google.events.size).toBe(0)
        // 2026-09-29 00:00 in Helsinki (UTC+3, summer time), seven days before TODAY.
        expect(google.calls.find(c => c.method === 'GET' && c.query.privateExtendedProperty)!.query.timeMin).toBe('2026-09-28T21:00:00.000Z')
    })

    it('carries on past a sweep that cannot list, and reports it after passes B and C (S4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.failNextList(503)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar list: 503', inserted: 1, updated: 0, deleted: 0, skipped: 0 })
        expect((await row(id))!.google_event_id).not.toBeNull()
    })

    it('puts the sweep failure first when a later pass fails too (S4)', async () => {
        await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.failNextList(503)
        google.failPostsAfter(0)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar list: 503; calendar insert', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
    })

    it('counts as skipped an update whose stamp finds the row taken over (T2, S12)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        await user.from('planned_sessions').update({ planned_time: '08:00' }).eq('id', id)
        google.onPatch(async () => {
            // Another run re-inserted the session's event meanwhile and stamped it.
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })
        expect(await row(id)).toMatchObject({ google_event_id: 'evt-other' })
    })
```

- [ ] **Step 8: Implement S3 and S4 in `calendar-sync.ts`**

Change the two imports to:

```ts
import { deleteCalendarEvent, insertCalendarEvent, planOwnerTag, updateCalendarEvent, type CalendarEventInput } from '@/utils/google/calendar'
```

```ts
import { ORPHAN_LOOKBACK_DAYS, sweepOrphanEvents } from './calendar-orphans'
```

In the file's comment block, change pass A's last sentence to:

```
 *      Then every event the planner inserted for this account that no row
 *      holds is deleted, once it is old enough that no run can still be
 *      stamping it, looking back a week (Wave 7 T4; Wave 8 S2, S3). A sweep
 *      that fails is reported at the end, and B and C still run (S4);
```

Replace

```ts
    const counts: CalendarSyncCounts = { inserted: 0, updated: 0, deleted: 0, skipped: 0 }
    const fail = (message: string): CalendarSyncResult => ({ status: 'error', message, ...counts })
    if (access.status === 'error') return fail(access.message)
    const token = access.accessToken
```

with

```ts
    const counts: CalendarSyncCounts = { inserted: 0, updated: 0, deleted: 0, skipped: 0 }
    // S4: a failed orphan sweep never stops B and C. It is reported at the end, before any later failure.
    let sweepError: string | null = null
    const fail = (message: string): CalendarSyncResult => ({ status: 'error', message: sweepError ? `${sweepError}; ${message}` : message, ...counts })
    if (access.status === 'error') return fail(access.message)
    const token = access.accessToken
    const owner = planOwnerTag(userId)
```

Replace

```ts
        // T4: an event the planner inserted that no row holds any more goes too, once no run can still be stamping it.
        const orphans = await sweepOrphanEvents(supabase, userId, token, {
            timeMinISO: fromZonedTime(`${opts.today}T00:00:00`, opts.timeZone).toISOString(),
            now: (opts.now ?? (() => new Date()))(),
        })
        counts.deleted += orphans.deleted
        if (orphans.error) return fail(orphans.error)
```

with

```ts
        // T4, S3: an event the planner inserted that no row holds any more goes too, once no run can still be stamping
        // it, looking back a week. S4: a failure is remembered, and B and C still run.
        const sweepFrom = format(addDays(parseISO(opts.today), -ORPHAN_LOOKBACK_DAYS), 'yyyy-MM-dd')
        const orphans = await sweepOrphanEvents(supabase, userId, token, {
            timeMinISO: fromZonedTime(`${sweepFrom}T00:00:00`, opts.timeZone).toISOString(),
            now: (opts.now ?? (() => new Date()))(),
        })
        counts.deleted += orphans.deleted
        sweepError = orphans.error ?? null
```

In pass C, change `const created = await insertCalendarEvent(token, event)` to
`const created = await insertCalendarEvent(token, event, owner)`.

Replace the final `return { status: 'synced', ...counts }` with:

```ts
        // S4: a sweep that failed is reported now that B and C have run, so the morning's retry slots try again.
        return sweepError ? { status: 'error', message: sweepError, ...counts } : { status: 'synced', ...counts }
```

- [ ] **Step 9: Run the calendar suites against the stack**

Check `docker ps` lists `supabase_db_Sport-tracker` and `df -h /c` shows at least 2 GB free.
Run: `npx vitest run src/utils/planner/calendar-sync.test.ts src/utils/planner/calendar-orphans.test.ts src/utils/google/calendar.test.ts`
Expected: PASS, with no test skipped in `calendar-sync.test.ts`.

- [ ] **Step 10: Typecheck, lint, commit**

Run `npx tsc --noEmit`, then `npx eslint src/utils/google src/utils/planner`. Expected: clean.

```bash
for f in src/utils/google/calendar.ts src/utils/google/calendar.test.ts src/utils/planner/calendar-orphans.ts src/utils/planner/calendar-orphans.test.ts src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/google/calendar.ts src/utils/google/calendar.test.ts src/utils/planner/calendar-orphans.ts src/utils/planner/calendar-orphans.test.ts src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts
git commit -m "fix(calendar): events carry their account and their own id, the sweep looks back a week and never blocks B and C (running plan Wave 8 S2-S4)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Tokens — invalidate only what was read (S5)

**Files:**
- Modify: `src/utils/garmin/token-store.ts`
- Modify: `src/utils/garmin/token-store.test.ts`
- Modify: `src/utils/garmin/sync.ts`
- Modify: `src/utils/garmin/sync.test.ts`

**Interfaces:**
- Produces:
  - `type StoredTokens = { tokens: string; version: string }`, exported from `token-store.ts`;
  - `SupabaseTokenStore.loadVersioned(): Promise<StoredTokens | null>`;
  - `SupabaseTokenStore.invalidateIf(version: string): Promise<boolean>`.
- `load()`, `save()`, `connect()`, `recordSync()` and `delete()` keep their signatures.

- [ ] **Step 1: Write the failing store test**

In `src/utils/garmin/token-store.test.ts`, before `it('save() rejects a payload missing a DI field', ...)`, add:

```ts
    it('invalidateIf() invalidates only while the row still holds the tokens it names (S5)', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)
        const first = (await store.loadVersioned())!
        expect(JSON.parse(first.tokens)).toEqual(tokens)
        await new Promise(resolve => setTimeout(resolve, 5))
        await store.save({ ...tokens, di_token: 'access-2' })

        expect(await store.invalidateIf(first.version)).toBe(false)
        expect(JSON.parse((await store.load())!)).toEqual({ ...tokens, di_token: 'access-2' })

        const second = (await store.loadVersioned())!
        expect(await store.invalidateIf(second.version)).toBe(true)
        const { data } = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(data).toEqual({ status: 'invalid', tokens_encrypted: null })
        expect(await store.loadVersioned()).toBeNull()
    })
```

- [ ] **Step 2: Write the failing sync tests**

At the end of `describe.skipIf(!stackIsUp)('syncGarmin', ...)` in `src/utils/garmin/sync.test.ts`, add:

```ts
    /**
     * Garmin where only `live` is a valid access token and every refresh is refused. `onRefresh` runs at the first
     * refresh: another process refreshing first, so the refresh token this sync holds is spent.
     */
    function stubRotatedElsewhere(live: string, onRefresh: () => Promise<void>) {
        let refreshed = false
        vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname === 'diauth.garmin.com') {
                if (!refreshed) {
                    refreshed = true
                    await onRefresh()
                }
                return json({ error: 'invalid_grant' }, 400)
            }
            if (url.hostname.endsWith('garmin.com')) {
                if (new Headers(init?.headers).get('Authorization') !== `Bearer ${live}`) return json({ message: 'expired' }, 401)
                return happy(url, init) ?? json({ error: 'unrouted' }, 500)
            }
            return realFetch(input, init)
        })
    }
    const theirs = { di_token: 'access-theirs', di_refresh_token: 'refresh-theirs', di_client_id: 'client' }

    it('keeps the connection, and syncs with them, when another process saved tokens while Garmin refused these (S5)', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)
        stubRotatedElsewhere('access-theirs', async () => {
            await new Promise(resolve => setTimeout(resolve, 5))
            await store.save(theirs)
        })

        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toMatchObject({ status: 'synced' })
        const cred = await admin.from('garmin_credentials').select('status').eq('user_id', userId).single()
        expect(cred.data!.status).toBe('connected')
        expect(JSON.parse((await store.load())!)).toEqual(theirs)
    })

    it('marks the credential invalid when the tokens another process saved are refused too (S5)', async () => {
        const store = new SupabaseTokenStore(user, userId)
        await store.connect(tokens)
        stubRotatedElsewhere('access-nobody-has', async () => {
            await new Promise(resolve => setTimeout(resolve, 5))
            await store.save(theirs)
        })

        expect(await syncGarmin(user, userId, { today: '2026-09-29' })).toEqual({ status: 'disconnected', reason: 'rejected' })
        const cred = await admin.from('garmin_credentials').select('status, tokens_encrypted').eq('user_id', userId).single()
        expect(cred.data).toEqual({ status: 'invalid', tokens_encrypted: null })
    })
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npx vitest run src/utils/garmin/token-store.test.ts src/utils/garmin/sync.test.ts`
Expected:
- FAIL: `loadVersioned` is not a function;
- the first S5 sync test answers `{ status: 'disconnected', reason: 'rejected' }`.

- [ ] **Step 4: Implement the store**

In `src/utils/garmin/token-store.ts`, after the imports, add:

```ts
/** The stored tokens and their version: the row's updated_at, which every write of the row moves (running plan Wave 8 S5). */
export type StoredTokens = { tokens: string; version: string }
```

Replace `load()` with:

```ts
    async load(): Promise<string | null> {
        return (await this.loadVersioned())?.tokens ?? null
    }

    /**
     * load(), with the version of what it read (S5). save, connect, delete and recordSync all move updated_at, so a
     * caller comparing on it can tell whether anything has written the row since.
     */
    async loadVersioned(): Promise<StoredTokens | null> {
        const { data, error } = await this.supabase
            .from('garmin_credentials')
            .select('tokens_encrypted, status, updated_at')
            .eq('user_id', this.userId)
            .maybeSingle()

        if (error) throw new Error(`garmin_credentials read failed: ${error.code}`)
        if (!data || data.status !== 'connected' || !data.tokens_encrypted) return null

        let json: string
        try {
            json = decryptToken(data.tokens_encrypted)
        } catch {
            // Wrong or rotated TOKEN_ENCRYPTION_KEY. This is not "never
            // connected" — the row and its tokens are still there, just
            // unreadable with the key this process has — so it must not
            // return null and look like a normal disconnect. Throw and let
            // the caller (syncGarmin -> the route) surface it as an error
            // instead of silently doing nothing every morning.
            throw new Error('garmin_credentials decrypt failed')
        }

        try {
            const parsed = diTokensSchema.safeParse(JSON.parse(json))
            return parsed.success ? { tokens: JSON.stringify(parsed.data), version: data.updated_at as string } : null
        } catch {
            return null
        }
    }
```

After `delete()`, add:

```ts
    /**
     * S5: invalidate as delete() does, but only while the row is still at `version`. Resolves to false when anything
     * has written the row since: another process may have refreshed and saved, and Garmin may have refused this
     * caller's refresh token only because that refresh spent it, so the stored tokens are not proven dead.
     */
    async invalidateIf(version: string): Promise<boolean> {
        const { data, error } = await this.supabase
            .from('garmin_credentials')
            .update({ tokens_encrypted: null, status: 'invalid', updated_at: new Date().toISOString() })
            .eq('user_id', this.userId)
            .eq('updated_at', version)
            .select('user_id')
        if (error) throw new Error(`garmin_credentials invalidate failed: ${error.code}`)
        return (data ?? []).length > 0
    }
```

- [ ] **Step 5: Implement the sign-in in `sync.ts`**

Change the import of the store to:

```ts
import { SupabaseTokenStore, type StoredTokens } from './token-store'
```

After `isRejection`, add:

```ts
type SignIn = { client: GarminClient; display: string } | { result: SyncResult }

/**
 * The profile call that validates the tokens (fetchDisplayName), from the stored tokens. A rejection marks the
 * connection invalid only while the row is still as this sync read it (running plan Wave 8 S5). If anything wrote it
 * since, another process may have refreshed first and spent the refresh token Garmin just refused, so the sync
 * starts again from the stored tokens, once.
 */
async function signIn(store: SupabaseTokenStore, first: StoredTokens): Promise<SignIn> {
    let loaded = first
    for (let attempt = 1; ; attempt++) {
        const client = clientFromStored(loaded.tokens)
        try {
            return { client, display: await fetchDisplayName(client) }
        } catch (err) {
            if (!isRejection(err)) {
                // A refresh can still have succeeded before this failure and rotated the refresh token; that must
                // reach the database even though the sync itself is about to report an error.
                await saveIfRefreshed(store, client).catch(() => false)
                const message = err instanceof Error ? err.message : ''
                const label = message.startsWith('DI refresh failed') ? 'refresh' : 'socialProfile'
                return { result: { status: 'error', message: `${label}: ${errorStatus(err)}` } }
            }
        }
        try {
            if (await store.invalidateIf(loaded.version)) return { result: { status: 'disconnected', reason: 'rejected' } }
            if (attempt === 2) return { result: { status: 'error', message: 'tokens: changed during the sync' } }
            const reloaded = await store.loadVersioned()
            if (!reloaded) return { result: { status: 'disconnected', reason: 'no_tokens' } }
            loaded = reloaded
        } catch (err) {
            return { result: { status: 'error', message: err instanceof Error ? err.message : 'garmin_credentials invalidate failed' } }
        }
    }
}
```

In `syncGarmin`, replace everything from `let tokens: string | null` down to and including the closing brace
of the `try { display = await fetchDisplayName(client) } catch (err) { ... }` block with:

```ts
    let loaded: StoredTokens | null
    try {
        loaded = await store.loadVersioned()
    } catch (err) {
        return { status: 'error', message: err instanceof Error ? err.message : 'token load failed' }
    }
    if (!loaded) return { status: 'disconnected', reason: 'no_tokens' }

    // S5: a rejection invalidates only the tokens this sync read; tokens another process saved meanwhile get one try.
    const signedIn = await signIn(store, loaded)
    if ('result' in signedIn) return signedIn.result
    const { client, display } = signedIn

    /**
     * Best effort, on every path out of the fetch phase: a rotated refresh token must reach the database even
     * when the run fails. Tokens no refresh changed are left alone (Wave 7 T5).
     */
    async function persistTokens(): Promise<string | null> {
        try {
            await saveIfRefreshed(store, client)
            return null
        } catch (err) {
            return err instanceof Error ? err.message : 'token persist failed'
        }
    }
```

The rest of `syncGarmin`, from `const today = parseISO(opts.today)` on, is unchanged.

- [ ] **Step 6: Run the suites to verify they pass**

Check `docker ps` and `df -h /c` first.
Run: `npx vitest run src/utils/garmin/token-store.test.ts src/utils/garmin/sync.test.ts src/utils/garmin/token-persist.test.ts`
Expected: PASS, with no test skipped. The earlier rejection tests still pass. A 503 refresh and a 403 or 500
on the profile call are still transient errors, and a refused refresh with nothing written since still
invalidates.

- [ ] **Step 7: Typecheck, lint, commit**

Run `npx tsc --noEmit` and `npx eslint src/utils/garmin`. Expected: clean.

```bash
for f in src/utils/garmin/token-store.ts src/utils/garmin/token-store.test.ts src/utils/garmin/sync.ts src/utils/garmin/sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/token-store.ts src/utils/garmin/token-store.test.ts src/utils/garmin/sync.ts src/utils/garmin/sync.test.ts
git commit -m "fix(garmin): the morning sync invalidates only the tokens it read, and retries once with tokens another process saved (running plan Wave 8 S5)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The watch — Garmin's calendar, drift and orphan entries (S6, S7, S8, S9, S12)

**Files:**
- Modify: `src/utils/garmin/watch-plan.ts`
- Modify: `src/utils/garmin/watch-stamps.ts`
- Modify: `src/utils/garmin/watch-garmin.ts`
- Create: `src/utils/garmin/watch-calendar.ts`
- Create: `src/utils/garmin/watch-calendar.test.ts`
- Modify: `src/utils/garmin/workout-sync.ts`
- Modify: `src/utils/garmin/workout-sync.test.ts`
- Modify: `src/utils/planner/agent/run.ts`
- Modify: `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes: `WATCH_PRUNE_DAYS` (14), `WATCH_WINDOW_DAYS` (7) from `@/utils/running/plan/constants`;
  `WORKOUT_NAME_PREFIX` from `workout-payload.ts`.
- Produces (Task 4 relies on these):
  - in `watch-plan.ts`: `type HeldRow = WatchRow & { garmin_workout_id: number }`, and
    `holdsWorkout(row: WatchRow): row is HeldRow`;
  - in `watch-garmin.ts`: `type CalendarEntry = { id: number; workoutId: number; date: string; title: string }`,
    and `readCalendarMonth(garmin, year, month): Promise<CalendarEntry[]>`. Its `month` runs 1–12; it throws
    on a failure;
  - in `watch-garmin.ts`: `removeFromGarmin(garmin, row, unknownEntries?: readonly number[]): Promise<string | null>`;
  - in `watch-calendar.ts`: `type CalendarSnapshot = { entries: CalendarEntry[] } | { error: string }`,
    `readSnapshot`, `unknownEntries`, `driftedRows`, `sweepOrphanEntries`, `checkCalendar` and
    `type CheckResult = { snapshot: CalendarSnapshot | null; drifted: HeldRow[]; removed: number; error: string | null }`;
  - `WatchSyncOptions.check?: boolean`.

- [ ] **Step 1: S12 — type the rows that hold a workout (no behaviour change)**

In `src/utils/garmin/watch-plan.ts`, after `WATCH_ROW_COLUMNS`, add:

```ts
/** A row holding a workout: what the reconcile removes, recreates or forgets (running plan Wave 8 S12). */
export type HeldRow = WatchRow & { garmin_workout_id: number }

export function holdsWorkout(row: WatchRow): row is HeldRow {
    return row.garmin_workout_id !== null
}
```

Change `WatchWork` to:

```ts
export type WatchWork = { create: WatchRow[]; recreate: HeldRow[]; remove: HeldRow[] }
```

In `planWatchSync`, change `if (row.garmin_workout_id === null) {` to `if (!holdsWorkout(row)) {`.

In `src/utils/garmin/watch-stamps.ts`:
- change `import type { WatchRow } from './watch-plan'` to `import type { HeldRow, WatchRow } from './watch-plan'`;
- change `forget: async (row: WatchRow): Promise<string | null> => {` to
  `forget: async (row: HeldRow): Promise<string | null> => {`;
- change `const stale = await markStale(row.id, row.garmin_workout_id!)` to
  `const stale = await markStale(row.id, row.garmin_workout_id)`.

In `src/utils/garmin/workout-sync.ts`:
- add `holdsWorkout` to the `./watch-plan` import;
- in `send`, change `const forgotten = row.garmin_workout_id === null ? null : await forget(row)` to
  `const forgotten = holdsWorkout(row) ? await forget(row) : null`.

Run: `npx tsc --noEmit && npx vitest run src/utils/garmin/watch-plan.test.ts`
Expected: clean and PASS. Commit:

```bash
for f in src/utils/garmin/watch-plan.ts src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-plan.ts src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.ts
git commit -m "refactor(watch): rows that hold a workout are typed, and forget needs no assertion (running plan Wave 8 S12)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 2: Write the failing unit tests `watch-calendar.test.ts`**

Create `src/utils/garmin/watch-calendar.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import type { GarminClient } from 'garmin-auth/client'
import { driftedRows, readSnapshot, unknownEntries } from './watch-calendar'
import type { CalendarEntry } from './watch-garmin'
import type { HeldRow, WatchRow, WatchWork } from './watch-plan'

const item = (id: number, workoutId: number, date: string, title = 'ST · Easy') => ({ id, itemType: 'workout', workoutId, date, title })
const entry = (id: number, workoutId: number, date: string, title = 'ST · Easy'): CalendarEntry => ({ id, workoutId, date, title })

/** Garmin's calendar, by 0-based month index; a month not listed answers 500. */
function clientWith(months: Record<string, unknown[]>) {
    return {
        connectapi: vi.fn(async (path: string) => {
            const month = /\/month\/(\d+)$/.exec(path)![1]
            if (!months[month]) throw new Error(`connectapi ${path} → 500`)
            return { calendarItems: months[month] }
        }),
    } as unknown as GarminClient & { connectapi: ReturnType<typeof vi.fn> }
}

const ROW: HeldRow = {
    id: 'r', status: 'planned', planned_date: '2026-11-25', running_workout_id: 'w', title: null, notes: null, intensity: null,
    duration_minutes: null, updated_at: '2026-11-20T08:00:00.000Z', google_event_id: null,
    garmin_workout_id: 11, garmin_schedule_id: 1, garmin_synced_at: '2026-11-20T08:00:00.000Z',
}
const NONE: WatchWork = { create: [], recreate: [], remove: [] }
const ON = { today: '2026-11-23', sendToWatch: true }

describe('readSnapshot (S6)', () => {
    it("reads both months a run's days span, and keeps each entry once, inside the days", async () => {
        // 3 December: from 19 November (14 days back) to 9 December (the window's last day).
        const garmin = clientWith({
            '10': [item(1, 11, '2026-11-18'), item(2, 12, '2026-11-19'), item(3, 13, '2026-12-01')],
            '11': [item(3, 13, '2026-12-01'), item(4, 14, '2026-12-09'), item(5, 15, '2026-12-10'), { id: 6, itemType: 'activity', date: '2026-12-02' }],
        })
        expect(await readSnapshot(garmin, '2026-12-03')).toEqual({ entries: [
            entry(2, 12, '2026-11-19'), entry(3, 13, '2026-12-01'), entry(4, 14, '2026-12-09'),
        ] })
        expect(garmin.connectapi.mock.calls.map(call => call[0])).toEqual([
            '/calendar-service/year/2026/month/10', '/calendar-service/year/2026/month/11',
        ])
    })

    it('reads one month when the days fit in it', async () => {
        const garmin = clientWith({ '10': [item(1, 11, '2026-11-24')] })
        expect(await readSnapshot(garmin, '2026-11-23')).toEqual({ entries: [entry(1, 11, '2026-11-24')] })
        expect(garmin.connectapi).toHaveBeenCalledTimes(1)
    })

    it('answers the step and the status when a month cannot be read', async () => {
        expect(await readSnapshot(clientWith({ '10': [] }), '2026-12-03')).toEqual({ error: 'watch calendar: 500' })
    })
})

describe('unknownEntries (S7)', () => {
    const snapshot = { entries: [entry(1, 11, '2026-11-25'), entry(7, 11, '2026-11-24'), entry(2, 12, '2026-11-25')] }

    it("gives a row without an entry id every entry of its workout", () => {
        expect(unknownEntries(snapshot, { ...ROW, garmin_schedule_id: null })).toEqual([1, 7])
    })

    it('gives nothing to a row that knows its entry, or without a snapshot', () => {
        expect(unknownEntries(snapshot, ROW)).toEqual([])
        expect(unknownEntries(null, { ...ROW, garmin_schedule_id: null })).toEqual([])
        expect(unknownEntries({ error: 'watch calendar: 500' }, { ...ROW, garmin_schedule_id: null })).toEqual([])
    })
})

describe('driftedRows (S8)', () => {
    it('queues a synced session after today whose entry has gone, and none whose entry is there', () => {
        const gone: WatchRow = { ...ROW, id: 'gone' }
        const there: WatchRow = { ...ROW, id: 'there', garmin_workout_id: 12, garmin_schedule_id: 2 }
        expect(driftedRows([gone, there], NONE, { entries: [entry(2, 12, '2026-11-25')] }, ON).map(row => row.id)).toEqual(['gone'])
    })

    it("counts an entry as there only for the row's own workout", () => {
        expect(driftedRows([ROW], NONE, { entries: [entry(1, 99, '2026-11-25')] }, ON).map(row => row.id)).toEqual(['r'])
    })

    it('leaves alone today, the past, beyond the window, a queued row, a row without an entry id, a cancelled row, a row that is no run, and a switch that is off', () => {
        const rows: WatchRow[] = [
            { ...ROW, id: 'today', planned_date: '2026-11-23' },
            { ...ROW, id: 'past', planned_date: '2026-11-20' },
            { ...ROW, id: 'beyond', planned_date: '2026-11-30' },
            { ...ROW, id: 'queued' },
            { ...ROW, id: 'no-entry', garmin_schedule_id: null },
            { ...ROW, id: 'cancelled', status: 'cancelled' },
            { ...ROW, id: 'no-run', running_workout_id: null },
            { ...ROW, id: 'not-held', garmin_workout_id: null },
        ]
        const work: WatchWork = { create: [], recreate: [{ ...ROW, id: 'queued' }], remove: [] }
        expect(driftedRows(rows, work, { entries: [] }, ON)).toEqual([])
        expect(driftedRows([ROW], NONE, { entries: [] }, { ...ON, sendToWatch: false })).toEqual([])
    })
})
```

Run: `npx vitest run src/utils/garmin/watch-calendar.test.ts`
Expected: FAIL. The module `./watch-calendar` does not exist.

- [ ] **Step 3: `readCalendarMonth` and the unknown entries in `watch-garmin.ts`**

In `src/utils/garmin/watch-garmin.ts`, replace `removeFromGarmin` with:

```ts
/**
 * W2: the schedule entry first, then the workout. A 404 on either is already gone. Null, or the step and status that failed.
 * S7 (running plan Wave 8): a row holding no entry id may still have an entry on Garmin, made by a schedule call whose
 * answer and lookup were both lost, or by a process that died before its second stamp. `unknownEntries`, the entries
 * Garmin's calendar holds for the workout, then go first, so none is left behind on a deleted workout.
 */
export async function removeFromGarmin(
    garmin: GarminClient,
    row: Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id'>,
    unknownEntries: readonly number[] = [],
): Promise<string | null> {
    const entries = row.garmin_schedule_id !== null ? [row.garmin_schedule_id] : unknownEntries
    for (const entry of entries) {
        try {
            await garmin.delete(`/workout-service/schedule/${entry}`)
        } catch (err) {
            if (!isGone(err)) return `watch unschedule: ${errorStatus(err)}`
        }
    }
    try {
        await garmin.delete(`/workout-service/workout/${row.garmin_workout_id}`)
    } catch (err) {
        if (!isGone(err)) return `watch delete: ${errorStatus(err)}`
    }
    return null
}
```

Replace everything from `/** Garmin's calendar numbers a month from this` to the end of the file with:

```ts
/** Garmin's calendar numbers a month from this (Task 0's spike note, running plan Wave 7). */
const CALENDAR_MONTH_BASE = 0

/** One workout entry on Garmin's calendar (Wave 7 spike §3): the entry's id, its workout, its day, the workout's name. */
export type CalendarEntry = { id: number; workoutId: number; date: string; title: string }

/**
 * The workout entries Garmin's calendar answers for `month` (1-12) of `year` (Wave 8 S6). The answer covers the month's
 * whole grid, so it can hold days of the months either side: callers filter on the date. Throws what the client throws,
 * and when the answer is not a calendar.
 */
export async function readCalendarMonth(garmin: GarminClient, year: number, month: number): Promise<CalendarEntry[]> {
    const body = await garmin.connectapi(`/calendar-service/year/${year}/month/${month - 1 + CALENDAR_MONTH_BASE}`)
    const items = (body as { calendarItems?: unknown } | null)?.calendarItems
    if (!Array.isArray(items)) throw new Error('watch calendar: not a calendar')
    return items
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .filter(item => item.itemType === 'workout' && typeof item.id === 'number' && typeof item.workoutId === 'number' && typeof item.date === 'string')
        .map(item => ({
            id: item.id as number,
            workoutId: item.workoutId as number,
            date: item.date as string,
            title: typeof item.title === 'string' ? item.title : '',
        }))
}

/**
 * T7 (V5): the one schedule entry Garmin's calendar holds for `workoutId` on `date` (YYYY-MM-DD). A
 * schedule call that fails, or answers without an id, may still have made its entry, and the workout is
 * fresh, so any entry for it is the caller's. Null when the calendar holds none, more than one, or cannot
 * be read: the caller then reports the schedule call's own failure.
 */
export async function findScheduleEntry(garmin: GarminClient, workoutId: number, date: string): Promise<number | null> {
    const [year, month] = date.split('-').map(Number)
    let entries: CalendarEntry[]
    try {
        entries = await readCalendarMonth(garmin, year, month)
    } catch {
        return null
    }
    const ids = entries.filter(entry => entry.workoutId === workoutId && entry.date === date).map(entry => entry.id)
    return ids.length === 1 ? ids[0] : null
}
```

Run: `npx vitest run src/utils/garmin/watch-garmin.test.ts`
Expected: PASS. `findScheduleEntry`'s four tests are unchanged.

- [ ] **Step 4: Create `watch-calendar.ts`**

Create `src/utils/garmin/watch-calendar.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { WATCH_PRUNE_DAYS } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'
import { errorStatus } from './client'
import { readCalendarMonth, removeFromGarmin, type CalendarEntry } from './watch-garmin'
import { holdsWorkout, watchWindowEnd, type HeldRow, type WatchRow, type WatchWork } from './watch-plan'
import { WORKOUT_NAME_PREFIX } from './workout-payload'

/**
 * The watch reconcile against Garmin's own calendar (running plan spec §10.2; Wave 8 S6-S9). One snapshot per run,
 * of every day a row can hold a workout for: from the prune boundary (14 days back; an older workout has been pruned)
 * to the window's last day. Nothing here logs a payload or a token: a step and a status at most.
 */

export type CalendarSnapshot = { entries: CalendarEntry[] } | { error: string }

/**
 * S6: the snapshot. 21 days are shorter than any month, so they touch at most two months, those of the first and the
 * last day. A month's answer covers its whole grid, so each entry is kept by its own date, and once by its id.
 */
export async function readSnapshot(garmin: GarminClient, today: string): Promise<CalendarSnapshot> {
    const from = addDays(today, -WATCH_PRUNE_DAYS)
    const to = watchWindowEnd(today)
    const byId = new Map<number, CalendarEntry>()
    for (const yearMonth of new Set([from.slice(0, 7), to.slice(0, 7)])) {
        const [year, month] = yearMonth.split('-').map(Number)
        let entries: CalendarEntry[]
        try {
            entries = await readCalendarMonth(garmin, year, month)
        } catch (err) {
            return { error: `watch calendar: ${errorStatus(err)}` }
        }
        for (const entry of entries) if (entry.date >= from && entry.date <= to) byId.set(entry.id, entry)
    }
    return { entries: [...byId.values()] }
}

/** S7: the entries the snapshot holds for the row's workout, when the row holds no entry id of its own. */
export function unknownEntries(snapshot: CalendarSnapshot | null, row: HeldRow): number[] {
    if (row.garmin_schedule_id !== null || snapshot === null || 'error' in snapshot) return []
    return snapshot.entries.filter(entry => entry.workoutId === row.garmin_workout_id).map(entry => entry.id)
}

/**
 * S8 (the owner's decision, 2026-11-24): the rows the reconcile would leave alone whose entry has left Garmin: planned
 * runs after today inside the window, synced, holding an entry the snapshot does not hold for their workout. Deleted by
 * hand, or by a run that could not record it; either way the session is sent again. The rows were read before the
 * snapshot, so a missing entry was gone when it was taken. Today is left out: a workout done today may leave the
 * calendar's workout items.
 */
export function driftedRows(
    rows: readonly WatchRow[],
    work: WatchWork,
    snapshot: { entries: readonly CalendarEntry[] },
    ctx: { today: string; sendToWatch: boolean },
): HeldRow[] {
    if (!ctx.sendToWatch) return []
    const queued = new Set([...work.create, ...work.recreate, ...work.remove].map(row => row.id))
    const windowEnd = watchWindowEnd(ctx.today)
    const listed = new Set(snapshot.entries.map(entry => `${entry.id}:${entry.workoutId}`))
    return rows.filter(holdsWorkout).filter(row =>
        !queued.has(row.id)
        && row.status === 'planned'
        && row.running_workout_id !== null
        && row.planned_date > ctx.today
        && row.planned_date <= windowEnd
        && row.garmin_schedule_id !== null
        && !listed.has(`${row.garmin_schedule_id}:${row.garmin_workout_id}`))
}

/**
 * S9: every planner entry ("ST · ") in the snapshot whose workout no row of the user holds goes: the entry, then its
 * workout, a 404 counting as gone. A workout is scheduled only once its first stamp has landed (W8), and a row never
 * returns to a workout it has left, so one no row holds after the snapshot was taken is left behind for good: no grace
 * period. That is why the rows are read here, after the snapshot. Stops at the first error.
 */
export async function sweepOrphanEntries(
    supabase: SupabaseClient,
    userId: string,
    garmin: GarminClient,
    entries: readonly CalendarEntry[],
): Promise<{ removed: number; error?: string }> {
    const ours = entries.filter(entry => entry.title.startsWith(WORKOUT_NAME_PREFIX))
    if (ours.length === 0) return { removed: 0 }
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('garmin_workout_id')
        .eq('user_id', userId)
        .in('garmin_workout_id', [...new Set(ours.map(entry => entry.workoutId))])
    if (error) return { removed: 0, error: `planned_sessions read: ${error.code}` }
    const held = new Set((data ?? []).map(row => row.garmin_workout_id as number))

    let removed = 0
    for (const entry of ours) {
        if (held.has(entry.workoutId)) continue
        const problem = await removeFromGarmin(garmin, { garmin_workout_id: entry.workoutId, garmin_schedule_id: entry.id })
        if (problem) return { removed, error: problem }
        removed += 1
    }
    return { removed }
}

export type CheckResult = { snapshot: CalendarSnapshot | null; drifted: HeldRow[]; removed: number; error: string | null }

/**
 * S6: the one read of Garmin's calendar, when the morning run asks for the check or a row about to leave Garmin holds a
 * workout without an entry id (S7). On the check, the sessions whose entry has gone are returned for a recreate (S8),
 * and the entries no row holds are removed (S9). A failure is returned, never thrown, so the passes still run.
 */
export async function checkCalendar(ctx: {
    supabase: SupabaseClient
    userId: string
    garmin: GarminClient
    today: string
    rows: readonly WatchRow[]
    work: WatchWork
    sendToWatch: boolean
    check: boolean
}): Promise<CheckResult> {
    const none: CheckResult = { snapshot: null, drifted: [], removed: 0, error: null }
    const unscheduled = [...ctx.work.remove, ...ctx.work.recreate].some(row => row.garmin_schedule_id === null)
    if (!ctx.check && !unscheduled) return none
    const snapshot = await readSnapshot(ctx.garmin, ctx.today)
    if (!ctx.check) return { ...none, snapshot }
    if ('error' in snapshot) return { ...none, snapshot, error: snapshot.error }
    const drifted = driftedRows(ctx.rows, ctx.work, snapshot, { today: ctx.today, sendToWatch: ctx.sendToWatch })
    const orphans = await sweepOrphanEntries(ctx.supabase, ctx.userId, ctx.garmin, snapshot.entries)
    return { snapshot, drifted, removed: orphans.removed, error: orphans.error ?? null }
}
```

Run: `npx vitest run src/utils/garmin/watch-calendar.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing integration tests in `workout-sync.test.ts`**

In `fakeGarmin`:
- add `const titles = new Map<number, string>()` beside `schedules`;
- in the schedule `POST` branch, after `schedules.set(...)`, add
  `titles.set(workoutScheduleId, workouts.get(workoutId)!.workoutName)`;
- in the calendar `GET` branch, change `title: 'ST · seeded'` to `title: titles.get(id) ?? ''`;
- replace `seed` with:

```ts
        /** A workout and its schedule entry already on Garmin, as an earlier run (or the athlete) left them. */
        seed(workoutId: number, scheduleId: number, date: string, title = 'ST · seeded') {
            workouts.set(workoutId, { workoutName: title })
            schedules.set(scheduleId, { workoutId, date })
            titles.set(scheduleId, title)
        },
```

Replace the test `"reports the schedule call's own failure when the calendar cannot be read either (T7)"` with:

```ts
    it("reports the schedule call's own failure when the calendar cannot be read either; the next run takes the entry off before its workout (T7, S7)", async () => {
        const id = await addRun('2026-11-24')
        garmin.scheduleAnswersBadly(500)
        garmin.fail('GET', '/calendar-service/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        const left = (await row(id))!
        expect(left.garmin_schedule_id).toBeNull()
        expect(garmin.schedules.size).toBe(1)
        const [unknown] = [...garmin.schedules.keys()]

        garmin.heal()
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        expect(garmin.schedules.has(unknown)).toBe(false)
        expect(garmin.schedules.size).toBe(1)
        const deletes = garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path)
        expect(deletes.indexOf(`/workout-service/schedule/${unknown}`)).toBeLessThan(deletes.indexOf(`/workout-service/workout/${left.garmin_workout_id}`))
    })

    it('takes off the entry a dead process scheduled and never stamped, before the workout, when the row is removed (W8, S7)', async () => {
        const id = await addRun('2026-11-24')
        // The process made its workout, stamped it, scheduled it, and died before the second stamp.
        garmin.seed(4001, 4101, '2026-11-24', 'ST · Easy 6 km')
        await admin.from('planned_sessions').update({ garmin_workout_id: 4001 }).eq('id', id)
        await setSending(false)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path)).toEqual([
            '/workout-service/schedule/4101', '/workout-service/workout/4001',
        ])
        expect(garmin.schedules.size).toBe(0)
    })
```

S7 changes what three existing race tests see. `raceSecondStamp` seeds entry 778 for workout 777 on Garmin
while the row holds 777 and no entry. The snapshot now shows 778, so the run takes it off before 777. Update
them as follows:
- `raceSecondStamp`'s comment: change "this run reads {W, null} and removes W only" to "this run reads {W,
  null} and removes W, after the entry the calendar shows for it (S7)".
- In `"never clears a row whose schedule entry another run stamped while it removed the workout; ..."`,
  change the comment `// The entry goes; the workout answers 404, which counts as gone (W2).` to
  `// Both answer 404 now (S7 took 778 off in the first run), which counts as gone (W2).` Its assertions
  stand.
- In `"never overwrites a schedule entry another run stamped while this run recreated the session; ... (U2, U3)"`,
  replace

  ```ts
        // This run deleted 777 and withdrew its own fresh workout. The other run's entry stays tracked, and the row is stale.
        expect(garmin.workouts.size).toBe(0)
        expect([...garmin.schedules.keys()]).toEqual([778])
  ```

  with

  ```ts
        // This run deleted 777 and withdrew its own fresh workout. S7: the calendar showed 778 for 777, which the row did
        // not know, so it went first. The other run's stamp names both, and the row is stale.
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
  ```

  and change the comment before its second `sync()` to
  `// Both answer 404 (gone, W2), and the session is sent again.`
- `"forgets the workout a recreate deleted when its first stamp fails, ... (T6)"` passes unchanged: its
  `garmin.schedules.delete(778)` now finds nothing to delete, which is harmless.

Before the final `describe('with nothing to do', ...)`, add:

```ts
    describe('the morning check (S6, S8, S9)', () => {
        const check = (over: Partial<WatchSyncOptions> = {}) => sync({ check: true, ...over })
        const calendarReads = () => garmin.calls.filter(c => c.method === 'GET' && c.path.startsWith('/calendar-service/')).length

        it('reads the calendar once and writes nothing when Garmin matches the rows', async () => {
            await addRun('2026-11-24')
            await sync()
            const writes = garmin.writes().length
            const reads = calendarReads()

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 0 })
            expect(garmin.writes()).toHaveLength(writes)
            expect(calendarReads()).toBe(reads + 1)
        })

        it("removes a planner entry, then its workout, when no row holds the workout, and leaves the athlete's own alone (S9)", async () => {
            const id = await addRun('2026-11-24')
            await sync()
            garmin.seed(5001, 6001, '2026-11-25')
            garmin.seed(5002, 6002, '2026-11-26', 'Tempo with the club')
            const deletes = garmin.calls.filter(c => c.method === 'DELETE').length

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 1, skipped: 0 })
            expect(garmin.calls.filter(c => c.method === 'DELETE').slice(deletes).map(c => c.path)).toEqual([
                '/workout-service/schedule/6001', '/workout-service/workout/5001',
            ])
            expect(garmin.schedules.has(6002)).toBe(true)
            expect((await row(id))!.garmin_schedule_id).not.toBeNull()
        })

        it("sends again a session whose workout was deleted on Garmin by hand, and leaves today's alone (S8)", async () => {
            const today = await addRun(TODAY)
            const later = await addRun('2026-11-25')
            await sync()
            const gone = (await row(later))!
            const todays = (await row(today))!
            for (const r of [gone, todays]) {
                garmin.schedules.delete(r.garmin_schedule_id)
                garmin.workouts.delete(r.garmin_workout_id)
            }

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 1, removed: 0, skipped: 0 })
            const fresh = (await row(later))!
            expect(fresh.garmin_workout_id).not.toBe(gone.garmin_workout_id)
            expect(garmin.schedules.get(fresh.garmin_schedule_id)).toEqual({ workoutId: fresh.garmin_workout_id, date: '2026-11-25' })
            expect((await row(today))!.garmin_workout_id).toBe(todays.garmin_workout_id)
        })

        it('runs the passes when the calendar cannot be read, and reports it at the end (S6)', async () => {
            const id = await addRun('2026-11-24')
            garmin.fail('GET', '/calendar-service/', 500)

            expect(await check()).toEqual({ status: 'error', message: 'watch calendar: 500', created: 1, recreated: 0, removed: 0, skipped: 0 })
            expect((await row(id))!.garmin_schedule_id).not.toBeNull()
        })

        it('checks even with nothing to do, from the stored tokens', async () => {
            await new SupabaseTokenStore(user, userId).connect(tokens)
            garmin.seed(5001, 6001, '2026-11-25')

            expect(await check({ client: null })).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 1, skipped: 0 })
            expect(garmin.workouts.has(5001)).toBe(false)
        })
    })
```

Run: `npx vitest run src/utils/garmin/workout-sync.test.ts`
Expected:
- FAIL: the two S7 tests keep the unknown entry;
- FAIL: `check` is not an option, so the check tests see no calendar read or no removal.

- [ ] **Step 6: Wire the check into `workout-sync.ts`**

Add the import:

```ts
import { checkCalendar, unknownEntries, type CalendarSnapshot } from './watch-calendar'
```

In the file's top comment, after the paragraph ending "the row writes in watch-stamps.ts.", add:

```
 * On the morning run (`check`), and whenever a row about to leave Garmin holds a workout without an entry id,
 * Garmin's calendar is read once (Wave 8 S6, watch-calendar.ts). Entries a row never learned go before its
 * workout (S7); on the check, a session whose entry has gone is sent again (S8) and planner entries no row
 * holds are removed (S9). A failed check never stops the passes: it is reported at the end.
```

In `WatchSyncOptions`, after `deadline`, add:

```ts
    /** S6: the morning run's check of Garmin's calendar: drift (S8) and orphan entries (S9). */
    check?: boolean
```

Replace

```ts
    const fail = (message: string): WatchSyncResult => ({ status: 'error', message, ...counts })
```

with

```ts
    // S6: a failed check is reported at the end, and before any later failure.
    let checkError: string | null = null
    const fail = (message: string): WatchSyncResult => ({ status: 'error', message: checkError ? `${checkError}; ${message}` : message, ...counts })
```

Replace `if (nothingToDo) return { status: 'synced', ...counts }` with:

```ts
    if (nothingToDo && !opts.check) return { status: 'synced', ...counts }
```

At the start of `passes`, before `for (const row of work.remove) {`, add:

```ts
        // S6-S9: Garmin's calendar, once. Drifted sessions join the recreates; the orphans are already gone.
        let snapshot: CalendarSnapshot | null = null
        if (!outOfTime()) {
            const checked = await checkCalendar({ supabase, userId, garmin, today: opts.today, rows: [...rows.values()], work, sendToWatch, check: opts.check === true })
            snapshot = checked.snapshot
            work.recreate.push(...checked.drifted)
            counts.removed += checked.removed
            checkError = checked.error
        }
```

In the removal loop, change `const problem = await removeFromGarmin(garmin, row)` to
`const problem = await removeFromGarmin(garmin, row, unknownEntries(snapshot, row))`. In the recreate loop,
change `const removed = await removeFromGarmin(garmin, row)` to
`const removed = await removeFromGarmin(garmin, row, unknownEntries(snapshot, row))`.

At the end of `passes`, replace `return { status: 'synced', ...counts }` with:

```ts
        return checkError ? { status: 'error', message: checkError, ...counts } : { status: 'synced', ...counts }
```

Check the file stays under 300 lines: `wc -l src/utils/garmin/workout-sync.ts`.

- [ ] **Step 7: The morning run asks for the check**

In `src/utils/planner/agent/run.ts`, add `check: true` to both `deps.syncWatch(...)` option objects:
- line ~246: `{ today: clock.today, client: null, deadline: watchDeadline, check: true }`;
- line ~361:
  `{ today: clock.today, client: sync.status === 'synced' ? sync.client : null, deadline: watchDeadline, check: true }`.

Find the comment `// 8. Calendar, watch, push, done.` and append to it: `The watch also checks Garmin's calendar (running plan
Wave 8 S6).`

In `src/utils/planner/agent/run.test.ts`, add `check: true` to the two `expect(d.syncWatch).toHaveBeenCalledWith(...)`
option objects (lines ~458 and ~490).

- [ ] **Step 8: Run the suites to verify they pass**

Check `docker ps` and `df -h /c` first.
Run: `npx vitest run src/utils/garmin src/utils/planner/agent/run.test.ts`
Expected: PASS, with no test skipped in `workout-sync.test.ts`. `'is idempotent: a second run calls Garmin not at
all'` and `'with nothing to do'` still pass, because a run without `check` reads no calendar.

- [ ] **Step 9: Typecheck, lint, commit**

Run `npx tsc --noEmit` and `npx eslint src/utils/garmin src/utils/planner/agent`. Expected: clean.

```bash
for f in src/utils/garmin/watch-garmin.ts src/utils/garmin/watch-calendar.ts src/utils/garmin/watch-calendar.test.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-garmin.ts src/utils/garmin/watch-calendar.ts src/utils/garmin/watch-calendar.test.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
git commit -m "fix(watch): the morning check reads Garmin's calendar, sends a lost session again, and removes entries no row holds (running plan Wave 8 S6-S9)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: What the spike decides — the library sweep and the pace bounds (S10, S11)

**Files:**
- Read first: `docs/superpowers/spikes/*-garmin-library-and-live-checks.md` (Task 0's note)
- Create, if V4 passed: `src/utils/garmin/watch-library.ts`, `src/utils/garmin/watch-library.test.ts`
- Modify, if V4 passed: `src/utils/garmin/watch-calendar.ts` (`checkCalendar`)
- Modify, if V2 says "slower first": `src/utils/garmin/workout-payload.ts`, `src/utils/garmin/workout-payload.test.ts`,
  `src/utils/garmin/__fixtures__/watch-payloads.golden.json`

**Interfaces:**
- Consumes: `checkCalendar`, `CheckResult`, `WORKOUT_NAME_PREFIX`, `errorStatus`.
- Produces: `sweepOrphanWorkouts(supabase, userId, garmin, now: Date): Promise<{ removed: number; error?: string }>`.

- [ ] **Step 1: Read the verdicts**

Read V1–V5 in Task 0's note.
- **If V1 or V3 failed, stop and ask the owner.**
- **If V4 failed,** skip Steps 2–5. Task 5 records the library orphan as the one accepted residual.
- **If V2 is "faster first" or "unknown",** skip Step 6.

- [ ] **Step 2: Write the failing test `watch-library.test.ts`** (V4 passed)

Use the names Task 0 recorded. The code below assumes:
- the path `/workout-service/workouts?start=0&limit=100`;
- items `{ workoutId: number, workoutName: string, createdDate: string }`;
- `createdDate` in UTC without a zone mark (for example `2026-11-24T08:00:00.0`).

If the note says otherwise, change the three marked lines in Step 3 and the fixture's field names here to
match. Create `src/utils/garmin/watch-library.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { LIBRARY_GRACE_MINUTES, LIBRARY_LOOKBACK_DAYS, sweepOrphanWorkouts } from './watch-library'

const NOW = new Date('2026-11-24T09:00:00.000Z')
/** Garmin's createdDate for an instant `ms` before NOW: UTC, no zone mark (Task 0, V4). */
const created = (ms: number) => new Date(NOW.getTime() - ms).toISOString().replace('Z', '').replace(/\.(\d)\d\d$/, '.$1')
const MIN = 60_000
const DAY = 86_400_000

function garminWith(library: unknown, failDelete = false) {
    return {
        connectapi: vi.fn(async () => library),
        delete: vi.fn(async (path: string) => {
            if (failDelete) throw new Error(`connectapi DELETE ${path} → 500`)
        }),
    } as unknown as GarminClient & { connectapi: ReturnType<typeof vi.fn>; delete: ReturnType<typeof vi.fn> }
}
function rowsHolding(held: number[], error: { code: string } | null = null) {
    const read = vi.fn(async () => ({ data: error ? null : held.map(id => ({ garmin_workout_id: id })), error }))
    return { client: { from: () => ({ select: () => ({ eq: () => ({ in: read }) }) }) } as unknown as SupabaseClient, read }
}

describe('sweepOrphanWorkouts (S10)', () => {
    it('deletes a planner workout no row holds, made between the grace period and the look-back ago', async () => {
        const garmin = garminWith([
            { workoutId: 1, workoutName: 'ST · orphan', createdDate: created(LIBRARY_GRACE_MINUTES * MIN) },
            { workoutId: 2, workoutName: 'ST · held', createdDate: created(DAY) },
            { workoutId: 3, workoutName: 'ST · young', createdDate: created(LIBRARY_GRACE_MINUTES * MIN - 1000) },
            { workoutId: 4, workoutName: 'ST · old', createdDate: created(LIBRARY_LOOKBACK_DAYS * DAY + MIN) },
            { workoutId: 5, workoutName: 'Club tempo', createdDate: created(DAY) },
        ])
        const { client, read } = rowsHolding([2])

        expect(await sweepOrphanWorkouts(client, 'user-1', garmin, NOW)).toEqual({ removed: 1 })
        expect(read).toHaveBeenCalledWith('garmin_workout_id', [1, 2])
        expect(garmin.delete.mock.calls).toEqual([['/workout-service/workout/1']])
    })

    it('reads no rows when no planner workout is in range', async () => {
        const { client, read } = rowsHolding([])
        expect(await sweepOrphanWorkouts(client, 'user-1', garminWith([{ workoutId: 5, workoutName: 'Club tempo', createdDate: created(DAY) }]), NOW)).toEqual({ removed: 0 })
        expect(read).not.toHaveBeenCalled()
    })

    it('reports a library it cannot read, a row read that fails, and a delete that fails', async () => {
        const failing = { connectapi: vi.fn(async () => { throw new Error('connectapi /workout-service/workouts → 503') }) } as unknown as GarminClient
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', failing, NOW)).toEqual({ removed: 0, error: 'watch library: 503' })
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', garminWith({ not: 'a list' }), NOW)).toEqual({ removed: 0, error: 'watch library: error' })
        const orphan = [{ workoutId: 1, workoutName: 'ST · orphan', createdDate: created(DAY) }]
        expect(await sweepOrphanWorkouts(rowsHolding([], { code: '57014' }).client, 'user-1', garminWith(orphan), NOW)).toEqual({ removed: 0, error: 'planned_sessions read: 57014' })
        expect(await sweepOrphanWorkouts(rowsHolding([]).client, 'user-1', garminWith(orphan, true), NOW)).toEqual({ removed: 0, error: 'watch delete: 500' })
    })
})
```

Run: `npx vitest run src/utils/garmin/watch-library.test.ts`
Expected: FAIL. The module does not exist.

- [ ] **Step 3: Create `watch-library.ts`** (V4 passed)

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { WORKOUT_NAME_PREFIX } from './workout-payload'

/**
 * S10 (running plan Wave 8): planner workouts in Garmin's library that no row holds and no calendar day shows. A
 * process that died between a workout's create and its first stamp leaves one. The endpoint, its names and its order
 * are Task 0's (V4). Nothing here logs a payload or a token.
 */

/** Garmin's workout library, newest first (Task 0, V4). */
const LIBRARY_PATH = '/workout-service/workouts?start=0&limit=100' // V4: the path
type LibraryItem = { workoutId: number; workoutName: string; createdDate: string } // V4: the names

/**
 * V4: createdDate is UTC without a zone mark; one with a mark is read as it says. Its fraction is padded to the three
 * digits Date.parse is specified for ("2026-11-24T08:00:00.0" -> ".000").
 */
const createdAt = (value: string) => {
    const iso = value.replace(/\.(\d+)(?=$|Z|[+-]\d{2}:?\d{2}$)/, (_, digits: string) => `.${digits.padEnd(3, '0').slice(0, 3)}`)
    return Date.parse(/(Z|[+-]\d{2}:?\d{2})$/.test(iso) ? iso : `${iso}Z`)
}

/** Younger than this, a workout may be a send whose first stamp is still on its way. */
export const LIBRARY_GRACE_MINUTES = 10
/**
 * Older than this, it is left alone. Any entry of a workout this young is dated within its first six days, inside the
 * check's snapshot, so S9 has removed it already; and every morning's check looks, so none ages past this unseen.
 */
export const LIBRARY_LOOKBACK_DAYS = 7

const isItem = (value: unknown): value is LibraryItem => {
    const item = value as Partial<LibraryItem> | null
    return typeof item === 'object' && item !== null && typeof item.workoutId === 'number'
        && typeof item.workoutName === 'string' && typeof item.createdDate === 'string'
}

/** S10: deletes every planner workout in range that no row of the user holds. Stops at the first error. */
export async function sweepOrphanWorkouts(
    supabase: SupabaseClient,
    userId: string,
    garmin: GarminClient,
    now: Date,
): Promise<{ removed: number; error?: string }> {
    let body: unknown
    try {
        body = await garmin.connectapi(LIBRARY_PATH)
    } catch (err) {
        return { removed: 0, error: `watch library: ${errorStatus(err)}` }
    }
    if (!Array.isArray(body)) return { removed: 0, error: 'watch library: error' }
    const newest = now.getTime() - LIBRARY_GRACE_MINUTES * 60_000
    const oldest = now.getTime() - LIBRARY_LOOKBACK_DAYS * 86_400_000
    const candidates = body.filter(isItem).filter(item => {
        const at = createdAt(item.createdDate)
        return item.workoutName.startsWith(WORKOUT_NAME_PREFIX) && at >= oldest && at <= newest
    })
    if (candidates.length === 0) return { removed: 0 }

    const { data, error } = await supabase
        .from('planned_sessions')
        .select('garmin_workout_id')
        .eq('user_id', userId)
        .in('garmin_workout_id', candidates.map(item => item.workoutId))
    if (error) return { removed: 0, error: `planned_sessions read: ${error.code}` }
    const held = new Set((data ?? []).map(row => row.garmin_workout_id as number))

    let removed = 0
    for (const item of candidates) {
        if (held.has(item.workoutId)) continue
        try {
            await garmin.delete(`/workout-service/workout/${item.workoutId}`)
        } catch (err) {
            if (errorStatus(err) !== '404') return { removed, error: `watch delete: ${errorStatus(err)}` }
        }
        removed += 1
    }
    return { removed }
}
```

Run: `npx vitest run src/utils/garmin/watch-library.test.ts`
Expected: PASS.

- [ ] **Step 4: Run it from the check** (V4 passed)

In `src/utils/garmin/watch-calendar.ts`, add the import `import { sweepOrphanWorkouts } from './watch-library'`,
add `now: Date` to `checkCalendar`'s `ctx` type, and replace its last two lines with:

```ts
    const orphans = await sweepOrphanEntries(ctx.supabase, ctx.userId, ctx.garmin, snapshot.entries)
    if (orphans.error) return { snapshot, drifted, removed: orphans.removed, error: orphans.error }
    // S10: after S9, so an orphan workout's entries have gone before it does.
    const library = await sweepOrphanWorkouts(ctx.supabase, ctx.userId, ctx.garmin, ctx.now)
    return { snapshot, drifted, removed: orphans.removed + library.removed, error: library.error ?? null }
```

In `checkCalendar`'s comment, add "and unscheduled planner workouts no row holds are removed (S10)" after "(S9)".
In `workout-sync.ts`, pass `now: now()` in the `checkCalendar({ ... })` call.

In `workout-sync.test.ts`'s `fakeGarmin`:
- add `const created = new Map<number, string>()`;
- in the workout `POST` branch, add `created.set(workoutId, new Date().toISOString().replace('Z', ''))`;
- add a branch before the calendar branch:

```ts
        if (method === 'GET' && path === '/workout-service/workouts') {
            return json([...workouts.entries()].reverse().map(([workoutId, w]) => ({ workoutId, workoutName: w.workoutName, createdDate: created.get(workoutId) ?? '2026-01-01T00:00:00.0' })))
        }
```

- add to the returned object:

```ts
        /** A planner workout in the library, made `minutesAgo` minutes ago, on no calendar day. */
        seedUnscheduled(workoutId: number, minutesAgo: number) {
            workouts.set(workoutId, { workoutName: 'ST · lost' })
            created.set(workoutId, new Date(Date.now() - minutesAgo * 60_000).toISOString().replace('Z', ''))
        },
```

In `describe('the morning check ...')`, add:

```ts
        it('deletes an unscheduled planner workout no row holds, once older than the grace period (S10)', async () => {
            garmin.seedUnscheduled(7001, 30)
            garmin.seedUnscheduled(7002, 1)

            expect(await check()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 1, skipped: 0 })
            expect(garmin.workouts.has(7001)).toBe(false)
            expect(garmin.workouts.has(7002)).toBe(true)
        })
```

The check test `'reads the calendar once and writes nothing when Garmin matches the rows'` must still pass. The
workout the run sent is held, and was made less than ten minutes ago.

- [ ] **Step 5: Run and commit** (V4 passed)

Check `docker ps` and `df -h /c`. Then run
`npx vitest run src/utils/garmin src/utils/planner/agent/run.test.ts`, `npx tsc --noEmit` and
`npx eslint src/utils/garmin`. Expected: PASS and clean.

```bash
for f in src/utils/garmin/watch-library.ts src/utils/garmin/watch-library.test.ts src/utils/garmin/watch-calendar.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-library.ts src/utils/garmin/watch-library.test.ts src/utils/garmin/watch-calendar.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(watch): the morning check deletes unscheduled planner workouts no row holds (running plan Wave 8 S10)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 6: Swap the pace bounds** (only if V2 is "slower first")

In `src/utils/garmin/workout-payload.ts`, replace

```ts
const paceTarget = ([fast, slow]: [number, number]): Target => ({ targetType: TARGET.pace, targetValueOne: speed(fast), targetValueTwo: speed(slow) })
```

with

```ts
/** S11 (Task 0, V2): Garmin wants the slower speed first. */
const paceTarget = ([fast, slow]: [number, number]): Target => ({ targetType: TARGET.pace, targetValueOne: speed(slow), targetValueTwo: speed(fast) })
```

Find every expectation in `workout-payload.test.ts` that names a pace bound pair, and swap its two values.
Run `grep -n "3\.\|targetValueOne" src/utils/garmin/workout-payload.test.ts` to list them.

Regenerate the golden file and read its diff. Only `pace.zone` steps' two values may change:

```bash
npx vitest run -u src/utils/garmin/workout-payload.test.ts
git diff --stat src/utils/garmin/__fixtures__/watch-payloads.golden.json
git diff src/utils/garmin/__fixtures__/watch-payloads.golden.json | grep '^[-+] ' | grep -v targetValue && echo "UNEXPECTED CHANGE"
```

Run `npx vitest run src/utils/garmin` and `npx tsc --noEmit`. Expected: PASS and clean. Commit:

```bash
for f in src/utils/garmin/workout-payload.ts src/utils/garmin/workout-payload.test.ts src/utils/garmin/__fixtures__/watch-payloads.golden.json; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/workout-payload.ts src/utils/garmin/workout-payload.test.ts src/utils/garmin/__fixtures__/watch-payloads.golden.json
git commit -m "fix(watch): pace targets send the slower speed first, as Garmin does (running plan Wave 8 S11)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Hand-over

**Files:**
- Modify: `src/app/plan/persist-plan.test.ts`
- Modify: `docs/superpowers/specs/2026-11-19-running-plan-design.md` (§10.2, §16, to what Task 0 and Task 4 found)
- Modify: `AGENTS.md` (the `garmin/` structure line)

- [ ] **Step 1: S12 — `persist-plan.test.ts` restores its spies**

Change the first import to:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
```

After the `beforeEach(...)` block, add:

```ts
// S12: a failing assertion must not leave console.error muted for the tests after it. In vitest 3 this restores the
// spyOn spies only; the module mocks above keep their vi.fn()s.
afterEach(() => {
    vi.restoreAllMocks()
})
```

Delete the two `logged.mockRestore()` lines. Run: `npx vitest run src/app/plan/persist-plan.test.ts`
Expected: PASS.

- [ ] **Step 2: The spec says what shipped**

In the spec's §10.2 list "Added by the Wave 8 plan" (this plan's commit wrote it):
- If S10 shipped, keep its item. If V4 failed, replace it with an accepted residual: "A process that dies
  between a workout's create and its first stamp leaves an unscheduled 'ST · ' workout in the library, which
  no reconcile finds (Task 0: the library endpoint did not serve)."
- Write V5's answer into S8's item:
  - if not listed: "and the T6 race one failure deeper, since Garmin's calendar does not list an entry whose
    workout is gone";
  - if listed: add that race as the one remaining accepted residual.

In §16, replace the "Still open" list with V1–V3, the home screen as the owner saw it, and V2's decision. Name the
spike note.

- [ ] **Step 3: AGENTS.md**

In AGENTS.md's project structure, the `garmin/` line ends with
`the watch (workout payload, reconcile, row stamps, Garmin deletes and lookups, refresh after a manual plan change)`.
Change that to
`the watch (workout payload, reconcile, row stamps, Garmin deletes and lookups, the morning check against Garmin's calendar, refresh after a manual plan change)`.

- [ ] **Step 4: The full gate**

Check `docker ps` (lists `supabase_db_Sport-tracker`) and `df -h /c` (at least 2 GB free). Then run:

```bash
npx supabase db reset
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

Expected:
- **reset:** every migration replays. This wave adds none, but the suites' fixtures need a clean stack;
- **lint:** 0 errors. Warnings that predate this wave are fine;
- **tsc:** clean;
- **tests:** every file passes, and only the live Claude test (`live.test.ts`) is skipped;
- **build:** compiles.

If a stack-backed suite reports skipped, the stack was down and the run has proved nothing. The coach card's
"runs Re-plan…" test is known to flake under full-suite load: rerun it alone before suspecting this wave.

- [ ] **Step 5: No browser check**

This wave changes no layout and no visible string. Say so in the PR rather than skipping silently.

- [ ] **Step 6: Commit**

```bash
for f in src/app/plan/persist-plan.test.ts docs/superpowers/specs/2026-11-19-running-plan-design.md AGENTS.md; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/app/plan/persist-plan.test.ts docs/superpowers/specs/2026-11-19-running-plan-design.md AGENTS.md
git commit -m "docs(running): the spec and AGENTS.md say what Wave 8 shipped; persist-plan.test restores its spies (running plan Wave 8)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 7: roborev**

After the last commit, wait for roborev's reviews of every commit on the branch:
`node .claude/hooks/roborev-open-findings.mjs </dev/null`. Report any failing review to the owner, who runs
`/roborev-fix`. An agent never triggers it.

## What remains after this wave

By design, nothing that code can close. What remains, all in spec §10.2 and §5.1:
- the legacy events of S13, which age out within about two weeks of the merge;
- at most one race corner, whose fate Task 0's V5 decides;
- S10's library orphan, only if V4 failed;
- two decisions the owner made earlier and did not reopen: the plain FK, and W19.
