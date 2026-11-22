# Running Plan — Wave 4: the watch — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** While **Send runs to my watch** is on, every planned run of the next seven days exists on
the owner's Garmin account as a structured workout, scheduled on its day. The watch then guides each
run step by step, and its laps come back carrying the step they belong to. A reconcile derived from
row state keeps Garmin in step with the plan each morning, on every Re-plan and when the switch is
flipped. The wave also clears every item earlier waves carried forward.

**Architecture:**
- **The carry-forward (Tasks 1–6).** These are small fixes to the plan model and the review, each with
  its own test:
  - a long finish that fits its run;
  - this week's phase the morning after a race;
  - the after-race long-run cap kept on the plan row;
  - every cutback restart kept;
  - the review's writes inside its slice;
  - the review card's status line and reads.
- **The schema (Task 7).** `planned_sessions` gains `garmin_workout_id`, `garmin_schedule_id` and
  `garmin_synced_at`, and `planner_runs` gains `watch_synced`. The `updated_at` trigger ignores the
  three bookkeeping columns.
- **Row lifetimes (Task 8).** A cancelled row survives until both reconciles have cleaned up after it:
  the calendar's and the watch's.
- **The payload (Task 9).** `toGarminWorkout` is pure and has golden files. It turns a workout's
  `structure`, or its softened variant, into Garmin's workout JSON.
- **The reconcile (Tasks 10–11).**
  - `planWatchSync` is pure. It decides, row by row, what to create, recreate and remove.
  - `syncWorkoutsToGarmin` does the work: Garmin's workout and schedule endpoints, then the stamps,
    then the tokens.
- **The Morning Coach (Task 12).**
  - Step 8 runs the watch reconcile after the calendar's, and records `watch_synced`.
  - The `calendar_retry` gate also retries the watch.
  - The Coach card says when the watch was not updated.
- **The switch (Tasks 13–14).** `setSendToWatch` saves the column and reconciles at once. The status
  card shows the switch under Edit fitness inputs.
- **Hand-over (Task 15).** Documentation, full verification, the browser check, roborev, and the
  owner's live check on Garmin.

One migration, adding four columns and replacing one trigger function. No new table, route,
environment variable or dependency. The one new UI primitive, `ui/switch.tsx`, is shadcn's Switch over
the already-installed `radix-ui`.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), Zod 4, `garmin-auth` 0.7 (its `GarminClient` has `post` and `delete`),
date-fns 4 and date-fns-tz, vitest with jsdom and Testing Library. All of them are already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §2, decision 13: the watch is opt-in and reconciled from row state;
- §5.1 `running_plans` (`send_to_watch`, `adjustments`) and §5.2;
- §6.4's steering table, §6.6's long finish, §6.8 (structure and rendering) and §6.9;
- **§10, all of it: this wave builds it**;
- §12 and §13's Wave 4 lines.

Also read the earlier waves' decisions, which this plan builds on and cites:
- Wave 2a's D1–D14: `docs/superpowers/plans/2026-11-19-running-plan-wave-2a.md`;
- Wave 2b's B1–B18: `docs/superpowers/plans/2026-11-20-running-plan-wave-2b.md`;
- Wave 2c's C1–C18: `docs/superpowers/plans/2026-11-20-running-plan-wave-2c.md`;
- Wave 3's R1–R30: `docs/superpowers/plans/2026-11-21-running-plan-wave-3.md`.

Section 6 of the Garmin spike's findings (`docs/superpowers/spikes/2026-11-19-running-plan-garmin.md`)
records the workout payload Garmin accepted, and it is the reference for Task 9. Its fixture is
`src/utils/garmin/__fixtures__/workout-accepted.json`. This plan's decisions are numbered **W1–W19**.

## Global Constraints

- Mobile first: 44 px touch targets (`h-11` / `min-h-11`), no horizontal overflow, checked at a
  phone viewport before desktop (AGENTS.md, spec §9).
- Every prop that crosses the server–client boundary is plain JSON. A real `npm run build` proves it
  (memory: vitest does not test the RSC boundary).
- Every user-facing string is English. Use "you", plain words, no exclamation marks.
- Every new number lives in `src/utils/running/plan/constants.ts`. The watch's numbers sit under their
  own heading there (spec §6, §10).
- Pure modules take rows and return values. Database reads and writes live in files whose names say
  so (`workout-sync.ts`, `send-to-watch.ts`, `persist.ts`, `apply-reconcile.ts`, `plan-rows.ts`,
  `calendar-sync.ts`).
- Every write names `user_id` and runs under the caller's session. A database error becomes
  `'<table> <step>: <code>'` and is never logged with a payload (spec §12.8; AGENTS.md multi-user
  rules 2, 3 and 8).
- Nothing logged contains a Garmin payload, a token, laps, HR or a brief. Only a step name, a status
  code, or a workout's id.
- Garmin calls are sequential, never parallel. `GarminClient` refreshes on a 401 inside each request,
  with no lock (see `fetchDay` in `src/utils/garmin/sync.ts`).
- No `any`. No new dependency. Files stay under ~300 lines; a component over that is split.
- Every touched file is UTF-8, written with the Write or Edit tools, never PowerShell
  `Set-Content`/`Out-File`. Before each commit, check every touched file:
  `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- Tests sit next to the source as `*.test.ts(x)`. Integration tests against the local stack
  self-skip when it is down (`checkStackIsUp`). Before trusting a green run, check that `docker ps`
  lists `supabase_db_Sport-tracker`. A suite that skipped has proved nothing.
- Commits: at least one per task, the message ending with the attribution line the session gives.
  Never `--no-verify`.
- **C: is nearly full on this machine** (4.4 GB free on 2026-11-22; it hit 100% on 2026-11-21).
  Before the first test run of each task, check `df -h /c`. Below 2 GB free, stop and report: tests,
  builds, Docker and roborev all fail with ENOSPC.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-4`. The same commit carries the
   spec's updates for W2–W5, W7–W9, W12, W14 and W15 (§5.1, §6.6, §10.2, §10.3, §10.4, §10.6).
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **Stop and report the findings to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start. At most two implementation agents run
   at once (rule 3). This plan's tasks are sequential.

## Deploy order (load-bearing)

Migration `20261122000000_planned_sessions_garmin_workout.sql` goes to production **before** the
branch merges, with the owner's approval and AGENTS.md's sequence. Task 7 adds `garmin_workout_id` to
`PLAN_ROW_COLUMNS`, which the Morning Coach's loader and the calendar reconcile select. If the merge
comes first, every morning records `failed_retryable` (`planned_sessions read: 42703`) and no plan is
made. The step-3 retry also reads `planner_runs.watch_synced`. The migration only adds nullable
columns and replaces the trigger function with a superset, so it is harmless to apply early.

The plan row's `adjustments` gains two keys (W14, W15) but no column. A production row that already
holds Wave 3's `rhythm_from` keeps working, because it is still read (W15).

## Decisions this plan makes

The spec is binding. Where it is silent, ambiguous, or contradicted by what the spike found, this plan
decides. Code comments cite these numbers.

- **W1 — Scope.** Spec §10 and §13's Wave 4 lines, plus every item earlier waves carried forward
  (owner decision, 2026-11-22: "every carried item"):

  | Carried from | Item | Task |
  |---|---|---|
  | Wave 2a | `longStructure` allows a finish longer than the run (W12) | 1 |
  | Wave 2a | a 0 m steady step is reachable: a finish equal to the run (W12) | 1 |
  | Wave 2a | delete the schedule entry with the workout (W2) | 11 |
  | Wave 2b | "Send runs to my watch" in the status card, under Edit fitness inputs (W11) | 14 |
  | Wave 3 | the brief's phase is null the morning after a race (W13) | 2 |
  | Wave 3 | a regeneration of the first after-race week drops the 0.7 × peak long-run cap (W14) | 3 |
  | Wave 3 | a second `cutback_next_week` overwrites `rhythm_from` (W15) | 4 |
  | Wave 3 | the writes after the review call are outside the time budget (W16) | 5 |
  | Wave 3 | the review status line always says "This morning's" (W17) | 6 |
  | Wave 3 | `loadReviews` is `limit(5)` (W18) | 6 |
  | Wave 3 | an eased run must reach the watch eased: the reconcile reads `structure` from the row | 9, 11 |
  | Wave 3 | the backfill migration is not idempotent on a hand re-run | none (W19) |

- **W2 — The schedule entry has its own column, and is deleted first.** The spike's probe deleted a
  workout and left its schedule entry behind. The next day that entry showed on Garmin Connect's home
  screen and errored when opened (Wave 2a memory, 2026-11-20). Deleting the entry needs its
  `workoutScheduleId`, which only the schedule call returns. So `planned_sessions` gains a third column,
  `garmin_schedule_id bigint`, beside §10.6's two. Removing a workout is always two calls, in order:
  - `DELETE /workout-service/schedule/{garmin_schedule_id}`, when one is stored;
  - then `DELETE /workout-service/workout/{garmin_workout_id}`.

  A `connectapi` 404 on either counts as already gone. A 404 from the token refresh is not a 404
  about the workout. The trigger ignores all three columns (§10.6).
- **W3 — A cancelled row lives until both reconciles are done with it.** §10.2 pass 3 deletes the
  workout of "a `cancelled` row with an id". Two existing paths delete such a row before the watch
  reconcile can see it:
  - `retirePlanRows` deletes outright any row without a calendar event;
  - the calendar reconcile's step A deletes a cancelled row right after its event.

  The workout would then stay on the watch for a run that no longer exists, and nothing would ever
  remove it. The fix is symmetric. `retirePlanRows` marks a row `cancelled` when it holds an event
  **or** a workout, and deletes it only when it holds neither. Each reconcile then deletes a
  cancelled row only once the other's id is null; otherwise it clears its own id and leaves the row.
  For a user without the watch nothing changes: such rows hold no `garmin_workout_id`.
- **W4 — What the reconcile does with each row (`planWatchSync`).** The window is today to today + 6
  (`WATCH_WINDOW_DAYS` = 7, §10.1). Every row comes in one of two reads: rows holding a workout (any
  status, any date), and, while sending is on, the window's planned run sessions. Rows holding a
  workout are classified in this order:
  1. It is `cancelled`, sending is off, or its date is `WATCH_PRUNE_DAYS` (14) or more days past:
     **remove** it. The 14-day prune is the owner's decision (2026-11-22): the workout library would
     otherwise gain about 150 workouts a year. By day 14 the run's laps have long been synced, since
     `LAPS_GIVE_UP_DAYS` is 7.
  2. Its date is before today: **leave** it. A past run keeps its workout until the prune: the run
     may have been recorded against it.
  3. It has no `running_workout_id`: **remove** it. The session is no longer one of the plan's runs;
     a regeneration deleted its workout and `ON DELETE SET NULL` cleared the link.
  4. It is stale (`garmin_synced_at` is null, or `updated_at > garmin_synced_at`). Inside the window,
     **recreate** it. Beyond the window, **remove** it, and pass 1 creates it again once its day
     comes within the window.
  5. Otherwise **leave** it.

  A row with no workout is **created** when sending is on, it is `planned`, it has a
  `running_workout_id`, and its date is in the window. Only a session's own `updated_at` makes it
  stale, as §10.2 says. A Running-tab save that regenerates a workout changes the watch's copy once
  the Morning Coach re-stamps the session's title and notes, the next morning or on Re-plan. The
  calendar has exactly the same lag.
- **W5 — The payload (`toGarminWorkout`).** It follows the accepted spike payload field for field:
  `workoutName`, `sportType` running (1), one segment, and executable steps. A segment that repeats
  more than once becomes a `RepeatGroupDTO`. Every DTO, groups included, gets a running `stepOrder`
  in document order. Further rules:
  - **Name:** `ST · ` + the session's title (the workout's title when the session has none).
  - **Description:** the session's notes, the same text the calendar shows.
  - **Step types:** `warmup` → warmup (1), `cooldown` → cooldown (2), `work` and `steady` →
    interval (3, "Run" on Garmin Connect), `recover` → recovery (4). Laps then carry the
    `intensityType` Wave 3's shape detection reads (WARMUP, ACTIVE, RECOVERY, COOLDOWN).
  - **End condition:** `distance` (3, metres) when the step has `distance_m`, else `time` (2,
    seconds).
  - **Targets**, by §10.3, in this order of precedence:

    | Step | Target | Step note (`description`) |
    |---|---|---|
    | any step in a `Strides` segment | none | — |
    | a step with `hr_range` (the 3×10 and 4×4 families) | `heart.rate.zone`, the band | outdoors `Guide pace m:ss/km`; treadmill `Start at x.x km/h, adjust to HR` |
    | another `work` step with a pace or a belt speed (race pace, long finish, time trial, the race, a 3×10 or 4×4 with no HR known) | `pace.zone` | treadmill `Belt x.x km/h` |
    | a `recover` step in an `intervals` workout, when the structure has an easy cap | `heart.rate.zone`, `[cap − 20, cap]` | treadmill `Belt x.x km/h` |
    | any other `recover` step | none | treadmill `Belt x.x km/h` |
    | a warm-up, cool-down or steady step with `hr_max` | `heart.rate.zone`, `[hr_max − 20, hr_max]` | treadmill `Belt x.x km/h` |
    | the same with no HR known, outdoors (it carries the E range) | `pace.zone`, the E range | — |
    | the same with no HR known, on the treadmill | none | `Belt x.x km/h` |

  - **Pace bounds** are metres per second to three decimals, faster bound first, exactly as the
    spike sent and Garmin echoed. A single pace (`[p, p]`, or a belt speed converted at
    `3600 / km/h`) widens by `PACE_TARGET_TOLERANCE_S` (5 s/km) either side: a zero-width target
    would alert for the whole step. A range keeps its own bounds.
  - **The easy cap comes from the structure, not from today's zones.** That deviates from §10.3's
    signature, `toGarminWorkout(workout, session, zones)`: the payload is
    `toGarminWorkout(workout, session)`. The cap is the first warm-up, cool-down or steady step's
    `hr_max`. The structure is the prescription, and the notes the calendar shows were rendered from
    it. Rebuilding zones would let the watch disagree with them, and would need four more reads in the
    reconcile.
- **W6 — A softened session sends its softened variant** (§10.3). A session is softened when its
  intensity is `easy` and its notes start with `SOFTENED_PREFIX`, the test Wave 3's R11 already uses.
  It becomes `isSoftenedSession`, exported from `render.ts`, and the review switches to it. The
  payload is then one steady step of the session's `duration_minutes` (else the workout's
  `est_minutes`) at the workout's own easy target. That step is `softenedStep`, which
  `renderSoftened` already builds inline. It is extracted so the notes and the watch cannot
  disagree.
- **W7 — A step with no length is dropped from the payload.** Production may already hold a long
  finish whose steady part is 0 m (W12 stops new ones). A step whose distance and seconds are both
  missing or non-positive is left out. A segment left empty is left out. A workout left with no step
  throws `workout <id>: no step to run`, and the reconcile skips that session (W8).
- **W8 — Failure handling in the reconcile.** It runs in three passes: removals, then recreates, then
  creates.
  - **A Garmin error** other than a 404 on a delete stops the reconcile. It returns
    `{ status: 'error', message: 'watch <step>: <status>' }` with its counts so far, as the calendar
    reconcile does. Such errors are systemic (a dead token, Garmin down) and would only repeat.
  - **A payload that cannot be built** (W7, or a workout that vanished between the reads) skips that
    session and counts it in `skipped`. A recreate builds its payload *before* deleting the old
    workout, so a skipped recreate leaves the previous version on the watch.
  - **Stamps:** a create stamps `garmin_workout_id` at once, with `garmin_schedule_id` and
    `garmin_synced_at` null. Once scheduled, it stamps `garmin_schedule_id` and `garmin_synced_at` =
    the row's own `updated_at`. The calendar does the same with `google_synced_at` (its deviation D11),
    so the staleness test is exact. A failure between the two leaves a stale row, which the next run
    recreates. A crash between Garmin's create and the first stamp can leave one unscheduled orphan
    workout in the library. That would need a transaction spanning Garmin and Postgres; the calendar
    accepts the same window.
  - **Deadline:** an optional `deadline` stops the reconcile before a Garmin call, with
    `watch: out of time`.
  - **Tokens** are saved after the writes on every path that had a client (§10.5). A token load
    failure is an `error`; no stored tokens is `disconnected`.
  - **The client:** when the caller passes one (the morning sync's), the reconcile uses it; otherwise
    it loads the stored tokens.
- **W9 — `planner_runs.watch_synced`, and the retry gate** (§10.4).
  - **Values:** `synced` → true, `error` → false. `off` (sending is off and nothing is stored) →
    NULL, and so is `disconnected`. At step 8 Garmin cannot be disconnected: a dead credential ends the
    run at step 4.
  - **Gate:** the step-3 gate becomes "the latest done run has `calendar_synced = false` or
    `watch_synced = false`". It retries only the reconcile that failed, and finalises as
    `calendar_retry` (the status is reused, not renamed: it is bookkeeping to the card either way).
  - **Retry outcomes:** a successful or `off` watch retry writes its flag onto the done run, so the
    card stops saying "watch not updated". A `disconnected` retry changes nothing, as the calendar's
    `not_connected` does today.
  - **Failure isolation:** `syncWatch` is wrapped in `.catch`, so a rejection becomes an `error`
    result and never fails a run whose plan is already applied.
  - **Card:** the Coach card's status line gains " · watch not updated" when `watch_synced` is false.
  - **No push line:** the push body gains nothing. §10.5 makes a watch failure a warning on the run,
    and the card shows it.
- **W10 — `setSendToWatch`.**
  - **What it does:** it updates `running_plans.send_to_watch` for the signed-in user, then runs the
    reconcile with no client, so it loads the stored tokens. With no plan row it refuses: "Save a goal
    or start a maintenance plan first."
  - **Outcomes:** the save always stands. A reconcile that is `disconnected` or fails returns
    `{ ok: true, warning }`, worded for on and for off. The next Morning Coach run retries, because
    step 8 runs the reconcile whenever sending is on or a workout is stored.
  - **Locally:** the seed has no Garmin credentials, so flipping the switch shows the "Garmin isn't
    connected" warning. That is what the browser check looks for.
- **W11 — The switch.**
  - **Placement:** in the status card, directly under **Edit fitness inputs** (Wave 2b carry-forward).
  - **Primitive:** `src/components/ui/switch.tsx` is shadcn's new-york Switch over `radix-ui`'s
    `Switch`, which the installed umbrella package already exports. It is added as a new file; no
    existing primitive is edited.
  - **Touch target:** the whole row is the switch's `<Label>`, at least 44 px tall, so a tap anywhere
    on it toggles.
  - **State:** the switch shows its new state at once and reverts on an error. It is deliberately
    *not* keyed on the saved value. The save's `revalidatePath` would remount it and drop the warning
    it had just shown. It is the only writer of `send_to_watch`, so its own state stays right.
- **W12 — A long finish fits its run.** The goal-pace finish is the largest step of
  `LONG_FINISH_STEPS_KM` (3, 5) that is no more than the finish asked for and no more than
  `LONG_FINISH_MAX_SHARE` (0.5) of the long run. With none, the run is a plain `long`.
  - The generator picks the kind from that, so the kind and the structure always agree.
  - `longStructure` throws when a finish is not shorter than its run. Reaching that throw is a
    generator bug, which is how §6.10 treats invariant breaks.
  - For example, a 7 km long run asked for a 5 km finish carries 3 km. A 5 km long run carries none.
  - Only short half-marathon peak weeks are affected: the long finish is half-only (§6.6), and a
    normal peak long run (14–18 km) carries either finish.
- **W13 — This week's phase comes from this week's rows.** Both the review's brief and the Running
  tab's timeline look up this week's phase among the rows from `start_week` on. The morning after a
  race, `start_week` is next Monday's maintenance start, and this week's rows are the race plan's
  recovery week. So the brief says `phase: null` and the timeline drops "Recovery". Both now look in
  all of the plan's rows for this week. Every other use keeps its `start_week` filter.
- **W14 — The after-race cap lives on the plan row.** The transition writes
  `adjustments.after_race = { peak_long_km, week }`, where `week` is the maintenance plan's first
  week. Until now it wrote `{}` and passed `afterRace` to that one regeneration only.
  - **Cap:** the generator caps the long run of `after_race.week` at 0.7 × `peak_long_km` whenever it
    generates that week: the transition, an HR change, or a Running-tab save before the week starts.
  - **Block type:** that week's block starts as a distance block whenever it is not already known
    from existing rows.
  - **Removed:** the `afterRace` input disappears from `GenerateInput` and from `regeneratePlan`'s
    options.
  - **Kept:** later `adjustments` writes keep the key, because they spread the existing object. A
    change of kind still clears `adjustments` (Wave 3 R2).
- **W15 — Every cutback restart counts.** `adjustments.restarts: string[]` replaces Wave 3's single
  `rhythm_from`. A second `cutback_next_week` used to overwrite the first restart, and the weeks
  between them were counted from the plan's start again. Past weeks could then turn into cutbacks or
  move between maintenance blocks.
  - **The rule:** the latest restart on or before a week governs it. A restart before `start_week` is
    ignored, as before.
  - **Reading:** `rhythmRestarts(adjustments)` reads both keys, so production rows holding Wave 3's
    `rhythm_from` keep working.
  - **Writing:** `withRestart` writes `restarts` and drops `rhythm_from`.
  - **Signatures:** `rhythmIndex`, `raceWeeks`, `maintenancePosition` and `blockEnd` take
    `restarts: readonly string[]` in place of `rhythmFrom: string | null`. The invariants' context
    takes `restarts` in place of `rhythm_from`.
- **W16 — The review's writes fit inside its slice.** `REVIEW_WRITE_RESERVE_MS` (10 s) of the 60 s
  slice is kept for the writes after the call (`apply`, `stamp`). The call's deadline becomes
  `started + REVIEW_SLICE_MS − REVIEW_WRITE_RESERVE_MS`.
  - The skip check is unchanged, so the Morning Coach's 140 s reserve now holds even after the
    writes.
  - One 45 s attempt still fits. A retry now needs the first attempt to finish within 20 s, not 30 s.
  - The alternative was reserving the writes on top of the slice, which would have skipped the review
    on mornings that run today.
- **W17 — The status line names the day the review ran.** "Today's", "Yesterday's", or the
  weekday's name, in the planner's timezone (for example "Friday's review couldn't finish"). The
  constant becomes a function of that word. `reviewView` gains a `today` argument.
- **W18 — The card's two rows are read separately.** The card needs two rows: the newest of the four
  statuses (for the status line) and the latest `done` or `failed_final` (for the summary). With
  `limit(5)`, five newer skipped or failed rows pushed the latest review out of the read, and the card
  lost its summary. The loader reads each row with `limit(1)`.
- **W19 — Parked, with reasons.**
  - **The backfill migration** (`20261121000100`) is applied on production. Editing an applied
    migration changes nothing there (memory: applied migrations are immutable). Its rule stands:
    never re-run it by hand.
  - **Concurrent runs.** The switch's reconcile and a morning run can overlap, since the action takes
    no lock. Both could then create the same session's workout, leaving one orphan in the library.
    The owner flips the switch rarely, and the morning lock exists to stop concurrent plans, not
    this.
  - **A manual plan save** (`savePlan`, `clearPlan`) retires run sessions without reconciling the
    watch. Their workouts stay until the next Morning Coach run removes them: at most a day, the same
    lag the calendar has without a manual push.
  - **Two payload details the spike did not settle:** that Garmin accepts `description` on a workout
    and on a step, and that Connect shows a pace target with the faster bound first the right way
    round. Both are in the owner's live check (Task 15, step 6). If either is wrong, the fix is one
    line in `workout-payload.ts`.

---

### Task 1: A long finish fits its run (W12)

**Files:**
- Modify: `src/utils/running/plan/constants.ts` (after `LONG_FINISH_STEPS_KM`, line 94)
- Modify: `src/utils/running/plan/structure.ts` (`longStructure`, lines 123–136)
- Modify: `src/utils/running/plan/generate.ts:185-186`
- Test: `src/utils/running/plan/structure.test.ts`, `src/utils/running/plan/generate.test.ts`

**Interfaces:**
- Consumes: `LONG_FINISH_STEPS_KM` (`[3, 5]`).
- Produces:
  - `longFinishKm(longKm: number, wantedKm: number): number` in `structure.ts`;
  - `LONG_FINISH_MAX_SHARE = 0.5` in `constants.ts`;
  - `longStructure` now throws `Error('a long finish of <f> km does not fit a <k> km long run')`
    when `finishKm >= km`.

- [ ] **Step 1: Write the failing tests**

In `src/utils/running/plan/structure.test.ts`, add `longFinishKm` to the import from `./structure`,
then append:

```ts
describe('longFinishKm (Wave 4 W12)', () => {
    it('gives the finish asked for when it is at most half the run', () => {
        expect(longFinishKm(14, 3)).toBe(3)
        expect(longFinishKm(10, 5)).toBe(5)
    })

    it('steps down to the largest catalogue step that fits half the run', () => {
        expect(longFinishKm(9, 5)).toBe(3)
        expect(longFinishKm(7, 5)).toBe(3)
    })

    it('gives no finish when no step fits, or none was asked for', () => {
        expect(longFinishKm(5, 5)).toBe(0)
        expect(longFinishKm(5.5, 3)).toBe(0)
        expect(longFinishKm(14, 0)).toBe(0)
    })
})

describe('longStructure guards (Wave 4 W12)', () => {
    it('refuses a finish that is not shorter than the run, which would leave a steady step of 0 m or less', () => {
        expect(() => longStructure(5, 5, outdoor)).toThrow('a long finish of 5 km does not fit a 5 km long run')
        expect(() => longStructure(4, 5, outdoor)).toThrow('a long finish of 5 km does not fit a 4 km long run')
    })
})
```

In `src/utils/running/plan/generate.test.ts`, append:

```ts
describe('generatePlan: a long finish always fits its run (Wave 4 W12)', () => {
    // A half marathon six weeks out from a small base: the peak's long runs are short.
    const SHORT: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 6600, race_date: '2027-05-09', start_week: '2027-03-29', fitness: fitness(42, '2027-03-20') }
    const plan = generatePlan({ plan: SHORT, hr: HR, fromWeek: '2027-03-29', volume: { recent_weekly_km: 14, longest_30d_km: 6 }, existing: [] })

    it('keeps every long finish to at most half its long run, and every step longer than 0 m', () => {
        const finishes = plan.drafts.filter(d => d.kind === 'long_finish')
        expect(finishes.length).toBeGreaterThan(0)
        for (const d of finishes) {
            const [steady, finish] = d.structure.segments[0].steps
            expect(finish.distance_m!).toBeLessThanOrEqual((steady.distance_m! + finish.distance_m!) / 2)
        }
        for (const d of plan.drafts) {
            for (const step of d.structure.segments.flatMap(s => s.steps)) {
                expect((step.distance_m ?? 0) > 0 || (step.seconds ?? 0) > 0).toBe(true)
            }
        }
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running/plan/structure.test.ts src/utils/running/plan/generate.test.ts`
Expected: FAIL. `longFinishKm` is not exported, the guard does not throw, and the generator test
finds a 5 km finish in a long run under 10 km.

If the generator test passes before the fix, its plan has no long finish in a short long run.
Lower `longest_30d_km` in steps of 1 km, to no less than 5, until it fails. Record the value you
used in the commit message. Do not weaken the assertions.

- [ ] **Step 3: Implement**

In `src/utils/running/plan/constants.ts`, after `LONG_FINISH_STEPS_KM`:

```ts
/** Wave 4 W12: a long finish takes at most this share of its long run. */
export const LONG_FINISH_MAX_SHARE = 0.5
```

In `src/utils/running/plan/structure.ts`:
- add `LONG_FINISH_MAX_SHARE` and `LONG_FINISH_STEPS_KM` to the import from `./constants`;
- replace `longStructure` (lines 123–136) with:

```ts
/**
 * The goal-pace finish a long run of `longKm` carries (Wave 4 W12): the largest
 * catalogue step that is no more than `wantedKm` and no more than half the run.
 * 0 when none fits: the run is then a plain long run.
 */
export function longFinishKm(longKm: number, wantedKm: number): number {
    if (wantedKm <= 0) return 0
    const fits = LONG_FINISH_STEPS_KM.filter(step => step <= wantedKm && step <= longKm * LONG_FINISH_MAX_SHARE)
    return fits.length > 0 ? Math.max(...fits) : 0
}

/** A long run; a long finish runs its last `finishKm` at goal pace. Callers size the finish with longFinishKm. */
export function longStructure(km: number, finishKm: number, ctx: StructureContext): Structure {
    const total = Math.round(km * 1000)
    if (finishKm <= 0) return { segments: [{ label: 'Main', steps: [easyStep('steady', { distance_m: total }, ctx, true)] }] }
    if (ctx.goalPace === null) throw new Error('a long finish needs a goal pace')
    const finish = Math.round(finishKm * 1000)
    // W12: a finish that is not shorter than the run would leave a steady step of 0 m or less.
    if (finish >= total) throw new Error(`a long finish of ${finishKm} km does not fit a ${km} km long run`)
    return {
        segments: [{
            label: 'Main',
            steps: [
                easyStep('steady', { distance_m: total - finish }, ctx, true),
                atPace({ kind: 'work', distance_m: finish }, ctx.goalPace, ctx),
            ],
        }],
    }
}
```

In `src/utils/running/plan/generate.ts`, add `longFinishKm` to the import from `./structure`, and
replace line 185:

```ts
            const finishKm = choice.long.kind === 'long_finish' ? choice.long.finish_km : 0
```

with:

```ts
            // W12: the finish is sized to the long run, so the kind and the structure always agree.
            const finishKm = choice.long.kind === 'long_finish' ? longFinishKm(sized.long_km, choice.long.finish_km) : 0
```

Line 186 already picks `'long_finish'` only when `finishKm > 0`. Leave it as it is.

- [ ] **Step 4: Run the whole plan suite**

Run: `npx vitest run src/utils/running`
Expected: PASS. The fix moves an existing expectation only when a long-finish week's long run is
shorter than twice its finish, which the existing half plans (peak long runs of 14–18 km) never
have. Any other changed expectation is a bug in this task; stop and report it.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/constants.ts src/utils/running/plan/structure.ts src/utils/running/plan/structure.test.ts src/utils/running/plan/generate.ts src/utils/running/plan/generate.test.ts
git commit -m "fix(running): a long finish fits its run, and never leaves a 0 m step"
```

---

### Task 2: This week's phase the morning after a race (W13)

**Files:**
- Modify: `src/utils/running/coach/brief.ts:143`
- Modify: `src/utils/running/tab/view.ts` (`statusView`, the line that computes `phase`)
- Test: `src/utils/running/coach/brief.test.ts`, `src/utils/running/tab/view.test.ts`

**Interfaces:**
- Consumes: `ReviewContext.workouts` and `ViewInput.workouts`, which both hold every row of the plan.
- Produces: no signature change.

- [ ] **Step 1: Write the failing tests**

In `src/utils/running/coach/brief.test.ts`, inside `describe('buildReviewBrief (§7.4)', …)`, add:

```ts
    it("takes this week's phase from this week's rows, even when the plan now starts next week (W13)", () => {
        // The morning after a race: the plan turned into maintenance from next Monday, and this
        // week's rows are the race plan's recovery week.
        const recovery = ctx.workouts.map(w => (w.week_start === '2026-03-16' ? { ...w, phase: 'recovery' as const } : w))
        const after = buildReviewBrief({
            ctx: { ...ctx, plan: { ...ctx.plan, start_week: '2026-03-23' }, workouts: recovery },
            timezone: 'Europe/Helsinki', readiness: [], missed: [], runs: [],
        })
        expect(after.plan.phase).toBe('recovery')
    })
```

In `src/utils/running/tab/view.test.ts`, inside `describe('buildRunningView', …)`, add the test
below. `TODAY` is Wednesday 25 November 2026, so this week is the week of Monday 23 November, and
the maintenance plan starts the Monday after:

```ts
    it("shows this week's phase from this week's rows the week after a race (W13)", () => {
        const view = buildRunningView(input({
            plan: { ...PLAN, kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-11-30' },
            workouts: [
                workout('r1', '2026-11-23', 1, 'recovery', 5, { phase: 'recovery' }),
                workout('r2', '2026-11-23', 2, 'recovery', 6, { phase: 'recovery' }),
            ],
        }))
        expect(view.status!.timeline.startsWith('Recovery')).toBe(true)
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running/coach/brief.test.ts src/utils/running/tab/view.test.ts`
Expected: FAIL. The brief's phase is `null`, and the timeline does not start with "Recovery".

- [ ] **Step 3: Implement**

In `src/utils/running/coach/brief.ts`, line 143, replace:

```ts
            phase: own.find(w => w.week_start === thisWeek)?.phase ?? null,
```

with:

```ts
            // W13: from every row of the plan, not only its own weeks: the morning after a race, this
            // week is the race plan's recovery week and the plan's start_week is next Monday.
            phase: ctx.workouts.find(w => w.week_start === thisWeek)?.phase ?? null,
```

In `src/utils/running/tab/view.ts`, inside `statusView`, replace the line
`const phase = own.find(w => w.week_start === thisMonday)?.phase ?? null` with:

```ts
    // W13: this week's phase from every row of the plan (the week after a race, this week is not one of its own weeks).
    const phase = input.workouts.find(w => w.week_start === thisMonday)?.phase ?? null
```

`input` is already `statusView`'s first parameter, so its signature does not change.
`PHASE_LABEL` (`tab/format.ts`) already maps `recovery` to `'Recovery'`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running/coach src/utils/running/tab`
Expected: PASS. The brief's golden file (`review-brief.golden.json`) does not change: its plan
starts before this week.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/coach/brief.ts src/utils/running/coach/brief.test.ts src/utils/running/tab/view.ts src/utils/running/tab/view.test.ts
git commit -m "fix(running): this week's phase the morning after a race, in the brief and on the tab"
```

---

### Task 3: The after-race cap lives on the plan row (W14)

**Files:**
- Modify: `src/utils/running/plan/types.ts:62-66` (`PlanAdjustments`)
- Modify: `src/utils/running/plan/generate.ts` (`GenerateInput`, `sizeWeek`, `maintenanceLayout`)
- Modify: `src/utils/running/plan/persist.ts:31,181` (drop `afterRace`)
- Modify: `src/utils/running/coach/apply-reconcile.ts:161-182`
- Test: `src/utils/running/plan/generate.test.ts`, `src/utils/running/coach/apply-reconcile.test.ts`

**Interfaces:**
- Consumes: `afterRaceLong(peakLongKm)` from `maintenance.ts`, `maintenancePosition` from `phases.ts`.
- Produces:
  - `AfterRaceAdjustment = { peak_long_km: number; week: string }` in `types.ts`;
  - `PlanAdjustments.after_race?: AfterRaceAdjustment`;
  - `GenerateInput.afterRace` and `regeneratePlan`'s `afterRace` option are **removed**.

- [ ] **Step 1: Write the failing tests**

In `src/utils/running/plan/generate.test.ts`, replace the test
`'starts after a race with a distance block at 70% of the peak long run'` with:

```ts
    it('starts after a race with a distance block at 70% of the peak long run', () => {
        const plan = generatePlan({
            plan: { ...maintenance('2027-04-19', '2027-04-11'), adjustments: { after_race: { peak_long_km: 17, week: '2027-04-19' } } },
            hr: HR, fromWeek: '2027-04-19', volume: { recent_weekly_km: 30, longest_30d_km: 21.1 }, existing: [],
        })
        expect(plan.weeks[0].phase).toBe('maintenance_distance')
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([11.5, 12.5, 13.5, 10])
    })

    it('keeps the after-race cap when that first week is generated again before it starts (W14)', () => {
        const after = { ...maintenance('2027-04-19', '2027-04-11'), adjustments: { after_race: { peak_long_km: 17, week: '2027-04-19' } } }
        const volume = { recent_weekly_km: 30, longest_30d_km: 21.1 }
        const first = generatePlan({ plan: after, hr: HR, fromWeek: '2027-04-19', volume, existing: [] })
        // An HR change or a Running-tab save regenerates from the same week: the rows exist, all planned.
        const again = generatePlan({ plan: after, hr: { ...HR, max: 188 }, fromWeek: '2027-04-19', volume, existing: asRows(first.drafts, () => 'planned') })
        expect(again.weeks[0].phase).toBe('maintenance_distance')
        expect(slot(again.drafts, '2027-04-19', 2)!.distance_km).toBe(11.5)
        // Without the stored cap the same regeneration starts from the 30-day longest run instead.
        const uncapped = generatePlan({ plan: maintenance('2027-04-19', '2027-04-11'), hr: HR, fromWeek: '2027-04-19', volume, existing: asRows(first.drafts, () => 'planned') })
        expect(slot(uncapped.drafts, '2027-04-19', 2)!.distance_km).toBeGreaterThan(11.5)
    })
```

In `src/utils/running/coach/apply-reconcile.test.ts`, in
`'turns the plan into maintenance once the race is run'`, replace:

```ts
        // A change of kind clears the race plan's adjustments (R2).
        expect((await planRow(userId)).adjustments).toEqual({})
```

with:

```ts
        // A change of kind clears the race plan's adjustments (R2), and records the after-race cap (W14).
        expect((await planRow(userId)).adjustments).toEqual({ after_race: { peak_long_km: expect.any(Number), week: '2026-12-07' } })
```

Then append a test after it:

```ts
    it('keeps the after-race cap when the first maintenance week is regenerated before it starts (W14)', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '5k', goal_seconds: 1400, race_date: '2026-11-29', start_week: '2026-11-23' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        await seedRun(userId, '2026-11-29T08:00:00Z', 5, [{ distance_m: 5000, duration_seconds: 1350 }])
        await applyReconcile(user, userId, { plan, today: '2026-11-30', timezone: TZ, hrChanged: false, now: at('2026-11-30T12:00:00Z') })
        const longOf = async () => (await loadWorkouts(user, userId, plan.id)).find(w => w.week_start === '2026-12-07' && w.slot === 2)!.distance_km
        const capped = await longOf()

        // Two days later an HR change regenerates from next Monday, the maintenance plan's first week.
        await regeneratePlan(user, userId, await planRow(userId), { fromWeek: '2026-12-07', today: '2026-12-02', timezone: TZ, now: at('2026-12-02T06:00:00Z') })
        expect(await longOf()).toBe(capped)
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running/plan/generate.test.ts src/utils/running/coach/apply-reconcile.test.ts`
Expected: FAIL. The generator ignores `adjustments.after_race`, the stored adjustments are `{}`, and
the regenerated long run is larger than the capped one. Confirm with `docker ps` that the stack is
up, or the reconcile suite skips and proves nothing.

- [ ] **Step 3: Implement**

In `src/utils/running/plan/types.ts`, replace the `PlanAdjustments` line (line 65) and its comment
with:

```ts
/** Wave 4 W14: the first maintenance week after a race, and the race plan's peak long run its long run is capped from. */
export type AfterRaceAdjustment = { peak_long_km: number; week: string }
/** `running_plans.adjustments` (Wave 3 R2, Wave 4 W14): what every later regeneration keeps. '{}' when nothing is adjusted. */
export type PlanAdjustments = { hold?: HoldAdjustment; rhythm_from?: string; after_race?: AfterRaceAdjustment }
```

(Task 4 changes this type again, for `restarts`. Keep `rhythm_from` here for now.)

In `src/utils/running/plan/generate.ts`:
- delete from `GenerateInput` the two lines
  `/** Set when a maintenance plan follows a race: its first block starts from 70% of the peak long run. */`
  and `afterRace?: { peak_long_km: number } | null`;
- in `sizeWeek`, replace
  `if (state.first && input.afterRace) long = Math.min(long, afterRaceLong(input.afterRace.peak_long_km))`
  with:

```ts
        // W14: the after-race week is capped whenever it is generated, not only by the transition.
        const afterRace = input.plan.adjustments?.after_race
        if (afterRace && week.week_start === afterRace.week) long = Math.min(long, afterRaceLong(afterRace.peak_long_km))
```

- in `maintenanceLayout`, after the line `const rhythm = …`, add:

```ts
    // W14: the after-race week's block starts as a distance block whenever its type is not already known.
    const afterRace = input.plan.adjustments?.after_race ?? null
    const afterRaceBlock = afterRace ? maintenancePosition(start, afterRace.week, rhythm).block : null
```

  and replace
  `const type = input.afterRace && weeks.length === 0 ? 'distance' : nextBlockType(known.get(block - 1) ?? null, state.refLong, ceiling)`
  with:

```ts
            const type = block === afterRaceBlock ? 'distance' : nextBlockType(known.get(block - 1) ?? null, state.refLong, ceiling)
```

`state` is still used by `nextBlockType`. `state.first` stays: `sizeWeek` uses it for the ramp.

In `src/utils/running/plan/persist.ts`, delete the option `afterRace?: GenerateInput['afterRace']`
(line 31) and the line `afterRace: opts.afterRace,` (line 181). If `GenerateInput` is now unused
in that file, drop it from the import.

In `src/utils/running/coach/apply-reconcile.ts`:
- in the `patch`, replace `adjustments: {}` with:

```ts
adjustments: { after_race: { peak_long_km: outcome.transition.peak_long_km, week: outcome.transition.start_week } }
```

  and update the comment above it to "A change of kind clears the race plan's adjustments (R2) and
  records the after-race cap (W14)", or add that comment if none exists;
- in the `regeneratePlan` call, delete the line
  `afterRace: outcome.transition ? { peak_long_km: outcome.transition.peak_long_km } : null,`.
  The in-memory `plan` already carries the patch, so the generator reads the cap from it.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx tsc --noEmit` and then `npx vitest run src/utils/running`
Expected: tsc reports no `afterRace` reference left, and every running test passes.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/types.ts src/utils/running/plan/generate.ts src/utils/running/plan/generate.test.ts src/utils/running/plan/persist.ts src/utils/running/coach/apply-reconcile.ts src/utils/running/coach/apply-reconcile.test.ts
git commit -m "fix(running): the after-race long-run cap survives a regeneration of its week"
```

---

### Task 4: Every cutback restart counts (W15)

**Files:**
- Modify: `src/utils/running/plan/types.ts` (`PlanAdjustments`)
- Modify: `src/utils/running/plan/phases.ts:36-75`
- Modify: `src/utils/running/plan/maintenance.ts:55-56` (`blockEnd`)
- Modify: `src/utils/running/plan/invariants.ts:16,76`
- Modify: `src/utils/running/plan/generate.ts:134,213,284` and the `maintenanceLayout` body
- Modify: `src/utils/running/coach/ops.ts:221,277`, `src/utils/running/coach/brief.ts:129`
- Modify: `src/utils/running/tab/chart.ts:60`, `src/utils/running/tab/view.ts:150,189`
- Test: `src/utils/running/plan/phases.test.ts`, `catalogue.test.ts`, `invariants.test.ts`,
  `src/utils/running/coach/ops.test.ts`, `review-db.test.ts`

**Interfaces:**
- Consumes: `PlanAdjustments` from Task 3.
- Produces, in `phases.ts`:
  - `rhythmRestarts(adjustments: PlanAdjustments | undefined): string[]`, sorted and unique, reading
    both `restarts` and the legacy `rhythm_from`;
  - `withRestart(adjustments: PlanAdjustments | undefined, week: string): PlanAdjustments`, which
    writes `restarts` and drops `rhythm_from`.
- Changed signatures, each `restarts: readonly string[] = []` replacing
  `rhythmFrom: string | null = null`:
  - `rhythmIndex(startWeek, week, restarts)`;
  - `raceWeeks(distance, startWeek, raceDate, restarts)`;
  - `maintenancePosition(startWeek, weekStart, restarts)`;
  - `blockEnd(startWeek, weekStart, restarts)`.
- `checkPlanInvariants`' context: `plan.restarts?: readonly string[]` replaces `plan.rhythm_from`.

- [ ] **Step 1: Write the failing tests**

In `src/utils/running/plan/phases.test.ts`:
- change every call that passes a restart as a string to pass an array: lines 92–96 (`rhythmIndex`),
  103 (`raceWeeks`) and 109–112 (`maintenancePosition`). For example,
  `rhythmIndex('2026-03-02', '2026-03-09', '2026-03-16')` becomes
  `rhythmIndex('2026-03-02', '2026-03-09', ['2026-03-16'])`;
- add `rhythmRestarts` and `withRestart` to the import from `./phases`;
- append:

```ts
describe('two cutback restarts (Wave 4 W15)', () => {
    const restarts = ['2026-03-09', '2026-03-30']

    it('counts each week from the latest restart on or before it', () => {
        // 23 March sits between the restarts: counted from 9 March, it is index 5, not a cutback.
        expect(rhythmIndex('2026-03-02', '2026-03-23', restarts)).toBe(5)
        expect(rhythmIndex('2026-03-02', '2026-03-30', restarts)).toBe(3)
        expect(rhythmIndex('2026-03-02', '2026-04-27', restarts)).toBe(7)
        // Only the later restart kept (the overwrite this fixes) made 23 March a cutback: index 3.
        expect(rhythmIndex('2026-03-02', '2026-03-23', ['2026-03-30'])).toBe(3)
    })

    it('places maintenance blocks through every restart', () => {
        expect(maintenancePosition('2026-03-02', '2026-03-09', restarts)).toEqual({ block: 0, position: 3 })
        expect(maintenancePosition('2026-03-02', '2026-03-23', restarts)).toEqual({ block: 1, position: 1 })
        expect(maintenancePosition('2026-03-02', '2026-03-30', restarts)).toEqual({ block: 1, position: 3 })
        expect(maintenancePosition('2026-03-02', '2026-04-06', restarts)).toEqual({ block: 2, position: 0 })
    })

    it('reads restarts and the legacy rhythm_from, sorted and once each', () => {
        expect(rhythmRestarts(undefined)).toEqual([])
        expect(rhythmRestarts({ rhythm_from: '2026-03-09' })).toEqual(['2026-03-09'])
        expect(rhythmRestarts({ restarts: ['2026-03-30', '2026-03-09'], rhythm_from: '2026-03-09' })).toEqual(['2026-03-09', '2026-03-30'])
    })

    it('adds a restart, keeping the earlier ones and every other adjustment, and drops rhythm_from', () => {
        const hold = { from_week: '2026-03-02', until_week: '2026-03-09', km: 22, long_km: 10 }
        expect(withRestart({ rhythm_from: '2026-03-09', hold }, '2026-03-30')).toEqual({ hold, restarts: ['2026-03-09', '2026-03-30'] })
        expect(withRestart(undefined, '2026-03-30')).toEqual({ restarts: ['2026-03-30'] })
    })
})
```

In `src/utils/running/plan/catalogue.test.ts` line 171, change the last argument `'2026-03-02'` to
`['2026-03-02']`.

In `src/utils/running/plan/invariants.test.ts` line 190, change `rhythm_from: '2027-03-08'` to
`restarts: ['2027-03-08']`.

In `src/utils/running/coach/ops.test.ts`:
- line 160: `expect(cut.adjustments).toEqual({ rhythm_from: '2026-03-23' })` becomes
  `expect(cut.adjustments).toEqual({ restarts: ['2026-03-23'] })`;
- add, after that test:

```ts
    it('keeps an earlier restart when it restarts the rhythm again (W15)', () => {
        // A restart before the plan's start is kept in the list but ignored by the rhythm, so the fixture's rows still hold.
        const ctx = context({ plan: { ...context().plan, adjustments: { restarts: ['2026-02-23'] } } })
        expect(planReviewOps(out(op({ op: 'cutback_next_week' })), ctx).adjustments).toEqual({ restarts: ['2026-02-23', '2026-03-23'] })
    })
```

In `src/utils/running/coach/review-db.test.ts`, lines 113 and 138, change
`{ rhythm_from: '2026-11-09' }` to `{ restarts: ['2026-11-09'] }`.

The tests in `generate.test.ts` (line 275), `save.test.ts` (228), `chart.test.ts` (58) and
`view.test.ts` (131) still build `adjustments: { rhythm_from: … }`. Leave them: they now prove that
a production row holding Wave 3's key still works.

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running`
Expected: FAIL. `rhythmRestarts` and `withRestart` are not exported, array arguments are not read,
and the stored adjustments still say `rhythm_from`.

- [ ] **Step 3: Implement**

In `src/utils/running/plan/types.ts`, replace `PlanAdjustments` with:

```ts
/**
 * `running_plans.adjustments` (Wave 3 R2, Wave 4 W14, W15): what every later regeneration keeps. '{}'
 * when nothing is adjusted. `restarts` holds every cutback restart; `rhythm_from` is Wave 3's single
 * restart, still read on rows written before Wave 4 and never written again.
 */
export type PlanAdjustments = { hold?: HoldAdjustment; restarts?: string[]; rhythm_from?: string; after_race?: AfterRaceAdjustment }
```

In `src/utils/running/plan/phases.ts`:
- add `PlanAdjustments` to the type import from `./types`;
- replace `rhythmIndex`, `raceWeeks`' signature and restart flag, and `maintenancePosition` with:

```ts
/** W15: every cutback restart the plan holds, Wave 3's single rhythm_from included, sorted and once each. */
export function rhythmRestarts(adjustments: PlanAdjustments | undefined): string[] {
    const all = [...(adjustments?.restarts ?? []), ...(adjustments?.rhythm_from ? [adjustments.rhythm_from] : [])]
    return [...new Set(all)].sort()
}

/** W15: the adjustments with one more restart. Earlier restarts and every other key stay; rhythm_from becomes restarts. */
export function withRestart(adjustments: PlanAdjustments | undefined, week: string): PlanAdjustments {
    const next: PlanAdjustments = { ...(adjustments ?? {}), restarts: rhythmRestarts({ ...adjustments, restarts: [...(adjustments?.restarts ?? []), week] }) }
    delete next.rhythm_from
    return next
}

/** The restarts that count for a plan starting on `startWeek`: those on or after it (a restart before the start is ignored). */
function counted(startWeek: string, restarts: readonly string[]): string[] {
    return [...new Set(restarts.filter(r => r >= startWeek))].sort()
}

/**
 * The index the cutback rhythm counts `week` by (§6.7): weeks since the
 * plan's start. A restart (cutback_next_week, Wave 3 R2) is the fourth week of
 * its rhythm, a cutback, and the weeks after it count on from there. The
 * latest restart on or before `week` governs it (Wave 4 W15); with none, the
 * plan's start does.
 */
export function rhythmIndex(startWeek: string, week: string, restarts: readonly string[] = []): number {
    const latest = counted(startWeek, restarts).filter(r => r <= week).at(-1)
    if (latest) return weeksBetween(latest, week) + CUTBACK_EVERY_WEEKS - 1
    return weeksBetween(startWeek, week)
}
```

  In `raceWeeks`, change the last parameter to `restarts: readonly string[] = []`, pass `restarts`
  to `rhythmIndex`, and replace `week_start === rhythmFrom` with `restarts.includes(week_start)`.

```ts
/**
 * A maintenance week's place in its four-week block, counted from the plan's
 * start week. A restart (Wave 3 R2) is position 3 of the block it falls in,
 * which ends there; the next block starts the week after. With several
 * restarts (Wave 4 W15), the latest one on or before the week governs it, and
 * its own place is found through the restarts before it.
 */
export function maintenancePosition(startWeek: string, weekStart: string, restarts: readonly string[] = []): { block: number; position: number } {
    const all = counted(startWeek, restarts)
    const latest = all.filter(r => r <= weekStart).at(-1)
    if (latest) {
        const restart = maintenancePosition(startWeek, latest, all.filter(r => r < latest))
        const offset = weeksBetween(latest, weekStart) + MAINTENANCE_BLOCK_WEEKS - 1
        return { block: restart.block + Math.floor(offset / MAINTENANCE_BLOCK_WEEKS), position: offset % MAINTENANCE_BLOCK_WEEKS }
    }
    const index = weeksBetween(startWeek, weekStart)
    return { block: Math.floor(index / MAINTENANCE_BLOCK_WEEKS), position: index % MAINTENANCE_BLOCK_WEEKS }
}
```

The recursion is safe: a restart's own position is computed with only the restarts strictly before
it, which has `latest` before the restart itself. The base case is no restart at all.

In `src/utils/running/plan/maintenance.ts`, `blockEnd`'s last parameter becomes
`restarts: readonly string[] = []`, passed to `maintenancePosition`.

In `src/utils/running/plan/invariants.ts`:
- line 16: replace `rhythm_from?: string | null` with `restarts?: readonly string[]`;
- line 76: pass `ctx.plan.restarts ?? []` instead of `ctx.plan.rhythm_from ?? null`.

In `src/utils/running/plan/generate.ts`, import `rhythmRestarts` from `./phases`, then:
- line 134: pass `rhythmRestarts(plan.adjustments)` to `raceWeeks`;
- line 213: in the invariants context, replace `rhythm_from: plan.adjustments?.rhythm_from ?? null`
  with `restarts: rhythmRestarts(plan.adjustments)`;
- in `maintenanceLayout`, replace `const rhythm = input.plan.adjustments?.rhythm_from ?? null` with
  `const restarts = rhythmRestarts(input.plan.adjustments)`. Pass `restarts` wherever `rhythm` was
  passed: `maintenancePosition` (three calls, Task 3's `afterRaceBlock` included) and `blockEnd`.
  Replace `maintenanceChoice(type, position, week === rhythm)` with
  `maintenanceChoice(type, position, restarts.includes(week))`.

In `src/utils/running/coach/ops.ts`:
- import `rhythmRestarts` and `withRestart` from `@/utils/running/plan/phases`;
- line 221 becomes
  `adjustments = withRestart(adjustments ?? plan.adjustments, next)`;
- line 277: replace `rhythm_from: plan.adjustments?.rhythm_from ?? null` with
  `restarts: rhythmRestarts(plan.adjustments)`.

In `src/utils/running/coach/brief.ts` line 129, `src/utils/running/tab/view.ts` lines 150 and 189,
and `src/utils/running/tab/chart.ts` line 60, replace `plan.adjustments?.rhythm_from ?? null` with
`rhythmRestarts(plan.adjustments)`, importing it from `@/utils/running/plan/phases`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx tsc --noEmit`, then `grep -rn "rhythm_from" src --include=*.ts | grep -v test`, then
`npx vitest run src/utils/running`.
Expected:
- tsc: clean;
- grep: only `types.ts` (the legacy key) and `phases.ts` (`rhythmRestarts` and `withRestart`);
- tests: all pass, the stack-backed `review-db.test.ts` included (check `docker ps`).

- [ ] **Step 5: Commit**

```bash
git add src/utils/running
git commit -m "fix(running): a second cutback restart keeps the first"
```

---

### Task 5: The review's writes fit inside its slice (W16)

**Files:**
- Modify: `src/utils/running/coach/review.ts:31-33,166`
- Test: `src/utils/running/coach/review.test.ts`

**Interfaces:**
- Produces: `REVIEW_WRITE_RESERVE_MS = 10_000` exported from `review.ts`, beside `REVIEW_SLICE_MS`.
  The stage's slice constants live in `coach/` (Wave 3 Global Constraints).

- [ ] **Step 1: Write the failing test**

In `src/utils/running/coach/review.test.ts`:
- add `REVIEW_WRITE_RESERVE_MS` to the import from `./review`, and
  `import { REVIEW_ATTEMPT_MS } from './call'`;
- in `'reviews: signals onto the workout first, then one call in the 60 s slice, …'`, replace
  `expect(deadline).toBe(NOW.getTime() + REVIEW_SLICE_MS)` with:

```ts
        // W16: the writes after the call are kept inside the slice.
        expect(deadline).toBe(NOW.getTime() + REVIEW_SLICE_MS - REVIEW_WRITE_RESERVE_MS)
```

- append inside the same `describe`:

```ts
    it('still leaves one full attempt inside the slice after the write reserve (W16)', () => {
        expect(REVIEW_SLICE_MS - REVIEW_WRITE_RESERVE_MS).toBeGreaterThanOrEqual(REVIEW_ATTEMPT_MS)
    })
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run src/utils/running/coach/review.test.ts`
Expected: FAIL: `REVIEW_WRITE_RESERVE_MS` is not exported.

- [ ] **Step 3: Implement**

In `src/utils/running/coach/review.ts`, after `COACH_RESERVE_MS`:

```ts
/** Wave 4 W16: the part of the review's slice kept for the writes after the call (the operations and the stamps). */
export const REVIEW_WRITE_RESERVE_MS = 10_000
```

Replace the call line:

```ts
    const result = await deps.call(brief, output => validateReviewOps(output, ctx), started + REVIEW_SLICE_MS)
```

with:

```ts
    // W16: the call ends early enough for the writes after it to fit inside the slice, so the Morning Coach's reserve holds.
    const result = await deps.call(brief, output => validateReviewOps(output, ctx), started + REVIEW_SLICE_MS - REVIEW_WRITE_RESERVE_MS)
```

Leave the skip check (`args.deadline - started < REVIEW_SLICE_MS + COACH_RESERVE_MS`) unchanged.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running/coach`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/coach/review.ts src/utils/running/coach/review.test.ts
git commit -m "fix(running): the review's writes fit inside its time slice"
```

---

### Task 6: The review card names the day, and never loses the latest review (W17, W18)

**Files:**
- Modify: `src/utils/running/tab/review.ts:18-21,85-101`
- Modify: `src/utils/running/tab/view.ts:227`
- Modify: `src/utils/running/tab/load.ts:47-58`
- Test: `src/utils/running/tab/review.test.ts`, `src/utils/running/tab/load.test.ts`

**Interfaces:**
- Produces:
  - `REVIEW_STATUS_LINE: Record<'skipped_budget' | 'failed_retryable', (day: string) => string>`;
  - `reviewDay(startedAt: string, today: string, timezone: string): string`, which returns
    `"Today's"`, `"Yesterday's"` or `"<Weekday>'s"`;
  - `reviewView(rows, workouts, timezone, today)`, with the new fourth parameter.

- [ ] **Step 1: Write the failing tests**

In `src/utils/running/tab/review.test.ts`:
- add `reviewDay` to the import;
- add `const TODAY = '2026-11-22'` under `TZ`;
- in every `reviewView(...)` call, add `TODAY` as the fourth argument;
- replace the test `'adds a status line when a later run was skipped or failed, …'` with:

```ts
    it('adds a status line naming the day when a later run was skipped or failed, and shows only that before any review ran (W17)', () => {
        const rows = [row({ status: 'failed_retryable', summary: null, started_at: '2026-11-22T06:10:00Z' }), row({})]
        expect(reviewView(rows, WORKOUTS, TZ, TODAY)).toMatchObject({
            summary: 'A good week.',
            status: "Today's review couldn't finish. It runs again when the coach next plans, or when you tap Review my run.",
        })
        expect(reviewView([row({ status: 'skipped_budget', summary: null })], WORKOUTS, TZ, TODAY)).toEqual({
            when: null, summary: null, changes: [], status: REVIEW_STATUS_LINE.skipped_budget("Yesterday's"),
        })
    })

    it('names the day a review ran in the planner timezone (W17)', () => {
        expect(reviewDay('2026-11-22T06:10:00Z', TODAY, TZ)).toBe("Today's")
        // 22:30 UTC on the 21st is 00:30 on the 22nd in Helsinki.
        expect(reviewDay('2026-11-21T22:30:00Z', TODAY, TZ)).toBe("Today's")
        expect(reviewDay('2026-11-21T06:10:00Z', TODAY, TZ)).toBe("Yesterday's")
        expect(reviewDay('2026-11-19T06:10:00Z', TODAY, TZ)).toBe("Thursday's")
    })
```

In `src/utils/running/tab/load.test.ts`, append inside the describe:

```ts
    it('keeps the latest review on the card behind any number of newer skipped or failed rows (W18)', async () => {
        // The plan from the earlier test is still there; the review rows below are this test's.
        const done = await admin.from('running_reviews').insert({
            user_id: userId, run_date: '2026-11-20', status: 'done', summary: 'The one that counts.', applied: [], started_at: '2026-11-20T06:00:00Z',
        })
        expect(done.error).toBeNull()
        const failed = await admin.from('running_reviews').insert(Array.from({ length: 6 }, (_, i) => ({
            user_id: userId, run_date: TODAY, status: 'failed_retryable', applied: [], started_at: `${TODAY}T0${i + 1}:00:00Z`,
        })))
        expect(failed.error).toBeNull()
        // The earlier test's done review ("Fine.", today 06:00) is newer than 20 Nov, so delete it first.
        await admin.from('running_reviews').delete().eq('user_id', userId).eq('summary', 'Fine.')

        const view = await loadRunningView(user, userId, TODAY, TZ)
        expect(view.review).toMatchObject({ summary: 'The one that counts.', status: expect.stringContaining("couldn't finish") })
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running/tab/review.test.ts src/utils/running/tab/load.test.ts`
Expected: FAIL. `reviewDay` does not exist, the status line is a string, and the loader's
`limit(5)` returns five failed rows and no summary.

- [ ] **Step 3: Implement**

In `src/utils/running/tab/review.ts`:
- import `addDays` from `@/utils/running/plan/season`;
- replace `REVIEW_STATUS_LINE` with:

```ts
/** W17: the status line names the day the review ran: "Today's", "Yesterday's" or the weekday's. */
export const REVIEW_STATUS_LINE = {
    skipped_budget: (day: string) => `${day} review ran out of time. It runs again when the coach next plans, or when you tap Review my run.`,
    failed_retryable: (day: string) => `${day} review couldn't finish. It runs again when the coach next plans, or when you tap Review my run.`,
} as const

export function reviewDay(startedAt: string, today: string, timezone: string): string {
    const date = formatInTimeZone(startedAt, timezone, 'yyyy-MM-dd')
    if (date === today) return "Today's"
    if (date === addDays(today, -1)) return "Yesterday's"
    return `${formatInTimeZone(startedAt, timezone, 'EEEE')}'s`
}
```

- change `reviewView`'s signature to
  `export function reviewView(rows: readonly ReviewRow[], workouts: readonly WorkoutRef[], timezone: string, today: string): ReviewView`;
- in its body, replace `const pending = … ? newest.status : null` and the return's
  `status: pending ? REVIEW_STATUS_LINE[pending] : null` with:

```ts
    const pending = newest && (newest.status === 'skipped_budget' || newest.status === 'failed_retryable') && (!latest || newest.started_at > latest.started_at)
        ? newest
        : null
```

  and:

```ts
        status: pending ? REVIEW_STATUS_LINE[pending.status as 'skipped_budget' | 'failed_retryable'](reviewDay(pending.started_at, today, timezone)) : null,
```

  Keep the guard `if (!latest && !pending) return null`; it works on the row as it did on the status.

In `src/utils/running/tab/view.ts` line 227:
`review: reviewView(input.reviews, input.workouts, input.timezone, today),`.

In `src/utils/running/tab/load.ts`, replace `loadReviews` with:

```ts
/**
 * The two rows the card needs (R21, Wave 4 W18): the newest of the four statuses, for the status line,
 * and the latest review that ran, for the summary. Read separately, so newer skipped or failed rows
 * never push the latest review out of a shared limit. Newest first.
 */
async function loadReviews(supabase: SupabaseClient, userId: string): Promise<ReviewRow[]> {
    const read = (statuses: string[]) => supabase
        .from('running_reviews')
        .select('status, summary, applied, started_at')
        .eq('user_id', userId)
        .in('status', statuses)
        .order('started_at', { ascending: false })
        .limit(1)
    const [newest, latest] = await Promise.all([
        read(['done', 'failed_final', 'skipped_budget', 'failed_retryable']),
        read(['done', 'failed_final']),
    ])
    if (newest.error) throw new Error(`running_reviews read: ${newest.error.code}`)
    if (latest.error) throw new Error(`running_reviews read: ${latest.error.code}`)
    const first = (newest.data ?? []) as ReviewRow[]
    const ran = (latest.data ?? []) as ReviewRow[]
    // When the newest row is itself the latest review, one row says it all.
    return first.length > 0 && (first[0].status === 'done' || first[0].status === 'failed_final') ? first : [...first, ...ran]
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx tsc --noEmit` and `npx vitest run src/utils/running/tab src/app/plan/running`
Expected: PASS, the stack-backed `load.test.ts` included. That suite's existing M6 test, which
fails every `running_reviews` query, still passes: both reads fail, the loader throws, and the tab
catches it.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/tab/review.ts src/utils/running/tab/review.test.ts src/utils/running/tab/view.ts src/utils/running/tab/load.ts src/utils/running/tab/load.test.ts
git commit -m "fix(running): the review card names the day, and keeps the latest review"
```

---

### Task 7: The watch's columns, and a trigger that ignores them (§10.6, W2)

**Files:**
- Create: `supabase/migrations/20261122000000_planned_sessions_garmin_workout.sql`
- Modify: `src/utils/planner/agent/types.ts:88-106` (`PLAN_ROW_COLUMNS`, `PlanRow`)
- Test: `src/utils/planner/planned-sessions-touch.test.ts` (new, stack-backed)

**Interfaces:**
- Produces:
  - **`planned_sessions`** columns `garmin_workout_id bigint`, `garmin_schedule_id bigint` and
    `garmin_synced_at timestamptz`, all nullable;
  - **`planner_runs.watch_synced`**, a nullable `boolean`;
  - **`PlanRow.garmin_workout_id?: number | null`**, which `PLAN_ROW_COLUMNS` now selects. It is
    optional, so the many hand-built `PlanRow` fixtures in the planner's tests need no change.

- [ ] **Step 1: Make sure the local stack is up**

Run: `docker ps --format '{{.Names}}' | grep supabase_db_Sport-tracker`
If nothing prints, start Docker Desktop, then:
`npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`.
The API is on 55321 and the database on 55322 (AGENTS.md).

- [ ] **Step 2: Write the failing test**

Create `src/utils/planner/planned-sessions-touch.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'

const stackIsUp = await checkStackIsUp()
/** Long enough that a second now() is a different microsecond. */
const tick = () => new Promise(resolve => setTimeout(resolve, 20))

/**
 * Spec §10.6 and Wave 4 W2: the updated_at trigger ignores both reconciles'
 * bookkeeping. If it did not, every stamp would mark its row changed and the
 * next reconcile would recreate every workout and re-patch every event.
 */
describe.skipIf(!stackIsUp)("planned_sessions.updated_at ignores the reconciles' bookkeeping", () => {
    const admin = makeAdminClient()
    const email = `planned-touch-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let rowId = ''

    async function updatedAt(): Promise<string> {
        const { data, error } = await user.from('planned_sessions').select('updated_at').eq('id', rowId).single()
        expect(error).toBeNull()
        return data!.updated_at as string
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const runId = await addActivityType(admin, userId, 'Run', 'RUN')
        const { data, error } = await user.from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, planned_date: '2026-11-24', planned_time: '07:00', source: 'agent', title: 'Easy 6 km' })
            .select('id').single()
        expect(error).toBeNull()
        rowId = data!.id as string
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('leaves updated_at alone when only the watch or the calendar records its own work', async () => {
        const before = await updatedAt()
        await tick()
        const watch = await user.from('planned_sessions')
            .update({ garmin_workout_id: 9001, garmin_schedule_id: 9002, garmin_synced_at: before })
            .eq('id', rowId).eq('user_id', userId)
        expect(watch.error).toBeNull()
        await tick()
        const calendar = await user.from('planned_sessions')
            .update({ google_event_id: 'evt-1', google_synced_at: before })
            .eq('id', rowId).eq('user_id', userId)
        expect(calendar.error).toBeNull()
        expect(await updatedAt()).toBe(before)
    })

    it('bumps updated_at when the session itself changes', async () => {
        const before = await updatedAt()
        await tick()
        const { error } = await user.from('planned_sessions').update({ title: 'Easy 7 km' }).eq('id', rowId).eq('user_id', userId)
        expect(error).toBeNull()
        expect(Date.parse(await updatedAt())).toBeGreaterThan(Date.parse(before))
    })

    it('gives planner_runs a watch_synced flag', async () => {
        const { error } = await user.from('planner_runs').insert({
            user_id: userId, run_date: '2026-11-22', trigger: 'manual', status: 'done', watch_synced: false, started_at: new Date().toISOString(),
        })
        expect(error).toBeNull()
    })
})
```

- [ ] **Step 3: Run the test to verify it fails**

Run: `npx vitest run src/utils/planner/planned-sessions-touch.test.ts`
Expected: FAIL. PostgREST rejects the unknown columns (`PGRST204`). If the suite reports
"skipped", the stack is down: go back to Step 1.

- [ ] **Step 4: Write the migration**

Create `supabase/migrations/20261122000000_planned_sessions_garmin_workout.sql`:

```sql
-- The watch's bookkeeping (docs/superpowers/specs/2026-11-19-running-plan-design.md §10.6;
-- Wave 4 plan decision W2). On planned_sessions:
--   garmin_workout_id  - the Garmin workout this run session was sent as
--   garmin_schedule_id - the schedule entry that puts it on its day. Deleting a workout leaves
--                        its schedule entry behind, so the reconcile deletes the entry first and
--                        needs its id
--   garmin_synced_at   - the row's own updated_at that the workout matches
-- On planner_runs:
--   watch_synced       - NULL when there was nothing to send, false when the watch reconcile
--                        failed (spec §10.4)
--
-- The updated_at trigger ignores the three planned_sessions columns, as it already ignores
-- google_event_id and google_synced_at. Without that, each bookkeeping write would mark its
-- row changed, and every reconcile would recreate every workout.
--
-- RLS intent: unchanged. planned_sessions' and planner_runs' ownership policies
-- (auth.uid() = user_id) and their table-wide grants cover the new columns. Nothing here adds a
-- grant, a policy or a SECURITY DEFINER function.

ALTER TABLE public.planned_sessions
    ADD COLUMN IF NOT EXISTS garmin_workout_id BIGINT,
    ADD COLUMN IF NOT EXISTS garmin_schedule_id BIGINT,
    ADD COLUMN IF NOT EXISTS garmin_synced_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.planner_runs ADD COLUMN IF NOT EXISTS watch_synced BOOLEAN;

CREATE OR REPLACE FUNCTION public.planned_sessions_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    -- Compare everything except the bookkeeping columns: the calendar's (google_event_id,
    -- google_synced_at) and the watch's (garmin_workout_id, garmin_schedule_id,
    -- garmin_synced_at). If only those changed, this UPDATE is a reconcile recording its own
    -- work, and must not look like a content change to the next reconcile.
    IF (to_jsonb(NEW) - 'updated_at' - 'google_event_id' - 'google_synced_at'
                      - 'garmin_workout_id' - 'garmin_schedule_id' - 'garmin_synced_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'updated_at' - 'google_event_id' - 'google_synced_at'
                      - 'garmin_workout_id' - 'garmin_schedule_id' - 'garmin_synced_at') THEN
        NEW.updated_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
END;
$fn$;
```

The trigger itself (`planned_sessions_touch_updated_at`, from `20260929000400`) already calls this
function. Replacing the function is enough, and it is idempotent.

- [ ] **Step 5: Replay every migration and run the test**

Run: `npx supabase db reset` (bare: local only, never with `--linked`).
Expected: every migration replays from an empty database, the new one last, and the seed loads.

Run: `npx vitest run src/utils/planner/planned-sessions-touch.test.ts`
Expected: PASS, 3 tests, none skipped.

- [ ] **Step 6: Select the new column with every plan row**

In `src/utils/planner/agent/types.ts`:
- append `, garmin_workout_id` to `PLAN_ROW_COLUMNS`;
- in `PlanRow`, after `running_workout_id`, add:

```ts
    /** Wave 4: the Garmin workout this session was sent as (W3: a row holding one is cancelled, never deleted, by retirePlanRows). */
    garmin_workout_id?: number | null
```

Run: `npx tsc --noEmit` and `npx vitest run src/utils/planner`
Expected: PASS. A test that `toEqual`s a whole row read through `PLAN_ROW_COLUMNS` now sees
`garmin_workout_id: null`. If one fails for that reason only, add `garmin_workout_id: null` to its
expected object, and list the tests you changed in the commit message.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261122000000_planned_sessions_garmin_workout.sql src/utils/planner/planned-sessions-touch.test.ts src/utils/planner/agent/types.ts
git commit -m "feat(watch): planned_sessions remembers its Garmin workout; the trigger ignores it"
```

---

### Task 8: A cancelled row waits for both reconciles (W3)

**Files:**
- Modify: `src/utils/planner/plan-rows.ts` (both functions)
- Modify: `src/utils/planner/agent/apply.ts:23-27`
- Modify: `src/utils/planner/calendar-sync.ts` (the file comment, and step A, lines 57–75)
- Test: `src/utils/planner/plan-rows.test.ts`, `src/utils/planner/calendar-sync.test.ts`

**Interfaces:**
- Consumes: `PlanRow.garmin_workout_id` (Task 7).
- Produces:
  - `RetiringRow = { id: string; google_event_id: string | null; garmin_workout_id?: number | null }`,
    exported from `plan-rows.ts`;
  - `retirePlanRows(supabase, userId, rows: RetiringRow[])`, which cancels a row holding an event
    **or** a workout and deletes only a row holding neither;
  - in the calendar reconcile's step A, a cancelled row is deleted only when `garmin_workout_id` is
    null. Otherwise only its event goes, and `google_event_id` and `google_synced_at` are cleared.

- [ ] **Step 1: Write the failing tests**

In `src/utils/planner/plan-rows.test.ts`, append inside the describe:

```ts
    it('only cancels a row that holds a watch workout, even with no calendar event (W3)', async () => {
        const withWorkout = await addRow({ planned_date: '2026-10-07', garmin_workout_id: 501 })
        const plain = await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanRows(user, userId, [
            { id: withWorkout, google_event_id: null, garmin_workout_id: 501 },
            { id: plain, google_event_id: null, garmin_workout_id: null },
        ])).toEqual({})

        expect(await rows()).toEqual([{ id: withWorkout, planned_date: '2026-10-07', source: 'manual', status: 'cancelled' }])
    })

    it('retirePlanFrom sees the watch workout too (W3)', async () => {
        const withWorkout = await addRow({ planned_date: '2026-10-07', garmin_workout_id: 502 })
        await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanFrom(user, userId, '2026-10-06')).toEqual({})

        expect(await rows()).toEqual([{ id: withWorkout, planned_date: '2026-10-07', source: 'manual', status: 'cancelled' }])
    })
```

In `src/utils/planner/calendar-sync.test.ts`, append inside the describe:

```ts
    it('keeps a cancelled row that still holds a watch workout, removing only its event (W3)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const eventId = (await row(id))!.google_event_id
        await user.from('planned_sessions').update({ status: 'cancelled', garmin_workout_id: 77 }).eq('id', id)
        const waiting = await addRow({ planned_date: '2026-10-08', planned_time: '07:00', source: 'agent', status: 'cancelled', garmin_workout_id: 78 })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })
        expect(google.events.has(eventId)).toBe(false)
        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: null, google_synced_at: null, garmin_workout_id: 77 })
        expect(await row(waiting)).toMatchObject({ status: 'cancelled', google_event_id: null, garmin_workout_id: 78 })
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/planner/plan-rows.test.ts src/utils/planner/calendar-sync.test.ts`
Expected: FAIL. The row holding a workout is deleted, by `retirePlanRows` and by step A alike.

- [ ] **Step 3: Implement**

Replace `src/utils/planner/plan-rows.ts`'s `retirePlanRows` and its comment with:

```ts
/** A row on its way out of the plan, with whatever still points at it from outside. */
export type RetiringRow = { id: string; google_event_id: string | null; garmin_workout_id?: number | null }

/**
 * Takes rows out of the plan (spec §5.2, deviation D12; running plan Wave 4 W3).
 *
 * A row with a calendar event or a watch workout is marked 'cancelled': it has
 * to survive until each reconcile has removed its own copy, and the last one to
 * finish deletes the row (syncPlanToCalendar for the event, syncWorkoutsToGarmin
 * for the workout). A row with neither has nothing left to clean up and is
 * deleted now. Otherwise, for a user with no Google connection, cancelled rows
 * would accumulate forever, since no reconcile runs for them.
 *
 * Both statements filter on user_id as well as id (AGENTS.md multi-user
 * rule 3). Errors carry a step and a code, never a row.
 */
export async function retirePlanRows(
    supabase: SupabaseClient,
    userId: string,
    rows: RetiringRow[],
): Promise<{ error?: string }> {
    const held = (row: RetiringRow) => row.google_event_id !== null || (row.garmin_workout_id ?? null) !== null
    const withCopy = rows.filter(held).map(row => row.id)
    const withoutCopy = rows.filter(row => !held(row)).map(row => row.id)

    if (withCopy.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .update({ status: 'cancelled' })
            .in('id', withCopy)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions cancel: ${error.code}` }
    }

    if (withoutCopy.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .delete()
            .in('id', withoutCopy)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions delete: ${error.code}` }
    }

    return {}
}
```

In `retirePlanFrom`, change `.select('id, google_event_id')` to
`.select('id, google_event_id, garmin_workout_id')`.

In `src/utils/planner/agent/apply.ts`, replace the `retirePlanRows` call's mapping with:

```ts
        diff.cancel.map(id => ({
            id,
            google_event_id: byId.get(id)?.google_event_id ?? null,
            garmin_workout_id: byId.get(id)?.garmin_workout_id ?? null,
        })),
```

In `src/utils/planner/calendar-sync.ts`:
- in the file comment, replace the line pair
  `A. every cancelled row: delete its event (404/410 = already gone), then` / `the row;` with:

```
 *   A. every cancelled row: delete its event (404/410 = already gone), then
 *      the row, unless the row still holds a watch workout (running plan
 *      Wave 4 W3): then only its event id is cleared, and the watch
 *      reconcile deletes the row once its workout is gone;
```

- replace step A (the `cancelled` read and its loop) with:

```ts
        // A. Cancelled rows. A row still holding a watch workout loses only its event (W3).
        const { data: cancelled, error: cancelledError } = await supabase
            .from('planned_sessions')
            .select('id, google_event_id, garmin_workout_id')
            .eq('user_id', userId)
            .eq('status', 'cancelled')
        if (cancelledError) return fail(`planned_sessions read: ${cancelledError.code}`)

        for (const row of cancelled ?? []) {
            if (row.google_event_id) {
                const removed = await deleteCalendarEvent(token, row.google_event_id)
                if (!removed.ok) return fail(`calendar delete: ${removed.status}`)
                counts.deleted += 1
            }
            if (row.garmin_workout_id === null) {
                const { error } = await supabase.from('planned_sessions').delete().eq('id', row.id).eq('user_id', userId)
                if (error) return fail(`planned_sessions delete: ${error.code}`)
            } else if (row.google_event_id) {
                const { error } = await supabase
                    .from('planned_sessions')
                    .update({ google_event_id: null, google_synced_at: null })
                    .eq('id', row.id)
                    .eq('user_id', userId)
                if (error) return fail(`planned_sessions stamp: ${error.code}`)
            }
        }
```

  Keep the comment's existing explanation of `deleteCalendarEvent`'s 404/410 handling.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/planner`
Expected: PASS, none of the stack-backed suites skipped. The existing
`'deletes cancelled rows and their events; …'` still deletes all three rows, since none holds a
workout.

- [ ] **Step 5: Commit**

```bash
git add src/utils/planner/plan-rows.ts src/utils/planner/plan-rows.test.ts src/utils/planner/agent/apply.ts src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts
git commit -m "fix(planner): a cancelled session waits until the watch has removed its workout"
```

---

### Task 9: The payload: a workout as Garmin's JSON (§10.3, W5–W7)

**Files:**
- Modify: `src/utils/running/plan/constants.ts` (append the watch's two payload numbers)
- Modify: `src/utils/running/plan/render.ts` (extract `softenedStep`, add `isSoftenedSession`)
- Modify: `src/utils/running/coach/review.ts:98` (use `isSoftenedSession`)
- Create: `src/utils/garmin/workout-payload.ts`
- Test: `src/utils/garmin/workout-payload.test.ts`, golden file
  `src/utils/garmin/__fixtures__/watch-payloads.golden.json` (written by the first run)

**Interfaces:**
- Consumes: `Structure`, `Step`, `SegmentLabel`, `WorkoutKind`, `Environment` (`plan/types.ts`),
  `formatPace` and `SOFTENED_PREFIX` (`plan/render.ts`).
- Produces:
  - **`render.ts`:**
    - `softenedStep(structure: Structure, minutes: number): Step`;
    - `isSoftenedSession(session: { intensity: string | null; notes: string | null }): boolean`.
  - **`workout-payload.ts`:**
    - `WORKOUT_NAME_PREFIX = 'ST · '`;
    - `PayloadWorkout = { id: string; kind: WorkoutKind; environment: Environment; structure: Structure; title: string; est_minutes: number }`;
    - `PayloadSession = { title: string | null; notes: string | null; intensity: string | null; duration_minutes: number | null }`;
    - `GarminWorkout`, `GarminExecutableStep`, `GarminRepeatGroup`, the payload types;
    - `toGarminWorkout(workout: PayloadWorkout, session: PayloadSession): GarminWorkout`, which
      throws `Error('workout <id>: no step to run')` when nothing is left to run.
  - **`constants.ts`:** `EASY_HR_RANGE_BPM = 20` and `PACE_TARGET_TOLERANCE_S = 5`.

- [ ] **Step 1: Extract the softened step (a refactor, covered by the existing tests)**

In `src/utils/running/plan/render.ts`, replace `renderSoftened` with:

```ts
/**
 * The one easy step a softened session runs (Wave 2c C5): `minutes` at the
 * workout's own easy target (its steady part, else its warm-up or cool-down).
 * The watch sends the same step (Wave 4 W6), so the notes and the watch agree.
 */
export function softenedStep(structure: Structure, minutes: number): Step {
    const steps = structure.segments.flatMap(segment => segment.steps)
    const easy = steps.find(s => s.kind === 'steady') ?? steps.find(s => s.kind === 'warmup' || s.kind === 'cooldown')
    const step: Step = { kind: 'steady', seconds: minutes * 60 }
    if (easy?.pace_s_per_km) step.pace_s_per_km = easy.pace_s_per_km
    if (easy?.speed_kmh !== undefined) step.speed_kmh = easy.speed_kmh
    if (easy?.hr_max !== undefined) step.hr_max = easy.hr_max
    return step
}

/** A session the Morning Coach softened (Wave 2c C5): its intensity is easy and its notes open with SOFTENED_PREFIX (Wave 3 R11). */
export function isSoftenedSession(session: { intensity: string | null; notes: string | null }): boolean {
    return session.intensity === 'easy' && (session.notes ?? '').startsWith(SOFTENED_PREFIX)
}

/**
 * A run the Morning Coach softened (running plan spec §8, Wave 2c plan
 * decision C5): an easy run of `minutes`, steered by the workout's own easy
 * target, headed "Softened by your coach".
 */
export function renderSoftened(workout: RenderableWorkout & { title: string }, minutes: number): { title: string; notes: string } {
    const step = softenedStep(workout.structure, minutes)
    const sentences = [`${SOFTENED_PREFIX} from ${workout.title}.`]
    if (workout.environment === 'treadmill') sentences.push(`Treadmill, ${TREADMILL_INCLINE_PCT}% incline.`)
    sentences.push(`${formatAmount(step)} easy${easyTargets(step)}.`)
    return { title: clamp(`Easy ${minutes} min`, TITLE_MAX), notes: clamp(sentences.join(' '), NOTES_MAX) }
}
```

`SOFTENED_PREFIX` must be declared before `isSoftenedSession` uses it at call time. It is a `const`
at module level above `renderSoftened` already; keep it above both functions.

In `src/utils/running/coach/review.ts`:
- delete the line
  `const isSoftened = (session: ReviewSession) => session.intensity === 'easy' && (session.notes ?? '').startsWith(SOFTENED_PREFIX)`;
- replace its one use, `isSoftened(session)`, with `isSoftenedSession(session)`;
- in the imports, replace `SOFTENED_PREFIX` with `isSoftenedSession` from
  `@/utils/running/plan/render`.

Run: `npx vitest run src/utils/running src/utils/planner`
Expected: PASS, unchanged. This step changes no behaviour.

- [ ] **Step 2: Write the failing tests**

Create `src/utils/garmin/workout-payload.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { longStructure, qualityStructure, raceStructure, timeTrialStructure, easyStructure, type StructureContext } from '@/utils/running/plan/structure'
import type { Structure } from '@/utils/running/plan/types'
import { buildZones } from '@/utils/running/plan/zones'
import accepted from './__fixtures__/workout-accepted.json'
import { toGarminWorkout, type PayloadSession, type PayloadWorkout } from './workout-payload'

const RUNNING = { sportTypeId: 1, sportTypeKey: 'running' }
const HR_ZONE = { workoutTargetTypeId: 4, workoutTargetTypeKey: 'heart.rate.zone' }
const PACE_ZONE = { workoutTargetTypeId: 6, workoutTargetTypeKey: 'pace.zone' }
const NO_TARGET = { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' }
const TIME = { conditionTypeId: 2, conditionTypeKey: 'time' }
const DISTANCE = { conditionTypeId: 3, conditionTypeKey: 'distance' }

const FOUR_BY_FOUR: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [171, 180], pace_s_per_km: [265, 265] }, { kind: 'recover', seconds: 180 }] },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152 }] },
    ],
}
const workout = (over: Partial<PayloadWorkout> = {}): PayloadWorkout =>
    ({ id: 'w1', kind: 'intervals', environment: 'outdoor', structure: FOUR_BY_FOUR, title: '4×4 min', est_minutes: 45, ...over })
const session = (over: Partial<PayloadSession> = {}): PayloadSession =>
    ({ title: '4×4 min', notes: '2 km easy (≤ 152 bpm). 4 × 4 min at 171–180 bpm, 3 min easy jog. 1.5 km easy.', intensity: 'hard', duration_minutes: 45, ...over })
const stepsOf = (payload: ReturnType<typeof toGarminWorkout>) => payload.workoutSegments[0].workoutSteps

describe('toGarminWorkout (§10.3, W5)', () => {
    it('builds a 4×4 the way the spike payload was accepted: warm-up, a repeat group, cool-down, numbered in order', () => {
        expect(toGarminWorkout(workout(), session())).toEqual({
            workoutName: 'ST · 4×4 min',
            description: '2 km easy (≤ 152 bpm). 4 × 4 min at 171–180 bpm, 3 min easy jog. 1.5 km easy.',
            sportType: RUNNING,
            workoutSegments: [{
                segmentOrder: 1,
                sportType: RUNNING,
                workoutSteps: [
                    { type: 'ExecutableStepDTO', stepOrder: 1, stepType: { stepTypeId: 1, stepTypeKey: 'warmup' }, endCondition: DISTANCE, endConditionValue: 2000, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 },
                    {
                        type: 'RepeatGroupDTO', stepOrder: 2, stepType: { stepTypeId: 6, stepTypeKey: 'repeat' }, numberOfIterations: 4, smartRepeat: false,
                        workoutSteps: [
                            { type: 'ExecutableStepDTO', stepOrder: 3, stepType: { stepTypeId: 3, stepTypeKey: 'interval' }, endCondition: TIME, endConditionValue: 240, targetType: HR_ZONE, targetValueOne: 171, targetValueTwo: 180, description: 'Guide pace 4:25/km' },
                            { type: 'ExecutableStepDTO', stepOrder: 4, stepType: { stepTypeId: 4, stepTypeKey: 'recovery' }, endCondition: TIME, endConditionValue: 180, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 },
                        ],
                    },
                    { type: 'ExecutableStepDTO', stepOrder: 5, stepType: { stepTypeId: 2, stepTypeKey: 'cooldown' }, endCondition: DISTANCE, endConditionValue: 1500, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 },
                ],
            }],
        })
    })

    it('uses only the shapes and codes the spike saw Garmin accept', () => {
        const fixture = accepted as { sportType: unknown; workoutSegments: { workoutSteps: { stepType: unknown }[] }[] }
        const payload = toGarminWorkout(workout(), session())
        expect(payload.sportType).toEqual(fixture.sportType)
        const fixtureTypes = JSON.stringify(fixture.workoutSegments[0].workoutSteps.map(s => s.stepType))
        for (const type of [{ stepTypeId: 1, stepTypeKey: 'warmup' }, { stepTypeId: 6, stepTypeKey: 'repeat' }, { stepTypeId: 3, stepTypeKey: 'interval' }, { stepTypeId: 2, stepTypeKey: 'cooldown' }]) {
            expect(fixtureTypes).toContain(JSON.stringify(type))
        }
    })

    it('keeps a 3×10 recovery untargeted, unlike a 4×4 recovery', () => {
        const tempo: Structure = { segments: [{ label: 'Main', repeat: 3, steps: [{ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }] }] }
        const group = stepsOf(toGarminWorkout(workout({ kind: 'tempo', structure: tempo }), session()))[0]
        expect(group).toMatchObject({ type: 'RepeatGroupDTO', numberOfIterations: 3 })
        expect((group as { workoutSteps: unknown[] }).workoutSteps[1]).toMatchObject({ stepType: { stepTypeKey: 'recovery' }, targetType: NO_TARGET })
    })

    it('steers a treadmill 3×10 by HR, with the starting belt speed in the step note', () => {
        const tempo: Structure = { segments: [{ label: 'Main', repeat: 3, steps: [
            { kind: 'work', seconds: 600, hr_range: [158, 166], speed_kmh: 13, incline_pct: 1 },
            { kind: 'recover', seconds: 120, speed_kmh: 9.4, incline_pct: 1 },
        ] }] }
        const [work, recover] = (stepsOf(toGarminWorkout(workout({ kind: 'tempo', environment: 'treadmill', structure: tempo }), session()))[0] as { workoutSteps: unknown[] }).workoutSteps
        expect(work).toMatchObject({ targetType: HR_ZONE, targetValueOne: 158, targetValueTwo: 166, description: 'Start at 13.0 km/h, adjust to HR' })
        expect(recover).toMatchObject({ targetType: NO_TARGET, description: 'Belt 9.4 km/h' })
    })

    it('steers a long finish by HR, then by a pace target 5 s/km either side of goal pace', () => {
        const long: Structure = { segments: [{ label: 'Main', steps: [
            { kind: 'steady', distance_m: 11000, hr_max: 152, pace_s_per_km: [330, 372] },
            { kind: 'work', distance_m: 3000, pace_s_per_km: [284, 284] },
        ] }] }
        const [steady, finish] = stepsOf(toGarminWorkout(workout({ kind: 'long_finish', structure: long }), session()))
        expect(steady).toMatchObject({ stepType: { stepTypeKey: 'interval' }, endCondition: DISTANCE, endConditionValue: 11000, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 })
        // 279 s/km is 3.584 m/s, 289 s/km is 3.460 m/s: the faster bound first, as the spike sent it.
        expect(finish).toMatchObject({ endConditionValue: 3000, targetType: PACE_ZONE, targetValueOne: 3.584, targetValueTwo: 3.46 })
        expect(finish).not.toHaveProperty('description')
    })

    it('turns a treadmill belt speed into a pace target, and names the belt speed', () => {
        const trial: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'work', distance_m: 5000, speed_kmh: 13.6, incline_pct: 1 }] }] }
        // 13.6 km/h is 264.7 s/km: 259.7 and 269.7 s/km are 3.851 and 3.708 m/s.
        expect(stepsOf(toGarminWorkout(workout({ kind: 'time_trial', environment: 'treadmill', structure: trial }), session()))[0])
            .toMatchObject({ targetType: PACE_ZONE, targetValueOne: 3.851, targetValueTwo: 3.708, description: 'Belt 13.6 km/h' })
    })

    it('sends strides untargeted, after an HR-steered easy run', () => {
        const easy: Structure = { segments: [
            { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152, pace_s_per_km: [330, 372] }] },
            { label: 'Strides', repeat: 6, steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
        ] }
        const [run, strides] = stepsOf(toGarminWorkout(workout({ kind: 'easy_strides', structure: easy }), session()))
        expect(run).toMatchObject({ stepOrder: 1, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 })
        expect(strides).toMatchObject({ type: 'RepeatGroupDTO', stepOrder: 2, numberOfIterations: 6 })
        expect((strides as { workoutSteps: unknown[] }).workoutSteps).toEqual([
            expect.objectContaining({ stepOrder: 3, endConditionValue: 20, targetType: NO_TARGET }),
            expect.objectContaining({ stepOrder: 4, endConditionValue: 40, targetType: NO_TARGET }),
        ])
    })

    it('falls back to the E range outdoors and to the belt speed on the treadmill when no HR is known', () => {
        const outdoor: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, pace_s_per_km: [330, 372] }] }] }
        expect(stepsOf(toGarminWorkout(workout({ kind: 'easy', structure: outdoor }), session()))[0])
            .toMatchObject({ targetType: PACE_ZONE, targetValueOne: 3.03, targetValueTwo: 2.688 })
        const treadmill: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', seconds: 2400, speed_kmh: 10.2, incline_pct: 1 }] }] }
        expect(stepsOf(toGarminWorkout(workout({ kind: 'easy', environment: 'treadmill', structure: treadmill }), session()))[0])
            .toMatchObject({ endCondition: TIME, endConditionValue: 2400, targetType: NO_TARGET, description: 'Belt 10.2 km/h' })
    })

    it('sends a softened session as its easy variant: one step of its minutes at the easy cap (W6)', () => {
        const softened = session({ title: 'Easy 30 min', notes: 'Softened by your coach from 4×4 min. 30 min easy (≤ 152 bpm).', intensity: 'easy', duration_minutes: 30 })
        const payload = toGarminWorkout(workout(), softened)
        expect(payload.workoutName).toBe('ST · Easy 30 min')
        expect(stepsOf(payload)).toEqual([{
            type: 'ExecutableStepDTO', stepOrder: 1, stepType: { stepTypeId: 3, stepTypeKey: 'interval' },
            endCondition: TIME, endConditionValue: 1800, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152,
        }])
    })

    it("falls back to the workout's title and leaves the description out without notes", () => {
        const payload = toGarminWorkout(workout(), session({ title: null, notes: null }))
        expect(payload.workoutName).toBe('ST · 4×4 min')
        expect(payload).not.toHaveProperty('description')
    })

    it('drops a step with no length, and refuses a workout with nothing left to run (W7)', () => {
        // A long finish written before W12, whose steady part is 0 m.
        const legacy: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0, hr_max: 152 }, { kind: 'work', distance_m: 5000, pace_s_per_km: [284, 284] }] }] }
        expect(stepsOf(toGarminWorkout(workout({ kind: 'long_finish', structure: legacy }), session()))).toEqual([
            expect.objectContaining({ stepOrder: 1, endConditionValue: 5000, targetType: PACE_ZONE }),
        ])
        const empty: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0 }] }] }
        expect(() => toGarminWorkout(workout({ id: 'w0', structure: empty }), session())).toThrow('workout w0: no step to run')
    })
})

describe('toGarminWorkout golden payloads (§13: a changed payload is a visible diff in review)', () => {
    const zones = buildZones(45, { max: 190, rest: 50, lthr: 172 })
    const outdoor: StructureContext = { zones, environment: 'outdoor', vdot: 45, goalPace: 284 }
    const treadmill: StructureContext = { ...outdoor, environment: 'treadmill' }
    const cases: [string, PayloadWorkout][] = [
        ['4x4 outdoor', workout({ structure: qualityStructure('intervals_4x4', outdoor) })],
        ['3x10 treadmill', workout({ kind: 'tempo', environment: 'treadmill', title: '3×10 min', structure: qualityStructure('tempo_3x10', treadmill) })],
        ['3x3 km at goal pace', workout({ kind: 'race_pace', title: '3×3 km at goal pace', structure: qualityStructure('rp_half_3x3k', outdoor) })],
        ['long finish', workout({ kind: 'long_finish', title: 'Long run 16 km, last 5 km at goal pace', structure: longStructure(16, 5, outdoor) })],
        ['time trial treadmill', workout({ kind: 'time_trial', environment: 'treadmill', title: '5K time trial', structure: timeTrialStructure(treadmill) })],
        ['easy with strides', workout({ kind: 'easy_strides', title: 'Easy 6 km + strides', structure: easyStructure({ km: 6 }, 6, outdoor) })],
        ['race', workout({ kind: 'race', title: 'Race: half marathon', structure: raceStructure('half', 284) })],
    ]

    it('matches the golden file', async () => {
        const payloads = Object.fromEntries(cases.map(([name, w]) => [name, toGarminWorkout(w, session({ title: w.title, notes: `${w.title} notes` }))]))
        await expect(JSON.stringify(payloads, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/watch-payloads.golden.json')
    })
})
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run src/utils/garmin/workout-payload.test.ts`
Expected: FAIL: `./workout-payload` does not exist.

- [ ] **Step 4: Implement**

Append to `src/utils/running/plan/constants.ts`:

```ts
// ── Wave 4: the watch (spec §10) ──
/** §10.3: easy steps and 4×4 recoveries are steered by an HR range of [cap − 20, cap]. */
export const EASY_HR_RANGE_BPM = 20
/** W5: a single pace widens by this many s/km either side into a pace target, so the watch does not alert all the way through. */
export const PACE_TARGET_TOLERANCE_S = 5
```

Create `src/utils/garmin/workout-payload.ts`:

```ts
import { EASY_HR_RANGE_BPM, PACE_TARGET_TOLERANCE_S } from '@/utils/running/plan/constants'
import { formatPace, isSoftenedSession, softenedStep } from '@/utils/running/plan/render'
import type { Environment, SegmentLabel, Step, StepKind, Structure, WorkoutKind } from '@/utils/running/plan/types'

/**
 * A planned run as Garmin's structured-workout JSON (running plan spec §10.3;
 * Wave 4 plan decisions W5–W7). Pure. The shapes and codes are the ones the
 * spike saw Garmin accept and echo unchanged
 * (`__fixtures__/workout-accepted.json`, spike §6).
 */

export const WORKOUT_NAME_PREFIX = 'ST · '

const RUNNING = { sportTypeId: 1, sportTypeKey: 'running' } as const
const STEP_TYPE = {
    warmup: { stepTypeId: 1, stepTypeKey: 'warmup' },
    cooldown: { stepTypeId: 2, stepTypeKey: 'cooldown' },
    interval: { stepTypeId: 3, stepTypeKey: 'interval' },
    recovery: { stepTypeId: 4, stepTypeKey: 'recovery' },
    repeat: { stepTypeId: 6, stepTypeKey: 'repeat' },
} as const
const END = {
    time: { conditionTypeId: 2, conditionTypeKey: 'time' },
    distance: { conditionTypeId: 3, conditionTypeKey: 'distance' },
} as const
const TARGET = {
    none: { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' },
    hr: { workoutTargetTypeId: 4, workoutTargetTypeKey: 'heart.rate.zone' },
    pace: { workoutTargetTypeId: 6, workoutTargetTypeKey: 'pace.zone' },
} as const

/** W5: steady running is an interval step ("Run" on Garmin Connect), so its laps read ACTIVE like a rep's. */
const STEP_OF: Record<StepKind, Exclude<keyof typeof STEP_TYPE, 'repeat'>> = {
    warmup: 'warmup', cooldown: 'cooldown', work: 'interval', steady: 'interval', recover: 'recovery',
}

export type GarminExecutableStep = {
    type: 'ExecutableStepDTO'
    stepOrder: number
    stepType: (typeof STEP_TYPE)[Exclude<keyof typeof STEP_TYPE, 'repeat'>]
    endCondition: (typeof END)[keyof typeof END]
    endConditionValue: number
    targetType: (typeof TARGET)[keyof typeof TARGET]
    targetValueOne?: number
    targetValueTwo?: number
    description?: string
}
export type GarminRepeatGroup = {
    type: 'RepeatGroupDTO'
    stepOrder: number
    stepType: (typeof STEP_TYPE)['repeat']
    numberOfIterations: number
    smartRepeat: false
    workoutSteps: GarminExecutableStep[]
}
export type GarminWorkout = {
    workoutName: string
    description?: string
    sportType: typeof RUNNING
    workoutSegments: { segmentOrder: 1; sportType: typeof RUNNING; workoutSteps: (GarminExecutableStep | GarminRepeatGroup)[] }[]
}

export type PayloadWorkout = { id: string; kind: WorkoutKind; environment: Environment; structure: Structure; title: string; est_minutes: number }
export type PayloadSession = { title: string | null; notes: string | null; intensity: string | null; duration_minutes: number | null }

type Target = Pick<GarminExecutableStep, 'targetType' | 'targetValueOne' | 'targetValueTwo' | 'description'>

/** A pace in s/km as Garmin's speed bound, m/s to three decimals. */
const speed = (paceSPerKm: number) => Math.round((1000 / paceSPerKm) * 1000) / 1000
const belt = (step: Step) => (step.speed_kmh !== undefined ? `Belt ${step.speed_kmh.toFixed(1)} km/h` : undefined)
const noted = (description: string | undefined) => (description ? { description } : {})
const hrTarget = (low: number, high: number): Target => ({ targetType: TARGET.hr, targetValueOne: low, targetValueTwo: high })
const easyTarget = (cap: number): Target => hrTarget(cap - EASY_HR_RANGE_BPM, cap)
const paceTarget = ([fast, slow]: [number, number]): Target => ({ targetType: TARGET.pace, targetValueOne: speed(fast), targetValueTwo: speed(slow) })

/** W5: a single pace (or a belt speed) widens by the tolerance either side; a range keeps its bounds. */
function workPace(step: Step): [number, number] | null {
    if (step.pace_s_per_km) {
        const [fast, slow] = step.pace_s_per_km
        return fast === slow ? [fast - PACE_TARGET_TOLERANCE_S, slow + PACE_TARGET_TOLERANCE_S] : [fast, slow]
    }
    if (step.speed_kmh !== undefined) {
        const pace = 3600 / step.speed_kmh
        return [pace - PACE_TARGET_TOLERANCE_S, pace + PACE_TARGET_TOLERANCE_S]
    }
    return null
}

/** W5: the structure's own easy cap, the first warm-up, cool-down or steady step's hr_max. */
function easyCapOf(structure: Structure): number | null {
    const easy = structure.segments
        .flatMap(segment => segment.steps)
        .find(step => (step.kind === 'warmup' || step.kind === 'cooldown' || step.kind === 'steady') && step.hr_max !== undefined)
    return easy?.hr_max ?? null
}

/** W5's table, row by row. */
function targetOf(step: Step, segment: SegmentLabel, kind: WorkoutKind, easyCap: number | null): Target {
    if (segment === 'Strides') return { targetType: TARGET.none }
    if (step.hr_range) {
        const description = step.speed_kmh !== undefined ? `Start at ${step.speed_kmh.toFixed(1)} km/h, adjust to HR`
            : step.pace_s_per_km ? `Guide pace ${formatPace(step.pace_s_per_km[0])}/km`
            : undefined
        return { ...hrTarget(step.hr_range[0], step.hr_range[1]), ...noted(description) }
    }
    if (step.kind === 'work') {
        const range = workPace(step)
        return range ? { ...paceTarget(range), ...noted(belt(step)) } : { targetType: TARGET.none }
    }
    if (step.kind === 'recover') {
        const cap = kind === 'intervals' ? easyCap : null
        return { ...(cap !== null ? easyTarget(cap) : { targetType: TARGET.none }), ...noted(belt(step)) }
    }
    if (step.hr_max !== undefined) return { ...easyTarget(step.hr_max), ...noted(belt(step)) }
    if (step.pace_s_per_km) return paceTarget(step.pace_s_per_km)
    return { targetType: TARGET.none, ...noted(belt(step)) }
}

/** W7: a step with no positive distance or time has nothing to run. */
function endOf(step: Step): Pick<GarminExecutableStep, 'endCondition' | 'endConditionValue'> | null {
    if (step.distance_m !== undefined && step.distance_m > 0) return { endCondition: END.distance, endConditionValue: step.distance_m }
    if (step.seconds !== undefined && step.seconds > 0) return { endCondition: END.time, endConditionValue: step.seconds }
    return null
}

export function toGarminWorkout(workout: PayloadWorkout, session: PayloadSession): GarminWorkout {
    // W6: a softened session runs its easy variant, one step of its minutes.
    const softened = isSoftenedSession(session)
    const structure: Structure = softened
        ? { segments: [{ label: 'Main', steps: [softenedStep(workout.structure, session.duration_minutes ?? workout.est_minutes)] }] }
        : workout.structure
    const kind: WorkoutKind = softened ? 'easy' : workout.kind
    const easyCap = easyCapOf(workout.structure)

    let order = 0
    const executable = (step: Step, segment: SegmentLabel): GarminExecutableStep => ({
        type: 'ExecutableStepDTO',
        stepOrder: ++order,
        stepType: STEP_TYPE[STEP_OF[step.kind]],
        ...endOf(step)!,
        ...targetOf(step, segment, kind, easyCap),
    })

    const steps: (GarminExecutableStep | GarminRepeatGroup)[] = []
    for (const segment of structure.segments) {
        const runnable = segment.steps.filter(step => endOf(step) !== null)
        if (runnable.length === 0) continue
        if ((segment.repeat ?? 1) > 1) {
            // The group takes its number before its steps, as in the accepted payload.
            const stepOrder = ++order
            steps.push({
                type: 'RepeatGroupDTO', stepOrder, stepType: STEP_TYPE.repeat, numberOfIterations: segment.repeat!, smartRepeat: false,
                workoutSteps: runnable.map(step => executable(step, segment.label)),
            })
        } else {
            steps.push(...runnable.map(step => executable(step, segment.label)))
        }
    }
    if (steps.length === 0) throw new Error(`workout ${workout.id}: no step to run`)

    return {
        workoutName: `${WORKOUT_NAME_PREFIX}${session.title ?? workout.title}`,
        ...(session.notes ? { description: session.notes } : {}),
        sportType: RUNNING,
        workoutSegments: [{ segmentOrder: 1, sportType: RUNNING, workoutSteps: steps }],
    }
}
```

`toEqual` ignores key order, but Garmin does not care about it either. Executable steps come out
with `type`, `stepOrder`, `stepType`, the end condition, then the target, as in the fixture.

- [ ] **Step 5: Run the tests to verify they pass, and check the golden file by eye**

Run: `npx vitest run src/utils/garmin/workout-payload.test.ts`
Expected: PASS. The first run writes `src/utils/garmin/__fixtures__/watch-payloads.golden.json`.
Open it and check each case against W5's table:
- every name starts with `ST · `;
- in the 4×4, the reps have the 4×4 band and `Guide pace …` notes, and the recoveries have
  `[cap − 20, cap]`;
- in the treadmill 3×10, the reps have the sub-threshold band and a `Start at … km/h, adjust to HR`
  note;
- the 3×3 km reps, the long finish's last 5 km, the time trial and the race have pace targets 5 s/km
  either side of their pace, faster bound first;
- the strides have no target;
- no step has a length of 0.

Any deviation is a bug in this task, not a golden file to accept.

- [ ] **Step 6: Commit**

```bash
git add src/utils/running/plan/constants.ts src/utils/running/plan/render.ts src/utils/running/coach/review.ts src/utils/garmin/workout-payload.ts src/utils/garmin/workout-payload.test.ts src/utils/garmin/__fixtures__/watch-payloads.golden.json
git commit -m "feat(watch): a planned run as Garmin's structured workout"
```

---

### Task 10: What the reconcile does with each row (W4)

**Files:**
- Modify: `src/utils/running/plan/constants.ts` (append the window and the prune)
- Create: `src/utils/garmin/watch-plan.ts`
- Test: `src/utils/garmin/watch-plan.test.ts`

**Interfaces:**
- Consumes: `addDays` (`plan/season.ts`).
- Produces:
  - **`constants.ts`:** `WATCH_WINDOW_DAYS = 7` and `WATCH_PRUNE_DAYS = 14`.
  - **`watch-plan.ts`:**
    - `WatchRow`, one `planned_sessions` row as the reconcile reads it, with the fields named in the
      code below;
    - `WATCH_ROW_COLUMNS`, the select list that matches it;
    - `WatchWork = { create: WatchRow[]; recreate: WatchRow[]; remove: WatchRow[] }`;
    - `watchWindowEnd(today: string): string`, which returns today + 6;
    - `planWatchSync(rows: readonly WatchRow[], ctx: { today: string; sendToWatch: boolean }): WatchWork`.
  - `WatchRow` satisfies `PayloadSession` (Task 9) structurally, so a row passes straight to
    `toGarminWorkout`.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/garmin/watch-plan.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { planWatchSync, watchWindowEnd, type WatchRow } from './watch-plan'

// Monday 23 November 2026: the window runs to Sunday 29 November; a workout dated 9 November or earlier is pruned.
const TODAY = '2026-11-23'
const SYNCED = '2026-11-23T06:00:00.000000+00:00'
const row = (id: string, over: Partial<WatchRow> = {}): WatchRow => ({
    id, status: 'planned', planned_date: '2026-11-24', running_workout_id: `w-${id}`, title: 'Easy 6 km', notes: null, intensity: 'easy',
    duration_minutes: 40, updated_at: SYNCED, google_event_id: null, garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null, ...over,
})
const sent = (id: string, over: Partial<WatchRow> = {}) => row(id, { garmin_workout_id: 11, garmin_schedule_id: 12, garmin_synced_at: SYNCED, ...over })
const ids = (rows: readonly WatchRow[]) => rows.map(r => r.id)
const on = { today: TODAY, sendToWatch: true }

describe('planWatchSync (§10.2, W4)', () => {
    it('ends the window six days after today', () => {
        expect(watchWindowEnd(TODAY)).toBe('2026-11-29')
    })

    it("creates each planned run session in the window that has no workout yet", () => {
        const work = planWatchSync([
            row('today', { planned_date: TODAY }),
            row('last', { planned_date: '2026-11-29' }),
            row('beyond', { planned_date: '2026-11-30' }),
            row('yesterday', { planned_date: '2026-11-22' }),
            row('not-a-run', { running_workout_id: null }),
            row('cancelled', { status: 'cancelled' }),
        ], on)
        expect(work).toEqual({ create: [expect.objectContaining({ id: 'today' }), expect.objectContaining({ id: 'last' })], recreate: [], remove: [] })
    })

    it('creates nothing while sending is off', () => {
        expect(planWatchSync([row('a')], { today: TODAY, sendToWatch: false })).toEqual({ create: [], recreate: [], remove: [] })
    })

    it('leaves a sent session alone while it is unchanged', () => {
        expect(planWatchSync([sent('a')], on)).toEqual({ create: [], recreate: [], remove: [] })
    })

    it('recreates a session in the window that changed since it was sent, or whose send never finished', () => {
        const work = planWatchSync([
            sent('changed', { updated_at: '2026-11-23T07:00:00.000000+00:00' }),
            sent('unfinished', { garmin_schedule_id: null, garmin_synced_at: null }),
        ], on)
        expect(ids(work.recreate)).toEqual(['changed', 'unfinished'])
    })

    it('removes a changed session that moved beyond the window; pass 1 sends it again once it is inside', () => {
        const work = planWatchSync([sent('moved', { planned_date: '2026-12-02', updated_at: '2026-11-23T07:00:00.000000+00:00' })], on)
        expect(ids(work.remove)).toEqual(['moved'])
    })

    it("removes a session's workout when it is cancelled, no longer a plan run, or sending is off", () => {
        expect(ids(planWatchSync([sent('cancelled', { status: 'cancelled' }), sent('unlinked', { running_workout_id: null })], on).remove))
            .toEqual(['cancelled', 'unlinked'])
        expect(ids(planWatchSync([sent('future'), sent('past', { planned_date: '2026-11-20' })], { today: TODAY, sendToWatch: false }).remove))
            .toEqual(['future', 'past'])
    })

    it('leaves a past session alone, changed or not, until it is 14 days old, then prunes it (owner decision 2026-11-22)', () => {
        const work = planWatchSync([
            sent('yesterday', { planned_date: '2026-11-22', updated_at: '2026-11-23T07:00:00.000000+00:00' }),
            sent('13 days', { planned_date: '2026-11-10' }),
            sent('14 days', { planned_date: '2026-11-09' }),
        ], on)
        expect(work).toEqual({ create: [], recreate: [], remove: [expect.objectContaining({ id: '14 days' })] })
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/garmin/watch-plan.test.ts`
Expected: FAIL: `./watch-plan` does not exist.

- [ ] **Step 3: Implement**

Append to `src/utils/running/plan/constants.ts`, under the Wave 4 heading Task 9 added:

```ts
/** §10.1: the watch holds the runs of today and the next six days. */
export const WATCH_WINDOW_DAYS = 7
/** W4: a workout whose day is this many days past is deleted from Garmin (owner decision 2026-11-22). */
export const WATCH_PRUNE_DAYS = 14
```

Create `src/utils/garmin/watch-plan.ts`:

```ts
import { WATCH_PRUNE_DAYS, WATCH_WINDOW_DAYS } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'

/**
 * What the watch reconcile does with each planned session (running plan spec
 * §10.2; Wave 4 plan decision W4). Pure: it reads row state only, so running
 * the reconcile again is always safe.
 */

/** One planned_sessions row as the watch reconcile reads it. */
export type WatchRow = {
    id: string
    status: 'planned' | 'cancelled'
    planned_date: string
    running_workout_id: string | null
    title: string | null
    notes: string | null
    intensity: string | null
    duration_minutes: number | null
    updated_at: string
    google_event_id: string | null
    garmin_workout_id: number | null
    garmin_schedule_id: number | null
    garmin_synced_at: string | null
}

export const WATCH_ROW_COLUMNS =
    'id, status, planned_date, running_workout_id, title, notes, intensity, duration_minutes, updated_at, google_event_id, garmin_workout_id, garmin_schedule_id, garmin_synced_at'

export type WatchWork = { create: WatchRow[]; recreate: WatchRow[]; remove: WatchRow[] }

/** The last day the watch holds, today being the first (§10.1). */
export function watchWindowEnd(today: string): string {
    return addDays(today, WATCH_WINDOW_DAYS - 1)
}

export function planWatchSync(rows: readonly WatchRow[], ctx: { today: string; sendToWatch: boolean }): WatchWork {
    const windowEnd = watchWindowEnd(ctx.today)
    const pruneOnOrBefore = addDays(ctx.today, -WATCH_PRUNE_DAYS)
    const work: WatchWork = { create: [], recreate: [], remove: [] }
    for (const row of rows) {
        const inWindow = row.planned_date >= ctx.today && row.planned_date <= windowEnd
        if (row.garmin_workout_id === null) {
            if (ctx.sendToWatch && row.status === 'planned' && row.running_workout_id !== null && inWindow) work.create.push(row)
            continue
        }
        // 1. Cancelled, sending off, or old enough to prune.
        if (row.status === 'cancelled' || !ctx.sendToWatch || row.planned_date <= pruneOnOrBefore) {
            work.remove.push(row)
            continue
        }
        // 2. The past is left alone until the prune: the run may have been recorded against this workout.
        if (row.planned_date < ctx.today) continue
        // 3. No longer one of the plan's runs.
        if (row.running_workout_id === null) {
            work.remove.push(row)
            continue
        }
        // 4. Changed since it was sent, or its send never finished.
        const stale = row.garmin_synced_at === null || Date.parse(row.updated_at) > Date.parse(row.garmin_synced_at)
        if (!stale) continue
        if (inWindow) work.recreate.push(row)
        else work.remove.push(row)
    }
    return work
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/garmin/watch-plan.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/constants.ts src/utils/garmin/watch-plan.ts src/utils/garmin/watch-plan.test.ts
git commit -m "feat(watch): decide what to create, recreate and remove, from row state"
```

---

### Task 11: The reconcile, `syncWorkoutsToGarmin` (§10.2, §10.5, W2, W3, W8)

**Files:**
- Create: `src/utils/garmin/workout-sync.ts`
- Test: `src/utils/garmin/workout-sync.test.ts` (stack-backed, Garmin faked behind `fetch`)

**Interfaces:**
- Consumes:
  - `planWatchSync`, `watchWindowEnd`, `WATCH_ROW_COLUMNS` and `WatchRow` (Task 10);
  - `toGarminWorkout`, `GarminWorkout` and `PayloadWorkout` (Task 9);
  - `SupabaseTokenStore` and `errorStatus`;
  - `GarminClient` (`post`, `delete`, `loads`, `dumps`).
- Produces:
  - `WatchSyncCounts = { created: number; recreated: number; removed: number; skipped: number }`;
  - `WatchSyncResult`, one of:
    - `{ status: 'off' }`;
    - `{ status: 'disconnected' }`;
    - `{ status: 'synced' } & WatchSyncCounts`;
    - `{ status: 'error'; message: string } & WatchSyncCounts`;
  - `WatchSyncOptions = { today: string; client?: GarminClient | null; deadline?: number; now?: () => Date }`;
  - `syncWorkoutsToGarmin(supabase: SupabaseClient, userId: string, opts: WatchSyncOptions): Promise<WatchSyncResult>`.
- Garmin endpoints (spike §6; W2):
  - `POST /workout-service/workout` → `{ workoutId }`;
  - `POST /workout-service/schedule/{workoutId}` with `{ date }` → `{ workoutScheduleId }`;
  - `DELETE /workout-service/schedule/{workoutScheduleId}`;
  - `DELETE /workout-service/workout/{workoutId}`.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/garmin/workout-sync.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { addWeeks } from '@/utils/running/plan/season'
import type { Fitness, Structure } from '@/utils/running/plan/types'
import { SupabaseTokenStore } from './token-store'
import { syncWorkoutsToGarmin, type WatchSyncOptions } from './workout-sync'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch
// Monday 23 November 2026: the window runs to Sunday the 29th.
const TODAY = '2026-11-23'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const EASY: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152 }] }] }

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Garmin's workout and schedule endpoints, in memory, behind connectapi.garmin.com. */
function fakeGarmin() {
    const workouts = new Map<number, { workoutName: string }>()
    const schedules = new Map<number, { workoutId: number; date: string }>()
    const calls: { method: string; path: string }[] = []
    let failures: { method: string; prefix: string; status: number }[] = []
    let next = 1000

    async function handle(url: URL, init?: RequestInit): Promise<Response> {
        const method = init?.method ?? 'GET'
        const path = url.pathname
        calls.push({ method, path })
        const failure = failures.find(f => f.method === method && path.startsWith(f.prefix))
        if (failure) return json({ message: 'failed' }, failure.status)
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : {}
        if (method === 'POST' && path === '/workout-service/workout') {
            const workoutId = next++
            workouts.set(workoutId, { workoutName: String(body.workoutName) })
            return json({ ...body, workoutId })
        }
        const schedule = /^\/workout-service\/schedule\/(\d+)$/.exec(path)
        if (schedule && method === 'POST') {
            const workoutId = Number(schedule[1])
            if (!workouts.has(workoutId)) return json({ message: 'no such workout' }, 404)
            const workoutScheduleId = next++
            schedules.set(workoutScheduleId, { workoutId, date: String(body.date) })
            return json({ workoutScheduleId, calendarDate: body.date })
        }
        if (schedule && method === 'DELETE') {
            return schedules.delete(Number(schedule[1])) ? new Response(null, { status: 204 }) : json({ message: 'gone' }, 404)
        }
        const workout = /^\/workout-service\/workout\/(\d+)$/.exec(path)
        if (workout && method === 'DELETE') {
            return workouts.delete(Number(workout[1])) ? new Response(null, { status: 204 }) : json({ message: 'gone' }, 404)
        }
        return json({ message: 'unrouted' }, 500)
    }

    return {
        workouts,
        schedules,
        calls,
        writes: () => calls.filter(c => c.method !== 'GET'),
        fail(method: string, prefix: string, status: number) { failures.push({ method, prefix, status }) },
        heal() { failures = [] },
        /** A workout and its schedule entry already on Garmin, as an earlier run left them. */
        seed(workoutId: number, scheduleId: number, date: string) {
            workouts.set(workoutId, { workoutName: 'ST · seeded' })
            schedules.set(scheduleId, { workoutId, date })
        },
        install() {
            vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
                if (url.hostname === 'connectapi.garmin.com') return handle(url, init)
                return realFetch(input, init)
            })
        },
    }
}

describe.skipIf(!stackIsUp)('syncWorkoutsToGarmin', () => {
    const admin = makeAdminClient()
    const email = `watch-sync-${Date.now()}@example.test`
    const tokens = { di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }
    let userId = ''
    let user: SupabaseClient
    let runTypeId = ''
    let planId = ''
    let weeks = 0
    let garmin: ReturnType<typeof fakeGarmin>

    function newClient(): GarminClient {
        const client = new GarminClient()
        client.loads(JSON.stringify(tokens))
        return client
    }
    const sync = (over: Partial<WatchSyncOptions> = {}) => syncWorkoutsToGarmin(user, userId, { today: TODAY, client: newClient(), ...over })

    /** A workout, and the run session that places it on `date`. Workouts are unique per week and slot, so each gets its own week. */
    async function addRun(date: string, session: Record<string, unknown> = {}, workout: Record<string, unknown> = {}): Promise<string> {
        const w = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: planId, week_start: addWeeks('2026-11-02', weeks++), slot: 1, phase: 'base', environment: 'outdoor',
            kind: 'easy', intensity: 'easy', distance_km: 6, est_minutes: 36, structure: EASY, title: 'Easy 6 km', notes: 'Easy.', source: 'generator',
            ...workout,
        }).select('id').single()
        expect(w.error).toBeNull()
        const s = await user.from('planned_sessions').insert({
            user_id: userId, activity_type_id: runTypeId, planned_date: date, planned_time: '07:00', duration_minutes: 40, source: 'agent',
            title: 'Easy 6 km', notes: '6 km easy (≤ 152 bpm).', intensity: 'easy', running_workout_id: w.data!.id, ...session,
        }).select('id').single()
        expect(s.error).toBeNull()
        return s.data!.id as string
    }
    async function row(id: string) {
        const { data } = await user.from('planned_sessions').select('*').eq('id', id).maybeSingle()
        return data
    }
    async function setSending(on: boolean) {
        const { error } = await user.from('running_plans').update({ send_to_watch: on }).eq('user_id', userId)
        expect(error).toBeNull()
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runTypeId = await addActivityType(admin, userId, 'Run', 'RUN')
        const plan = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-02', fitness: FITNESS, send_to_watch: true })
            .select('id').single()
        expect(plan.error).toBeNull()
        planId = plan.data!.id as string
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
        await admin.from('running_workouts').delete().eq('user_id', userId)
        await setSending(true)
        weeks = 0
        garmin = fakeGarmin()
        garmin.install()
    })

    afterEach(() => vi.unstubAllGlobals())

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it("creates and schedules each run of the window, stamping the row with its own updated_at", async () => {
        const first = await addRun('2026-11-24')
        const last = await addRun('2026-11-29')
        const beyond = await addRun('2026-11-30')
        const notARun = await user.from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runTypeId, planned_date: '2026-11-25', planned_time: '18:00', source: 'agent', title: 'Gym' })
            .select('id').single()
        expect(notARun.error).toBeNull()

        expect(await sync()).toEqual({ status: 'synced', created: 2, recreated: 0, removed: 0, skipped: 0 })

        const sent = (await row(first))!
        expect(sent.garmin_synced_at).toBe(sent.updated_at)
        expect(garmin.workouts.get(sent.garmin_workout_id)).toEqual({ workoutName: 'ST · Easy 6 km' })
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
        expect((await row(last))!.garmin_workout_id).not.toBeNull()
        expect((await row(beyond))!.garmin_workout_id).toBeNull()
        expect((await row(notARun.data!.id as string))!.garmin_workout_id).toBeNull()
    })

    it('is idempotent: a second run calls Garmin not at all', async () => {
        await addRun('2026-11-24')
        await sync()
        const before = garmin.calls.length

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.calls).toHaveLength(before)
    })

    it('recreates a changed session: its schedule entry goes first, then its workout (W2)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const old = (await row(id))!
        await user.from('planned_sessions').update({ planned_date: '2026-11-25', title: 'Easy 7 km' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })

        const fresh = (await row(id))!
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path)).toEqual([
            `/workout-service/schedule/${old.garmin_schedule_id}`,
            `/workout-service/workout/${old.garmin_workout_id}`,
        ])
        expect(garmin.workouts.get(fresh.garmin_workout_id)).toEqual({ workoutName: 'ST · Easy 7 km' })
        expect(garmin.schedules.get(fresh.garmin_schedule_id)).toEqual({ workoutId: fresh.garmin_workout_id, date: '2026-11-25' })
        expect(garmin.workouts.size).toBe(1)
    })

    it("removes a cancelled session's workout, then the row, unless the calendar still holds its event (W3)", async () => {
        const bare = await addRun('2026-11-24')
        const withEvent = await addRun('2026-11-25')
        await sync()
        await user.from('planned_sessions').update({ status: 'cancelled' }).in('id', [bare, withEvent])
        await user.from('planned_sessions').update({ google_event_id: 'evt-1' }).eq('id', withEvent)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 2 })

        expect(await row(bare)).toBeNull()
        expect(await row(withEvent)).toMatchObject({ status: 'cancelled', google_event_id: 'evt-1', garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
    })

    it('takes every workout off when sending is switched off, and is then off', async () => {
        await addRun('2026-11-24')
        await addRun('2026-11-26')
        await sync()
        await setSending(false)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 2 })
        expect(garmin.workouts.size).toBe(0)
        expect(await sync()).toEqual({ status: 'off' })
    })

    it('prunes a workout 14 days past and keeps one 13 days past (W4)', async () => {
        garmin.seed(501, 502, '2026-11-09')
        garmin.seed(503, 504, '2026-11-10')
        const old = await addRun('2026-11-09', { garmin_workout_id: 501, garmin_schedule_id: 502 })
        const recent = await addRun('2026-11-10', { garmin_workout_id: 503, garmin_schedule_id: 504 })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })

        expect(await row(old)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null })
        expect(await row(recent)).toMatchObject({ garmin_workout_id: 503 })
        expect([...garmin.workouts.keys()]).toEqual([503])
    })

    it('counts a workout already deleted on Garmin as gone', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        garmin.workouts.clear()
        garmin.schedules.clear()
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(await row(id)).toBeNull()
    })

    it('stops at the first Garmin failure; a workout left unscheduled is recreated next time (W8)', async () => {
        const id = await addRun('2026-11-24')
        garmin.fail('POST', '/workout-service/schedule/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(await row(id)).toMatchObject({ garmin_workout_id: expect.any(Number), garmin_schedule_id: null, garmin_synced_at: null })

        garmin.heal()
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        expect(garmin.workouts.size).toBe(1)
        expect(garmin.schedules.size).toBe(1)
    })

    it('skips a session whose workout has nothing to run, and sends the rest (W7, W8)', async () => {
        const nothing: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0 }] }] }
        await addRun('2026-11-24', {}, { structure: nothing })
        await addRun('2026-11-25')
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await sync()).toMatchObject({ status: 'synced', created: 1, skipped: 1 })
            expect(logged).toHaveBeenCalledWith('Watch payload skipped:', expect.stringMatching(/^workout .+: no step to run$/))
        } finally {
            logged.mockRestore()
        }
    })

    it('stops before any Garmin call once past its deadline', async () => {
        await addRun('2026-11-24')
        expect(await sync({ deadline: 0 })).toMatchObject({ status: 'error', message: 'watch: out of time', created: 0 })
        expect(garmin.writes()).toHaveLength(0)
    })

    it('loads the stored tokens without a client, says disconnected without any, and saves the tokens after its writes', async () => {
        await addRun('2026-11-24')
        await admin.from('garmin_credentials').delete().eq('user_id', userId)
        expect(await sync({ client: null })).toEqual({ status: 'disconnected' })
        expect(garmin.calls).toHaveLength(0)

        await new SupabaseTokenStore(user, userId).connect(tokens)
        const stampOf = async () => (await user.from('garmin_credentials').select('updated_at').eq('user_id', userId).single()).data!.updated_at as string
        const before = await stampOf()
        await new Promise(resolve => setTimeout(resolve, 20))

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(Date.parse(await stampOf())).toBeGreaterThan(Date.parse(before))
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/garmin/workout-sync.test.ts`
Expected: FAIL: `./workout-sync` does not exist. A suite that reports "skipped" means the stack is
down (Task 7, Step 1).

- [ ] **Step 3: Implement**

Create `src/utils/garmin/workout-sync.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { SupabaseTokenStore } from './token-store'
import { planWatchSync, watchWindowEnd, WATCH_ROW_COLUMNS, type WatchRow } from './watch-plan'
import { toGarminWorkout, type GarminWorkout, type PayloadWorkout } from './workout-payload'

/**
 * Makes the owner's Garmin account match the plan's runs (running plan spec
 * §10; Wave 4 plan decisions W2–W8). Like syncPlanToCalendar it has no memory
 * of what changed the rows: every decision comes from row state
 * (planWatchSync), so running it again is always safe.
 *
 * Three passes, in order: removals, recreates, creates. A workout leaves
 * Garmin schedule entry first (W2). A Garmin error stops the run and reports
 * the counts so far; a payload that cannot be built skips its session (W8).
 * Calls are sequential: GarminClient refreshes on a 401 inside each request,
 * with no lock. Tokens are saved after the writes on every path that had a
 * client (§10.5).
 *
 * Nothing here logs a payload or a token: a step, a status, a workout's id.
 */

export type WatchSyncCounts = { created: number; recreated: number; removed: number; skipped: number }
export type WatchSyncResult =
    | { status: 'off' }
    | { status: 'disconnected' }
    | ({ status: 'synced' } & WatchSyncCounts)
    | ({ status: 'error'; message: string } & WatchSyncCounts)

export type WatchSyncOptions = {
    today: string
    /** The morning sync's client, already refreshed. Without one, the stored tokens are loaded. */
    client?: GarminClient | null
    /** Epoch ms: no Garmin call starts after it. */
    deadline?: number
    now?: () => Date
}

type Bookkeeping = Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id' | 'garmin_synced_at'>
const CLEARED: Bookkeeping = { garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null }

/** A connectapi 404 means the workout or the entry is gone already; a 404 from the token refresh says nothing about it. */
const isGone = (err: unknown) => err instanceof Error && err.message.startsWith('connectapi ') && errorStatus(err) === '404'

export async function syncWorkoutsToGarmin(supabase: SupabaseClient, userId: string, opts: WatchSyncOptions): Promise<WatchSyncResult> {
    const now = opts.now ?? (() => new Date())
    const counts: WatchSyncCounts = { created: 0, recreated: 0, removed: 0, skipped: 0 }
    const fail = (message: string): WatchSyncResult => ({ status: 'error', message, ...counts })

    // 1. Is sending on? A user with no plan is off.
    const plan = await supabase.from('running_plans').select('send_to_watch').eq('user_id', userId).maybeSingle()
    if (plan.error) return fail(`running_plans read: ${plan.error.code}`)
    const sendToWatch = plan.data?.send_to_watch === true

    // 2. Every row holding a workout, and, while sending is on, the window's run sessions.
    const held = await supabase.from('planned_sessions').select(WATCH_ROW_COLUMNS).eq('user_id', userId).not('garmin_workout_id', 'is', null)
    if (held.error) return fail(`planned_sessions read: ${held.error.code}`)
    const rows = new Map(((held.data ?? []) as WatchRow[]).map(row => [row.id, row]))
    if (sendToWatch) {
        const live = await supabase
            .from('planned_sessions')
            .select(WATCH_ROW_COLUMNS)
            .eq('user_id', userId)
            .eq('status', 'planned')
            .not('running_workout_id', 'is', null)
            .gte('planned_date', opts.today)
            .lte('planned_date', watchWindowEnd(opts.today))
        if (live.error) return fail(`planned_sessions read: ${live.error.code}`)
        for (const row of (live.data ?? []) as WatchRow[]) rows.set(row.id, row)
    }
    const work = planWatchSync([...rows.values()], { today: opts.today, sendToWatch })
    if (work.create.length + work.recreate.length + work.remove.length === 0) {
        return sendToWatch ? { status: 'synced', ...counts } : { status: 'off' }
    }

    // 3. The workouts the payloads are built from: the row's own structure, an eased one included.
    const needed = [...work.create, ...work.recreate].map(row => row.running_workout_id!)
    const workouts = new Map<string, PayloadWorkout>()
    if (needed.length > 0) {
        const { data, error } = await supabase
            .from('running_workouts')
            .select('id, kind, environment, structure, title, est_minutes')
            .eq('user_id', userId)
            .in('id', needed)
        if (error) return fail(`running_workouts read: ${error.code}`)
        for (const workout of (data ?? []) as PayloadWorkout[]) workouts.set(workout.id, workout)
    }

    // 4. The client: the caller's, else one from the stored tokens.
    let client = opts.client ?? null
    if (!client) {
        let tokens: string | null
        try {
            tokens = await new SupabaseTokenStore(supabase, userId).load()
        } catch (err) {
            return fail(err instanceof Error ? err.message : 'token load failed')
        }
        if (!tokens) return { status: 'disconnected' }
        client = new GarminClient()
        client.loads(tokens)
    }
    const garmin = client

    const outOfTime = () => opts.deadline !== undefined && now().getTime() >= opts.deadline

    const stamp = async (id: string, fields: Bookkeeping): Promise<string | null> => {
        const { error } = await supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
        return error ? `planned_sessions stamp: ${error.code}` : null
    }

    /** W2: the schedule entry first, then the workout. A 404 on either is already gone. */
    const removeFromGarmin = async (row: WatchRow): Promise<string | null> => {
        if (row.garmin_schedule_id !== null) {
            try {
                await garmin.delete(`/workout-service/schedule/${row.garmin_schedule_id}`)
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

    /** W8: null when the session cannot be sent. It is skipped, and a recreate keeps its old workout. */
    const payloadOf = (row: WatchRow): GarminWorkout | null => {
        const workout = workouts.get(row.running_workout_id!)
        if (!workout) return null
        try {
            return toGarminWorkout(workout, row)
        } catch (err) {
            console.error('Watch payload skipped:', err instanceof Error ? err.message : 'unknown')
            return null
        }
    }

    /** W8: create, stamp the id, schedule, then stamp the entry and the version the workout matches. */
    const send = async (row: WatchRow, payload: GarminWorkout): Promise<string | null> => {
        let workoutId: unknown
        try {
            workoutId = (await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', payload))?.workoutId
        } catch (err) {
            return `watch create: ${errorStatus(err)}`
        }
        if (typeof workoutId !== 'number') return 'watch create: no id'
        const first = await stamp(row.id, { garmin_workout_id: workoutId, garmin_schedule_id: null, garmin_synced_at: null })
        if (first) return first
        let scheduleId: unknown
        try {
            scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            return `watch schedule: ${errorStatus(err)}`
        }
        if (typeof scheduleId !== 'number') return 'watch schedule: no id'
        return stamp(row.id, { garmin_workout_id: workoutId, garmin_schedule_id: scheduleId, garmin_synced_at: row.updated_at })
    }

    const passes = async (): Promise<WatchSyncResult> => {
        for (const row of work.remove) {
            if (outOfTime()) return fail('watch: out of time')
            const problem = await removeFromGarmin(row)
            if (problem) return fail(problem)
            // W3: a cancelled row goes once the calendar is done with it too.
            if (row.status === 'cancelled' && row.google_event_id === null) {
                const { error } = await supabase.from('planned_sessions').delete().eq('id', row.id).eq('user_id', userId)
                if (error) return fail(`planned_sessions delete: ${error.code}`)
            } else {
                const cleared = await stamp(row.id, CLEARED)
                if (cleared) return fail(cleared)
            }
            counts.removed += 1
        }
        for (const row of work.recreate) {
            if (outOfTime()) return fail('watch: out of time')
            const payload = payloadOf(row)
            if (!payload) {
                counts.skipped += 1
                continue
            }
            const removed = await removeFromGarmin(row)
            if (removed) return fail(removed)
            const sent = await send(row, payload)
            if (sent) return fail(sent)
            counts.recreated += 1
        }
        for (const row of work.create) {
            if (outOfTime()) return fail('watch: out of time')
            const payload = payloadOf(row)
            if (!payload) {
                counts.skipped += 1
                continue
            }
            const sent = await send(row, payload)
            if (sent) return fail(sent)
            counts.created += 1
        }
        return { status: 'synced', ...counts }
    }

    let outcome: WatchSyncResult
    try {
        outcome = await passes()
    } catch (err) {
        outcome = fail(`watch: ${err instanceof Error ? err.name : 'unknown'}`)
    }

    // §10.5: tokens after the writes, on every path that had a client. A refresh may have rotated them.
    try {
        await new SupabaseTokenStore(supabase, userId).save(garmin.dumps())
    } catch (err) {
        const message = err instanceof Error && err.message.startsWith('garmin_credentials') ? err.message : 'tokens: save failed'
        return outcome.status === 'error' ? { ...outcome, message: `${outcome.message}; ${message}` } : fail(message)
    }
    return outcome
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/garmin`
Expected: PASS, 11 new tests and none skipped. The existing Garmin suites are unchanged.

- [ ] **Step 5: Commit**

```bash
git add src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "feat(watch): reconcile the plan's runs onto Garmin, schedule entries included"
```

---

### Task 12: The Morning Coach sends the runs, and retries the watch (§10.4, W9)

**Files:**
- Modify: `src/utils/planner/agent/run.ts` (deps, `RunUpdate`, `FinalRun`, `finalRunsToday`, step 3, step 8)
- Modify: `src/utils/planner/agent/summary.ts:11-18,53-56`
- Modify: `src/app/plan/page.tsx:60` (select `watch_synced`)
- Test: `src/utils/planner/agent/run.test.ts`, `src/utils/planner/agent/summary.test.ts`

**Interfaces:**
- Consumes: `syncWorkoutsToGarmin`, `WatchSyncResult` (Task 11).
- Produces:
  - `PlannerDeps.syncWatch: typeof syncWorkoutsToGarmin`;
  - `watchFlag(watch: WatchSyncResult): boolean | null`, exported from `run.ts`: `synced` → true,
    `error` → false, anything else → null;
  - `planner_runs.watch_synced` written on every `done` run and on a `calendar_retry` that retried
    the watch;
  - `CardRun.watch_synced?: boolean | null` (optional, so existing fixtures need no change).

- [ ] **Step 1: Write the failing tests**

In `src/utils/planner/agent/run.test.ts`:
- in `deps()`, add to the defaults:
  `syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'off' }),`;
- append inside the describe:

```ts
    it('sends the runs to the watch with the synced client, before the push, and records watch_synced (§10.4)', async () => {
        await makeFresh()
        const client = new GarminClient()
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: [], client }),
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'synced', created: 2, recreated: 0, removed: 0, skipped: 0 }),
        })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect(d.syncWatch).toHaveBeenCalledWith(user, userId, { today: '2026-10-06', client, deadline: at('09:00').getTime() + RUN_BUDGET_MS })
        expect(vi.mocked(d.syncWatch).mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(d.coach).mock.invocationCallOrder[0])
        expect(vi.mocked(d.syncWatch).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.sendPush).mock.invocationCallOrder[0])
        expect((await runs())[0]).toMatchObject({ status: 'done', watch_synced: true, error: null })
    })

    it('finishes done when the watch fails, recording watch_synced false and why (§10.5)', async () => {
        await makeFresh()
        const d = deps('09:00', {
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'error', message: 'watch create: 500', created: 0, recreated: 0, removed: 0, skipped: 0 }),
        })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect((await runs())[0]).toMatchObject({ status: 'done', watch_synced: false, error: 'watch create: 500' })
    })

    it('records watch_synced null with nothing to send, and survives a watch reconcile that rejects', async () => {
        await makeFresh()
        await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('09:00'))
        expect((await runs())[0].watch_synced).toBeNull()

        await user.from('planner_runs').delete().eq('user_id', userId)
        const rejecting = deps('09:30', { syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockRejectedValue(new TypeError('boom')) })
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, rejecting)).toMatchObject({ status: 'done' })
        expect((await runs())[0]).toMatchObject({ status: 'done', watch_synced: false, error: 'watch: TypeError' })
    })

    it('retries only the watch when the done run left it behind (§10.4)', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', watch_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00', { syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'synced', created: 1, recreated: 0, removed: 0, skipped: 0 }) })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'calendar_retry' })
        expect(d.syncWatch).toHaveBeenCalledWith(user, userId, { today: '2026-10-06', client: null, deadline: at('09:00').getTime() + RUN_BUDGET_MS })
        expect(d.syncCalendar).not.toHaveBeenCalled()
        expect(d.syncGarmin).not.toHaveBeenCalled()
        expect(d.coach).not.toHaveBeenCalled()
        expect((await runs()).map(r => [r.status, r.watch_synced])).toEqual([['done', true], ['calendar_retry', true]])
    })

    it('retries both when both were left behind, and keeps the watch flagged while it still fails', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', calendar_synced: false, watch_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00', {
            syncWatch: vi.fn<PlannerDeps['syncWatch']>().mockResolvedValue({ status: 'error', message: 'watch delete: 503', created: 0, recreated: 0, removed: 0, skipped: 0 }),
        })

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'calendar_retry' })
        expect((await runs()).map(r => [r.status, r.calendar_synced, r.watch_synced, r.error])).toEqual([
            ['done', true, false, null],
            ['calendar_retry', true, false, 'watch delete: 503'],
        ])
    })
```

The existing `'retries only the calendar when the done run left it behind'` must still pass as it
is: `watch_synced` defaults to NULL, so the watch is not retried.

In `src/utils/planner/agent/summary.test.ts`, append inside `describe('summarizeToday', …)`:

```ts
    it('flags a watch that did not follow, beside the calendar (Wave 4 W9)', () => {
        expect(summarizeToday([run({ output: agentPlan(), watch_synced: false })], ZONE)).toMatchObject({
            statusLine: "Planned 08:31 from this morning's data · watch not updated",
            tone: 'problem',
        })
        expect(summarizeToday([run({ output: agentPlan(), calendar_synced: false, watch_synced: false })], ZONE)).toMatchObject({
            statusLine: "Planned 08:31 from this morning's data · calendar not updated · watch not updated",
        })
        expect(summarizeToday([run({ output: agentPlan(), watch_synced: null })], ZONE)).toMatchObject({ tone: 'ok' })
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/planner/agent/run.test.ts src/utils/planner/agent/summary.test.ts`
Expected: FAIL. `syncWatch` is never called, `watch_synced` stays null, and the status line does not
mention the watch.

- [ ] **Step 3: Implement**

In `src/utils/planner/agent/run.ts`:
- import:

```ts
import { syncWorkoutsToGarmin, type WatchSyncResult } from '@/utils/garmin/workout-sync'
```

- add `syncWatch: typeof syncWorkoutsToGarmin` to `PlannerDeps`, and `syncWatch: syncWorkoutsToGarmin,`
  to `defaultPlannerDeps()`;
- add `watch_synced?: boolean | null` to `RunUpdate`;
- change `FinalRun` to
  `type FinalRun = { id: string; status: StoredRunStatus; calendar_synced: boolean | null; watch_synced: boolean | null }`
  and `finalRunsToday`'s select to `'id, status, calendar_synced, watch_synced'`;
- after `withCalendarLine`, add:

```ts
/** W9: planner_runs.watch_synced. NULL when there was nothing to send (or no Garmin to send to), false when it failed. */
export function watchFlag(watch: WatchSyncResult): boolean | null {
    return watch.status === 'synced' ? true : watch.status === 'error' ? false : null
}

const ZERO = { created: 0, recreated: 0, removed: 0, skipped: 0 }
/** W9: a rejected watch reconcile is a failed one; it never fails a run whose plan is already applied. */
const watchFailure = (err: unknown): WatchSyncResult => ({ status: 'error', message: `watch: ${err instanceof Error ? err.name : 'unknown'}`, ...ZERO })
```

- inside `runMorningPlanner`, after `const deadline = …`, add:

```ts
    // §10.4: the watch reconcile may use the whole run budget; push and finalise fit in what maxDuration leaves.
    const watchDeadline = startedAt.getTime() + RUN_BUDGET_MS
```

- replace step 3's body, from `const latestDone = …` to `return await finish('already_planned')`,
  with:

```ts
                const latestDone = final.runs.find(run => run.status === 'done')
                // Deviation D4, widened by running plan spec §10.4 (W9): a done run that left the calendar or the
                // watch behind has that reconcile retried, and nothing else.
                if (latestDone && (latestDone.calendar_synced === false || latestDone.watch_synced === false)) {
                    const fields: RunUpdate = {}
                    const fixed: { calendar_synced?: boolean; watch_synced?: boolean | null } = {}
                    const errors: string[] = []
                    if (latestDone.calendar_synced === false) {
                        const calendar = await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
                        if (calendar.status === 'synced') fixed.calendar_synced = fields.calendar_synced = true
                        else if (calendar.status === 'error') {
                            fields.calendar_synced = false
                            errors.push(calendar.message)
                        }
                        // not_connected / expired: nothing a retry can fix this morning.
                    }
                    if (latestDone.watch_synced === false) {
                        const watch = await deps.syncWatch(supabase, userId, { today: clock.today, client: null, deadline: watchDeadline }).catch(watchFailure)
                        if (watch.status === 'error') {
                            fields.watch_synced = false
                            errors.push(watch.message)
                        } else if (watch.status !== 'disconnected') {
                            // synced, or off (sending was switched off and nothing is left on Garmin).
                            fixed.watch_synced = fields.watch_synced = watchFlag(watch)
                        }
                        // disconnected: nothing a retry can fix this morning.
                    }
                    if (Object.keys(fixed).length > 0) {
                        const { error } = await supabase.from('planner_runs').update(fixed).eq('id', latestDone.id).eq('user_id', userId)
                        if (error) console.error('planner_runs sync flags failed:', error.code)
                    }
                    if (Object.keys(fields).length > 0) {
                        return await finish('calendar_retry', { ...fields, error: errors.length > 0 ? errors.join('; ') : null })
                    }
                }
                return await finish('already_planned')
```

- in step 8, replace:

```ts
        // 8. Calendar, push, done. Google failures never fail the run (spec §8).
        const calendar = google === 'not_connected' ? null : await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
```

  with:

```ts
        // 8. Calendar, watch, push, done. Google and Garmin write failures never fail the run (spec §8, running plan §10.5).
        const calendar = google === 'not_connected' ? null : await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
        const watch = await deps
            .syncWatch(supabase, userId, { today: clock.today, client: sync.status === 'synced' ? sync.client : null, deadline: watchDeadline })
            .catch(watchFailure)
```

- in the `notes` array, after `calendar?.status === 'error' ? calendar.message : null,` add
  `watch.status === 'error' ? watch.message : null,`;
- in the `finish('done', { … })` fields, after `calendar_synced: …`, add
  `watch_synced: watchFlag(watch),`.

In `src/utils/planner/agent/summary.ts`:
- add `watch_synced?: boolean | null` to `CardRun`;
- replace the `case 'done':` body with:

```ts
        case 'done': {
            // W9: each reconcile that did not follow says so.
            const behind = [statusRun.calendar_synced === false ? 'calendar' : null, statusRun.watch_synced === false ? 'watch' : null]
                .filter((what): what is string => what !== null)
            statusLine = `Planned ${at(statusRun.finished_at)} from this morning's data${behind.map(what => ` · ${what} not updated`).join('')}`
            tone = behind.length > 0 ? 'problem' : 'ok'
            break
        }
```

In `src/app/plan/page.tsx` line 60, the select becomes
`'id, status, output, started_at, finished_at, calendar_synced, watch_synced'`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx tsc --noEmit` and `npx vitest run src/utils/planner src/app/plan`
Expected: PASS, the stack-backed `run.test.ts` included (not skipped). If the coach-card
"runs Re-plan…" test fails only in this full run, rerun it alone (memory: it is known to be flaky).

- [ ] **Step 5: Commit**

```bash
git add src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts src/utils/planner/agent/summary.ts src/utils/planner/agent/summary.test.ts src/app/plan/page.tsx
git commit -m "feat(watch): the Morning Coach sends the runs to the watch, and retries it"
```

---

### Task 13: `setSendToWatch`, the save behind the switch (W10)

**Files:**
- Create: `src/utils/running/plan/send-to-watch.ts`
- Modify: `src/app/plan/running/schemas.ts` (append `watchSchema`)
- Modify: `src/app/plan/running/actions.ts` (append `setSendToWatch`)
- Test: `src/utils/running/plan/send-to-watch.test.ts`, `src/app/plan/running/actions.test.ts`

**Interfaces:**
- Consumes: `syncWorkoutsToGarmin` (Task 11); `SaveContext`, `SaveOutcome` (`plan/save.ts`).
- Produces:
  - `WATCH_COPY`, the switch's messages;
  - `saveSendToWatch(supabase: SupabaseClient, userId: string, on: boolean, ctx: SaveContext): Promise<SaveOutcome>`;
  - `watchSchema = z.object({ on: z.boolean() })` and `WatchPayload` in `schemas.ts`;
  - `setSendToWatch(payload: unknown): Promise<RunningActionResult>`, a Server Action.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/running/plan/send-to-watch.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'

const syncWorkoutsToGarmin = vi.fn()
vi.mock('@/utils/garmin/workout-sync', () => ({ syncWorkoutsToGarmin: (...args: unknown[]) => syncWorkoutsToGarmin(...args) }))

import { WATCH_COPY, saveSendToWatch } from './send-to-watch'

const CTX = { today: '2026-11-23', timezone: 'Europe/Helsinki', now: () => new Date('2026-11-23T10:00:00Z') }
const ZERO = { created: 0, recreated: 0, removed: 0, skipped: 0 }

/** The one statement the save makes: update running_plans … select('id'). */
function db(result: { data: { id: string }[] | null; error: { code: string } | null }) {
    const calls: { table: string; patch: unknown; filters: [string, unknown][] }[] = []
    const client = {
        from(table: string) {
            const call = { table, patch: undefined as unknown, filters: [] as [string, unknown][] }
            calls.push(call)
            const chain = {
                update(patch: unknown) { call.patch = patch; return chain },
                eq(column: string, value: unknown) { call.filters.push([column, value]); return chain },
                select: async () => result,
            }
            return chain
        },
    }
    return { client: client as unknown as SupabaseClient, calls }
}

beforeEach(() => {
    vi.clearAllMocks()
    syncWorkoutsToGarmin.mockResolvedValue({ status: 'synced', ...ZERO })
})

describe('saveSendToWatch (W10)', () => {
    it("saves the switch on the user's own plan, then reconciles at once with the stored tokens", async () => {
        const { client, calls } = db({ data: [{ id: 'p' }], error: null })
        expect(await saveSendToWatch(client, 'u', true, CTX)).toEqual({ ok: true })
        expect(calls).toEqual([{ table: 'running_plans', patch: { send_to_watch: true, updated_at: '2026-11-23T10:00:00.000Z' }, filters: [['user_id', 'u']] }])
        expect(syncWorkoutsToGarmin).toHaveBeenCalledWith(client, 'u', { today: '2026-11-23', client: null })
    })

    it('is fine with nothing left to remove after switching off', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'off' })
        expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', false, CTX)).toEqual({ ok: true })
    })

    it('keeps the save and says so when Garmin is not connected', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'disconnected' })
        expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', true, CTX)).toEqual({ ok: true, warning: WATCH_COPY.disconnectedOn })
        expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', false, CTX)).toEqual({ ok: true, warning: WATCH_COPY.disconnectedOff })
    })

    it('keeps the save and says so when Garmin fails, logging only the step', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'error', message: 'watch create: 500', ...ZERO })
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', true, CTX)).toEqual({ ok: true, warning: WATCH_COPY.failedOn })
            expect(await saveSendToWatch(db({ data: [{ id: 'p' }], error: null }).client, 'u', false, CTX)).toEqual({ ok: true, warning: WATCH_COPY.failedOff })
            expect(logged).toHaveBeenCalledWith('Send to watch reconcile failed:', 'watch create: 500')
        } finally {
            logged.mockRestore()
        }
    })

    it('refuses without a plan, touching nothing on Garmin', async () => {
        expect(await saveSendToWatch(db({ data: [], error: null }).client, 'u', true, CTX)).toEqual({ error: WATCH_COPY.noPlan })
        expect(syncWorkoutsToGarmin).not.toHaveBeenCalled()
    })

    it('throws a database error as a step and a code', async () => {
        await expect(saveSendToWatch(db({ data: null, error: { code: 'XX000' } }).client, 'u', true, CTX)).rejects.toThrow('running_plans update: XX000')
    })
})
```

In `src/app/plan/running/actions.test.ts`:
- add `const saveSendToWatch = vi.fn()` beside the other mocks, and the module mock:

```ts
vi.mock('@/utils/running/plan/send-to-watch', () => ({ saveSendToWatch: (...args: unknown[]) => saveSendToWatch(...args) }))
```

- import `setSendToWatch` with the other actions;
- in `beforeEach`, add `saveSendToWatch.mockResolvedValue({ ok: true })`;
- append:

```ts
describe('setSendToWatch (W10)', () => {
    it('saves for the signed-in user, on the planner\'s today, and refreshes /plan', async () => {
        expect(await setSendToWatch({ on: true, user_id: 'someone-else' })).toEqual({ ok: true })
        expect(saveSendToWatch).toHaveBeenCalledWith(client, 'user-1', true, CTX)
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('passes a warning through', async () => {
        saveSendToWatch.mockResolvedValue({ ok: true, warning: 'Saved, but…' })
        expect(await setSendToWatch({ on: false })).toEqual({ ok: true, warning: 'Saved, but…' })
    })

    it('refuses a payload without a boolean, and any tier but full', async () => {
        expect(await setSendToWatch({ on: 'yes' })).toHaveProperty('error')
        getMyTier.mockResolvedValue('competitor')
        expect(await setSendToWatch({ on: true })).toEqual({ error: 'The running plan is not available on this account.' })
        expect(saveSendToWatch).not.toHaveBeenCalled()
    })

    it('answers the generic failure when the save throws', async () => {
        saveSendToWatch.mockRejectedValue(new Error('running_plans update: XX000'))
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        try {
            expect(await setSendToWatch({ on: true })).toEqual({ error: RUNNING_SAVE_FAILED })
        } finally {
            logged.mockRestore()
        }
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running/plan/send-to-watch.test.ts src/app/plan/running/actions.test.ts`
Expected: FAIL: `./send-to-watch` does not exist and `setSendToWatch` is not exported.

- [ ] **Step 3: Implement**

Create `src/utils/running/plan/send-to-watch.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { syncWorkoutsToGarmin } from '@/utils/garmin/workout-sync'
import type { SaveContext, SaveOutcome } from './save'

/**
 * "Send runs to my watch" (running plan spec §10.4; Wave 4 W10): save the
 * switch on the user's own plan, then reconcile at once, with the stored
 * tokens. The save always stands. When Garmin is not connected or does not
 * follow, the answer carries a warning, and the next Morning Coach run tries
 * again: it runs the reconcile whenever sending is on or a workout is stored.
 */

export const WATCH_COPY = {
    noPlan: 'Save a goal or start a maintenance plan first.',
    disconnectedOn: "Saved, but Garmin isn't connected, so no runs were sent to your watch.",
    disconnectedOff: "Saved, but Garmin isn't connected, so the runs already sent stay on your watch for now.",
    failedOn: "Saved, but some runs didn't reach Garmin. The coach sends them again when it next plans.",
    failedOff: "Saved, but some runs couldn't be removed from Garmin. The coach tries again when it next plans.",
} as const

export async function saveSendToWatch(supabase: SupabaseClient, userId: string, on: boolean, ctx: SaveContext): Promise<SaveOutcome> {
    const now = (ctx.now ?? (() => new Date()))().toISOString()
    const { data, error } = await supabase
        .from('running_plans')
        .update({ send_to_watch: on, updated_at: now })
        .eq('user_id', userId)
        .select('id')
    if (error) throw new Error(`running_plans update: ${error.code}`)
    if (!data || data.length === 0) return { error: WATCH_COPY.noPlan }

    const watch = await syncWorkoutsToGarmin(supabase, userId, { today: ctx.today, client: null })
    if (watch.status === 'disconnected') return { ok: true, warning: on ? WATCH_COPY.disconnectedOn : WATCH_COPY.disconnectedOff }
    if (watch.status === 'error') {
        console.error('Send to watch reconcile failed:', watch.message)
        return { ok: true, warning: on ? WATCH_COPY.failedOn : WATCH_COPY.failedOff }
    }
    return { ok: true }
}
```

Append to `src/app/plan/running/schemas.ts`:

```ts
/** W10: the switch sends nothing but its new state. */
export const watchSchema = z.object({ on: z.boolean() })
export type WatchPayload = z.infer<typeof watchSchema>
```

In `src/app/plan/running/actions.ts`:
- import `saveSendToWatch` from `@/utils/running/plan/send-to-watch`, and add `watchSchema` to the
  import from `./schemas`;
- append:

```ts
/** Running plan spec §10.4 (W10): the status card's "Send runs to my watch". */
export async function setSendToWatch(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = watchSchema.safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('setSendToWatch', () => saveSendToWatch(s.supabase, s.userId, parsed.data.on, s.ctx))
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running/plan/send-to-watch.test.ts src/app/plan/running/actions.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/send-to-watch.ts src/utils/running/plan/send-to-watch.test.ts src/app/plan/running/schemas.ts src/app/plan/running/actions.ts src/app/plan/running/actions.test.ts
git commit -m "feat(watch): setSendToWatch saves the switch and reconciles at once"
```

---

### Task 14: The switch on the status card (W11)

**Files:**
- Create: `src/components/ui/switch.tsx` (shadcn new-york Switch)
- Create: `src/app/plan/running/watch-switch.tsx`
- Modify: `src/utils/running/tab/view.ts` (`StatusView.sendToWatch`)
- Modify: `src/app/plan/running/status-card.tsx`, `src/app/plan/running/running-tab.tsx`, `src/app/plan/page.tsx`
- Test: `src/app/plan/running/watch-switch.test.tsx`, `status-card.test.tsx`, `running-tab.test.tsx`,
  `src/utils/running/tab/view.test.ts`

**Interfaces:**
- Consumes: `setSendToWatch` and `WatchPayload` (Task 13); `RunningActionResult`, `RUNNING_SAVE_FAILED`.
- Produces:
  - `StatusView.sendToWatch: boolean`, which is `running_plans.send_to_watch`;
  - `WatchSwitch({ on, onSetAction })`;
  - `StatusCard`'s new prop `onSetSendToWatchAction: (payload: WatchPayload) => Promise<RunningActionResult>`;
  - `RunningTab`'s new prop `onSetSendToWatchAction`, with the same signature.

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/watch-switch.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { RUNNING_SAVE_FAILED } from './action-types'
import { WatchSwitch } from './watch-switch'

const toggle = () => screen.getByRole('switch', { name: 'Send runs to my watch' })

describe('WatchSwitch (W11)', () => {
    it('turns on at once and asks the action to send the runs', async () => {
        const onSetAction = vi.fn().mockResolvedValue({ ok: true })
        render(<WatchSwitch on={false} onSetAction={onSetAction} />)
        await userEvent.click(toggle())
        expect(onSetAction).toHaveBeenCalledWith({ on: true })
        expect(toggle()).toHaveAttribute('aria-checked', 'true')
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
    })

    it('toggles from a tap anywhere on its row, which is at least 44 px tall', async () => {
        const onSetAction = vi.fn().mockResolvedValue({ ok: true })
        render(<WatchSwitch on={true} onSetAction={onSetAction} />)
        const row = screen.getByText('Send runs to my watch').closest('label')!
        expect(row).toHaveClass('min-h-11')
        await userEvent.click(screen.getByText('Send runs to my watch'))
        expect(onSetAction).toHaveBeenCalledWith({ on: false })
    })

    it('keeps the new state and shows the warning when the save stands but Garmin did not follow', async () => {
        const warning = "Saved, but Garmin isn't connected, so no runs were sent to your watch."
        render(<WatchSwitch on={false} onSetAction={vi.fn().mockResolvedValue({ ok: true, warning })} />)
        await userEvent.click(toggle())
        expect(await screen.findByRole('status')).toHaveTextContent(warning)
        expect(toggle()).toHaveAttribute('aria-checked', 'true')
    })

    it('reverts and says why when the save is refused or throws', async () => {
        const onSetAction = vi.fn()
            .mockResolvedValueOnce({ error: 'Save a goal or start a maintenance plan first.' })
            .mockRejectedValueOnce(new Error('network'))
        render(<WatchSwitch on={false} onSetAction={onSetAction} />)

        await userEvent.click(toggle())
        expect(await screen.findByRole('alert')).toHaveTextContent('Save a goal or start a maintenance plan first.')
        expect(toggle()).toHaveAttribute('aria-checked', 'false')
        // The switch is disabled while the save runs; the transition can end a tick after the alert renders.
        await waitFor(() => expect(toggle()).toBeEnabled())

        await userEvent.click(toggle())
        expect(await screen.findByRole('alert')).toHaveTextContent(RUNNING_SAVE_FAILED)
        expect(toggle()).toHaveAttribute('aria-checked', 'false')
    })
})
```

In `src/app/plan/running/status-card.test.tsx`:
- add `sendToWatch: false` to `STATUS`;
- in `renderCard`, add `const onSetSendToWatchAction = vi.fn().mockResolvedValue({ ok: true })`,
  pass `onSetSendToWatchAction={onSetSendToWatchAction}` to `StatusCard`, and return it too;
- append inside `describe('StatusCard (§9.2 item 2)', …)`:

```tsx
    it('shows Send runs to my watch under Edit fitness inputs, in its saved state (W11)', () => {
        renderCard({ ...STATUS, sendToWatch: true })
        const watch = screen.getByRole('switch', { name: 'Send runs to my watch' })
        expect(watch).toHaveAttribute('aria-checked', 'true')
        const edit = screen.getByRole('button', { name: 'Edit fitness inputs' })
        expect(edit.compareDocumentPosition(watch) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    })
```

In `src/app/plan/running/running-tab.test.tsx`:
- add `onSetSendToWatchAction: vi.fn().mockResolvedValue({ ok: true }),` to `actions`;
- add `sendToWatch: false` to `FULL.status`.

In `src/utils/running/tab/view.test.ts`, in
`'reports the goal check, the fitness source, the phase, the weeks to race and the season'`, add
`sendToWatch: false,` to the `toMatchObject` of `view.status`, then append in the same describe:

```ts
    it("carries the plan's Send runs to my watch (W11)", () => {
        expect(buildRunningView(input({ plan: { ...PLAN, send_to_watch: true } })).status!.sendToWatch).toBe(true)
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/app/plan/running src/utils/running/tab/view.test.ts`
Expected: FAIL: `./watch-switch` does not exist, there is no switch on the card, and
`status.sendToWatch` is undefined.

- [ ] **Step 3: Implement**

Create `src/components/ui/switch.tsx` (shadcn's new-york Switch, over the installed `radix-ui`):

```tsx
"use client"

import * as React from "react"
import { Switch as SwitchPrimitive } from "radix-ui"

import { cn } from "@/lib/utils"

function Switch({
  className,
  ...props
}: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer data-[state=checked]:bg-primary data-[state=unchecked]:bg-input focus-visible:border-ring focus-visible:ring-ring/50 dark:data-[state=unchecked]:bg-input/80 inline-flex h-[1.15rem] w-8 shrink-0 items-center rounded-full border border-transparent shadow-xs transition-all outline-none focus-visible:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50",
        className
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className={cn(
          "bg-background dark:data-[state=unchecked]:bg-foreground dark:data-[state=checked]:bg-primary-foreground pointer-events-none block size-4 rounded-full ring-0 transition-transform data-[state=checked]:translate-x-[calc(100%-2px)] data-[state=unchecked]:translate-x-0"
        )}
      />
    </SwitchPrimitive.Root>
  )
}

export { Switch }
```

Create `src/app/plan/running/watch-switch.tsx`:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { RUNNING_SAVE_FAILED, type RunningActionResult } from './action-types'
import type { WatchPayload } from './schemas'

/**
 * Send runs to my watch (running plan spec §9.2 item 2, §10.4; Wave 4 W11).
 * The switch shows its new state at once and reverts if the save is refused.
 * The whole row is its label, at least 44 px tall. It is not keyed on the
 * saved value: the save's revalidation would remount it and drop the warning
 * it just showed, and it is the only writer of send_to_watch.
 */
export function WatchSwitch({ on, onSetAction }: { on: boolean; onSetAction: (payload: WatchPayload) => Promise<RunningActionResult> }) {
    const [checked, setChecked] = useState(on)
    const [pending, startTransition] = useTransition()
    const [message, setMessage] = useState<{ tone: 'warning' | 'error'; text: string } | null>(null)

    const change = (next: boolean) => {
        setChecked(next)
        setMessage(null)
        startTransition(async () => {
            let result: RunningActionResult
            try {
                result = await onSetAction({ on: next })
            } catch {
                result = { error: RUNNING_SAVE_FAILED }
            }
            if ('error' in result) {
                setChecked(!next)
                setMessage({ tone: 'error', text: result.error })
            } else if (result.warning) {
                setMessage({ tone: 'warning', text: result.warning })
            }
        })
    }

    return (
        <div className="space-y-1 border-t pt-3">
            <Label htmlFor="send-to-watch" className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-normal leading-normal">
                <span>Send runs to my watch</span>
                <Switch id="send-to-watch" checked={checked} onCheckedChange={change} disabled={pending} aria-describedby="send-to-watch-help" />
            </Label>
            <p id="send-to-watch-help" className="text-xs text-muted-foreground">
                Your next seven days of runs go to Garmin Connect as structured workouts. Sync your watch to get them.
            </p>
            {message && (
                <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'text-sm text-destructive' : 'text-sm'}>
                    {message.text}
                </p>
            )}
        </div>
    )
}
```

In `src/utils/running/tab/view.ts`:
- `StatusView` gains `sendToWatch: boolean`;
- `statusView`'s returned object gains `sendToWatch: plan.send_to_watch,`.

In `src/app/plan/running/status-card.tsx`:
- import `WatchSwitch` from `./watch-switch`, and `WatchPayload` with `FitnessPayload` from
  `./schemas`;
- add the prop `onSetSendToWatchAction: (payload: WatchPayload) => Promise<RunningActionResult>` to
  the component's props and their type;
- directly after `<FitnessDialog … />`, add:

```tsx
                <WatchSwitch on={status.sendToWatch} onSetAction={onSetSendToWatchAction} />
```

- add ", and Send runs to my watch (Wave 4)" to the end of the component's comment.

In `src/app/plan/running/running-tab.tsx`:
- add `onSetSendToWatchAction: (payload: WatchPayload) => Promise<RunningActionResult>` to
  `RunningTabProps`, importing `WatchPayload` from `./schemas`;
- destructure it, and pass `onSetSendToWatchAction={onSetSendToWatchAction}` to `StatusCard`.

In `src/app/plan/page.tsx`:
- add `setSendToWatch` to the import from `./running/actions`;
- pass `onSetSendToWatchAction={setSendToWatch}` to `RunningTab`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx tsc --noEmit` and `npx vitest run src/app/plan src/utils/running/tab`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/ui/switch.tsx src/app/plan/running/watch-switch.tsx src/app/plan/running/watch-switch.test.tsx src/app/plan/running/status-card.tsx src/app/plan/running/status-card.test.tsx src/app/plan/running/running-tab.tsx src/app/plan/running/running-tab.test.tsx src/app/plan/page.tsx src/utils/running/tab/view.ts src/utils/running/tab/view.test.ts
git commit -m "feat(watch): Send runs to my watch on the Running tab"
```

---

### Task 15: Hand-over

**Files:**
- Modify: `AGENTS.md` (project structure), `README.md` (feature list)

- [ ] **Step 1: Documentation**

In `AGENTS.md`, in the project structure, the line
`├── garmin/                # Garmin Connect sync: token store, client helpers, mappers, lap sync, HR inputs`
becomes
`├── garmin/                # Garmin Connect sync: token store, client helpers, mappers, lap sync, HR inputs, the watch (workout payload, reconcile)`.

In `README.md`, append to the **Running plan (owner)** bullet: "With **Send runs to my watch** on,
the next seven days of runs go to Garmin Connect as structured workouts. Each step has its HR or
pace target. The plan keeps them up to date each morning and removes them two weeks after their
day."

- [ ] **Step 2: The full verification (Definition of Done)**

Run, in order, with the local stack up (`docker ps` lists `supabase_db_Sport-tracker`) and C:
above 2 GB free (`df -h /c`):

```bash
npx supabase db reset
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

Expected:
- **reset:** every migration replays, the new one last;
- **lint and tsc:** no errors;
- **test:** every test passes, and no stack-backed suite reports skipped. If the coach-card
  "runs Re-plan…" test fails only in the full run, rerun it alone;
- **build:** it compiles. That proves `WatchSwitch` and `StatusCard`'s new props cross the
  server–client boundary as plain JSON.

- [ ] **Step 3: The browser check (spec §13)**

Against the local stack, `npm run dev:local`. If Turbopack fails to resolve `tailwindcss`, use
`npx next dev --webpack` with `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321` and the local
publishable key (Wave 2c's environment note). Then, with Chrome DevTools MCP, use `emulate` at a
phone viewport (390 × 844); `resize_page` does not change `innerWidth`.
1. Sign in as `ada@arena.test` and open `/plan?tab=running`.
2. The status card shows **Edit fitness inputs**, then **Send runs to my watch** below it, off, with
   its help line.
3. The switch's row is at least 44 px tall (`getBoundingClientRect().height`). Tapping the row's
   text turns the switch on. The warning "Saved, but Garmin isn't connected, so no runs were sent to
   your watch." appears, since the seed has no Garmin credentials (W10). The page must not blank.
4. Reload: the switch is still on. Tap it off: the "stay on your watch for now" warning appears.
5. No horizontal overflow: `document.documentElement.scrollWidth === innerWidth`.
6. Repeat 2 to 5 in dark mode (`emulate` with `prefers-color-scheme: dark`). The switch's off
   track is visible against the card.
7. Sign in as `linus@arena.test` and confirm `/plan` is still out of reach (competitor tier).

Record the result, with a screenshot of step 3, in the hand-over message.

- [ ] **Step 4: roborev, repository-wide**

Run: `node .claude/hooks/roborev-open-findings.mjs </dev/null`
Expected: no open failing review for this repository. If any is open, stop and report it to the
owner, who runs `/roborev-fix`. Do not open the PR with a failing review open (AGENTS.md).

- [ ] **Step 5: Commit**

```bash
git add AGENTS.md README.md
git commit -m "docs(watch): the watch in the project structure and the README"
```

- [ ] **Step 6: The owner's live check, after the deploy and the merge**

This step is the owner's. It cannot be faked locally, because Garmin is reachable only with the
owner's credential. Order: the migration goes to production first (see "Deploy order"), then the
merge. Then:
1. On the Running tab, turn **Send runs to my watch** on. No warning should appear.
2. In Garmin Connect's calendar, each run of the next seven days shows on its day as "ST · <title>".
3. Open one quality run's workout and check:
   - the steps and their order;
   - the HR targets;
   - the step notes: Garmin accepted `description` (W19);
   - a pace target, e.g. on a long finish or a race-pace rep, reads as the intended pace range
     (W19). If Connect shows the bounds the wrong way round, swap `targetValueOne` and
     `targetValueTwo` in `paceTarget`, in `workout-payload.ts`.
4. Sync the watch: the workout is on it.
5. Turn the switch off. Every "ST · " workout and its calendar entry is gone, and nothing is left
   on Garmin Connect's home screen (W2).
6. Turn it back on for the season.

If step 1 warns that some runs didn't reach Garmin, read that morning's or this action's
`planner_runs.error` / the server log: it names the step and the status (`watch create: 400` means
Garmin refused the payload: check W19's two details first).

## What the next waves inherit

- **Deploy order:** migration `20261122000000` goes to production before the merge, with the
  owner's approval.
- **Parked (W19):**
  - the switch's reconcile takes no lock against a morning run;
  - a manual plan save leaves the watch for the next morning;
  - the two payload details W19 lists stay unverified until the owner's live check.
- **The watch's lag** equals the calendar's. A Running-tab save that regenerates a workout reaches
  the watch when the Morning Coach next re-stamps its session (W4).

## Self-review notes

Each spec requirement and carried item, and the task that builds it:

| Requirement | Task |
|---|---|
| §10.1 the window, today to today + 6, and its runs | 10 |
| §10.2 pass 1, create and schedule | 10, 11 |
| §10.2 pass 2, recreate a changed session | 10, 11 |
| §10.2 pass 3, a cancelled row, or sending off | 8 (W3), 10, 11 |
| §10.2 "only ids it stored itself"; the "ST · " names | 9, 11 |
| §10.3 the payload, its targets and the softened variant | 9 |
| §10.4 step 8, Re-plan, `watch_synced`, the widened gate, the switch | 12, 13, 14 |
| §10.5 failures as warnings; tokens after the writes | 11, 12 |
| §10.6 the columns and the trigger's ignore list | 7 |
| §12.2 `setSendToWatch` takes the user from `auth.getUser()` | 13 |
| §13 golden payloads; the three passes and idempotence; the trigger's ignore list | 9, 11, 7 |
| The owner's prune of past workouts (2026-11-22) | 10, 11 |
| Every carried item (W1's table) | 1–6, 9, 11, 14 |

