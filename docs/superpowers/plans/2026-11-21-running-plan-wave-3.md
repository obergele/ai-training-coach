# Running Plan — Wave 3: the review — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Each morning the Running Coach stage reviews the runs that synced since the last review,
and the workouts that were newly missed. Code computes each run's signals: completion, HR against
the cap, decoupling, and, for a 3×10 or 4×4, the pace held at the session's HR against the athlete's
own recent sessions. One Claude call judges them and returns at most three bounded operations: ease a
run, hold progression, make next week a cutback, or adjust fitness. Code checks every operation
against its limits and the plan's invariants, applies the valid ones, and shows the review on the
Running tab with a **Review my run** button.

**Architecture:**
- **The plan model learns two adjustments (Tasks 1–4).** A hold and a restarted cutback rhythm
  live on `running_plans.adjustments`, so every later regeneration keeps them (R2). A missed workout
  gets its own `reviewed_at`, so a review that is skipped or fails still sees it the next morning
  (R3). The generator, the invariants, the Running tab and the saves read both.
- **Signals (Tasks 6–8).** These are pure.
  - `shape.ts` finds a session's reps: structured steps first, then a detected 4×4 or 3×10 shape,
    then the HR or pace fallback. It also computes each rep's second half.
  - `signals.ts` computes §7.3's numbers and flags.
  - `history.ts` finds the athlete's recent same-kind sessions, for the reference pace.
- **Operations (Tasks 9–10).** Pure. `ops-schema.ts` is the model's output shape. `ease.ts`
  rewrites one run. `ops.ts` checks each operation and applies the set to an in-memory copy through
  the real generator, then checks the invariants (R5).
- **The call (Tasks 11–12).** `brief.ts` and `prompt.ts` are pure. `call.ts` in the planner becomes
  generic, so the review reuses the Morning Coach's transport, the only SDK caller, at effort
  `medium` and inside its own 60 s slice.
- **The stage (Tasks 13–14).** `review-load.ts` reads, `apply-ops.ts` writes and `review.ts`
  orchestrates. `applyReconcile` stops stamping `reviewed_at`; the review stamps it according to its
  status (§11). The Morning Coach passes its run deadline in.
- **The tab (Tasks 15–16).** A pure review view model, then the **Latest review** card between the
  status card and This week, with **Review my run**.
- **Hand-over (Tasks 17–18).** Seed data, documentation, full verification and a browser check.

Two migrations, both adding a column. No new table, route, dependency or environment variable.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), Zod 4, `@anthropic-ai/sdk` (structured outputs; the transport this wave
generalises), date-fns 4 and date-fns-tz, vitest with jsdom and Testing Library. All already
installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §2, the decisions. 7, 8 and 11 are the ones this wave builds: code generates and the agent
  operates; operations apply automatically; pace progresses only on evidence;
- §3.2 and §3.3, the time budget and failure isolation;
- §5.1 `running_reviews`, `running_workouts` and `running_plans`;
- §6.4 (the guide pace), §6.7 (the cutback rhythm and the first week), §6.9 and §6.10;
- **§7, all of it: this wave builds §7.1 and §7.3–§7.8**;
- §9.2 item 3, §11, §12 and §13's `coach/*` lines.

Also read the earlier waves' decisions. This plan builds on them and cites them:
- Wave 2a's D1–D14: `docs/superpowers/plans/2026-11-19-running-plan-wave-2a.md`;
- Wave 2b's B1–B18: `docs/superpowers/plans/2026-11-20-running-plan-wave-2b.md`;
- Wave 2c's C1–C18: `docs/superpowers/plans/2026-11-20-running-plan-wave-2c.md`.

The Garmin spike's findings (`docs/superpowers/spikes/2026-11-19-running-plan-garmin.md`, §1 and
§8) describe the lap payloads every signal reads. This plan's decisions are numbered **R1–R30**.

## Global Constraints

- Mobile first: 44 px touch targets (`h-11` / `min-h-11`), no horizontal overflow, checked at a
  phone viewport before desktop (AGENTS.md, spec §9).
- Every prop that crosses the server–client boundary is plain JSON. A real `npm run build` proves it
  (memory: the RSC boundary is untested by vitest).
- Every user-facing string is English. Use "you", plain words, no exclamation marks.
- Every new number lives in `src/utils/running/plan/constants.ts` (spec §6), except the stage's time
  slices, which live beside `LAP_SYNC_SLICE_MS` in `src/utils/running/coach/`.
- Pure modules take rows and return values. Database reads and writes live in the files whose names
  say so (`review-load.ts`, `apply-ops.ts`, `persist.ts`, `apply-reconcile.ts`).
- Every write names `user_id` and runs under the caller's session. A database error throws
  `Error('<table> <step>: <code>')` and is never logged with a payload (spec §12.8; AGENTS.md
  multi-user rules 2, 3 and 8).
- Nothing logged contains laps, HR, a brief, an output or a Garmin payload; only a step name and a
  code.
- Among source files, `@anthropic-ai/sdk` is imported only by `src/utils/planner/agent/call.ts`.
  Tests may import it to build a fake client, as `transport.test.ts` does.
- No `any`. No new dependency. Files under ~300 lines; a component over that is split.
- Every touched file is UTF-8, written with the Write or Edit tools, never PowerShell
  `Set-Content`/`Out-File`. Before each commit, check every touched file:
  `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- Tests sit next to the source as `*.test.ts(x)`. Integration tests against the local stack
  self-skip when it is down (`checkStackIsUp`). Before trusting a green run of them, check that
  `docker ps` lists `supabase_db_Sport-tracker`.
- Commits: one per task at least, the message ending with the attribution line the session gives.
  Never `--no-verify`.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-3`. The same commit carries the
   spec's four small updates: R2's and R3's columns in §5.1, R3's trigger in §7.1, and R4's rule in
   §7.6.
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **Stop and report the findings to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start. At most two implementation agents run
   at once (rule 3); this plan's tasks are sequential.

## Deploy order (load-bearing)

Both migrations (`20261121000000`, `20261121000100`) go to production **before** the branch merges,
with the owner's approval and AGENTS.md's sequence. Every morning's review reads
`running_workouts.reviewed_at` and every regeneration reads `running_plans.adjustments`. A merge that
comes first makes the stage record `failed_retryable` every morning (`running_workouts missed:
42703`). The Morning Coach still runs, because the stage never blocks it (§3.3). The Running tab's
saves fail too, though, because they write `adjustments`.

## Decisions this plan makes

The spec is binding. Where it is silent or ambiguous, this plan decides. Code comments cite these
numbers.

- **R1 — Scope.** Spec §7.1 and §7.3–§7.8, §9.2 item 3 and §11, with their §13 tests. It also takes
  every carry-forward item addressed to Wave 3:
  - **Wave 1:** pass the run deadline into the stage (R17). Structured laps: reps share
    `wktStepIndex` 1 and are delimited by RECOVERY laps; a 3×10 rep is split by the 1 km auto-lap;
    a stop lap has no index (R7).
  - **Wave 2a:**
    - invariants on an operation-touched plan (R5);
    - the first week's volume (R26);
    - `applied: []` on a thrown reconcile (R3, R20).
  - **Wave 2b:**
    - the card's place (R21) and the `held` wording (R22);
    - a save over an eased run (R4);
    - the residual races (R25);
    - `needsResult` per distance (R23);
    - the Coach card's uncaught throw (R21);
    - the seed (R27).
  - **Wave 2c:**
    - a failed `running_reviews` read (R24);
    - softened sessions (R11);
    - `last_review` (R19).

  Wave 4 (the watch) is out of scope.
- **R2 — A hold and a restarted cutback rhythm live on the plan row**, in `running_plans.adjustments
  jsonb not null default '{}'`, shaped `{ hold?: { from_week, until_week, km, long_km }, rhythm_from?:
  'yyyy-MM-dd' }` (migration `20261121000000`).
  - *Why:* both are parameters of every regeneration from next Monday, and regenerations happen on
    later mornings too: a re-anchor, an HR change, a later review, a save. Held only in memory, the
    first such regeneration would silently undo `hold_progression` or put back the cutback that
    `cutback_next_week` moved.
  - *Lifecycle:*
    - A change of kind clears it: a save with a new kind, or the race → maintenance transition.
    - A same-kind goal save and a fitness save keep it.
    - An expired hold (its `until_week` before the week being generated) is ignored, and nothing
      deletes it.
  - *The rhythm:* from `rhythm_from` on, the week is the fourth of its rhythm, a cutback, and the
    weeks after count on from there. Weeks before it keep their place. A maintenance block is cut
    short at `rhythm_from`, and a new block starts the week after.
  - *No trial in a requested cutback:* a cutback the review asked for never holds the pace block's
    time trial, and in a race plan never holds a rule-placed trial. A tired athlete is not sent on an
    all-out 5K. The trial moves to the next eligible week by its own rule.
- **R3 — A missed workout carries its own review stamp**, `running_workouts.reviewed_at timestamptz`
  (migration `20261121000100`). It is NULL until a review covers it.
  - §7.1's "a workout was newly marked missed in this run" becomes "a missed workout whose
    `reviewed_at` is NULL". The trigger therefore survives three things:
    - a `skipped_budget` or `failed_retryable` review;
    - a stage that throws after its missed write (Wave 2a's "`applied: []` on a thrown reconcile");
    - a review that the same run never reached.
  - The migration stamps every workout already missed, so the first review has no backlog.
  - Completed runs keep `garmin_activities.reviewed_at`; only missed rows use the new column.
- **R4 — Owner decision 2026-11-21: a regeneration replaces an eased run.** An ease (the row's
  `source: 'review'`) lasts until a regeneration rewrites its week. The generator's prescription
  then comes back, with `source: 'generator'`.
  - This answers Wave 2b's question: a Running-tab save may overwrite an eased run.
  - The stage regenerates from next Monday, so an ease in the current week survives every stage
    regeneration.
  - Within one review, eases apply after its regeneration (§7.6), so a review never undoes its own
    ease. It can replace an earlier review's ease in a week it rewrites. The brief marks eased runs
    (`upcoming[].eased`), and the prompt says a regeneration replaces them, so the model re-eases
    one that should stay eased.
  - An eased time trial is no longer a `time_trial` row. Later regenerations read its week as a
    normal one, and the catalogue places a trial again while the anchor stays old, which is the
    point.
- **R5 — How the invariants treat an operation-touched plan** (Wave 2a carry-forward).
  `planReviewOps` checks in two steps:
  1. The regenerated plan before any ease. The generator's own `checkPlanInvariants` already runs on
     it, and a `PlanInvariantError` becomes violations.
  2. The eased plan, with the chained checks off (`fromWeek` past the last week): invariants 1, 4
     and 6, plus each ease's own limits.

  *Why:*
  - An ease only lowers one run, so it cannot break a cap. Yet the D10 chain would read an eased
    run as the next week's reference, and fail that week on invariant 2 or 3, though the generator
    sized it from the uneased run.
  - Without a regeneration, stored weeks are not re-chained either: today's volume inputs are not
    the ones those weeks were generated from, and re-chaining them would blame the operations for
    drift in the actual runs.
  - Invariant 4's "unchanged" is compared only when nothing regenerated. A regeneration may
    re-render the race, which the generator's own invariant 4 already checks. An ease can never
    target the race (R14).
- **R6 — Owner decision 2026-11-21: a one-lap rep's second-half HR is the midpoint of the lap's
  average and maximum.** A rep's second half is measured by time.
  - A lap that the half-point falls inside stands for its share of the second half with
    `(avg_hr + max_hr) / 2`: in a hard rep HR climbs and peaks near the end. A lap wholly inside the
    second half stands with its `avg_hr`.
  - A one-lap 4×4 rep therefore reads its lap's midpoint. Without a `max_hr` the average stands.
  - Distance in a portion is the lap's distance pro rata, so `pace_at_hr` is the second halves' total
    time over their total distance.
- **R7 — A session's reps.**
  1. **Structure:** maximal runs of consecutive ACTIVE or INTERVAL laps sharing one
     `wkt_step_index`; any other lap ends a run (spike §8). The stop lap carries no index and is
     never work. A 3×10, 4×4 or race-pace session needs at least two such reps, a long finish one,
     so a structured *easy* run matched to a quality workout falls through.
  2. **Shape:** the reps of `detectSessionShape`.
  3. **Fallback:** HR-steered sessions take laps whose average HR reaches the band's lower edge;
     pace-steered ones take laps faster than the midpoint of E-fast and T-slow. Each such lap of at
     least `MIN_WORK_LAP_S` (30 s) is one rep.

  A 3×10 or 4×4 whose laps show the *other* shape was not that workout, so only the fallback reads
  it. A 3×10 run on a 4×4 day then never becomes the 4×4's reference or guide pace.

  `work_source` records which: `structure`, `shape` or `fallback`.
  - Only `structure` and `shape` give a `pace_at_hr` that may become a reference or a guide pace,
    and only they may raise a pace flag (§7.3: a fallback run "never becomes a reference").
  - Without an HR band, a 3×10 or 4×4 raises only the fewer-reps flag.
- **R8 — `detectSessionShape` reads segments.**
  - It first collapses each structured work run into one segment, because a structured 3×10's reps
    are split by the 1 km auto-lap.
  - It then looks among consecutive segments for §7.3's patterns, each rep followed by a recovery:
    - a **4×4**: reps of 210–270 s, recoveries of 120–240 s;
    - a **3×10**: reps of 540–660 s, recoveries of 30–150 s.
  - Two guards keep steady running from reading as a shape:
    - every recovery runs at most `SHAPE_RECOVERY_SPEED_MAX` (0.85) of the reps' mean speed, since a
      steady 4:00/km run of 1 km auto-laps is "4 min, 4 min, 4 min…";
    - an unstructured run whose laps are mostly exact kilometres (within `AUTO_LAP_TOLERANCE_M`,
      5 m) has no shape (§7.3: "a run with 1 km auto-laps has no shape").
- **R9 — Reference and guide paces.**
  - **The reference (§7.3)** is the median `pace_at_hr` of the last three same-kind,
    same-environment sessions within 84 days before the run, from structure or shape; fewer than
    two gives none. It is computed from laps at review time. It covers runs matched to a 3×10 or
    4×4 and every other run whose laps show the shape, so backfilled history counts.
  - **The guide pace (§6.4, `lastTime`)** is the latest *completed workout* of that kind and
    environment whose review recorded a `pace_at_hr` from structure or shape.
    - `regeneratePlan` reads it from `running_workouts.actual`, with no laps, so a Running-tab save
      uses it too.
    - Unplanned detected sessions feed the reference only (§6.4 says "completed session").
- **R10 — `actual` gains `pace_at_hr`, `work_source` and `softened`.** These are optional JSON
  fields, with no migration. Before the Claude call, the review writes each matched workout's
  `actual.flags` and these three, whatever the call's outcome, because they are facts about the run.
  The raise and cut evidence (§7.6) and the guide pace read them.
- **R11 — Softened sessions** (Wave 2c carry-forward). Some matched runs had a softened session:
  the workout's planned session has intensity `easy` and notes starting `Softened by your coach`
  (Wave 2c C5). Such a run:
  - is judged as an easy run against the HR cap;
  - has its completion measured as moving time against the session's `duration_minutes`;
  - yields no `pace_at_hr` and no quality flag;
  - is marked `softened: true` in the brief.

  The session is the latest one linked to the workout.
- **R12 — The quality runs behind raise and cut** (§7.6) are the completed workouts of kind
  `tempo`, `intervals` or `race_pace` (slot 1's sessions), newest first by week, at most three.
  Raising needs `quality_strong` on two of them, and cutting needs `quality_short` on two, even when
  fewer than three exist. Time trials and the race re-anchor instead, and a long finish is the long
  run.
- **R13 — The phases that block an operation.**
  - "Neither is allowed in the taper": raising and cutting are refused when this week or next week
    is taper or recovery.
  - `hold_progression` is refused when this week is taper or recovery, has no long run, or when any
    of the `weeks` weeks it holds is taper, recovery, or not in the plan.
  - `cutback_next_week` is refused when next week is not in the plan or is peak, taper or recovery.
  - `hold_progression` and `cutback_next_week` together are refused (§7.6: "cutback or hold").
  - "This week" is the week of today, and its planned level (the hold's `km` and `long_km`) is the
    total and slot-2 distance of its rows, any status.
- **R14 — An ease.** It targets a planned workout in `upcoming`, never the race. `upcoming` is every
  planned workout whose week overlaps today to today + 13.
  - **`to: 'easy'`** is allowed on `tempo`, `intervals`, `race_pace`, `time_trial` and
    `long_finish`, and gives an easy run that lasts no longer:
    - slot 1 becomes an `easy` run of the workout's own `est_minutes`;
    - slot 2 becomes a `long` run of the kilometres those minutes cover at mid-E pace, rounded down
      to half kilometres.
  - **`to: 'shorter'`** is allowed on `easy`, `easy_strides`, `long`, `long_finish` and `recovery`.
    `distance_km`, rounded to 0.1 km, must be at least 0.6 × the original and below it.
    - An easy run keeps its strides.
    - A long finish becomes a plain `long` run: an ease softens, so its goal-pace finish goes.

  Every eased row gets `source: 'review'`. Its title, notes, distance and minutes are rendered from
  the new structure, at the paces after any `adjust_fitness` (§7.6: "unless an ease touches it").
- **R15 — Application is exactly what was validated.** `planReviewOps` returns the new fitness, the
  new adjustments, the regenerated drafts and the eased rows. `applyReviewOps` writes those, through
  `writeGenerated`, the write half of `regeneratePlan`. It never generates again.
  - `adjust_fitness` sets `vdot` to `roundVdot(vdot + delta)`, clamped to `VDOT_MIN`–`VDOT_MAX`.
  - A positive delta stamps `last_raise_on` with today. The anchor's `source`, `date` and
    `confidence` are kept: the review nudges fitness, it does not re-anchor it.
- **R16 — The review's plan write is guarded.** Just before writing `fitness` or `adjustments`,
  `applyReviewOps` re-reads both and compares them, as key-sorted JSON, with the plan it reviewed.
  If either changed (a save landed during the review), no operation is applied, the review is still
  `done`, and a warning says so.
- **R17 — The budget** (§3.2; Wave 1 carry-forward). `RunningCoachArgs` gains `deadline`, the
  Morning Coach's run deadline.
  - The lap sync ends at `min(start + LAP_SYNC_SLICE_MS, deadline − COACH_RESERVE_MS)`, and the HR
    fetch likewise.
  - The review starts only if `REVIEW_SLICE_MS + COACH_RESERVE_MS` (200 s) remain; otherwise
    `skipped_budget`.
  - It then has `REVIEW_SLICE_MS` (60 s). An attempt lasts at most `REVIEW_ATTEMPT_MS` (45 s), and
    a retry needs `MIN_ATTEMPT_MS` (30 s) left.
  - A retry that does not fit ends `failed_retryable`, not `failed_final`: the second attempt never
    happened.
- **R18 — What a review covers:**
  - every run this morning's reconcile processed (matched or unplanned; never a held race-day run);
  - every missed workout whose `reviewed_at` is NULL.

  The brief carries at most `MAX_REVIEW_RUNS` (6), the newest. Older ones are stamped with them:
  after days of outage they are history.
- **R19 — Statuses and summaries** (§11).

  | Status | Summary | Stamps |
  |---|---|---|
  | `done` | the assessment | runs and missed workouts |
  | `failed_final` | "The review couldn't adjust the plan; it stands as it was." | runs and missed workouts |
  | `skipped_budget`, `failed_retryable`, `nothing_to_review`, `no_plan` | none | none |

  The Morning Coach reads the summary of today's latest row that has one (C12).
- **R20 — `applyReconcile` reports progress and no longer stamps.** It writes the steps it decided
  into the caller's `progress` before its first write, so a throw still records them. It returns
  the post-reconcile plan, the runs it processed with full laps, and their matches. `reviewed_at` on
  activities is now the review's to stamp (R19). This is safe: Wave 2a built every reconcile step
  to replay idempotently.
- **R21 — The review card and Review my run.**
  - The card sits between the status card and This week.
  - It shows the latest review that ran (`done` or `failed_final`): when it ran, the summary, and
    what changed in plain words.
  - When a later run was `skipped_budget` or `failed_retryable`, a status line says so.
  - **Review my run** calls `replanNow` through a shared `useReplan` hook that catches a thrown
    action. The Coach card uses the same hook, which fixes Wave 2b's carry-forward: a thrown
    `replanNow` blanked `/plan`.
- **R22 — Plain words for each applied step** (§9.2; Wave 2b carry-forward for `held`).

  | Step | Words |
  |---|---|
  | ease to easy | `Eased Thursday's 4×4 min to an easy run`; unscheduled: `Eased 4×4 min (week of 30 Nov) to an easy run` |
  | ease shorter | `Shortened Sunday's Long run 14 km to 12 km` |
  | hold | `Held your volume and long run for 2 weeks` (or `for a week`) |
  | cutback | `Made the week of 30 Nov a cutback week` |
  | fitness | `Paces slowed by 1 VDOT point` / `Paces sped up by 0.5 VDOT points` |
  | re-anchor | `New fitness from your time trial: VDOT 44 → 45.2` (or `race`) |
  | re-anchor skipped | `Your time trial didn't change your fitness: <reason>` |
  | detraining | `Paces eased after 16 days without running: VDOT 45 → 43.7` |
  | missed | `Missed: 4×4 min (week of 9 Nov)` |
  | held | `Waiting for the day after the race to record your race-day runs` |
  | maintenance | `Race recorded. Your maintenance plan starts Mon 30 Nov` (missed: `Your race wasn't recorded. …`) |

  `match`, `unplanned`, `regenerate` and `extend` are not shown.
- **R23 — `needsResult` per distance** (Wave 2b carry-forward). The form view says, per distance,
  whether there is no plan and no prediction for it. The goal bar asks for a result when the chosen
  distance, or the half that No race anchors on, has none, and requires it only for the button that
  needs it.
- **R24 — A failed `running_reviews` read** (Wave 2c carry-forward) gives `lastReview: null` and a
  warning. The workouts still reach the Morning Coach's brief, so its linked run sessions are not
  cancelled for a missing summary.
- **R25 — Residual races, noted** (Wave 2b carry-forward). Two save paths can overwrite a fitness the
  stage wrote in between:
  - a fitness save racing the stage's fitness write (B9);
  - a goal save, which writes back the fitness it read.

  Wave 3 adds a third writer (`adjust_fitness`), and R16 guards only that one. The other two stay
  accepted: there is one athlete, a save during the 08:00–09:30 stage run is rare, and the next
  re-anchor or review corrects fitness.
- **R26 — The first week's volume is checked** (Wave 2a carry-forward). Invariant 3 also checks the
  first chained week: it may total more than `recent_weekly_km` only when its easy run is at its
  4 km floor. That is §6.7's `max(recent, minimums)`. Generation already satisfies it (`fillEasy`);
  the invariant makes it a check.
- **R27 — Seed.** The seed gives Ada:
  - laps for this week's completed 3×10, as a structured session, and for last week's long run, as
    1 km auto-laps;
  - this week's easy run eased shorter;
  - yesterday's `done` review describing both.

  Nothing else in the running seed changes.
- **R28 — The brief's additions to §7.4's sketch:**
  - `missed`, the workouts being reviewed as missed;
  - each reviewed run's `softened` and its workout's `title`;
  - `upcoming[].title`, `scheduled` (the session date) and `eased`;
  - `limits.hold_weeks_max` and `limits.cutback_allowed`, so the model knows what validation will
    accept, as §7.4 intends for `raise_allowed`;
  - `history` rows' `title`.
- **R29 — The output schema.** Every operation field is present and nullable (`anyOf` with `null`,
  as Wave 2c C14), because structured outputs need every property required. Code enforces:
  - the text limits, by clamping, as the planner's `clampAgentPlan` does;
  - "at most three operations, each at most once", as violations.
- **R30 — The call.** `call.ts` gains a generic `structuredTransport(spec)` and `callWithRetry`.
  - `anthropicTransport` and `planWithCoach` keep their signatures and behaviour; their tests are
    unchanged.
  - The review uses the same model, `max_tokens` and betas, `effort: 'medium'` (§7.8) and its own
    system prompt and schema.
  - Opus 5.5 defaults to `medium`; the review sets it explicitly anyway.

## Files

| File | Task | Responsibility |
|---|---|---|
| `supabase/migrations/20261121000000_running_plans_adjustments.sql` | 1 | R2's column |
| `supabase/migrations/20261121000100_running_workouts_reviewed_at.sql` | 1 | R3's column and backfill |
| `src/utils/running/plan/types.ts` | 1 | `PlanAdjustments`, `WorkSource`, `actual`'s new fields, `PlanWeek.restart` |
| `src/utils/running/plan/constants.ts` | 1 | §7.3–§7.7's numbers |
| `src/utils/running/plan/phases.ts`, `maintenance.ts`, `catalogue.ts` | 2 | the restarted rhythm |
| `src/utils/running/plan/invariants.ts` | 2, 3 | rhythm-aware cutbacks; R26 |
| `src/utils/running/plan/generate.ts` | 2, 3 | rhythm, hold, `structureContext` |
| `src/utils/running/tab/view.ts`, `chart.ts` | 2, 15 | rhythm-aware markers; the review view; R23 |
| `src/utils/running/plan/persist.ts` | 4 | `writeGenerated`, `loadLastTimePaces` |
| `src/utils/running/plan/save.ts`, `coach/apply-reconcile.ts` | 4, 14 | adjustments' lifecycle; R20 |
| `src/utils/planner/agent/running-inputs.ts` | 5 | R24 |
| `src/utils/running/coach/shape.ts` | 6 | reps, second halves, `detectSessionShape` |
| `src/utils/running/coach/signals.ts` | 7 | §7.3 |
| `src/utils/running/coach/history.ts` | 8 | reference sessions |
| `src/utils/running/coach/ops-schema.ts`, `ease.ts` | 9 | the output shape; one ease |
| `src/utils/running/coach/ops.ts` | 10 | limits, `planReviewOps` |
| `src/utils/running/coach/brief.ts`, `prompt.ts` | 11 | §7.4, §7.8 |
| `src/utils/planner/agent/call.ts`, `src/utils/running/coach/call.ts` | 12 | R30 |
| `src/utils/running/coach/review-load.ts`, `apply-ops.ts` | 13 | the review's reads and writes |
| `src/utils/running/coach/review.ts`, `run.ts`; `src/utils/planner/agent/run.ts` | 14 | orchestration, the stage, the deadline |
| `src/utils/running/tab/review.ts`, `load.ts` | 15 | the card's words and data |
| `src/app/plan/use-replan.ts`, `coach-card.tsx`, `running/review-card.tsx`, `running/running-tab.tsx`, `running/goal-bar.tsx`, `page.tsx` | 16 | the UI |
| `supabase/seed.sql` | 17 | R27 |
| `AGENTS.md`, `README.md` | 18 | documentation |

## Task 1: The two columns, the types and the review's constants

**Files:**
- Create: `supabase/migrations/20261121000000_running_plans_adjustments.sql`
- Create: `supabase/migrations/20261121000100_running_workouts_reviewed_at.sql`
- Create: `src/utils/running/plan/columns.test.ts`
- Modify: `src/utils/running/plan/types.ts`
- Modify: `src/utils/running/plan/constants.ts` (append a section)

**Interfaces:**
- Produces: `WorkSource`, `HoldAdjustment`, `PlanAdjustments`; `RunningPlanRow.adjustments?`;
  `WorkoutActual.pace_at_hr?`, `.work_source?`, `.softened?`; `PlanWeek.restart?`; every §7.3–§7.7
  constant named below.

- [ ] **Step 1: Write the first migration**

`supabase/migrations/20261121000000_running_plans_adjustments.sql`:

```sql
-- running_plans.adjustments: the review's regeneration parameters
-- (docs/superpowers/plans/2026-11-21-running-plan-wave-3.md, R2).
--
-- hold_progression and cutback_next_week (running plan spec §7.6) change how
-- every later regeneration sizes the weeks from next Monday on: a hold keeps
-- the volume and the long run at one week's level for one or two weeks, and a
-- cutback restarts the four-week rhythm. Every regeneration reads them here,
-- so a later one (a re-anchor, an HR change, a save) keeps them:
--   { "hold": { "from_week", "until_week", "km", "long_km" }, "rhythm_from": "yyyy-MM-dd" }
-- An empty object means nothing is adjusted.
--
-- RLS intent: unchanged. running_plans keeps its four ownership policies
-- (auth.uid() = user_id); this adds a column only.

ALTER TABLE public.running_plans
    ADD COLUMN IF NOT EXISTS adjustments JSONB NOT NULL DEFAULT '{}'::jsonb;
```

- [ ] **Step 2: Write the second migration**

`supabase/migrations/20261121000100_running_workouts_reviewed_at.sql`:

```sql
-- running_workouts.reviewed_at: when a review covered a missed workout
-- (Wave 3 plan, R3). NULL while none has. Running spec §7.1 reviews a workout
-- "newly marked missed". Keeping that on the row means three cases still see
-- the workout on the next run: a review skipped for time, a review that fails
-- and retries, and a stage that throws after its missed write. Completed runs
-- keep garmin_activities.reviewed_at; only missed rows use this column.
--
-- Every workout already missed is stamped now, so the first review after the
-- deploy has no backlog. Applied once by the CLI: a hand re-run after the
-- deploy would also stamp workouts missed since and still waiting for review.
--
-- RLS intent: unchanged; running_workouts keeps its four ownership policies.
-- The keep-outcome trigger (20261120000000) lets this update through: it
-- skips only a completed or missed row going back to planned.

ALTER TABLE public.running_workouts
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

UPDATE public.running_workouts
SET reviewed_at = now()
WHERE status = 'missed' AND reviewed_at IS NULL;
```

- [ ] **Step 3: Write the failing column test**

`src/utils/running/plan/columns.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { Fitness } from './types'

const stackIsUp = await checkStackIsUp()

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

/** Wave 3 R2 and R3: the two columns exist, with their defaults, and the owner reads both. */
describe.skipIf(!stackIsUp)('Wave 3 columns', () => {
    const admin = makeAdminClient()
    const email = `running-columns-${Date.now()}@example.test`
    let userId = ''

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('gives a new plan empty adjustments, and running_workouts a reviewed_at the owner can read', async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        const plan = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-16', fitness: FITNESS }).select('adjustments').single()
        expect(plan.error).toBeNull()
        expect(plan.data!.adjustments).toEqual({})

        const user = await signIn(email)
        const read = await user.from('running_workouts').select('id, reviewed_at').eq('user_id', userId)
        expect(read.error).toBeNull()
        expect(read.data).toEqual([])
    })
})
```

- [ ] **Step 4: Run it against the old schema to see it fail**

Run: `docker ps --format "{{.Names}}" | grep supabase_db_Sport-tracker` (start the stack with the
command in AGENTS.md if it is missing), then `npx vitest run src/utils/running/plan/columns.test.ts`.
Expected: FAIL. The insert's `select('adjustments')` errors with code `42703` (no such column).

- [ ] **Step 5: Replay every migration**

Run: `npx supabase db reset`
Expected: every migration applies, ending with `20261121000100`, and the seed loads, with no error.
Then: `docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT count(*) FILTER (WHERE status = 'missed' AND reviewed_at IS NULL) AS unstamped FROM public.running_workouts;"`
Expected: `unstamped` is `0`; the seed's missed workout is stamped.

- [ ] **Step 6: Run the test again**

Run: `npx vitest run src/utils/running/plan/columns.test.ts`
Expected: PASS.

- [ ] **Step 7: Add the types**

In `src/utils/running/plan/types.ts`, replace the `WorkoutActual` block with:

```ts
/** Wave 3 R7: where a quality run's reps came from. Only structure and shape give a reference. */
export type WorkSource = 'structure' | 'shape' | 'fallback'

/** `running_workouts.actual`: the matched run (§5.1). The review adds the flags and R10's fields. */
export type WorkoutActual = {
    distance_km: number | null
    moving_seconds: number | null
    pace_s_per_km: number | null
    avg_hr: number | null
    flags: string[]
    /** §7.3: the pace held over the reps' second halves, whole s/km (R6, R9). */
    pace_at_hr?: number | null
    work_source?: WorkSource | null
    /** R11: the Morning Coach softened the session, so the run was judged as an easy run. */
    softened?: boolean
}
```

After the `ManualResult` type, add:

```ts
/** §7.6 hold_progression (Wave 3 R2): volume and the long run held at one week's level, from_week to until_week (Mondays). */
export type HoldAdjustment = { from_week: string; until_week: string; km: number; long_km: number }
/** `running_plans.adjustments` (Wave 3 R2): what every later regeneration keeps. '{}' when nothing is adjusted. */
export type PlanAdjustments = { hold?: HoldAdjustment; rhythm_from?: string }
```

In `RunningPlanRow`, after `generated_at`, add:

```ts
    /** Wave 3 R2. The database always returns it; optional so hand-built rows need not carry '{}'. */
    adjustments?: PlanAdjustments
```

In `PlanWeek`, after `cutback`, add:

```ts
    /** Wave 3 R2: the cutback a review asked for (cutback_next_week). It never holds a time trial. */
    restart?: boolean
```

- [ ] **Step 8: Add the constants**

Append to `src/utils/running/plan/constants.ts`:

```ts
// ── §7.3–§7.7 The review (Wave 3) ────────────────────────────────────────
/** §7.3: below this share of the prescribed distance a run is cut short. */
export const CUT_SHORT_RATIO = 0.8
/** §7.3: hr_above_cap when more than this share of moving time is above the easy cap. */
export const HR_ABOVE_CAP_SHARE = 0.2
/** §7.3: decoupling is measured on runs of at least 40 minutes, and flagged above 5%. */
export const DECOUPLING_MIN_S = 40 * 60
export const DECOUPLING_HIGH = 0.05
/** §7.3: pace_at_hr more than 3% slower than the reference is short; at least 2% faster is strong. */
export const QUALITY_SLOWER = 0.03
export const QUALITY_FASTER = 0.02
/** §7.3: a pace-steered work lap hits within ±2%; a mean delta over 3% is short; for strong, the last rep's HR at most 3% above the first's. */
export const PACE_HIT_PCT = 2
export const PACE_SHORT_PCT = 3
export const HR_DRIFT_MAX = 0.03
/** §7.3: over_ceiling and under_band need this many reps outside the band. */
export const BAND_REPS = 2
/** §7.3: the reference is the median of the last three same-kind sessions within 12 weeks; fewer than two gives none. */
export const REFERENCE_SESSIONS = 3
export const REFERENCE_MIN_SESSIONS = 2
export const REFERENCE_DAYS = 84
/** §7.3's shapes, in seconds, [min, max]: a rep, then its recovery. */
export const SHAPE_4X4 = { kind: 'intervals', reps: 4, work: [210, 270], recover: [120, 240] } as const
export const SHAPE_3X10 = { kind: 'tempo', reps: 3, work: [540, 660], recover: [30, 150] } as const
/** Plan decision R8: a shape's recovery runs at most this fraction of its reps' mean speed. */
export const SHAPE_RECOVERY_SPEED_MAX = 0.85
/** Plan decision R8: a lap this close to a whole kilometre is an auto-lap. */
export const AUTO_LAP_TOLERANCE_M = 5
/** Plan decision R7: a lap shorter than this is never a fallback work lap (the stop lap is 1–4 s). */
export const MIN_WORK_LAP_S = 30
/** Plan decision R7: structured reps count from this many (a long finish's one work step is enough). */
export const MIN_STRUCTURED_REPS = 2
/** §7.4: at most this many laps per run in the brief; six weeks of history; fourteen days ahead. */
export const BRIEF_MAX_LAPS = 40
export const BRIEF_HISTORY_WEEKS = 6
export const UPCOMING_DAYS = 14
/** Plan decision R18: the brief carries at most this many runs, the newest. */
export const MAX_REVIEW_RUNS = 6
/** §7.5 and §7.6. */
export const MAX_REVIEW_OPERATIONS = 3
export const REVIEW_TEXT_LIMITS = { assessment: 400, rationale: 600 } as const
export const MIN_SHORTEN_FRACTION = 0.6
export const VDOT_DELTA_MIN = -2
export const VDOT_DELTA_MAX = 0.5
/** §7.6: a raise or a cut needs its flag on this many of the last EVIDENCE_RUNS completed quality runs (R12). */
export const EVIDENCE_FLAGS = 2
export const EVIDENCE_RUNS = 3
/** §7.6: no raise within this many days of the last raise or re-anchor. */
export const RAISE_GAP_DAYS = 21
/** §7.6: hold_progression holds one or two weeks. */
export const HOLD_WEEKS_MAX = 2
```

- [ ] **Step 9: Typecheck and lint**

Run: `npx tsc --noEmit && npm run lint`
Expected: no errors. The new fields are optional, so no existing code changes.

- [ ] **Step 10: Commit**

```bash
git add supabase/migrations/20261121000000_running_plans_adjustments.sql supabase/migrations/20261121000100_running_workouts_reviewed_at.sql src/utils/running/plan/columns.test.ts src/utils/running/plan/types.ts src/utils/running/plan/constants.ts
git commit -m "feat(running): a plan keeps its adjustments and a missed workout its review stamp"
```

---

## Task 2: A restarted cutback rhythm

**Files:**
- Modify: `src/utils/running/plan/phases.ts`, `maintenance.ts`, `catalogue.ts`, `generate.ts`, `invariants.ts`
- Modify: `src/utils/running/tab/view.ts`, `src/utils/running/tab/chart.ts`
- Test: `phases.test.ts`, `catalogue.test.ts`, `generate.test.ts`, `invariants.test.ts`, `src/utils/running/tab/view.test.ts`, `src/utils/running/tab/chart.test.ts`

**Interfaces:**
- Consumes: `PlanAdjustments`, `PlanWeek.restart` (Task 1).
- Produces:
  - `rhythmIndex(startWeek: string, week: string, rhythmFrom?: string | null): number`;
  - `raceWeeks(distance, startWeek, raceDate, rhythmFrom?: string | null)`;
  - `maintenancePosition(startWeek, weekStart, rhythmFrom?: string | null)`;
  - `blockEnd(startWeek, weekStart, rhythmFrom?: string | null)`;
  - `maintenanceChoice(block, position, restart?: boolean)`;
  - `InvariantContext.plan.rhythm_from?: string | null`;
  - `GeneratePlan` gains `adjustments?`.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/running/plan/phases.test.ts` (add `rhythmIndex` to its import from `./phases`):

```ts
describe('the restarted cutback rhythm (Wave 3 R2)', () => {
    it('counts from the start week until the restart, which is a cutback, and on from it after', () => {
        expect(rhythmIndex('2026-03-02', '2026-03-09')).toBe(1)
        expect(rhythmIndex('2026-03-02', '2026-03-09', '2026-03-16')).toBe(1)
        expect(rhythmIndex('2026-03-02', '2026-03-16', '2026-03-16')).toBe(3)
        expect(rhythmIndex('2026-03-02', '2026-04-13', '2026-03-16')).toBe(7)
        // A restart before the plan's start is ignored.
        expect(rhythmIndex('2026-03-09', '2026-03-16', '2026-03-02')).toBe(1)
    })

    it('moves a race plan\'s cutbacks to the restart and every fourth week after it, never into peak', () => {
        // A 10K on Saturday 4 July 2026 from Monday 2 March: base to 13 Apr, build to 25 May, peak to 22 Jun.
        const usual = raceWeeks('10k', '2026-03-02', '2026-07-04')
        expect(usual.filter(w => w.cutback).map(w => w.week_start)).toEqual(['2026-03-23', '2026-04-20', '2026-05-18'])
        const restarted = raceWeeks('10k', '2026-03-02', '2026-07-04', '2026-03-16')
        expect(restarted.filter(w => w.cutback).map(w => w.week_start)).toEqual(['2026-03-16', '2026-04-13', '2026-05-11'])
        expect(restarted.filter(w => w.restart).map(w => w.week_start)).toEqual(['2026-03-16'])
    })

    it('cuts a maintenance block short at the restart and starts a new block after it', () => {
        expect(maintenancePosition('2026-03-02', '2026-03-02', '2026-03-09')).toEqual({ block: 0, position: 0 })
        expect(maintenancePosition('2026-03-02', '2026-03-09', '2026-03-09')).toEqual({ block: 0, position: 3 })
        expect(maintenancePosition('2026-03-02', '2026-03-16', '2026-03-09')).toEqual({ block: 1, position: 0 })
        expect(maintenancePosition('2026-03-02', '2026-04-13', '2026-03-09')).toEqual({ block: 2, position: 0 })
    })
})
```

Append to `src/utils/running/plan/catalogue.test.ts` (add `raceWeeks` from `./phases` to the
imports if it is not there):

```ts
describe('a cutback the review asked for (Wave 3 R2)', () => {
    it('holds no time trial in a maintenance pace block', () => {
        expect(maintenanceChoice('pace', 3)).toEqual({ kind: 'time_trial' })
        expect(maintenanceChoice('pace', 3, true)).toEqual({ kind: 'intervals', set: 'intervals_3x4' })
    })

    it('moves a race plan\'s rule-placed time trial to the next eligible week', () => {
        // The first outdoor week after winter, with an anchor older than 8 weeks: a trial week.
        const usual = raceWeekChoices(raceWeeks('10k', '2026-03-02', '2026-07-04'), '10k', '2025-12-01')
        expect(usual[0].quality).toEqual({ kind: 'time_trial' })
        const restarted = raceWeekChoices(raceWeeks('10k', '2026-03-02', '2026-07-04', '2026-03-02'), '10k', '2025-12-01')
        expect(restarted[0].quality).not.toEqual({ kind: 'time_trial' })
        expect(restarted[1].quality).toEqual({ kind: 'time_trial' })
    })
})
```

Append to `src/utils/running/plan/generate.test.ts`:

```ts
describe('generatePlan: a restarted cutback rhythm (Wave 3 R2)', () => {
    // A maintenance plan from Monday 2 March 2026: four summer weeks, the first block a distance block.
    const MAINT: GeneratePlan = {
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-03-02', fitness: fitness(45, '2026-02-20'),
    }
    const volume = { recent_weekly_km: 24, longest_30d_km: 10 }

    it('makes the restart week a cutback and starts a new block the week after', () => {
        const usual = generatePlan({ plan: MAINT, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(usual.weeks.map(w => [w.phase, w.cutback])).toEqual([
            ['maintenance_distance', false], ['maintenance_distance', false], ['maintenance_distance', false], ['maintenance_distance', true],
        ])
        // Without the rhythm in the invariants this throws: the cutback's long run would reset the chain.
        const restarted = generatePlan({ plan: { ...MAINT, adjustments: { rhythm_from: '2026-03-09' } }, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(restarted.weeks.map(w => [w.phase, w.cutback])).toEqual([
            ['maintenance_distance', false], ['maintenance_distance', true], ['maintenance_pace', false], ['maintenance_pace', false],
        ])
        expect(slot(restarted.drafts, '2026-03-09', 2)!.distance_km).toBeLessThan(slot(restarted.drafts, '2026-03-02', 2)!.distance_km)
    })
})
```

Append to `src/utils/running/plan/invariants.test.ts`:

```ts
describe('checkPlanInvariants: a restarted cutback rhythm (Wave 3 R2)', () => {
    const M = (week: string, long: number, easy: number): PlanWorkout[] => [
        row(week, 1, 'maintenance_distance', 'tempo', 8),
        row(week, 2, 'maintenance_distance', 'long', long),
        row(week, 3, 'maintenance_distance', 'easy_strides', easy),
    ]
    // 8 March is a cutback only under a restart there; 22 March only under the start week's rhythm.
    const weeks = [...M('2027-03-01', 8.5, 4), ...M('2027-03-08', 6.5, 4), ...M('2027-03-15', 9, 5), ...M('2027-03-22', 9.5, 5)]
    const mctx: InvariantContext = {
        ...ctx,
        plan: { kind: 'maintenance', distance: null, race_date: null, start_week: '2027-03-01' },
        volume: { recent_weekly_km: 20.5, longest_30d_km: 8 },
    }

    it('chains through a week the start rhythm does not cut back', () => {
        expect(checkPlanInvariants(weeks, mctx)).toEqual([
            '2: week 2027-03-15 long run 9 km is over its limit 7.15 km',
            '3: week 2027-03-15 totals 22.00 km, over 1.1 × 18.50 km',
        ])
    })

    it('skips the restart week like any cutback', () => {
        expect(checkPlanInvariants(weeks, { ...mctx, plan: { ...mctx.plan, rhythm_from: '2027-03-08' } })).toEqual([])
    })
})
```

Append to `src/utils/running/tab/view.test.ts`:

```ts
describe('buildRunningView: a restarted cutback rhythm (Wave 3 R2)', () => {
    it('marks the cutback where the restart put it', () => {
        const rows = [workout('a', '2026-11-16', 1, 'tempo', 9.5), workout('b', '2026-11-23', 1, 'tempo', 9.5)]
        expect(buildRunningView(input({ workouts: rows })).weeks.map(w => w.markers)).toEqual([[], ['cutback']])
        const restarted = buildRunningView(input({ plan: { ...PLAN, adjustments: { rhythm_from: '2026-11-16' } }, workouts: rows }))
        expect(restarted.weeks.map(w => w.markers)).toEqual([['cutback'], []])
    })
})
```

Append to `src/utils/running/tab/chart.test.ts` (add `weeklyDistanceSeries` to its import from
`./chart` if it is not there):

```ts
describe('weeklyDistanceSeries: a restarted cutback rhythm (Wave 3 R2)', () => {
    it('marks the cutback where the restart put it', () => {
        const plan = { kind: 'race' as const, start_week: '2026-11-02', race_date: '2027-03-14', adjustments: { rhythm_from: '2026-11-16' } }
        const rows = [
            { week_start: '2026-11-16', distance_km: 20, kind: 'tempo' as const, phase: 'build' as const },
            { week_start: '2026-11-23', distance_km: 20, kind: 'tempo' as const, phase: 'build' as const },
        ]
        const series = weeklyDistanceSeries([], rows, plan, '2026-11-25')
        expect(series.filter(w => w.marker === 'cutback').map(w => w.week_start)).toEqual(['2026-11-16'])
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan src/utils/running/tab`
Expected: FAIL. `rhythmIndex` does not exist, and the extra arguments are ignored.

- [ ] **Step 3: Implement the rhythm in `phases.ts`**

Add `CUTBACK_EVERY_WEEKS` and `MAINTENANCE_BLOCK_WEEKS` to the constants import if they are missing
(`MAINTENANCE_BLOCK_WEEKS` is already there). After `isCutbackWeek`, add:

```ts
/**
 * The index the cutback rhythm counts `week` by (§6.7): weeks since the
 * plan's start. From a restart on (cutback_next_week, Wave 3 R2) the restart
 * week is the fourth of its rhythm, a cutback, and the weeks after it count
 * on from there; weeks before it keep their place. A restart before the start
 * week is ignored.
 */
export function rhythmIndex(startWeek: string, week: string, rhythmFrom: string | null = null): number {
    if (rhythmFrom && rhythmFrom >= startWeek && week >= rhythmFrom) return weeksBetween(rhythmFrom, week) + CUTBACK_EVERY_WEEKS - 1
    return weeksBetween(startWeek, week)
}
```

Replace `raceWeeks` with:

```ts
/** The race plan's weeks: start week to race week, then the recovery week after the race. */
export function raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string, rhythmFrom: string | null = null): PlanWeek[] {
    const raceWeek = weekStartOf(raceDate)
    // Wave 2b: a race before the start would lay out zero weeks and a recovery week; callers check first (raceDateProblem).
    if (raceWeek < startWeek) throw new Error(`race week ${raceWeek} is before the plan start week ${startWeek}`)
    const total = weeksBetween(startWeek, raceWeek) + 1
    const weeks: PlanWeek[] = racePhases(distance, total).map((phase, index) => {
        const week_start = addWeeks(startWeek, index)
        const cutback = isCutbackWeek(rhythmIndex(startWeek, week_start, rhythmFrom), phase)
        return { week_start, index, season: seasonOf(week_start), phase, cutback, ...(cutback && week_start === rhythmFrom ? { restart: true } : {}) }
    })
    const recovery = addWeeks(raceWeek, 1)
    weeks.push({ week_start: recovery, index: total, season: seasonOf(recovery), phase: 'recovery', cutback: false })
    return weeks
}
```

Replace `maintenancePosition` with:

```ts
/**
 * A maintenance week's place in its four-week block, counted from the plan's
 * start week. A restart (Wave 3 R2) is position 3 of the block it falls in,
 * which ends there; the next block starts the week after.
 */
export function maintenancePosition(startWeek: string, weekStart: string, rhythmFrom: string | null = null): { block: number; position: number } {
    if (rhythmFrom && rhythmFrom >= startWeek && weekStart >= rhythmFrom) {
        const restart = maintenancePosition(startWeek, rhythmFrom)
        const offset = weeksBetween(rhythmFrom, weekStart) + MAINTENANCE_BLOCK_WEEKS - 1
        return { block: restart.block + Math.floor(offset / MAINTENANCE_BLOCK_WEEKS), position: offset % MAINTENANCE_BLOCK_WEEKS }
    }
    const index = weeksBetween(startWeek, weekStart)
    return { block: Math.floor(index / MAINTENANCE_BLOCK_WEEKS), position: index % MAINTENANCE_BLOCK_WEEKS }
}
```

- [ ] **Step 4: Pass the rhythm through `maintenance.ts` and `catalogue.ts`**

In `maintenance.ts`, replace `blockEnd` with:

```ts
/** The last week of the block that holds `weekStart`. */
export function blockEnd(startWeek: string, weekStart: string, rhythmFrom: string | null = null): string {
    const { position } = maintenancePosition(startWeek, weekStart, rhythmFrom)
    return addWeeks(weekStart, MAINTENANCE_BLOCK_WEEKS - 1 - position)
}
```

In `catalogue.ts`, replace `maintenanceChoice` with:

```ts
/**
 * A maintenance week's quality run: positions 0 and 2 tempo, 1 intervals;
 * position 3 is the cutback. A pace block's cutback is a time trial, unless
 * the review asked for the cutback (Wave 3 R2): a tired athlete is not sent
 * on an all-out 5K.
 */
export function maintenanceChoice(block: 'distance' | 'pace', position: number, restart = false): QualityChoice {
    if (block === 'pace' && position === 3 && !restart) return { kind: 'time_trial' }
    const sets = MAINTENANCE_SETS[block]
    const set = sets[position % 2]
    return choose(fallback(set, position === 3))
}
```

In `raceWeekChoices`, the `trial` expression's rule branch gains `!week.restart &&`:

```ts
        const trial = past !== undefined && week.week_start < past.before
            ? past.trials.has(week.week_start)
            : !week.restart && (week.phase === 'base' || week.phase === 'build') && week.season === 'summer'
                && (isSlot3Return(week.week_start) || daysBetween(anchor, week.week_start) > TIME_TRIAL_ANCHOR_AGE_DAYS)
```

Add to the function's doc comment: `- A cutback the review asked for (week.restart, Wave 3 R2) holds no trial; the rule places it in the next eligible week.`

- [ ] **Step 5: Use the rhythm in `generate.ts` and `invariants.ts`**

In `generate.ts`:
- `GeneratePlan` becomes
  `Pick<RunningPlanRow, 'kind' | 'distance' | 'goal_seconds' | 'race_date' | 'start_week' | 'fitness' | 'adjustments'>`.
- In `generatePlan`, `raceWeeks(plan.distance!, plan.start_week, plan.race_date!)` becomes
  `raceWeeks(plan.distance!, plan.start_week, plan.race_date!, plan.adjustments?.rhythm_from ?? null)`.
- The `checkPlanInvariants` call's `plan:` becomes
  `{ kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week, rhythm_from: plan.adjustments?.rhythm_from ?? null }`.
- In `maintenanceLayout`, after `const start = input.plan.start_week` add
  `const rhythm = input.plan.adjustments?.rhythm_from ?? null`. Then pass it on:
  - each `maintenancePosition(start, …)` gains `, rhythm`;
  - `blockEnd(start, lastExisting)` becomes `blockEnd(start, lastExisting, rhythm)`;
  - `maintenanceChoice(type, position)` becomes `maintenanceChoice(type, position, week === rhythm)`.

In `invariants.ts`:
- `InvariantContext.plan` becomes
  `{ kind: PlanKind; distance: RaceDistance | null; race_date: string | null; start_week: string; rhythm_from?: string | null }`.
- Import `rhythmIndex` from `./phases` beside `isCutbackWeek`.
- `const cutback = isCutbackWeek(weeksBetween(ctx.plan.start_week, week), phase)` becomes
  `const cutback = isCutbackWeek(rhythmIndex(ctx.plan.start_week, week, ctx.plan.rhythm_from ?? null), phase)`.
  If `weeksBetween` is now unused there, drop it from the import.

- [ ] **Step 6: Use the rhythm on the Running tab**

In `src/utils/running/tab/view.ts`:
- Import `rhythmIndex` from `@/utils/running/plan/phases`.
- In `statusView`, `raceWeeks(plan.distance, plan.start_week, plan.race_date)` becomes
  `raceWeeks(plan.distance, plan.start_week, plan.race_date, plan.adjustments?.rhythm_from ?? null)`.
- In `weekViews`, `isCutbackWeek(weeksBetween(plan.start_week, week), phase)` becomes
  `isCutbackWeek(rhythmIndex(plan.start_week, week, plan.adjustments?.rhythm_from ?? null), phase)`.

In `src/utils/running/tab/chart.ts`:
- `type ChartPlan = { kind: PlanKind; start_week: string; race_date: string | null }` becomes
  `type ChartPlan = { kind: PlanKind; start_week: string; race_date: string | null; adjustments?: PlanAdjustments }`,
  importing `PlanAdjustments` from `@/utils/running/plan/types`.
- The marker's `isCutbackWeek(weeksBetween(plan.start_week, week), phase)` becomes
  `isCutbackWeek(rhythmIndex(plan.start_week, week, plan.adjustments?.rhythm_from ?? null), phase)`,
  importing `rhythmIndex` beside `isCutbackWeek`.

- [ ] **Step 7: Run the tests**

Run: `npx vitest run src/utils/running`
Expected: PASS, the new tests and every existing one.

- [ ] **Step 8: Typecheck, lint, commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/plan src/utils/running/tab
git commit -m "feat(running): a review can restart the cutback rhythm"
```

---

## Task 3: A held progression, the first week's bound, and the ease's structure context

**Files:**
- Modify: `src/utils/running/plan/generate.ts`
- Modify: `src/utils/running/plan/invariants.ts`
- Test: `src/utils/running/plan/generate.test.ts`, `src/utils/running/plan/invariants.test.ts`

**Interfaces:**
- Consumes: `HoldAdjustment`, `PlanAdjustments` (Task 1).
- Produces:
  - `activeHold(adjustments: PlanAdjustments | undefined, week: string): HoldAdjustment | null`;
  - `structureContext(plan: GeneratePlan, hr: EffectiveHr, lastTime: LastTimePaces, environment: Environment): StructureContext`.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/running/plan/generate.test.ts`:

```ts
describe('generatePlan: a held progression (Wave 3 R2)', () => {
    const MAINT: GeneratePlan = {
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-03-02', fitness: fitness(45, '2026-02-20'),
    }
    const volume = { recent_weekly_km: 24, longest_30d_km: 10 }
    const hold = { from_week: '2026-03-02', until_week: '2026-03-09', km: 22, long_km: 10 }

    it('keeps the long run at the held level and the weeks smaller while the hold lasts, then grows again', () => {
        const usual = generatePlan({ plan: MAINT, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        const held = generatePlan({ plan: { ...MAINT, adjustments: { hold } }, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(slot(usual.drafts, '2026-03-02', 2)!.distance_km).toBe(11)
        for (const week of ['2026-03-02', '2026-03-09']) {
            expect(slot(held.drafts, week, 2)!.distance_km).toBe(10)
            expect(totals(held.drafts)[week]).toBeLessThan(totals(usual.drafts)[week])
        }
        expect(slot(held.drafts, '2026-03-16', 2)!.distance_km).toBeGreaterThan(10)
    })

    it('ignores a hold that has ended', () => {
        const ended = { ...hold, from_week: '2026-02-16', until_week: '2026-02-23' }
        const usual = generatePlan({ plan: MAINT, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        const after = generatePlan({ plan: { ...MAINT, adjustments: { hold: ended } }, hr: HR, fromWeek: '2026-03-02', volume, existing: [] })
        expect(after.drafts).toEqual(usual.drafts)
    })
})

describe('structureContext', () => {
    it('renders with the plan\'s zones, its environment and, for a race plan, the goal pace', () => {
        const ctx = structureContext(HALF, HR, {}, 'treadmill')
        expect(ctx).toMatchObject({ environment: 'treadmill', vdot: 45, goalPace: 284 })
        expect(ctx.zones.hr.easy_cap).toBe(153)
        expect(structureContext({ ...HALF, kind: 'maintenance', distance: null, goal_seconds: null, race_date: null }, HR, {}, 'outdoor').goalPace).toBeNull()
    })
})
```

Add `structureContext` to the file's import from `./generate`. The goal pace is
`round(6000 / 21.0975)` = 284. The easy cap is LTHR 172 × 0.89 = 153.08, rounded to 153.

In `src/utils/running/plan/invariants.test.ts`, the fixture's first week totals 20.5 km with a
5 km easy run. Under R26 that is inside the bound only when recent volume is at least 20.5 km.
Change `recent_weekly_km: 20` to `recent_weekly_km: 20.5` in three places:
- `ctx`;
- the `volume: { recent_weekly_km: 20, longest_30d_km: 18 }` override in the "2: each long run…"
  test;
- the `cutbackCtx` override in the "2: a treadmill cutback long run…" test.

Then append:

```ts
describe('checkPlanInvariants: the first week (Wave 3 R26)', () => {
    it('3: the first week totals at most the recent weekly volume, unless its easy run is at its 4 km floor', () => {
        const lower = { ...ctx, volume: { ...ctx.volume, recent_weekly_km: 19 } }
        expect(checkPlanInvariants(PLAN, lower)).toContain('3: week 2027-03-01 is the first week and totals 20.50 km, over the recent 19.00 km a week')
        const atFloor = edit('2027-03-01', 3, { distance_km: 4 })
        expect(checkPlanInvariants(atFloor, lower).filter(v => v.includes('first week'))).toEqual([])
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/generate.test.ts src/utils/running/plan/invariants.test.ts`
Expected: FAIL. The hold is ignored, `structureContext` is not exported, and no first-week violation
is reported.

- [ ] **Step 3: Implement the hold and the context in `generate.ts`**

Add to the imports: `HoldAdjustment` and `PlanAdjustments` from `./types`; `LastTimePaces` is
already imported from `./zones`. After `PlanInvariantError`, add:

```ts
/** The hold a review set (§7.6 hold_progression, Wave 3 R2) when it covers this week; an ended hold is ignored. */
export function activeHold(adjustments: PlanAdjustments | undefined, week: string): HoldAdjustment | null {
    const hold = adjustments?.hold
    return hold && week >= hold.from_week && week <= hold.until_week ? hold : null
}

/** What an ease renders a run with (Wave 3 R14): the plan's zones and goal pace, in the run's environment. */
export function structureContext(plan: GeneratePlan, hr: EffectiveHr, lastTime: LastTimePaces, environment: Environment): StructureContext {
    return {
        zones: buildZones(plan.fitness.vdot, hr, lastTime),
        environment,
        vdot: plan.fitness.vdot,
        goalPace: plan.kind === 'race' ? goalPaceOf(plan.distance!, plan.goal_seconds!) : null,
    }
}
```

In `sizeWeek`, replace everything from `const cap = state.first ? null : …` to the end of the
function with:

```ts
    // §7.6 hold_progression (Wave 3 R2): no growth while the hold lasts. The long run and the week stay at
    // the held level, never above what the caps already allow, and the first week never above its own target.
    const hold = activeHold(input.plan.adjustments, week.week_start)
    if (hold) long = Math.min(long, hold.long_km)
    const rampCap = state.first ? null : rampFactor(week.week_start) * state.lastFullKm
    const firstTarget = Math.max(input.volume.recent_weekly_km, qualityKm + long + (summer ? EASY_MIN_KM : 0))
    const cap = hold ? Math.min(rampCap ?? firstTarget, hold.km) : rampCap
    const target = cap ?? firstTarget
    const easy = !summer ? null
        : block && state.refEasy !== null && !state.first ? (hold ? state.refEasy : maintenanceEasy(block, state.refEasy))
        : fillEasy(target, qualityKm, long)
    return sizeProgressingWeek({ qualityKm, long, referenceLong: state.refLong, easy, cap })
```

- [ ] **Step 4: Implement the first-week bound in `invariants.ts`**

Inside `if (chained) {`, before `if (!first) {`, add:

```ts
            // R26 (Wave 2a carry-forward): §6.7's first week targets max(recent volume, its runs' minimum sizes),
            // so it may total more than the recent volume only with its easy run at the 4 km floor.
            if (first && total(rows) > ctx.volume.recent_weekly_km + KM_EPSILON && easy && easy.distance_km > EASY_MIN_KM + KM_EPSILON) {
                violations.push(`3: week ${week} is the first week and totals ${total(rows).toFixed(2)} km, over the recent ${ctx.volume.recent_weekly_km.toFixed(2)} km a week`)
            }
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/running`
Expected: PASS. The generator satisfies R26 by construction (`fillEasy`), so no existing generation
test changes.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/plan
git commit -m "feat(running): a review can hold progression, and the first week is bounded"
```

---

## Task 4: Write a checked generation, the guide pace, and the adjustments' lifecycle

**Files:**
- Modify: `src/utils/running/plan/persist.ts`
- Modify: `src/utils/running/plan/save.ts`
- Modify: `src/utils/running/coach/apply-reconcile.ts` (the transition's patch only)
- Test: `src/utils/running/plan/persist.test.ts`, `src/utils/running/plan/save.test.ts`, `src/utils/running/coach/apply-reconcile.test.ts`

**Interfaces:**
- Consumes: `WorkoutActual.pace_at_hr`, `.work_source`, `PlanAdjustments` (Task 1).
- Produces:
  - `writeGenerated(supabase, userId, plan: Pick<RunningPlanRow, 'id'>, existing: readonly RunningWorkoutRow[], drafts: readonly WorkoutDraft[], fromWeek: string, now: string): Promise<{ written: number; deleted: number }>`;
  - `lastTimeFrom(rows): LastTimePaces` (pure);
  - `loadLastTimePaces(supabase, userId): Promise<LastTimePaces>`;
  - `regeneratePlan` reads the guide paces itself when `opts.lastTime` is undefined.

- [ ] **Step 1: Write the failing tests**

At the top of `src/utils/running/plan/persist.test.ts`, outside the `describe.skipIf` block, add
(and add `lastTimeFrom` to the import from `./persist`):

```ts
describe('lastTimeFrom', () => {
    const actual = (pace_at_hr: number | null, work_source: 'structure' | 'shape' | 'fallback' | null) =>
        ({ distance_km: 9, moving_seconds: 2700, pace_s_per_km: 300, avg_hr: 160, flags: [], pace_at_hr, work_source })

    it('takes the newest pace at HR per kind and environment, from structure or shape only (§6.4, R9)', () => {
        expect(lastTimeFrom([
            { kind: 'tempo', environment: 'outdoor', actual: actual(281, 'fallback') },
            { kind: 'tempo', environment: 'outdoor', actual: actual(276, 'shape') },
            { kind: 'tempo', environment: 'outdoor', actual: actual(290, 'structure') },
            { kind: 'intervals', environment: 'treadmill', actual: actual(260, 'structure') },
            { kind: 'intervals', environment: 'outdoor', actual: null },
            { kind: 'race_pace', environment: 'outdoor', actual: actual(250, 'structure') },
        ])).toEqual({ tempo: { outdoor: 276 }, intervals: { treadmill: 260 } })
    })
})
```

Inside the `describe.skipIf(!stackIsUp)('regeneratePlan', …)` block, append as the **last** test.
It leaves a completed row behind, so it must run after the others:

```ts
    it('steers a later 3×10 by the pace at HR its last session held (§6.4, R9)', async () => {
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        const first = (await loadWorkouts(user, userId, plan.id)).find(r => r.week_start === '2026-11-23' && r.slot === 1)!
        expect(first).toMatchObject({ kind: 'tempo', environment: 'outdoor' })
        const done = await admin.from('running_workouts').update({
            status: 'completed',
            actual: { distance_km: 9, moving_seconds: 2700, pace_s_per_km: 300, avg_hr: 160, flags: [], pace_at_hr: 271, work_source: 'structure' },
        }).eq('id', first.id)
        expect(done.error).toBeNull()

        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-30', today: TODAY, timezone: TZ, now })
        const later = (await loadWorkouts(user, userId, plan.id)).filter(r => r.kind === 'tempo' && r.environment === 'outdoor' && r.week_start > '2026-11-23')
        expect(later.length).toBeGreaterThan(0)
        for (const r of later) expect(r.structure.segments.find(s => s.label === 'Main')!.steps[0].pace_s_per_km).toEqual([271, 271])
    })
```

Inside the integration block of `src/utils/running/plan/save.test.ts`, append:

```ts
    it('keeps a review\'s adjustments through a goal change and clears them on a change of kind (R2)', async () => {
        const { user, userId } = await makeUser()
        await seedRun(userId, '2026-11-10T08:00:00Z', 8)
        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: RESULT }, CTX)).toMatchObject({ ok: true })
        const adjustments = { rhythm_from: '2026-12-07' }
        expect((await admin.from('running_plans').update({ adjustments }).eq('user_id', userId)).error).toBeNull()

        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6200, race_date: '2027-04-11', result: null }, CTX)).toMatchObject({ ok: true })
        expect((await planRow(userId))!.adjustments).toEqual(adjustments)

        expect(await startMaintenancePlan(user, userId, { result: null }, CTX)).toMatchObject({ ok: true })
        expect((await planRow(userId))!.adjustments).toEqual({})
    })
```

In `src/utils/running/coach/apply-reconcile.test.ts`, in the test "turns the plan into maintenance
once the race is run", change its `withPlan({...})` call to also pass
`adjustments: { hold: { from_week: '2026-11-23', until_week: '2026-11-30', km: 20, long_km: 8 } }`.
After the `toMatchObject` on `planRow`, add:

```ts
        // A change of kind clears the race plan's adjustments (R2).
        expect((await planRow(userId)).adjustments).toEqual({})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/persist.test.ts src/utils/running/plan/save.test.ts src/utils/running/coach/apply-reconcile.test.ts`
Expected: FAIL. `lastTimeFrom` does not exist, the guide pace is Daniels' T pace, and the adjustments
survive a change of kind.

- [ ] **Step 3: Implement `persist.ts`**

Add to the imports: `Environment` and `WorkoutActual` from `./types`, and `LastTimePaces` (already
imported from `./zones`). Add after `loadGenerationInputs`:

```ts
/** Rows read for the guide paces: enough for years of 3×10s and 4×4s. */
const LAST_TIME_ROWS = 200

type LastTimeRow = { kind: string; environment: Environment; actual: WorkoutActual | null }

/**
 * The guide paces (§6.4, Wave 3 R9), pure: per kind and environment, the
 * newest completed 3×10 or 4×4 whose review recorded a pace at HR from its
 * structure or its shape. Rows come newest first.
 */
export function lastTimeFrom(rows: readonly LastTimeRow[]): LastTimePaces {
    const out: { tempo: Partial<Record<Environment, number>>; intervals: Partial<Record<Environment, number>> } = { tempo: {}, intervals: {} }
    for (const r of rows) {
        if (r.kind !== 'tempo' && r.kind !== 'intervals') continue
        const pace = r.actual?.pace_at_hr
        const source = r.actual?.work_source
        if (typeof pace !== 'number' || !(source === 'structure' || source === 'shape')) continue
        if (out[r.kind][r.environment] === undefined) out[r.kind][r.environment] = pace
    }
    const keep = (paces: Partial<Record<Environment, number>>) => (Object.keys(paces).length > 0 ? paces : undefined)
    return { ...(keep(out.tempo) ? { tempo: out.tempo } : {}), ...(keep(out.intervals) ? { intervals: out.intervals } : {}) }
}

/** The guide paces from the athlete's completed workouts, every plan's. No laps are read. */
export async function loadLastTimePaces(supabase: SupabaseClient, userId: string): Promise<LastTimePaces> {
    const { data, error } = await supabase
        .from('running_workouts')
        .select('kind, environment, actual')
        .eq('user_id', userId)
        .eq('status', 'completed')
        .in('kind', ['tempo', 'intervals'])
        .order('week_start', { ascending: false })
        .order('slot', { ascending: false })
        .limit(LAST_TIME_ROWS)
    if (error) throw new Error(`running_workouts last time: ${error.code}`)
    return lastTimeFrom((data ?? []) as LastTimeRow[])
}
```

Replace `regeneratePlan` with the two functions below. The write half is unchanged code, moved:

```ts
export async function regeneratePlan(
    supabase: SupabaseClient,
    userId: string,
    plan: RunningPlanRow,
    opts: RegenerateOptions,
): Promise<RegenerateResult> {
    const now = (opts.now ?? (() => new Date()))().toISOString()
    const fromWeek = opts.fromWeek < plan.start_week ? plan.start_week : opts.fromWeek
    const existing = await loadWorkouts(supabase, userId, plan.id)
    const { volume, restingMedian } = await loadGenerationInputs(supabase, userId, opts.today, opts.timezone)
    const lastTime = opts.lastTime ?? await loadLastTimePaces(supabase, userId)

    const { drafts } = generatePlan({
        plan,
        hr: effectiveHr(plan.hr, restingMedian),
        fromWeek,
        volume,
        existing: existing as PlanWorkout[],
        lastTime,
        afterRace: opts.afterRace,
    })
    const { written, deleted } = await writeGenerated(supabase, userId, plan, existing, drafts, fromWeek, now)
    return { drafts, written, deleted }
}

/**
 * Writes a generation (§5.1). It upserts the drafts as planned generator rows,
 * keeping ids. It deletes the planned rows from fromWeek on that the
 * generation no longer has, and stamps generated_at. A row a review eased is
 * replaced like any planned row (owner decision R4). The review writes its
 * checked regeneration through this, so what was validated is what is
 * written (R15).
 */
export async function writeGenerated(
    supabase: SupabaseClient,
    userId: string,
    plan: Pick<RunningPlanRow, 'id'>,
    existing: readonly RunningWorkoutRow[],
    drafts: readonly WorkoutDraft[],
    fromWeek: string,
    now: string,
): Promise<{ written: number; deleted: number }> {
    if (drafts.length > 0) {
        const rows = drafts.map(d => ({
            ...d, user_id: userId, plan_id: plan.id, status: 'planned', source: 'generator',
            garmin_activity_id: null, actual: null, updated_at: now,
        }))
        const { error } = await supabase.from('running_workouts').upsert(rows, { onConflict: 'user_id,week_start,slot' })
        if (error) throw new Error(`running_workouts upsert: ${error.code}`)
    }

    const kept = new Set(drafts.map(d => `${d.week_start}:${d.slot}`))
    const stale = existing.filter(r => r.status === 'planned' && r.week_start >= fromWeek && !kept.has(`${r.week_start}:${r.slot}`)).map(r => r.id)
    if (stale.length > 0) {
        const { error } = await supabase.from('running_workouts').delete().eq('user_id', userId).eq('status', 'planned').in('id', stale)
        if (error) throw new Error(`running_workouts delete: ${error.code}`)
    }

    const { error } = await supabase.from('running_plans').update({ generated_at: now, updated_at: now }).eq('user_id', userId).eq('id', plan.id)
    if (error) throw new Error(`running_plans update: ${error.code}`)
    return { written: drafts.length, deleted: stale.length }
}
```

In the file's opening comment, change "operations in Wave 3" to
"operations in Wave 3 through `writeGenerated` (R15)".

- [ ] **Step 4: Implement the lifecycle in `save.ts` and the transition**

In `save.ts`:
- `type PlanFields` gains `'adjustments'` in its `Pick`.
- `planFieldsOf` gains `adjustments: p.adjustments ?? {},`.
- In `writePlan`, replace the line
  `const plan = await upsertPlan(supabase, userId, { kind, ...goal, start_week: start, ...anchor }, stamp.toISOString())`
  with:

```ts
    // R2: a review's hold and rhythm belong to this kind of plan; a change of kind starts without them.
    const adjustments = current && current.kind === kind ? (current.adjustments ?? {}) : {}
    const plan = await upsertPlan(supabase, userId, { kind, ...goal, start_week: start, ...anchor, adjustments }, stamp.toISOString())
```

In `src/utils/running/coach/apply-reconcile.ts`, the transition's patch gains `adjustments: {}`:

```ts
            ...(outcome.transition
                ? { kind: 'maintenance' as const, distance: null, goal_seconds: null, race_date: null, start_week: outcome.transition.start_week, adjustments: {} }
                : {}),
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/running`
Expected: PASS, with the local stack up. `docker ps` must list `supabase_db_Sport-tracker`;
otherwise the integration tests skip and prove nothing.

- [ ] **Step 6: Typecheck, lint, commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/plan/persist.ts src/utils/running/plan/persist.test.ts src/utils/running/plan/save.ts src/utils/running/plan/save.test.ts src/utils/running/coach/apply-reconcile.ts src/utils/running/coach/apply-reconcile.test.ts
git commit -m "feat(running): regenerations keep the review's adjustments and use the guide pace"
```

---

## Task 5: A failed review read no longer costs the Morning Coach its runs

**Files:**
- Modify: `src/utils/planner/agent/running-inputs.ts`
- Test: `src/utils/planner/agent/running-inputs.test.ts`

**Interfaces:**
- Produces: `loadRunningInput` returns `running` with `lastReview: null` and a `warning` when only
  the `running_reviews` read fails (R24).

- [ ] **Step 1: Write the failing test**

In `src/utils/planner/agent/running-inputs.test.ts`, append inside the
`describe('loadRunningInput: a failed read', …)` block:

```ts
    it('keeps the runs when only the review summary cannot be read (R24)', async () => {
        const results: Record<string, { data: unknown; error: { code: string } | null }> = {
            running_plans: { data: { id: 'p', race_date: null }, error: null },
            running_workouts: {
                data: [{
                    id: 'w', week_start: '2026-10-05', slot: 1, phase: 'maintenance_distance', environment: 'outdoor', kind: 'easy',
                    intensity: 'easy', est_minutes: 36, title: 'Easy', notes: 'Easy.', structure: { segments: [] }, status: 'planned',
                }],
                error: null,
            },
            running_reviews: { data: null, error: { code: '42P01' } },
            planned_sessions: { data: [], error: null },
        }
        /** A query that answers its table's result however it is chained or awaited. */
        const query = (result: { data: unknown; error: { code: string } | null }) => {
            const q: Record<string, unknown> = {}
            for (const method of ['select', 'eq', 'gte', 'lte', 'lt', 'in', 'not', 'order', 'limit']) q[method] = () => q
            q.maybeSingle = async () => result
            q.then = (resolve: (r: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(result).then(resolve, reject)
            return q
        }
        const client = { from: (table: string) => query(results[table]) } as unknown as SupabaseClient

        const out = await loadRunningInput(client, 'user', CLOCK)

        expect(out.warning).toBe('running review not read (running_reviews read: 42P01)')
        expect(out.running).toMatchObject({ race_date: null, lastReview: null })
        expect(out.running!.workouts.map(w => w.id)).toEqual(['w'])
        expect(out.earlierRunRows).toEqual([])
    })
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/planner/agent/running-inputs.test.ts`
Expected: FAIL. `running` is null, and the warning is the whole-plan one.

- [ ] **Step 3: Implement**

In `running-inputs.ts`, replace

```ts
        if (workouts.error) throw new Error(`running_workouts read: ${workouts.error.code}`)
        if (review.error) throw new Error(`running_reviews read: ${review.error.code}`)
```

with

```ts
        if (workouts.error) throw new Error(`running_workouts read: ${workouts.error.code}`)
        // R24 (Wave 2c carry-forward): a missing summary must not cost the runs. Without the workouts the coach
        // would plan runs from the weekly targets and the diff would cancel the window's linked run sessions.
        const reviewWarning = review.error ? `running review not read (running_reviews read: ${review.error.code})` : null
```

In the returned object, `lastReview:` becomes
`lastReview: review.error ? null : ((review.data?.summary as string | null | undefined) ?? null),`, and
`warning: null,` becomes `warning: reviewWarning,`. Add to the file's opening comment:
`A failed read of today's review summary alone keeps the runs: lastReview is null and a warning says so (Wave 3 R24).`

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/planner/agent`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/planner/agent/running-inputs.ts src/utils/planner/agent/running-inputs.test.ts
git commit -m "fix(planner): a failed review read keeps the running plan's runs in the brief"
```

---

## Task 6: Reps, second halves and session shapes

**Files:**
- Create: `src/utils/running/coach/shape.ts`
- Create: `src/utils/running/coach/shape.test.ts`
- Modify: `src/utils/running/coach/reconcile.ts` (use `structuredReps`)

**Interfaces:**
- Consumes: the constants from Task 1.
- Produces, from `shape.ts`:
  - `type SignalLap = Pick<LapRow, 'lap_index' | 'duration_seconds' | 'moving_seconds' | 'distance_m' | 'avg_speed_mps' | 'avg_hr' | 'max_hr' | 'avg_cadence' | 'elevation_gain_m' | 'intensity_type' | 'wkt_step_index'>`;
  - `type ShapeKind = 'tempo' | 'intervals'`, `type Shape = { kind: ShapeKind; reps: SignalLap[][] }`;
  - `type SecondHalf = { seconds: number; metres: number; hr: number | null }`;
  - `byLapIndex<T>(laps)`, `lapSeconds(laps)`, `lapMetres(laps)`;
  - `structuredReps<T extends StepLap>(laps: readonly T[]): T[][]`;
  - `secondHalf(rep): SecondHalf`, `paceAtHr(reps): number | null`;
  - `detectSessionShape(laps): Shape | null`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/shape.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splitsTreadmill from '@/utils/garmin/__fixtures__/splits-treadmill.json'
import { detectSessionShape, paceAtHr, secondHalf, structuredReps, type SignalLap } from './shape'

const laps = (payload: unknown): SignalLap[] => mapLaps('u', 1, payload, '2026-11-19T08:00:00Z')
const indexes = (reps: readonly (readonly SignalLap[])[]) => reps.map(r => r.map(l => l.lap_index))

/** Manual laps, [seconds, metres, HR] each, numbered from 1. */
function manual(spec: readonly (readonly [number, number, number])[]): SignalLap[] {
    return spec.map(([seconds, metres, hr], i) => ({
        lap_index: i + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
        avg_hr: hr, max_hr: hr, avg_cadence: 170, elevation_gain_m: 0, intensity_type: null, wkt_step_index: null,
    }))
}

describe('structuredReps', () => {
    it('reads each rep as its run of work laps, a 3×10 rep split in two by the 1 km auto-lap (spike §8)', () => {
        expect(indexes(structuredReps(laps(splits3x10)))).toEqual([[3, 4], [6, 7], [9, 10]])
        expect(indexes(structuredReps(laps(splits4x4)))).toEqual([[3], [5], [7], [9]])
        expect(indexes(structuredReps(laps(splitsTreadmill)))).toEqual([[2, 3, 4, 5]])
        expect(structuredReps(laps(splitsOutdoor))).toEqual([])
    })
})

describe('secondHalf', () => {
    it('reads a two-lap rep from its half-point: the straddling lap at the midpoint of its average and max HR (R6)', () => {
        const rep = structuredReps(laps(splits3x10))[0]
        const half = secondHalf(rep)
        expect(half.seconds).toBe(300)
        // 19 s of lap 3 (1000 m in 319 s) and all of lap 4 (830 m).
        expect(half.metres).toBeCloseTo(889.561, 3)
        // (19 × (160 + 165) / 2 + 281 × 170) / 300
        expect(half.hr).toBeCloseTo(169.525, 3)
    })

    it('reads a one-lap 4×4 rep at the midpoint of its average and max HR (R6)', () => {
        const rep = structuredReps(laps(splits4x4))[0]
        expect(secondHalf(rep)).toEqual({ seconds: 120, metres: 440, hr: 172.5 })
    })
})

describe('paceAtHr', () => {
    it('is the second halves\' total time over their total distance, in whole s/km', () => {
        expect(paceAtHr(structuredReps(laps(splits3x10)))).toBe(358)
        expect(paceAtHr(structuredReps(laps(splits4x4)))).toBe(297)
        expect(paceAtHr([])).toBeNull()
    })
})

describe('detectSessionShape', () => {
    it('finds the owner\'s structured 4×4 and 3×10 (§7.3)', () => {
        expect(detectSessionShape(laps(splits4x4))).toMatchObject({ kind: 'intervals' })
        expect(indexes(detectSessionShape(laps(splits4x4))!.reps)).toEqual([[3], [5], [7], [9]])
        expect(detectSessionShape(laps(splits3x10))).toMatchObject({ kind: 'tempo' })
        expect(indexes(detectSessionShape(laps(splits3x10))!.reps)).toEqual([[3, 4], [6, 7], [9, 10]])
    })

    it('finds a 4×4 run with manual laps', () => {
        const run = manual([
            [600, 2000, 140],
            [240, 980, 172], [180, 420, 140], [245, 970, 174], [175, 400, 142],
            [238, 960, 175], [182, 410, 141], [242, 950, 176], [179, 390, 143],
            [520, 1500, 135],
        ])
        expect(detectSessionShape(run)).toMatchObject({ kind: 'intervals' })
        expect(indexes(detectSessionShape(run)!.reps)).toEqual([[2], [4], [6], [8]])
    })

    it('finds nothing in an auto-lapped run, a structured easy run, or near-misses', () => {
        expect(detectSessionShape(laps(splitsOutdoor))).toBeNull()
        expect(detectSessionShape(laps(splitsTreadmill))).toBeNull()
        // Steady running in 4-minute laps: the "recoveries" are as fast as the reps (R8).
        expect(detectSessionShape(manual(Array.from({ length: 9 }, () => [240, 990, 160] as const)))).toBeNull()
        // Three reps, not four.
        expect(detectSessionShape(manual([[240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140]]))).toBeNull()
        // A five-minute rep.
        expect(detectSessionShape(manual([[300, 1200, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140]]))).toBeNull()
    })
})
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/running/coach/shape.test.ts`
Expected: FAIL, because `./shape` does not exist.

- [ ] **Step 3: Implement `shape.ts`**

`src/utils/running/coach/shape.ts`:

```ts
import type { LapRow } from '@/utils/garmin/types'
import { AUTO_LAP_TOLERANCE_M, SHAPE_3X10, SHAPE_4X4, SHAPE_RECOVERY_SPEED_MAX } from '@/utils/running/plan/constants'

/**
 * A session's reps (running plan spec §7.3; Wave 3 plan R6–R8). Pure. The
 * structured steps come first: Garmin marks them on each lap. A detected
 * 4×4 or 3×10 shape comes next, which also lets backfilled and unplanned
 * runs serve as references. Each rep's second half, by time, is what HR is
 * judged over, because HR lags for the first minute or two.
 */

/** A lap as the review reads it. */
export type SignalLap = Pick<LapRow,
    | 'lap_index' | 'duration_seconds' | 'moving_seconds' | 'distance_m' | 'avg_speed_mps' | 'avg_hr' | 'max_hr'
    | 'avg_cadence' | 'elevation_gain_m' | 'intensity_type' | 'wkt_step_index'>

/** What structuredReps reads; the reconcile's laps carry it too. */
type StepLap = Pick<LapRow, 'lap_index' | 'intensity_type' | 'wkt_step_index'>

export type ShapeKind = 'tempo' | 'intervals'
export type Shape = { kind: ShapeKind; reps: SignalLap[][] }
export type SecondHalf = { seconds: number; metres: number; hr: number | null }

const WORK_TYPES: readonly string[] = ['ACTIVE', 'INTERVAL']

export function byLapIndex<T extends { lap_index: number }>(laps: readonly T[]): T[] {
    return [...laps].sort((a, b) => a.lap_index - b.lap_index)
}

export const lapSeconds = (laps: readonly { duration_seconds: number | null }[]): number =>
    laps.reduce((sum, l) => sum + (l.duration_seconds ?? 0), 0)
export const lapMetres = (laps: readonly { distance_m: number | null }[]): number =>
    laps.reduce((sum, l) => sum + (l.distance_m ?? 0), 0)

/**
 * The structured work steps as reps: maximal runs of consecutive ACTIVE or
 * INTERVAL laps sharing one wkt_step_index; any other lap ends a run (Wave 1
 * spike §8: every rep shares index 1, RECOVERY laps delimit them, and the 1 km
 * auto-lap splits a 3×10 rep in two). The stop lap carries no index and is
 * never work.
 */
export function structuredReps<T extends StepLap>(laps: readonly T[]): T[][] {
    const reps: T[][] = []
    let current: T[] = []
    for (const l of byLapIndex(laps)) {
        const work = l.wkt_step_index !== null && WORK_TYPES.includes(l.intensity_type ?? '')
        if (work && current.length > 0 && current[current.length - 1].wkt_step_index === l.wkt_step_index) {
            current.push(l)
            continue
        }
        if (current.length > 0) reps.push(current)
        current = work ? [l] : []
    }
    if (current.length > 0) reps.push(current)
    return reps
}

/**
 * A rep's second half, by time. Each lap contributes the seconds it spends
 * past the half-point, with its distance pro rata. Its HR is its average,
 * except for the lap the half-point falls inside, which stands at the midpoint
 * of its average and maximum (owner decision R6): in a hard rep HR climbs and
 * peaks near the end.
 */
export function secondHalf(rep: readonly SignalLap[]): SecondHalf {
    const half = lapSeconds(rep) / 2
    let start = 0
    let seconds = 0
    let metres = 0
    let beats = 0
    let beatSeconds = 0
    for (const l of byLapIndex(rep)) {
        const duration = l.duration_seconds ?? 0
        const end = start + duration
        const portion = Math.max(0, end - Math.max(start, half))
        if (portion > 0) {
            seconds += portion
            metres += ((l.distance_m ?? 0) * portion) / duration
            const straddles = start < half
            const hr = straddles && l.avg_hr !== null && l.max_hr !== null ? (l.avg_hr + l.max_hr) / 2 : l.avg_hr
            if (hr !== null) {
                beats += hr * portion
                beatSeconds += portion
            }
        }
        start = end
    }
    return { seconds, metres, hr: beatSeconds > 0 ? beats / beatSeconds : null }
}

/** §7.3 pace_at_hr: the second halves' total time over their total distance, in whole s/km; null without distance. */
export function paceAtHr(reps: readonly (readonly SignalLap[])[]): number | null {
    const halves = reps.map(secondHalf)
    const metres = halves.reduce((sum, h) => sum + h.metres, 0)
    const seconds = halves.reduce((sum, h) => sum + h.seconds, 0)
    return metres > 0 ? Math.round((seconds / metres) * 1000) : null
}

/** R8: every structured work run collapsed into one segment, and every other lap a segment of its own. */
function segments(laps: readonly SignalLap[]): SignalLap[][] {
    const sorted = byLapIndex(laps)
    const runOf = new Map<number, SignalLap[]>()
    for (const run of structuredReps(sorted)) for (const l of run) runOf.set(l.lap_index, run)
    const out: SignalLap[][] = []
    for (const l of sorted) {
        const run = runOf.get(l.lap_index)
        if (!run) out.push([l])
        else if (run[0] === l) out.push(run)
    }
    return out
}

const speedOf = (segment: readonly SignalLap[]): number => {
    const seconds = lapSeconds(segment)
    return seconds > 0 ? lapMetres(segment) / seconds : 0
}

const within = (value: number, [min, max]: readonly [number, number]): boolean => value >= min && value <= max

/** R8: an unstructured run of mostly whole-kilometre laps is auto-lapped; its laps say nothing about reps. */
function autoLapped(laps: readonly SignalLap[]): boolean {
    const whole = laps.filter(l => l.distance_m !== null && Math.abs(l.distance_m - 1000) <= AUTO_LAP_TOLERANCE_M).length
    return whole * 2 > laps.length
}

/**
 * §7.3's shapes among a run's segments (R8). A 4×4 is four reps of 3:30–4:30,
 * each followed by 2–4 min. A 3×10 is three reps of 9–11 min, each followed by
 * 0:30–2:30. Every recovery runs at most SHAPE_RECOVERY_SPEED_MAX of the
 * reps' mean speed, so steady running never reads as a shape. Null when
 * neither is there.
 */
export function detectSessionShape(laps: readonly SignalLap[]): Shape | null {
    const structured = laps.some(l => l.wkt_step_index !== null)
    if (!structured && autoLapped(laps)) return null
    const segs = segments(laps)
    for (const shape of [SHAPE_4X4, SHAPE_3X10]) {
        for (let start = 0; start + 2 * shape.reps <= segs.length; start++) {
            const reps: SignalLap[][] = []
            const recoveries: SignalLap[][] = []
            for (let r = 0; r < shape.reps; r++) {
                const work = segs[start + 2 * r]
                const recover = segs[start + 2 * r + 1]
                if (!within(lapSeconds(work), shape.work) || !within(lapSeconds(recover), shape.recover)) break
                reps.push(work)
                recoveries.push(recover)
            }
            if (reps.length < shape.reps) continue
            const repSpeed = reps.reduce((sum, r) => sum + speedOf(r), 0) / reps.length
            if (recoveries.every(r => speedOf(r) <= SHAPE_RECOVERY_SPEED_MAX * repSpeed)) return { kind: shape.kind, reps }
        }
    }
    return null
}
```

- [ ] **Step 4: Let `reconcile.ts` use `structuredReps`**

In `src/utils/running/coach/reconcile.ts`:
- delete the private `workStepRuns` function and its doc comment;
- add `import { structuredReps } from './shape'`;
- in `timeTrialResult`, change `const steps = workStepRuns(sorted)` to `const steps = structuredReps(sorted)`.

The two are the same rule, now in one place.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/running/coach`
Expected: PASS. That includes `reconcile.test.ts`, which pins the time-trial readings
`structuredReps` now gives.

- [ ] **Step 6: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/shape.ts src/utils/running/coach/shape.test.ts src/utils/running/coach/reconcile.ts
git commit -m "feat(running): read a session's reps, their second halves and its shape"
```

---

## Task 7: Signals

**Files:**
- Create: `src/utils/running/coach/signals.ts`
- Create: `src/utils/running/coach/signals.test.ts`

**Interfaces:**
- Consumes:
  - `SignalLap`, `structuredReps`, `detectSessionShape`, `secondHalf`, `paceAtHr`, `byLapIndex` and
    `lapMetres` (Task 6);
  - `HrZones`, `HrBand` (`plan/zones.ts`) and `PaceZones` (`plan/vdot.ts`).
- Produces:
  - `type SignalFlag = 'cut_short' | 'hr_above_cap' | 'decoupling_high' | 'quality_short' | 'quality_strong' | 'over_ceiling' | 'under_band'`;
  - `type RunSignals` (fields below);
  - `type SignalInput`;
  - `runSignals(input: SignalInput): RunSignals`;
  - `decouplingOf(laps): number | null`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/signals.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import type { Structure } from '@/utils/running/plan/types'
import { paceZones } from '@/utils/running/plan/vdot'
import { hrZones } from '@/utils/running/plan/zones'
import type { SignalLap } from './shape'
import { runSignals, type SignalInput } from './signals'

const laps = (payload: unknown): SignalLap[] => mapLaps('u', 1, payload, '2026-11-19T08:00:00Z')
const PACES = paceZones(45)
const main = (repeat: number, work: Structure['segments'][number]['steps'][number]): Structure => ({
    segments: [{ label: 'Main', repeat, steps: [work, { kind: 'recover', seconds: 120 }] }],
})
const TEMPO = main(3, { kind: 'work', seconds: 600, hr_range: [158, 167] })
const INTERVALS = main(4, { kind: 'work', seconds: 240, hr_range: [170, 180] })
const STEADY: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 14380 }] }] }

function input(over: Partial<SignalInput>): SignalInput {
    return {
        laps: [], sport: 'running', distance_km: null, workout: null, softened: null,
        hr: hrZones({ max: null, rest: null, lthr: 171 }), paces: PACES, reference: null, ...over,
    }
}

/** Steady laps, [seconds, metres, HR], structured as one work step when `step` is set. */
function steady(spec: readonly (readonly [number, number, number])[]): SignalLap[] {
    return spec.map(([seconds, metres, hr], i) => ({
        lap_index: i + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
        avg_hr: hr, max_hr: hr, avg_cadence: 170, elevation_gain_m: 0, intensity_type: null, wkt_step_index: null,
    }))
}

describe('runSignals: every run', () => {
    it('reports completion against the prescribed distance, and cut_short below 0.8', () => {
        const long = { kind: 'long' as const, distance_km: 20, structure: STEADY }
        const out = runSignals(input({ laps: laps(splitsOutdoor), distance_km: 14.38, workout: long }))
        expect(out.completion_ratio).toBe(0.72)
        expect(out.flags).toContain('cut_short')
    })
})

describe('runSignals: easy, long and recovery runs', () => {
    it('weighs HR against the cap by moving time and measures decoupling on a run of 40 minutes or more', () => {
        const long = { kind: 'long' as const, distance_km: 14.38, structure: STEADY }
        const out = runSignals(input({ laps: laps(splitsOutdoor), distance_km: 14.38, workout: long }))
        expect(out).toMatchObject({ completion_ratio: 1, easy_cap: 152, hr_share_above_cap: 0.64, avg_hr: 152.6, decoupling: 0.129, pace_reliable: true })
        expect(out.flags).toEqual(['hr_above_cap', 'decoupling_high'])
    })

    it('reports decoupling on the treadmill but never flags it: the belt, not the watch, sets the pace (§7.3)', () => {
        const drift = steady([...Array.from({ length: 6 }, () => [500, 1500, 140] as const), ...Array.from({ length: 6 }, () => [500, 1500, 160] as const)])
        const long = { kind: 'long' as const, distance_km: 18, structure: STEADY }
        const treadmill = runSignals(input({ laps: drift, sport: 'treadmill_running', distance_km: 18, workout: long, hr: hrZones({ max: null, rest: null, lthr: 190 }) }))
        expect(treadmill).toMatchObject({ decoupling: 0.143, pace_reliable: false })
        expect(treadmill.flags).toEqual([])
        const outdoor = runSignals(input({ laps: drift, distance_km: 18, workout: long, hr: hrZones({ max: null, rest: null, lthr: 190 }) }))
        expect(outdoor.flags).toEqual(['decoupling_high'])
    })

    it('judges an unplanned run by HR and decoupling only', () => {
        const out = runSignals(input({ laps: laps(splitsOutdoor), distance_km: 14.38 }))
        expect(out).toMatchObject({ completion_ratio: null, hr_share_above_cap: 0.64, work_source: null })
    })

    it('judges a softened session as an easy run, its completion by time against the session (R11)', () => {
        const fourByFour = { kind: 'intervals' as const, distance_km: 8.5, structure: INTERVALS }
        // 3,225 s moving against a 54-minute session.
        const out = runSignals(input({ laps: laps(splits4x4), distance_km: 5.5, workout: fourByFour, softened: { duration_minutes: 54 } }))
        expect(out).toMatchObject({ softened: true, work_source: null, pace_at_hr: null, completion_ratio: 1 })
        expect(out.flags).not.toContain('under_band')
    })
})

describe('runSignals: the 3×10, steered by HR', () => {
    const tempo = { kind: 'tempo' as const, distance_km: 9.5, structure: TEMPO }
    const threeByTen = (lthr: number, reference: number | null) =>
        runSignals(input({ laps: laps(splits3x10), distance_km: 9.5, workout: tempo, hr: hrZones({ max: null, rest: null, lthr }), reference }))

    it('reads each rep\'s second-half HR and the pace held, and flags a session run over the ceiling', () => {
        // LTHR 172: the sub-threshold band is 158–167, and two reps' second halves sit above it.
        const out = threeByTen(172, 370)
        expect(out).toMatchObject({ work_source: 'structure', reps: 3, reps_prescribed: 3, rep_hr: [169.5, 169.2, 164.4], pace_at_hr: 358 })
        expect(out.flags).toEqual(['over_ceiling'])
    })

    it('flags strong at least 2% faster than the reference, short more than 3% slower, inside the band', () => {
        // LTHR 176: the band is 162–171 and the reps' mean, 167.7, is inside it.
        expect(threeByTen(176, 370).flags).toEqual(['quality_strong'])
        expect(threeByTen(176, 370).pace_delta_pct).toBe(-3.2)
        expect(threeByTen(176, 345).flags).toEqual(['quality_short'])
        expect(threeByTen(176, 355).flags).toEqual([])
        expect(threeByTen(176, null)).toMatchObject({ reference: null, pace_delta_pct: null, flags: [] })
    })

    it('flags short for fewer reps than prescribed, on the treadmill too, where pace is never flagged', () => {
        const fourReps = { ...tempo, structure: main(4, { kind: 'work', seconds: 600 }) }
        const out = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: fourReps, hr: hrZones({ max: null, rest: null, lthr: 176 }), reference: 400 }))
        expect(out).toMatchObject({ reps: 3, reps_prescribed: 4, pace_reliable: false })
        expect(out.flags).toEqual(['quality_short'])
        const strongIndoors = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: tempo, hr: hrZones({ max: null, rest: null, lthr: 176 }), reference: 400 }))
        expect(strongIndoors.flags).toEqual([])
    })

    it('falls back to laps in the band on an auto-lapped run, and never flags its pace (R7)', () => {
        const out = runSignals(input({ laps: laps(splitsOutdoor), workout: tempo, hr: hrZones({ max: null, rest: null, lthr: 170 }), reference: 500 }))
        expect(out).toMatchObject({ work_source: 'fallback', reference: null })
        expect(out.flags).not.toContain('quality_strong')
    })
})

describe('runSignals: the 4×4, steered by HR', () => {
    const fourByFour = { kind: 'intervals' as const, distance_km: 8.5, structure: INTERVALS }

    it('flags under_band when two or more reps\' second halves sit below the band', () => {
        // Karvonen 190/50: the 4×4 band is 170–180; the reps read 172.5, 167.5, 165 and 167.5.
        const out = runSignals(input({ laps: laps(splits4x4), workout: fourByFour, hr: hrZones({ max: 190, rest: 50, lthr: null }) }))
        expect(out).toMatchObject({ work_source: 'structure', reps: 4, rep_hr: [172.5, 167.5, 165, 167.5], pace_at_hr: 297 })
        expect(out.flags).toEqual(['under_band'])
    })

    it('flags strong inside the band and faster than the reference', () => {
        // Karvonen 186/50: the band is 167–176; one rep below it is not two.
        const out = runSignals(input({ laps: laps(splits4x4), workout: fourByFour, hr: hrZones({ max: 186, rest: 50, lthr: null }), reference: 310 }))
        expect(out.flags).toEqual(['quality_strong'])
    })

    it('reads a 3×10 run on a 4×4 day by the fallback, so its reps never become a 4×4 reference (R7)', () => {
        const out = runSignals(input({ laps: laps(splits3x10), workout: fourByFour, hr: hrZones({ max: 190, rest: 50, lthr: null }), reference: 300 }))
        expect(out).toMatchObject({ work_source: 'fallback', reference: null })
    })
})

describe('runSignals: race pace and long finish, steered by pace', () => {
    const racePace = { kind: 'race_pace' as const, distance_km: 13.5, structure: main(3, { kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }) }
    /** A structured 3 × 3 km at `pace` s/km with the given rep HRs. */
    function session(pace: number, hrs: readonly number[]): SignalLap[] {
        const out: SignalLap[] = []
        const push = (seconds: number, metres: number, hr: number, type: string, step: number) => out.push({
            lap_index: out.length + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
            avg_hr: hr, max_hr: hr, avg_cadence: 175, elevation_gain_m: 0, intensity_type: type, wkt_step_index: step,
        })
        push(720, 2000, 135, 'WARMUP', 0)
        for (const hr of hrs) {
            push(pace * 3, 3000, hr, 'ACTIVE', 1)
            push(180, 400, 140, 'RECOVERY', 2)
        }
        push(560, 1500, 135, 'COOLDOWN', 3)
        return out
    }

    it('flags strong when every work lap hits its target and HR barely drifts, short when the mean is over 3% slow', () => {
        const strong = runSignals(input({ laps: session(299, [160, 162, 164]), workout: racePace }))
        expect(strong).toMatchObject({ work_source: 'structure', reps: 3, hit_rate: 1 })
        expect(strong.pace_delta_pct).toBeCloseTo(0, 1)
        expect(strong.flags).toEqual(['quality_strong'])
        expect(runSignals(input({ laps: session(299, [160, 163, 166]), workout: racePace })).flags).toEqual([])
        expect(runSignals(input({ laps: session(310, [160, 162, 164]), workout: racePace })).flags).toEqual(['quality_short'])
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/signals.test.ts`
Expected: FAIL, because `./signals` does not exist.

- [ ] **Step 3: Implement `signals.ts`**

`src/utils/running/coach/signals.ts`:

```ts
import { isTreadmillSport } from '@/utils/garmin/sports'
import {
    BAND_REPS, CUT_SHORT_RATIO, DECOUPLING_HIGH, DECOUPLING_MIN_S, HR_ABOVE_CAP_SHARE, HR_DRIFT_MAX, MIN_STRUCTURED_REPS,
    MIN_WORK_LAP_S, PACE_HIT_PCT, PACE_SHORT_PCT, QUALITY_FASTER, QUALITY_SLOWER,
} from '@/utils/running/plan/constants'
import type { RunningWorkoutRow, Structure, WorkoutKind, WorkSource } from '@/utils/running/plan/types'
import type { PaceZones } from '@/utils/running/plan/vdot'
import type { HrBand, HrZones } from '@/utils/running/plan/zones'
import { byLapIndex, detectSessionShape, lapMetres, paceAtHr, secondHalf, structuredReps, type SignalLap } from './shape'

/**
 * The review's signals (running plan spec §7.3). Pure. Every run gets its
 * completion. An easy, long or recovery run is judged by HR against the easy
 * cap and by decoupling; so are softened and unplanned runs (R11). A 3×10 or
 * 4×4 is judged by each rep's second-half HR and the pace held at that HR,
 * against the athlete's own reference. Race pace and the long finish are
 * judged by pace against their target. On the treadmill, pace is reported but
 * never flagged.
 */

export type SignalFlag = 'cut_short' | 'hr_above_cap' | 'decoupling_high' | 'quality_short' | 'quality_strong' | 'over_ceiling' | 'under_band'

export type RunSignals = {
    completion_ratio: number | null
    hr_share_above_cap: number | null
    avg_hr: number | null
    easy_cap: number | null
    decoupling: number | null
    work_source: WorkSource | null
    reps: number | null
    reps_prescribed: number | null
    /** Each rep's second-half HR (HR-steered) or average HR (pace-steered), one decimal. */
    rep_hr: number[]
    pace_at_hr: number | null
    reference: number | null
    /** % against the reference (HR-steered) or the target (pace-steered), one decimal; positive is slower. */
    pace_delta_pct: number | null
    hit_rate: number | null
    pace_reliable: boolean
    softened: boolean
    flags: SignalFlag[]
}

export type SignalInput = {
    laps: readonly SignalLap[]
    sport: string | null
    /** The activity's distance; the laps' sum stands in when it is null. */
    distance_km: number | null
    /** The matched workout; null for an unplanned run. */
    workout: Pick<RunningWorkoutRow, 'kind' | 'distance_km' | 'structure'> | null
    /** R11: the session the Morning Coach softened, with its length. */
    softened: { duration_minutes: number } | null
    hr: HrZones
    paces: PaceZones
    /** The median pace_at_hr of the athlete's recent same-kind sessions (history.ts); null for none. */
    reference: number | null
}

const EASY_KINDS: readonly WorkoutKind[] = ['easy', 'easy_strides', 'long', 'recovery']

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits
const mean = (values: readonly number[]) => values.reduce((sum, v) => sum + v, 0) / values.length

function blank(treadmill: boolean): RunSignals {
    return {
        completion_ratio: null, hr_share_above_cap: null, avg_hr: null, easy_cap: null, decoupling: null,
        work_source: null, reps: null, reps_prescribed: null, rep_hr: [], pace_at_hr: null, reference: null,
        pace_delta_pct: null, hit_rate: null, pace_reliable: !treadmill, softened: false, flags: [],
    }
}

/** Actual distance over prescribed; a softened session's moving time over its own length (R11). */
function completion(input: SignalInput): number | null {
    if (input.softened) {
        const moving = input.laps.reduce((sum, l) => sum + (l.moving_seconds ?? 0), 0)
        return moving > 0 && input.softened.duration_minutes > 0 ? round(moving / (input.softened.duration_minutes * 60), 2) : null
    }
    if (!input.workout || !(input.workout.distance_km > 0)) return null
    const km = input.distance_km ?? lapMetres(input.laps) / 1000
    return km > 0 ? round(km / input.workout.distance_km, 2) : null
}

/**
 * §7.3 decoupling: the pace:HR ratio of the first half, by cumulative moving
 * time, over the second half's, minus 1. A lap the half-point falls inside is
 * split pro rata. Null below 40 minutes or without HR and distance.
 */
export function decouplingOf(laps: readonly SignalLap[]): number | null {
    const usable = byLapIndex(laps).filter(l => (l.moving_seconds ?? 0) > 0 && l.avg_hr !== null && l.distance_m !== null)
    const total = usable.reduce((sum, l) => sum + l.moving_seconds!, 0)
    if (total < DECOUPLING_MIN_S) return null
    const half = total / 2
    const halves = [{ metres: 0, beats: 0 }, { metres: 0, beats: 0 }]
    let elapsed = 0
    for (const l of usable) {
        const seconds = l.moving_seconds!
        const first = Math.max(0, Math.min(seconds, half - elapsed))
        halves[0].metres += (l.distance_m! * first) / seconds
        halves[0].beats += l.avg_hr! * first
        halves[1].metres += (l.distance_m! * (seconds - first)) / seconds
        halves[1].beats += l.avg_hr! * (seconds - first)
        elapsed += seconds
    }
    // Speed over HR in a half is its metres over its heartbeats.
    const [a, b] = halves.map(h => h.metres / h.beats)
    return Number.isFinite(a) && Number.isFinite(b) && b > 0 ? round(a / b - 1, 3) : null
}

/** HR against the easy cap, weighted by moving time, and decoupling. */
function easySignals(laps: readonly SignalLap[], cap: number | null, treadmill: boolean): Partial<RunSignals> {
    const timed = laps.filter(l => (l.moving_seconds ?? 0) > 0 && l.avg_hr !== null)
    const total = timed.reduce((sum, l) => sum + l.moving_seconds!, 0)
    const above = cap === null ? null : timed.filter(l => l.avg_hr! > cap).reduce((sum, l) => sum + l.moving_seconds!, 0)
    const share = above === null || total === 0 ? null : above / total
    const decoupling = decouplingOf(laps)
    const flags: SignalFlag[] = []
    if (share !== null && share > HR_ABOVE_CAP_SHARE) flags.push('hr_above_cap')
    if (decoupling !== null && decoupling > DECOUPLING_HIGH && !treadmill) flags.push('decoupling_high')
    return {
        hr_share_above_cap: share === null ? null : round(share, 2),
        avg_hr: total === 0 ? null : round(timed.reduce((sum, l) => sum + l.avg_hr! * l.moving_seconds!, 0) / total, 1),
        easy_cap: cap,
        decoupling,
        flags,
    }
}

/**
 * R7: structured steps (one is enough for a long finish), then this kind's
 * detected shape, then the fallback laps. A 3×10 or 4×4 whose laps show the
 * other shape was not this workout, so only the fallback reads it.
 */
function findReps(laps: readonly SignalLap[], kind: WorkoutKind, fallback: (lap: SignalLap) => boolean): { reps: SignalLap[][]; source: WorkSource } | null {
    const shape = kind === 'tempo' || kind === 'intervals' ? detectSessionShape(laps) : null
    const contradicted = shape !== null && shape.kind !== kind
    const structured = contradicted ? [] : structuredReps(laps)
    if (structured.length >= (kind === 'long_finish' ? 1 : MIN_STRUCTURED_REPS)) return { reps: structured, source: 'structure' }
    if (shape && !contradicted) return { reps: shape.reps, source: 'shape' }
    const loose = byLapIndex(laps).filter(l => (l.duration_seconds ?? 0) >= MIN_WORK_LAP_S && fallback(l))
    return loose.length > 0 ? { reps: loose.map(l => [l]), source: 'fallback' } : null
}

const mainOf = (structure: Structure) => structure.segments.find(s => s.label === 'Main')

/** §7.3, the 3×10 and 4×4: second-half HR against the band, the pace held at it against the reference. */
function hrSteered(input: SignalInput, kind: 'tempo' | 'intervals', treadmill: boolean): Partial<RunSignals> {
    const band: HrBand | null = kind === 'tempo' ? input.hr.tempo : input.hr.intervals
    const prescribed = mainOf(input.workout!.structure)?.repeat ?? null
    const found = findReps(input.laps, kind, l => band !== null && l.avg_hr !== null && l.avg_hr >= band[0])
    if (!found) return { reps: 0, reps_prescribed: prescribed, flags: prescribed !== null ? ['quality_short'] : [] }

    const repHr = found.reps.map(r => secondHalf(r).hr).filter((h): h is number => h !== null)
    const pace = paceAtHr(found.reps)
    // R7: a fallback reading is too coarse to compare with a reference.
    const reference = found.source === 'fallback' ? null : input.reference
    const fewer = prescribed !== null && found.reps.length < prescribed
    const flags: SignalFlag[] = []
    if (band !== null && repHr.length > 0) {
        const inBand = mean(repHr) >= band[0] && mean(repHr) <= band[1]
        const overCeiling = kind === 'tempo' && repHr.filter(h => h > band[1]).length >= BAND_REPS
        const underBand = kind === 'intervals' && repHr.filter(h => h < band[0]).length >= BAND_REPS
        if (overCeiling) flags.push('over_ceiling')
        if (underBand) flags.push('under_band')
        const judged = inBand && !treadmill && pace !== null && reference !== null
        if (fewer || (judged && pace! > reference! * (1 + QUALITY_SLOWER))) flags.push('quality_short')
        else if (judged && !overCeiling && pace! <= reference! * (1 - QUALITY_FASTER)) flags.push('quality_strong')
    } else if (fewer) {
        flags.push('quality_short')
    }
    return {
        work_source: found.source,
        reps: found.reps.length,
        reps_prescribed: prescribed,
        rep_hr: repHr.map(h => round(h, 1)),
        pace_at_hr: pace,
        reference,
        pace_delta_pct: pace !== null && reference !== null ? round(((pace - reference) / reference) * 100, 1) : null,
        flags,
    }
}

/** A work step's target pace in s/km: its pace range's middle, or its belt speed. */
function targetPace(structure: Structure): number | null {
    const step = mainOf(structure)?.steps.find(s => s.kind === 'work')
    if (step?.pace_s_per_km) return (step.pace_s_per_km[0] + step.pace_s_per_km[1]) / 2
    if (step?.speed_kmh) return 3600 / step.speed_kmh
    return null
}

function lapPace(l: SignalLap): number | null {
    const speed = l.avg_speed_mps ?? (l.distance_m !== null && (l.duration_seconds ?? 0) > 0 ? l.distance_m / l.duration_seconds! : null)
    return speed !== null && speed > 0 ? 1000 / speed : null
}

/** A rep's HR, weighted by time. */
function repHrOf(rep: readonly SignalLap[]): number | null {
    const timed = rep.filter(l => l.avg_hr !== null && (l.duration_seconds ?? 0) > 0)
    const seconds = timed.reduce((sum, l) => sum + l.duration_seconds!, 0)
    return seconds > 0 ? timed.reduce((sum, l) => sum + l.avg_hr! * l.duration_seconds!, 0) / seconds : null
}

/** §7.3, race pace and the long finish: each work lap's pace against the target. */
function paceSteered(input: SignalInput, kind: 'race_pace' | 'long_finish', treadmill: boolean): Partial<RunSignals> {
    const structure = input.workout!.structure
    const prescribed = kind === 'race_pace' ? (mainOf(structure)?.repeat ?? null) : null
    const target = targetPace(structure)
    // The fallback: laps faster than the midpoint between E-fast and T-slow pace.
    const threshold = (input.paces.E[0] + input.paces.T[1]) / 2
    const found = findReps(input.laps, kind, l => {
        const pace = lapPace(l)
        return pace !== null && pace < threshold
    })
    if (!found || target === null) return { work_source: found?.source ?? null, reps: found?.reps.length ?? 0, reps_prescribed: prescribed, flags: [] }

    const deltas = found.reps.flat().map(lapPace).filter((p): p is number => p !== null).map(p => ((p - target) / target) * 100)
    const repHr = found.reps.map(repHrOf).filter((h): h is number => h !== null)
    if (deltas.length === 0) return { work_source: found.source, reps: found.reps.length, reps_prescribed: prescribed, flags: [] }
    const hits = deltas.filter(d => Math.abs(d) <= PACE_HIT_PCT).length
    const flags: SignalFlag[] = []
    if (!treadmill) {
        if (mean(deltas) > PACE_SHORT_PCT) flags.push('quality_short')
        else if (hits === deltas.length && repHr.length > 0 && repHr[repHr.length - 1] <= repHr[0] * (1 + HR_DRIFT_MAX)) flags.push('quality_strong')
    }
    return {
        work_source: found.source,
        reps: found.reps.length,
        reps_prescribed: prescribed,
        rep_hr: repHr.map(h => round(h, 1)),
        pace_delta_pct: round(mean(deltas), 1),
        hit_rate: round(hits / deltas.length, 2),
        flags,
    }
}

export function runSignals(input: SignalInput): RunSignals {
    const treadmill = isTreadmillSport(input.sport)
    const out = blank(treadmill)
    out.completion_ratio = completion(input)
    const base: SignalFlag[] = out.completion_ratio !== null && out.completion_ratio < CUT_SHORT_RATIO ? ['cut_short'] : []
    const kind = input.workout?.kind ?? null

    let judged: Partial<RunSignals> = {}
    if (input.softened || kind === null || EASY_KINDS.includes(kind)) judged = easySignals(input.laps, input.hr.easy_cap, treadmill)
    else if (kind === 'tempo' || kind === 'intervals') judged = hrSteered(input, kind, treadmill)
    else if (kind === 'race_pace' || kind === 'long_finish') judged = paceSteered(input, kind, treadmill)
    // A time trial and the race carry their completion only; the reconcile reads their result.

    return { ...out, ...judged, softened: input.softened !== null, flags: [...base, ...(judged.flags ?? [])] }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/signals.test.ts`
Expected: PASS. If a fixture number is off, recompute it from the fixture before touching the code.
The comments in the test give each one's arithmetic.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/signals.ts src/utils/running/coach/signals.test.ts
git commit -m "feat(running): compute each reviewed run's signals"
```

---

## Task 8: The reference from the athlete's own sessions

**Files:**
- Create: `src/utils/running/coach/history.ts`
- Create: `src/utils/running/coach/history.test.ts`

**Interfaces:**
- Consumes: `structuredReps`, `detectSessionShape`, `paceAtHr`, `SignalLap`, `ShapeKind` (Task 6).
- Produces:
  - `type HistoryRun = { garmin_activity_id: number; date: string; sport: string | null; laps: readonly SignalLap[]; kind: ShapeKind | null }`;
  - `type HistorySession = { garmin_activity_id: number; date: string; kind: ShapeKind; environment: Environment; pace_at_hr: number }`;
  - `historySessions(runs: readonly HistoryRun[]): HistorySession[]`;
  - `referenceFor(sessions, kind, environment, date): number | null`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/history.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splitsTreadmill from '@/utils/garmin/__fixtures__/splits-treadmill.json'
import { historySessions, referenceFor, type HistorySession } from './history'

const laps = (payload: unknown) => mapLaps('u', 1, payload, '2026-11-19T08:00:00Z')

describe('historySessions', () => {
    it('reads completed 3×10s and 4×4s, and any other run with the shape; never an auto-lapped or easy run (R9)', () => {
        expect(historySessions([
            { garmin_activity_id: 1, date: '2026-10-01', sport: 'running', laps: laps(splits3x10), kind: 'tempo' },
            { garmin_activity_id: 2, date: '2026-10-05', sport: 'running', laps: laps(splits4x4), kind: null },
            { garmin_activity_id: 3, date: '2026-10-08', sport: 'running', laps: laps(splitsOutdoor), kind: 'tempo' },
            { garmin_activity_id: 4, date: '2026-10-09', sport: 'treadmill_running', laps: laps(splitsTreadmill), kind: null },
            // Matched to a 4×4 but run as a 3×10: its shape disagrees, so it is no reference.
            { garmin_activity_id: 5, date: '2026-10-12', sport: 'running', laps: laps(splits3x10), kind: 'intervals' },
        ])).toEqual([
            { garmin_activity_id: 1, date: '2026-10-01', kind: 'tempo', environment: 'outdoor', pace_at_hr: 358 },
            { garmin_activity_id: 2, date: '2026-10-05', kind: 'intervals', environment: 'outdoor', pace_at_hr: 297 },
        ])
    })
})

describe('referenceFor', () => {
    const s = (date: string, pace_at_hr: number, over: Partial<HistorySession> = {}): HistorySession =>
        ({ garmin_activity_id: Number(date.replaceAll('-', '')), date, kind: 'tempo', environment: 'outdoor', pace_at_hr, ...over })

    it('is the median of the last three same-kind, same-environment sessions within 84 days before the run', () => {
        const sessions = [s('2026-08-01', 250), s('2026-10-20', 300), s('2026-11-03', 290), s('2026-11-10', 310), s('2026-11-17', 280)]
        expect(referenceFor(sessions, 'tempo', 'outdoor', '2026-11-18')).toBe(290)
    })

    it('averages two, and gives none for one, for another kind or environment, or for the run\'s own day', () => {
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-10', 301)], 'tempo', 'outdoor', '2026-11-18')).toBe(296)
        expect(referenceFor([s('2026-11-10', 300)], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-10', 300, { kind: 'intervals' })], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-10', 300, { environment: 'treadmill' })], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290), s('2026-11-18', 300)], 'tempo', 'outdoor', '2026-11-18')).toBeNull()
    })
})
```

The median of the last three by date (11-17 280, 11-10 310, 11-03 290) is 290. The 08-01 session is
more than 84 days back. Two sessions average 295.5, which rounds to 296.

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/running/coach/history.test.ts`
Expected: FAIL, because `./history` does not exist.

- [ ] **Step 3: Implement `history.ts`**

`src/utils/running/coach/history.ts`:

```ts
import { isTreadmillSport } from '@/utils/garmin/sports'
import { MIN_STRUCTURED_REPS, REFERENCE_DAYS, REFERENCE_MIN_SESSIONS, REFERENCE_SESSIONS } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'
import type { Environment } from '@/utils/running/plan/types'
import { detectSessionShape, paceAtHr, structuredReps, type ShapeKind, type SignalLap } from './shape'

/**
 * The athlete's own 3×10s and 4×4s, for §7.3's reference (Wave 3 R9). Pure.
 * They come from laps at review time: runs that completed one of these
 * workouts, and every other run whose laps show the shape, so backfilled and
 * unplanned sessions count. A run found only by the HR fallback never counts.
 */

/** A past run: its laps, and the kind of the workout it completed when that was a 3×10 or a 4×4. */
export type HistoryRun = { garmin_activity_id: number; date: string; sport: string | null; laps: readonly SignalLap[]; kind: ShapeKind | null }
export type HistorySession = { garmin_activity_id: number; date: string; kind: ShapeKind; environment: Environment; pace_at_hr: number }

export function historySessions(runs: readonly HistoryRun[]): HistorySession[] {
    const out: HistorySession[] = []
    for (const run of runs) {
        const shape = detectSessionShape(run.laps)
        // A run whose laps show the other session was not the workout it completed (R7).
        if (shape && run.kind !== null && shape.kind !== run.kind) continue
        const structured = structuredReps(run.laps)
        const found: { kind: ShapeKind; reps: SignalLap[][] } | null = run.kind !== null && structured.length >= MIN_STRUCTURED_REPS
            ? { kind: run.kind, reps: structured }
            : shape
        if (!found) continue
        const pace = paceAtHr(found.reps)
        if (pace === null) continue
        out.push({
            garmin_activity_id: run.garmin_activity_id,
            date: run.date,
            kind: found.kind,
            environment: isTreadmillSport(run.sport) ? 'treadmill' : 'outdoor',
            pace_at_hr: pace,
        })
    }
    return out
}

/**
 * §7.3 reference: the median pace_at_hr of the last three sessions of this
 * kind and environment, within 84 days before `date` (the run's own day
 * excluded). Null with fewer than two; two are averaged.
 */
export function referenceFor(sessions: readonly HistorySession[], kind: ShapeKind, environment: Environment, date: string): number | null {
    const since = addDays(date, -REFERENCE_DAYS)
    const paces = sessions
        .filter(s => s.kind === kind && s.environment === environment && s.date < date && s.date >= since)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .slice(0, REFERENCE_SESSIONS)
        .map(s => s.pace_at_hr)
        .sort((a, b) => a - b)
    if (paces.length < REFERENCE_MIN_SESSIONS) return null
    const mid = Math.floor(paces.length / 2)
    return paces.length % 2 === 1 ? paces[mid] : Math.round((paces[mid - 1] + paces[mid]) / 2)
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/history.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/history.ts src/utils/running/coach/history.test.ts
git commit -m "feat(running): a 3×10 or 4×4 is judged against the athlete's own recent sessions"
```

---

## Task 9: The output's shape, and one ease

**Files:**
- Create: `src/utils/running/coach/ops-schema.ts`, `src/utils/running/coach/ops-schema.test.ts`
- Create: `src/utils/running/coach/ease.ts`, `src/utils/running/coach/ease.test.ts`

**Interfaces:**
- Consumes: `structureContext` (Task 3); `easyStructure`, `longStructure`, `estimate`,
  `StructureContext` (`plan/structure.ts`); `renderWorkout`; `easyMidPace`; `floorHalf`.
- Produces:
  - `ops-schema.ts`: `REVIEW_OPS`, `EASE_TO`, `reviewOutputSchema`, `ReviewOperation`,
    `ReviewOutput`, `REVIEW_JSON_SCHEMA`, `clampReviewOutput(output): ReviewOutput`.
  - `ease.ts`: `EaseRequest`, `easeKm(km)`, `easeProblem(workout, request): string | null`,
    `easeWorkout(workout, request, ctx): WorkoutDraft`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/ops-schema.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { REVIEW_TEXT_LIMITS } from '@/utils/running/plan/constants'
import { REVIEW_JSON_SCHEMA, REVIEW_OPS, clampReviewOutput, reviewOutputSchema } from './ops-schema'

const OPERATION = { op: 'hold_progression', workout_id: null, to: null, distance_km: null, weeks: 1, vdot_delta: null }

describe('REVIEW_JSON_SCHEMA', () => {
    it('declares the parser\'s fields, all required, every operation field nullable through anyOf (R29)', () => {
        expect([...REVIEW_JSON_SCHEMA.required].sort()).toEqual(Object.keys(reviewOutputSchema.shape).sort())
        const item = REVIEW_JSON_SCHEMA.properties.operations.items
        expect([...item.required].sort()).toEqual(Object.keys(reviewOutputSchema.shape.operations.element.shape).sort())
        expect(item.properties.op.enum).toEqual([...REVIEW_OPS])
        for (const key of ['workout_id', 'to', 'distance_km', 'weeks', 'vdot_delta'] as const) {
            expect(item.properties[key].anyOf).toContainEqual({ type: 'null' })
        }
        expect(item.additionalProperties).toBe(false)
        expect(REVIEW_JSON_SCHEMA.additionalProperties).toBe(false)
    })

    it('uses only keywords structured outputs honours', () => {
        const allowed = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf', 'description'])
        const visit = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(visit)
            if (node === null || typeof node !== 'object') return
            for (const [key, value] of Object.entries(node)) {
                if (key !== 'properties') expect(allowed.has(key)).toBe(true)
                if (key === 'properties') Object.values(value as object).forEach(visit)
                else visit(value)
            }
        }
        visit(REVIEW_JSON_SCHEMA)
    })
})

describe('reviewOutputSchema', () => {
    it('reads a full reply and refuses one with a missing field', () => {
        expect(reviewOutputSchema.safeParse({ assessment: 'a', operations: [OPERATION], rationale: 'r' }).success).toBe(true)
        expect(reviewOutputSchema.safeParse({ assessment: 'a', operations: [{ op: 'hold_progression' }], rationale: 'r' }).success).toBe(false)
        expect(reviewOutputSchema.safeParse({ assessment: 'a', operations: [{ ...OPERATION, op: 'add_run' }], rationale: 'r' }).success).toBe(false)
    })
})

describe('clampReviewOutput', () => {
    it('cuts the assessment and the rationale to their limits (R29)', () => {
        const out = clampReviewOutput({ assessment: 'x'.repeat(500), operations: [], rationale: 'y'.repeat(700) })
        expect(out.assessment).toHaveLength(REVIEW_TEXT_LIMITS.assessment)
        expect(out.rationale).toHaveLength(REVIEW_TEXT_LIMITS.rationale)
    })
})
```

`src/utils/running/coach/ease.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { generatePlan, structureContext, type GeneratePlan } from '@/utils/running/plan/generate'
import type { WorkoutDraft, WorkoutKind } from '@/utils/running/plan/types'
import { easeProblem, easeWorkout } from './ease'

const HR = { max: 190, rest: 50, lthr: 172 }
// A half marathon on Sunday 11 April 2027, from Monday 23 November 2026: outdoor weeks in November and from March.
const HALF: GeneratePlan = {
    kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-23',
    fitness: { vdot: 45, source: 'manual', distance_m: 5000, seconds: 1350, date: '2026-11-10', confidence: 'high', last_raise_on: null, last_reanchor_on: null },
}
const drafts = generatePlan({ plan: HALF, hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [] }).drafts
const find = (kind: WorkoutKind): WorkoutDraft => drafts.find(d => d.kind === kind && d.environment === 'outdoor')!
const ctxFor = (d: WorkoutDraft) => structureContext(HALF, HR, {}, d.environment)
const LONG = { kind: 'long' as const, distance_km: 15, title: 'Long run 15 km' }

describe('easeProblem (R14)', () => {
    it('never eases the race', () => {
        expect(easeProblem(find('race'), { to: 'easy', distance_km: null })).toBe('the race is never eased')
    })

    it('eases a hard run to easy, and an easy or long run shorter, never the other way round', () => {
        const easy = find('easy_strides')
        const tempo = find('tempo')
        expect(easeProblem(tempo, { to: 'easy', distance_km: null })).toBeNull()
        expect(easeProblem(easy, { to: 'easy', distance_km: null })).toBe(`"${easy.title}" is already easy; use to "shorter"`)
        expect(easeProblem(tempo, { to: 'shorter', distance_km: 5 })).toBe(`"${tempo.title}" is a quality run; use to "easy"`)
        expect(easeProblem(LONG, { to: 'shorter', distance_km: null })).toBe('to "shorter" needs distance_km')
    })

    it('shortens to at least 0.6 of the run and below it, to 0.1 km', () => {
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 9 })).toBeNull()
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 14.94 })).toBeNull()
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 8.9 })).toBe('distance_km must be at least 9.0 and below 15 km')
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 14.96 })).toBe('distance_km must be at least 9.0 and below 15 km')
    })
})

describe('easeWorkout (R14)', () => {
    it('turns a quality run into an easy run of the same minutes', () => {
        const tempo = find('tempo')
        const eased = easeWorkout(tempo, { to: 'easy', distance_km: null }, ctxFor(tempo))
        expect(eased).toMatchObject({
            week_start: tempo.week_start, slot: 1, environment: 'outdoor', kind: 'easy', intensity: 'easy',
            est_minutes: tempo.est_minutes, title: `Easy ${tempo.est_minutes} min`,
        })
        expect(eased.distance_km).toBeLessThan(tempo.distance_km)
    })

    it('turns a long finish into an all-easy long run that lasts no longer', () => {
        const finish = find('long_finish')
        const eased = easeWorkout(finish, { to: 'easy', distance_km: null }, ctxFor(finish))
        expect(eased).toMatchObject({ slot: 2, kind: 'long', intensity: 'easy' })
        expect(eased.est_minutes).toBeLessThanOrEqual(finish.est_minutes)
    })

    it('shortens an easy run and keeps its strides', () => {
        const easy = find('easy_strides')
        const km = Math.round(easy.distance_km * 0.75 * 10) / 10
        const eased = easeWorkout(easy, { to: 'shorter', distance_km: km }, ctxFor(easy))
        expect(eased).toMatchObject({ kind: 'easy_strides', distance_km: km })
        expect(eased.structure.segments.find(s => s.label === 'Strides')?.repeat).toBe(6)
    })

    it('shortens a long finish into a plain long run: an ease drops the goal-pace finish', () => {
        const finish = find('long_finish')
        expect(easeWorkout(finish, { to: 'shorter', distance_km: 12 }, ctxFor(finish))).toMatchObject({ kind: 'long', distance_km: 12, title: 'Long run 12 km' })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/ops-schema.test.ts src/utils/running/coach/ease.test.ts`
Expected: FAIL, because neither module exists.

- [ ] **Step 3: Implement `ops-schema.ts`**

`src/utils/running/coach/ops-schema.ts`:

```ts
import { z } from 'zod'
import { MAX_REVIEW_OPERATIONS, REVIEW_TEXT_LIMITS } from '@/utils/running/plan/constants'

/**
 * The review's output (running plan spec §7.5): one flat object. The JSON
 * schema is written out by hand, as the Morning Coach's is, so the enums reach
 * the model as enums. Every operation field is present and nullable, because
 * structured outputs needs every property required (Wave 3 R29). Code checks
 * each operation's fields (ops.ts) and clamps the text here.
 */

export const REVIEW_OPS = ['ease_workout', 'hold_progression', 'cutback_next_week', 'adjust_fitness'] as const
export const EASE_TO = ['easy', 'shorter'] as const

export const reviewOperationSchema = z.object({
    op: z.enum(REVIEW_OPS),
    workout_id: z.string().nullable(),
    to: z.enum(EASE_TO).nullable(),
    distance_km: z.number().nullable(),
    weeks: z.number().nullable(),
    vdot_delta: z.number().nullable(),
})

export const reviewOutputSchema = z.object({
    assessment: z.string(),
    operations: z.array(reviewOperationSchema),
    rationale: z.string(),
})

export type ReviewOperation = z.infer<typeof reviewOperationSchema>
export type ReviewOutput = z.infer<typeof reviewOutputSchema>

const text = (description: string) => ({ type: 'string' as const, description })
const nullable = <T extends object>(schema: T, description: string) => ({ anyOf: [schema, { type: 'null' as const }], description })

export const REVIEW_JSON_SCHEMA = {
    type: 'object',
    properties: {
        assessment: text(`at most ${REVIEW_TEXT_LIMITS.assessment} characters: how the reviewed runs went, addressed to the athlete as "you"`),
        operations: {
            type: 'array',
            description: `at most ${MAX_REVIEW_OPERATIONS}, each op at most once; empty when the plan should stand`,
            items: {
                type: 'object',
                properties: {
                    op: { type: 'string', enum: [...REVIEW_OPS] },
                    workout_id: nullable({ type: 'string' as const }, 'ease_workout: an id from upcoming; null for every other op'),
                    to: nullable({ type: 'string' as const, enum: [...EASE_TO] }, 'ease_workout only'),
                    distance_km: nullable({ type: 'number' as const }, 'ease_workout with to "shorter" only: the new distance in km'),
                    weeks: nullable({ type: 'integer' as const }, 'hold_progression only: 1 or 2'),
                    vdot_delta: nullable({ type: 'number' as const }, 'adjust_fitness only: within limits.vdot_delta_min to limits.vdot_delta_max'),
                },
                required: ['op', 'workout_id', 'to', 'distance_km', 'weeks', 'vdot_delta'],
                additionalProperties: false,
            },
        },
        rationale: text(`at most ${REVIEW_TEXT_LIMITS.rationale} characters: why these operations, or why none`),
    },
    required: ['assessment', 'operations', 'rationale'],
    additionalProperties: false,
} as const

const cut = (value: string, max: number) => (value.length <= max ? value : value.slice(0, max))

/** R29: text over its limit is cut, as the Morning Coach's clampAgentPlan does; the operations are checked, not cut. */
export function clampReviewOutput(output: ReviewOutput): ReviewOutput {
    return {
        assessment: cut(output.assessment, REVIEW_TEXT_LIMITS.assessment),
        operations: output.operations,
        rationale: cut(output.rationale, REVIEW_TEXT_LIMITS.rationale),
    }
}
```

- [ ] **Step 4: Implement `ease.ts`**

`src/utils/running/coach/ease.ts`:

```ts
import { DISTANCE_STEP_KM, INTENSITY_BY_KIND, MIN_SHORTEN_FRACTION } from '@/utils/running/plan/constants'
import { renderWorkout } from '@/utils/running/plan/render'
import { easyStructure, estimate, longStructure, type StructureContext } from '@/utils/running/plan/structure'
import type { Structure, WorkoutDraft, WorkoutKind } from '@/utils/running/plan/types'
import { easyMidPace } from '@/utils/running/plan/vdot'
import { floorHalf } from '@/utils/running/plan/volume'

/**
 * One ease_workout (running plan spec §7.6; Wave 3 R14). Pure. A hard run
 * eased to easy keeps its minutes and loses its intensity. An easy or long run
 * eased shorter is cut to the given distance. The race is never eased.
 */

export const EASE_TO_EASY_KINDS: readonly WorkoutKind[] = ['tempo', 'intervals', 'race_pace', 'time_trial', 'long_finish']
export const EASE_SHORTER_KINDS: readonly WorkoutKind[] = ['easy', 'easy_strides', 'long', 'long_finish', 'recovery']

export type EaseRequest = { to: 'easy' | 'shorter'; distance_km: number | null }

/** The distance a shorter ease asks for, to 0.1 km. */
export const easeKm = (km: number): number => Math.round(km * 10) / 10

/** Null when this ease is allowed on this workout; otherwise why not, in words the retry sends back. */
export function easeProblem(workout: Pick<WorkoutDraft, 'kind' | 'distance_km' | 'title'>, request: EaseRequest): string | null {
    if (workout.kind === 'race') return 'the race is never eased'
    if (request.to === 'easy') {
        return EASE_TO_EASY_KINDS.includes(workout.kind) ? null : `"${workout.title}" is already easy; use to "shorter"`
    }
    if (!EASE_SHORTER_KINDS.includes(workout.kind)) return `"${workout.title}" is a quality run; use to "easy"`
    if (request.distance_km === null) return 'to "shorter" needs distance_km'
    const km = easeKm(request.distance_km)
    const min = MIN_SHORTEN_FRACTION * workout.distance_km
    if (!(km < workout.distance_km) || km < min - 1e-9) {
        return `distance_km must be at least ${(Math.ceil(min * 10 - 1e-9) / 10).toFixed(1)} and below ${workout.distance_km} km`
    }
    return null
}

/** An all-easy long run that lasts no longer than `minutes`: the kilometres they cover at mid-E, in half kilometres. */
function easyLong(minutes: number, ctx: StructureContext): Structure {
    let km = floorHalf((minutes * 60) / easyMidPace(ctx.zones.paces))
    let structure = longStructure(km, 0, ctx)
    while (km > DISTANCE_STEP_KM && estimate(structure, ctx.zones).est_minutes > minutes) {
        km -= DISTANCE_STEP_KM
        structure = longStructure(km, 0, ctx)
    }
    return structure
}

/** The workout eased, rendered at `ctx`'s paces (after any adjust_fitness). Call it only when easeProblem is null. */
export function easeWorkout(workout: WorkoutDraft, request: EaseRequest, ctx: StructureContext): WorkoutDraft {
    let kind: WorkoutKind
    let structure: Structure
    if (request.to === 'easy') {
        kind = workout.slot === 2 ? 'long' : 'easy'
        structure = workout.slot === 2 ? easyLong(workout.est_minutes, ctx) : easyStructure({ minutes: workout.est_minutes }, 0, ctx)
    } else if (workout.kind === 'long' || workout.kind === 'long_finish') {
        kind = 'long'
        structure = longStructure(easeKm(request.distance_km!), 0, ctx)
    } else {
        kind = workout.kind
        const strides = workout.structure.segments.find(s => s.label === 'Strides')?.repeat ?? 0
        structure = easyStructure({ km: easeKm(request.distance_km!) }, strides, ctx)
    }
    const { distance_km, est_minutes } = estimate(structure, ctx.zones)
    const { title, notes } = renderWorkout({ kind, environment: workout.environment, structure }, ctx.zones)
    return { ...workout, kind, intensity: INTENSITY_BY_KIND[kind], structure, distance_km, est_minutes, title, notes }
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/running/coach/ops-schema.test.ts src/utils/running/coach/ease.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/ops-schema.ts src/utils/running/coach/ops-schema.test.ts src/utils/running/coach/ease.ts src/utils/running/coach/ease.test.ts
git commit -m "feat(running): the review's output shape, and easing one run"
```

---

## Task 10: The operations' limits, checked and applied in memory

**Files:**
- Create: `src/utils/running/coach/ops.ts`
- Create: `src/utils/running/coach/__fixtures__/review-context.ts` (shared with Tasks 11 and 14)
- Create: `src/utils/running/coach/ops.test.ts`

**Interfaces:**
- Consumes:
  - `generatePlan`, `PlanInvariantError`, `structureContext` (Tasks 2–3); `checkPlanInvariants`;
    `raceRowOf` (`reconcile.ts`);
  - `easeProblem`, `easeWorkout`, `easeKm`, `ReviewOutput` (Task 9).
- Produces:
  - `type ReviewContext = { today: string; plan: RunningPlanRow; hr: EffectiveHr; volume: VolumeInputs; lastTime: LastTimePaces; workouts: readonly RunningWorkoutRow[]; sessions: readonly { planned_date: string; running_workout_id: string }[] }`;
  - `type ReviewLimits`; `type AppliedOp`;
  - `type OpsPlan = { violations: string[]; fitness: Fitness | null; adjustments: PlanAdjustments | null; regeneration: { fromWeek: string; drafts: WorkoutDraft[] } | null; eases: { id: string; row: WorkoutDraft }[]; applied: AppliedOp[] }`;
  - `upcomingWorkouts(ctx): RunningWorkoutRow[]`, `scheduledDate(ctx, id): string | null`;
  - `reviewLimits(ctx): ReviewLimits`;
  - `planReviewOps(output, ctx): OpsPlan`;
  - `validateReviewOps(output, ctx): ValidationResult`.

- [ ] **Step 1: Write the fixture and the failing tests**

`src/utils/running/coach/__fixtures__/review-context.ts` is a plan the review tests share. It is
generated, not hand-shaped, so it satisfies every invariant the operations are checked against:

```ts
import { generatePlan } from '@/utils/running/plan/generate'
import type { Fitness, RunningPlanRow, RunningWorkoutRow, WorkoutDraft } from '@/utils/running/plan/types'
import type { ReviewContext } from '../ops'
import type { ReviewOperation, ReviewOutput } from '../ops-schema'

export const HR = { max: 190, rest: 50, lthr: 172 }
export const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-02-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
/** A maintenance plan from Monday 2 March 2026, two blocks: a distance block to 23 March, then a pace block to 20 April. */
export const PLAN: RunningPlanRow = {
    id: 'p', user_id: 'u', kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-03-02',
    fitness: FITNESS, manual_result: null, hr: {}, send_to_watch: false, generated_at: null, adjustments: {},
}
export const VOLUME = { recent_weekly_km: 24, longest_30d_km: 10 }
const rowsOf = (drafts: readonly WorkoutDraft[]): RunningWorkoutRow[] => drafts.map(d => ({
    ...d, id: `${d.week_start}:${d.slot}`, user_id: 'u', plan_id: 'p', status: 'planned', garmin_activity_id: null, actual: null, source: 'generator',
}))
const BLOCK_1 = rowsOf(generatePlan({ plan: PLAN, hr: HR, fromWeek: '2026-03-02', volume: VOLUME, existing: [] }).drafts)
export const ROWS = [...BLOCK_1, ...rowsOf(generatePlan({ plan: PLAN, hr: HR, fromWeek: '2026-03-30', volume: VOLUME, existing: BLOCK_1 }).drafts)]

/** The plan's three quality runs so far completed, each with these flags. */
export function withQuality(flags: readonly string[][]): RunningWorkoutRow[] {
    const done = ['2026-03-02:1', '2026-03-09:1', '2026-03-16:1']
    return ROWS.map(r => {
        const i = done.indexOf(r.id)
        return i < 0 ? r : { ...r, status: 'completed', garmin_activity_id: 100 + i, actual: { distance_km: r.distance_km, moving_seconds: 2700, pace_s_per_km: 300, avg_hr: 160, flags: [...flags[i]] } }
    })
}

/** Wednesday 18 March 2026: this week is 16 March (distance block), next week 23 March (its cutback). */
export function context(over: Partial<ReviewContext> = {}): ReviewContext {
    return { today: '2026-03-18', plan: PLAN, hr: HR, volume: VOLUME, lastTime: {}, workouts: withQuality([[], [], []]), sessions: [], ...over }
}
export const op = (over: Partial<ReviewOperation> & Pick<ReviewOperation, 'op'>): ReviewOperation =>
    ({ workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null, ...over })
export const out = (...operations: ReviewOperation[]): ReviewOutput => ({ assessment: 'a', operations, rationale: 'r' })
export const row = (id: string) => ROWS.find(r => r.id === id)!
```

`src/utils/running/coach/ops.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { ReviewOperation } from './ops-schema'
import { planReviewOps, reviewLimits, upcomingWorkouts, validateReviewOps } from './ops'
import { FITNESS, PLAN, ROWS, context, op, out, row, withQuality } from './__fixtures__/review-context'

describe('reviewLimits (§7.6, R12, R13)', () => {
    it('allows a raise on quality_strong in two of the last three quality runs, and no cut without quality_short', () => {
        expect(reviewLimits(context({ workouts: withQuality([['quality_strong'], [], ['quality_strong']]) }))).toEqual({
            max_operations: 3, min_shorten_fraction: 0.6, vdot_delta_min: -2, vdot_delta_max: 0.5,
            raise_allowed: true, cut_allowed: false, hold_weeks_max: 2, cutback_allowed: true, taper_weeks: null,
        })
        expect(reviewLimits(context({ workouts: withQuality([['quality_short'], ['quality_short'], []]) }))).toMatchObject({ raise_allowed: false, cut_allowed: true })
    })

    it('allows no raise within 21 days of the last raise or re-anchor', () => {
        const recent = { ...PLAN, fitness: { ...FITNESS, last_reanchor_on: '2026-03-01' } }
        expect(reviewLimits(context({ plan: recent, workouts: withQuality([['quality_strong'], ['quality_strong'], []]) })).raise_allowed).toBe(false)
    })

    it('holds only the weeks the plan has, and allows no cutback when next week is not in it', () => {
        expect(reviewLimits(context({ today: '2026-04-15' }))).toMatchObject({ hold_weeks_max: 1, cutback_allowed: true })
        expect(reviewLimits(context({ today: '2026-04-22' }))).toMatchObject({ hold_weeks_max: 0, cutback_allowed: false })
    })
})

describe('upcomingWorkouts', () => {
    it('lists the planned workouts of every week overlapping today to today + 13', () => {
        expect([...new Set(upcomingWorkouts(context()).map(w => w.week_start))]).toEqual(['2026-03-16', '2026-03-23', '2026-03-30'])
        expect(upcomingWorkouts(context()).some(w => w.id === '2026-03-16:1')).toBe(false)
    })
})

describe('planReviewOps: the limits', () => {
    it('refuses more than three operations, an operation twice, and a hold with a cutback', () => {
        const hold = op({ op: 'hold_progression', weeks: 1 })
        expect(planReviewOps(out(hold, hold, op({ op: 'cutback_next_week' }), op({ op: 'adjust_fitness', vdot_delta: -1 })), context()).violations).toEqual(expect.arrayContaining([
            'operations: at most 3, got 4.',
            'operations: hold_progression appears more than once.',
            'operations: hold_progression and cutback_next_week cannot both apply; choose one.',
        ]))
    })

    it('bounds adjust_fitness and asks for the evidence', () => {
        const violations = (delta: number | null, workouts = withQuality([[], [], []])) =>
            planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: delta })), context({ workouts })).violations
        expect(violations(1)).toEqual(['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'])
        expect(violations(0)).toEqual(['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'])
        expect(violations(null)).toEqual(['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'])
        expect(violations(0.5)).toEqual(['adjust_fitness: raising is not allowed now (limits.raise_allowed is false).'])
        expect(violations(-1)).toEqual(['adjust_fitness: cutting is not allowed now (limits.cut_allowed is false).'])
    })

    it('bounds hold_progression and cutback_next_week', () => {
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 3 })), context()).violations).toEqual(['hold_progression: weeks must be 1 or 2.'])
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 2 })), context({ today: '2026-04-15' })).violations)
            .toEqual(['hold_progression: at most 1 week(s) can be held now (limits.hold_weeks_max).'])
        expect(planReviewOps(out(op({ op: 'cutback_next_week' })), context({ today: '2026-04-22' })).violations)
            .toEqual(['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'])
    })

    it('eases only a planned workout from upcoming, by its own rules', () => {
        const ease = (over: Partial<ReviewOperation>) => planReviewOps(out(op({ op: 'ease_workout', ...over })), context()).violations
        expect(ease({ workout_id: 'nope', to: 'easy' })).toEqual(['ease_workout: workout_id must be the id of a planned run in upcoming; got nope.'])
        expect(ease({ workout_id: '2026-04-13:1', to: 'easy' })).toEqual(['ease_workout: workout_id must be the id of a planned run in upcoming; got 2026-04-13:1.'])
        expect(ease({ workout_id: '2026-03-16:1', to: 'easy' })).toEqual(['ease_workout: workout_id must be the id of a planned run in upcoming; got 2026-03-16:1.'])
        expect(ease({ workout_id: '2026-03-23:2', to: null })).toEqual(['ease_workout: to must be "easy" or "shorter".'])
        expect(ease({ workout_id: '2026-03-23:2', to: 'easy' })).toEqual([`ease_workout 2026-03-23:2: "${row('2026-03-23:2').title}" is already easy; use to "shorter".`])
    })

    it('turns a generation that breaks an invariant into a violation, never a throw', () => {
        const broken = context({ workouts: withQuality([[], [], []]).filter(r => r.id !== '2026-03-09:3') })
        expect(planReviewOps(out(op({ op: 'hold_progression', weeks: 1 })), broken).violations)
            .toContain('the operations break invariant 1: week 2026-03-09 has slots 1,2; summer needs 1,2,3')
    })
})

describe('planReviewOps: application, in memory (§7.6 order)', () => {
    it('adjusts fitness and regenerates from next Monday at the new paces', () => {
        const ctx = context({ workouts: withQuality([['quality_short'], ['quality_short'], []]) })
        const plan = planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: -1 })), ctx)
        expect(plan.violations).toEqual([])
        expect(plan.fitness).toMatchObject({ vdot: 44, source: 'manual', date: '2026-02-20', last_raise_on: null })
        expect(plan.applied).toEqual([{ step: 'op', op: 'adjust_fitness', vdot_from: 45, vdot_to: 44 }])
        expect(plan.regeneration!.fromWeek).toBe('2026-03-23')
        const quality = plan.regeneration!.drafts.find(d => d.week_start === '2026-03-30' && d.slot === 1)!
        expect(quality.distance_km).toBeLessThan(row('2026-03-30:1').distance_km)
    })

    it('stamps last_raise_on when fitness rises', () => {
        const ctx = context({ workouts: withQuality([['quality_strong'], ['quality_strong'], []]) })
        expect(planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: 0.5 })), ctx).fitness).toMatchObject({ vdot: 45.5, last_raise_on: '2026-03-18' })
    })

    it('holds this week\'s planned level from next Monday, and restarts the rhythm on a cutback', () => {
        const thisWeek = ROWS.filter(r => r.week_start === '2026-03-16')
        const km = Math.round(thisWeek.reduce((s, r) => s + r.distance_km, 0) * 100) / 100
        const held = planReviewOps(out(op({ op: 'hold_progression', weeks: 2 })), context())
        expect(held.violations).toEqual([])
        expect(held.adjustments).toEqual({ hold: { from_week: '2026-03-23', until_week: '2026-03-30', km, long_km: row('2026-03-16:2').distance_km } })
        expect(held.applied).toEqual([{ step: 'op', op: 'hold_progression', weeks: 2, until_week: '2026-03-30' }])

        const cut = planReviewOps(out(op({ op: 'cutback_next_week' })), context())
        expect(cut.adjustments).toEqual({ rhythm_from: '2026-03-23' })
        expect(cut.applied).toEqual([{ step: 'op', op: 'cutback_next_week', week: '2026-03-23' }])
        expect(cut.regeneration!.fromWeek).toBe('2026-03-23')
    })

    it('eases onto the regenerated rows, by id, at the adjusted paces', () => {
        const ctx = context({ workouts: withQuality([['quality_short'], ['quality_short'], []]) })
        const plan = planReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: -1 }), op({ op: 'ease_workout', workout_id: '2026-03-30:1', to: 'easy' })), ctx)
        expect(plan.violations).toEqual([])
        const regenerated = plan.regeneration!.drafts.find(d => d.week_start === '2026-03-30' && d.slot === 1)!
        expect(plan.eases).toEqual([{ id: '2026-03-30:1', row: expect.objectContaining({ kind: 'easy', est_minutes: regenerated.est_minutes }) }])
        expect(plan.applied.map(a => a.op)).toEqual(['adjust_fitness', 'ease_workout'])
        expect(plan.applied[1]).toEqual({
            step: 'op', op: 'ease_workout', workout_id: '2026-03-30:1', to: 'easy', from_title: regenerated.title,
            distance_km: null, week_start: '2026-03-30', scheduled: null,
        })
    })

    it('never fails the week after an eased long run on the chain (R5)', () => {
        const long = row('2026-03-30:2')
        const shorter = Math.round(long.distance_km * 0.6 * 10 + 1) / 10
        const plan = planReviewOps(out(op({ op: 'ease_workout', workout_id: long.id, to: 'shorter', distance_km: shorter })), context())
        expect(plan.violations).toEqual([])
        expect(plan.regeneration).toBeNull()
        expect(plan.eases[0].row.distance_km).toBe(shorter)
        expect(validateReviewOps(out(op({ op: 'ease_workout', workout_id: long.id, to: 'shorter', distance_km: shorter })), context())).toEqual({ ok: true })
    })

    it('applies nothing when anything is invalid', () => {
        const plan = planReviewOps(out(op({ op: 'cutback_next_week' }), op({ op: 'adjust_fitness', vdot_delta: 3 })), context())
        expect(plan.applied).toEqual([])
        expect(validateReviewOps(out(op({ op: 'adjust_fitness', vdot_delta: 3 })), context())).toEqual({
            ok: false, violations: ['adjust_fitness: vdot_delta must be from -2 to 0.5, and not 0.'],
        })
    })
})
```

Some numbers here are worth tracing:
- The fixture's this week is 16 March and next week is 23 March. That week is position 3 of the
  first block, a cutback, so a cutback there is allowed and restarts nothing new.
- On 15 April the plan holds 20 April but not 27 April: `hold_weeks_max` 1. On 22 April nothing
  follows: 0.
- In the invariant test, dropping 9 March's slot 3 makes the generator's whole-plan check fail
  invariant 1, which must come back as a violation.

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/running/coach/ops.test.ts`
Expected: FAIL, because `./ops` does not exist.

- [ ] **Step 3: Implement `ops.ts`**

`src/utils/running/coach/ops.ts`:

```ts
import {
    EVIDENCE_FLAGS, EVIDENCE_RUNS, HOLD_WEEKS_MAX, MAX_REVIEW_OPERATIONS, MIN_SHORTEN_FRACTION, RAISE_GAP_DAYS, TAPER_WEEKS,
    UPCOMING_DAYS, VDOT_DELTA_MAX, VDOT_DELTA_MIN, VDOT_MAX, VDOT_MIN,
} from '@/utils/running/plan/constants'
import { generatePlan, PlanInvariantError, structureContext } from '@/utils/running/plan/generate'
import { checkPlanInvariants } from '@/utils/running/plan/invariants'
import { addDays, addWeeks, daysBetween, nextMonday, weekStartOf } from '@/utils/running/plan/season'
import type {
    EffectiveHr, Fitness, HoldAdjustment, Phase, PlanAdjustments, PlanWorkout, RunningPlanRow, RunningWorkoutRow, VolumeInputs, WorkoutDraft, WorkoutKind,
} from '@/utils/running/plan/types'
import { roundVdot } from '@/utils/running/plan/vdot'
import { treadmillCapKm } from '@/utils/running/plan/volume'
import { buildZones, type LastTimePaces } from '@/utils/running/plan/zones'
import type { ValidationResult } from '@/utils/planner/agent/types'
import { easeKm, easeProblem, easeWorkout } from './ease'
import { REVIEW_OPS, type ReviewOutput } from './ops-schema'
import { raceRowOf } from './reconcile'

/**
 * The review's operations (running plan spec §7.6, §7.7). Pure. planReviewOps
 * checks every operation against its limits and applies the set to an
 * in-memory copy of the plan, in §7.6's order:
 *   1. adjust_fitness;
 *   2. hold_progression or cutback_next_week, then one regeneration from next
 *      Monday, through the real generator;
 *   3. each ease, by id, onto the regenerated rows.
 * The invariants are then checked as R5 says. What it returns is exactly what
 * applyReviewOps writes (R15).
 */

export type ReviewContext = {
    today: string
    /** The plan as the reconcile left it. */
    plan: RunningPlanRow
    hr: EffectiveHr
    volume: VolumeInputs
    lastTime: LastTimePaces
    /** The plan's workouts, with this review's signal flags already in their `actual` (R10). */
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly { planned_date: string; running_workout_id: string }[]
}

export type ReviewLimits = {
    max_operations: number
    min_shorten_fraction: number
    vdot_delta_min: number
    vdot_delta_max: number
    raise_allowed: boolean
    cut_allowed: boolean
    hold_weeks_max: number
    cutback_allowed: boolean
    taper_weeks: number | null
}

/** An operation as applied, for running_reviews.applied and the review card (R22). */
export type AppliedOp =
    | { step: 'op'; op: 'ease_workout'; workout_id: string; to: 'easy' | 'shorter'; from_title: string; distance_km: number | null; week_start: string; scheduled: string | null }
    | { step: 'op'; op: 'hold_progression'; weeks: number; until_week: string }
    | { step: 'op'; op: 'cutback_next_week'; week: string }
    | { step: 'op'; op: 'adjust_fitness'; vdot_from: number; vdot_to: number }

export type OpsPlan = {
    violations: string[]
    fitness: Fitness | null
    adjustments: PlanAdjustments | null
    regeneration: { fromWeek: string; drafts: WorkoutDraft[] } | null
    eases: { id: string; row: WorkoutDraft }[]
    applied: AppliedOp[]
}

const QUALITY_KINDS: readonly WorkoutKind[] = ['tempo', 'intervals', 'race_pace']
const NO_FITNESS_CHANGE: readonly Phase[] = ['taper', 'recovery']
const NO_HOLD: readonly Phase[] = ['taper', 'recovery']
const CUTBACK_PHASES: readonly Phase[] = ['base', 'build', 'maintenance_distance', 'maintenance_pace']

/** The plan's own weeks: rows before its start are an earlier goal's history (Wave 2b B5). */
const own = (ctx: ReviewContext) => ctx.workouts.filter(w => w.week_start >= ctx.plan.start_week)
const phaseOf = (rows: readonly RunningWorkoutRow[], week: string): Phase | null => rows.find(w => w.week_start === week)?.phase ?? null
const round2 = (n: number) => Math.round(n * 100) / 100

/** §7.4's upcoming: every planned workout whose week overlaps today to today + 13. */
export function upcomingWorkouts(ctx: ReviewContext): RunningWorkoutRow[] {
    const last = addDays(ctx.today, UPCOMING_DAYS - 1)
    return ctx.workouts.filter(w => w.status === 'planned' && addDays(w.week_start, 6) >= ctx.today && w.week_start <= last)
}

/** The latest planned session's date for a workout, or null when the coach has not placed it. */
export function scheduledDate(ctx: ReviewContext, workoutId: string): string | null {
    return ctx.sessions.filter(s => s.running_workout_id === workoutId).map(s => s.planned_date).sort().at(-1) ?? null
}

/** R12: how many of the newest three completed quality runs carry `flag`. */
function evidence(workouts: readonly RunningWorkoutRow[], flag: string): number {
    return workouts
        .filter(w => w.status === 'completed' && QUALITY_KINDS.includes(w.kind))
        .sort((a, b) => (a.week_start === b.week_start ? b.slot - a.slot : a.week_start < b.week_start ? 1 : -1))
        .slice(0, EVIDENCE_RUNS)
        .filter(w => w.actual?.flags.includes(flag)).length
}

/** R13: how many weeks from next Monday a hold may cover. */
function holdWeeksMax(rows: readonly RunningWorkoutRow[], today: string): number {
    const thisWeek = weekStartOf(today)
    const phase = phaseOf(rows, thisWeek)
    const long = rows.some(w => w.week_start === thisWeek && w.slot === 2 && (w.kind === 'long' || w.kind === 'long_finish'))
    if (phase === null || NO_HOLD.includes(phase) || !long) return 0
    let weeks = 0
    for (let i = 0; i < HOLD_WEEKS_MAX; i++) {
        const next = phaseOf(rows, addWeeks(nextMonday(today), i))
        if (next === null || NO_HOLD.includes(next)) break
        weeks += 1
    }
    return weeks
}

/** What validation will accept (§7.4 limits), so the model knows before it answers. */
export function reviewLimits(ctx: ReviewContext): ReviewLimits {
    const rows = own(ctx)
    const phases = [phaseOf(rows, weekStartOf(ctx.today)), phaseOf(rows, nextMonday(ctx.today))]
    const taper = phases.some(p => p !== null && NO_FITNESS_CHANGE.includes(p))
    const { last_raise_on, last_reanchor_on } = ctx.plan.fitness
    const recent = [last_raise_on, last_reanchor_on].some(d => d !== null && d !== undefined && daysBetween(d, ctx.today) < RAISE_GAP_DAYS)
    const next = phases[1]
    return {
        max_operations: MAX_REVIEW_OPERATIONS,
        min_shorten_fraction: MIN_SHORTEN_FRACTION,
        vdot_delta_min: VDOT_DELTA_MIN,
        vdot_delta_max: VDOT_DELTA_MAX,
        raise_allowed: !taper && !recent && evidence(ctx.workouts, 'quality_strong') >= EVIDENCE_FLAGS,
        cut_allowed: !taper && evidence(ctx.workouts, 'quality_short') >= EVIDENCE_FLAGS,
        hold_weeks_max: holdWeeksMax(rows, ctx.today),
        cutback_allowed: next !== null && CUTBACK_PHASES.includes(next),
        taper_weeks: ctx.plan.kind === 'race' && ctx.plan.distance ? TAPER_WEEKS[ctx.plan.distance] : null,
    }
}

/** The plan's rows after a regeneration: planned rows from fromWeek on replaced by the drafts, keeping ids. */
function withDrafts(workouts: readonly RunningWorkoutRow[], drafts: readonly WorkoutDraft[], fromWeek: string): RunningWorkoutRow[] {
    const idOf = new Map(workouts.map(w => [`${w.week_start}:${w.slot}`, w.id]))
    const kept = workouts.filter(w => !(w.status === 'planned' && w.week_start >= fromWeek))
    const fresh = drafts.map(d => ({
        ...d, id: idOf.get(`${d.week_start}:${d.slot}`) ?? `new:${d.week_start}:${d.slot}`, user_id: '', plan_id: '',
        status: 'planned' as const, garmin_activity_id: null, actual: null, source: 'generator' as const,
    }))
    return [...kept, ...fresh]
}

export function planReviewOps(output: ReviewOutput, ctx: ReviewContext): OpsPlan {
    const violations: string[] = []
    const applied: AppliedOp[] = []
    const limits = reviewLimits(ctx)
    const ops = output.operations
    const next = nextMonday(ctx.today)

    if (ops.length > MAX_REVIEW_OPERATIONS) violations.push(`operations: at most ${MAX_REVIEW_OPERATIONS}, got ${ops.length}.`)
    for (const name of REVIEW_OPS) if (ops.filter(o => o.op === name).length > 1) violations.push(`operations: ${name} appears more than once.`)
    const adjust = ops.find(o => o.op === 'adjust_fitness')
    const hold = ops.find(o => o.op === 'hold_progression')
    const cutback = ops.find(o => o.op === 'cutback_next_week')
    if (hold && cutback) violations.push('operations: hold_progression and cutback_next_week cannot both apply; choose one.')

    let plan = ctx.plan
    let fitness: Fitness | null = null
    let adjustments: PlanAdjustments | null = null

    // 1. adjust_fitness (§7.6; R15: the anchor's source, date and confidence stay).
    if (adjust) {
        const delta = adjust.vdot_delta
        if (delta === null || !Number.isFinite(delta) || delta === 0 || delta < VDOT_DELTA_MIN || delta > VDOT_DELTA_MAX) {
            violations.push(`adjust_fitness: vdot_delta must be from ${VDOT_DELTA_MIN} to ${VDOT_DELTA_MAX}, and not 0.`)
        } else if (delta > 0 && !limits.raise_allowed) {
            violations.push('adjust_fitness: raising is not allowed now (limits.raise_allowed is false).')
        } else if (delta < 0 && !limits.cut_allowed) {
            violations.push('adjust_fitness: cutting is not allowed now (limits.cut_allowed is false).')
        } else {
            const vdot = Math.min(VDOT_MAX, Math.max(VDOT_MIN, roundVdot(plan.fitness.vdot + delta)))
            fitness = { ...plan.fitness, vdot, last_raise_on: delta > 0 ? ctx.today : plan.fitness.last_raise_on }
            applied.push({ step: 'op', op: 'adjust_fitness', vdot_from: plan.fitness.vdot, vdot_to: vdot })
            plan = { ...plan, fitness }
        }
    }

    // 2. hold_progression or cutback_next_week (R2, R13).
    if (hold) {
        const weeks = hold.weeks
        if (weeks === null || !Number.isInteger(weeks) || weeks < 1 || weeks > HOLD_WEEKS_MAX) {
            violations.push(`hold_progression: weeks must be 1 or ${HOLD_WEEKS_MAX}.`)
        } else if (weeks > limits.hold_weeks_max) {
            violations.push(`hold_progression: at most ${limits.hold_weeks_max} week(s) can be held now (limits.hold_weeks_max).`)
        } else {
            const thisWeek = own(ctx).filter(w => w.week_start === weekStartOf(ctx.today))
            const held: HoldAdjustment = {
                from_week: next,
                until_week: addWeeks(next, weeks - 1),
                km: round2(thisWeek.reduce((sum, w) => sum + w.distance_km, 0)),
                long_km: thisWeek.find(w => w.slot === 2)!.distance_km,
            }
            adjustments = { ...(plan.adjustments ?? {}), hold: held }
            applied.push({ step: 'op', op: 'hold_progression', weeks, until_week: held.until_week })
        }
    }
    if (cutback) {
        if (!limits.cutback_allowed) {
            violations.push('cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).')
        } else {
            adjustments = { ...(adjustments ?? plan.adjustments ?? {}), rhythm_from: next }
            applied.push({ step: 'op', op: 'cutback_next_week', week: next })
        }
    }
    if (adjustments) plan = { ...plan, adjustments }

    // One regeneration from next Monday; the generator checks the whole plan and a violation is the operations' (R5).
    let rows: RunningWorkoutRow[] = [...ctx.workouts]
    let regeneration: OpsPlan['regeneration'] = null
    if (fitness || adjustments) {
        const fromWeek = next < plan.start_week ? plan.start_week : next
        try {
            const { drafts } = generatePlan({ plan, hr: ctx.hr, fromWeek, volume: ctx.volume, existing: ctx.workouts as PlanWorkout[], lastTime: ctx.lastTime })
            regeneration = { fromWeek, drafts }
            rows = withDrafts(ctx.workouts, drafts, fromWeek)
        } catch (err) {
            if (!(err instanceof PlanInvariantError)) throw err
            violations.push(...err.violations.map(v => `the operations break invariant ${v}`))
        }
    }

    // 3. Each ease, by id, onto the regenerated rows, at the paces after any adjust_fitness.
    const upcoming = new Set(upcomingWorkouts(ctx).map(w => w.id))
    const byId = new Map(rows.map(r => [r.id, r]))
    const eases: OpsPlan['eases'] = []
    for (const ease of ops.filter(o => o.op === 'ease_workout')) {
        const id = ease.workout_id
        const target = id ? byId.get(id) : undefined
        if (!id || !upcoming.has(id) || !target || target.status !== 'planned') {
            violations.push(`ease_workout: workout_id must be the id of a planned run in upcoming; got ${id ?? 'null'}.`)
            continue
        }
        if (ease.to === null) {
            violations.push('ease_workout: to must be "easy" or "shorter".')
            continue
        }
        const request = { to: ease.to, distance_km: ease.distance_km }
        const problem = easeProblem(target, request)
        if (problem) {
            violations.push(`ease_workout ${id}: ${problem}.`)
            continue
        }
        eases.push({ id, row: easeWorkout(target, request, structureContext(plan, ctx.hr, ctx.lastTime, target.environment)) })
        applied.push({
            step: 'op', op: 'ease_workout', workout_id: id, to: ease.to, from_title: target.title,
            distance_km: ease.to === 'shorter' ? easeKm(ease.distance_km!) : null, week_start: target.week_start, scheduled: scheduledDate(ctx, id),
        })
    }

    // R5: the eased plan, chain off. Invariant 4's "unchanged" only when nothing regenerated.
    if (violations.length === 0) {
        const eased = new Map(eases.map(e => [e.id, e.row]))
        const final: PlanWorkout[] = rows.map(r => (eased.has(r.id) ? { ...r, ...eased.get(r.id)! } : r))
        const lastWeek = final.map(r => r.week_start).sort().at(-1) ?? next
        violations.push(...checkPlanInvariants(final, {
            plan: { kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week, rhythm_from: plan.adjustments?.rhythm_from ?? null },
            fromWeek: addWeeks(lastWeek, 1),
            volume: ctx.volume,
            treadmillCapKm: treadmillCapKm(buildZones(plan.fitness.vdot, ctx.hr, ctx.lastTime).paces),
            previous: ctx.workouts as PlanWorkout[],
            previousRace: regeneration ? null : (raceRowOf(ctx.workouts, plan) ?? null),
        }).map(v => `the operations break invariant ${v}`))
    }

    const valid = violations.length === 0
    return {
        violations,
        fitness: valid ? fitness : null,
        adjustments: valid ? adjustments : null,
        regeneration: valid ? regeneration : null,
        eases: valid ? eases : [],
        applied: valid ? applied : [],
    }
}

/** The call's validator (§7.7): the same check, as the retry loop reads it. */
export function validateReviewOps(output: ReviewOutput, ctx: ReviewContext): ValidationResult {
    const { violations } = planReviewOps(output, ctx)
    return violations.length === 0 ? { ok: true } : { ok: false, violations }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/ops.test.ts`
Expected: PASS. If a fixture assumption fails (for example a week's phase), print `ROWS`' weeks and
phases and fix the test's dates, not the code. The tests' comments state each assumption.

- [ ] **Step 5: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/ops.ts src/utils/running/coach/ops.test.ts src/utils/running/coach/__fixtures__/review-context.ts
git commit -m "feat(running): check the review's operations and apply them in memory"
```

---

## Task 11: The brief and the prompt

**Files:**
- Create: `src/utils/running/coach/brief.ts`, `src/utils/running/coach/brief.test.ts`
- Create: `src/utils/running/coach/__fixtures__/review-brief.golden.json` (written by the test's first run)
- Create: `src/utils/running/coach/prompt.ts`, `src/utils/running/coach/prompt.test.ts`

**Interfaces:**
- Consumes:
  - `ReviewContext`, `reviewLimits`, `upcomingWorkouts`, `scheduledDate`, `ReviewLimits` (Task 10);
  - `RunSignals` (Task 7); `SignalLap`, `byLapIndex` (Task 6);
  - `MetricsInput` (planner types); `goalCheck`, `raceWeeks`, `buildZones`, `goalPaceOf`.
- Produces:
  - `type BriefLap = { i: number; km: number; sec: number; pace: number | null; hr: number | null; max_hr: number | null; cad: number | null; gain: number | null; type: string | null; step: number | null }`;
  - `type ReviewedRun = { garmin_activity_id: number; date: string; sport: string | null; workout: RunningWorkoutRow | null; softened: boolean; laps: readonly SignalLap[]; signals: RunSignals }`;
  - `type ReviewBrief`;
  - `fitLaps(laps: readonly BriefLap[], max?: number): BriefLap[]`;
  - `buildReviewBrief(input: { ctx: ReviewContext; timezone: string; runs: readonly ReviewedRun[]; missed: readonly RunningWorkoutRow[]; readiness: readonly MetricsInput[] }): ReviewBrief`;
  - `REVIEW_SYSTEM_PROMPT: string`;
  - `reviewRetryMessage(rejected: ReviewOutput | null, violations: string[]): string`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/brief.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import type { MetricsInput } from '@/utils/planner/agent/types'
import { paceZones } from '@/utils/running/plan/vdot'
import { hrZones } from '@/utils/running/plan/zones'
import { buildReviewBrief, fitLaps, type BriefLap } from './brief'
import { reviewLimits } from './ops'
import { runSignals } from './signals'
import { HR, context } from './__fixtures__/review-context'

const READINESS: MetricsInput = {
    date: '2026-03-18', resting_hr: 48, hrv_last_night: 62, hrv_weekly_avg: 60, hrv_status: 'BALANCED', sleep_score: 81,
    sleep_minutes: 455, body_battery_wake: 78, stress_avg: 24, training_readiness: 70, training_status: 'PRODUCTIVE',
    acute_load: 410, load_ratio: 1.05, vo2max: 51, steps: 9000,
}
const ctx = { ...context(), sessions: [{ planned_date: '2026-03-19', running_workout_id: '2026-03-16:2' }] }
const tempo = ctx.workouts.find(w => w.id === '2026-03-16:1')!
const laps = mapLaps('u', 1, splits3x10, '2026-03-16T08:00:00Z')
const signals = runSignals({ laps, sport: 'running', distance_km: 9.5, workout: tempo, softened: null, hr: hrZones(HR), paces: paceZones(45), reference: null })
const brief = buildReviewBrief({
    ctx, timezone: 'Europe/Helsinki', readiness: [READINESS], missed: [],
    runs: [{ garmin_activity_id: 1, date: '2026-03-16', sport: 'running', workout: tempo, softened: false, laps, signals }],
})

describe('buildReviewBrief (§7.4)', () => {
    it('matches the golden file (a changed brief shape is a visible diff in review)', async () => {
        await expect(JSON.stringify(brief, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/review-brief.golden.json')
    })

    it('describes the plan, the run with its workout and laps, the upcoming runs with their day, and the limits', () => {
        expect(brief.today).toEqual({ date: '2026-03-18', weekday: 'Wednesday', timezone: 'Europe/Helsinki' })
        expect(brief.plan).toMatchObject({ kind: 'maintenance', phase: 'maintenance_distance', weeks_to_race: null, goal_status: null, paces: { goal: null } })
        expect(brief.reviewed[0]).toMatchObject({ date: '2026-03-16', environment: 'outdoor', softened: false, workout: { id: '2026-03-16:1', kind: 'tempo' } })
        expect(brief.reviewed[0].laps).toHaveLength(14)
        expect(brief.reviewed[0].laps[2]).toEqual({ i: 3, km: 1, sec: 319, pace: 319, hr: 160, max_hr: 165, cad: brief.reviewed[0].laps[2].cad, gain: brief.reviewed[0].laps[2].gain, type: 'ACTIVE', step: 1 })
        expect(brief.upcoming.find(u => u.id === '2026-03-16:2')).toMatchObject({ scheduled: '2026-03-19', eased: false })
        expect(brief.upcoming.some(u => u.id === '2026-03-16:1')).toBe(false)
        expect(brief.limits).toEqual(reviewLimits(ctx))
    })

    it('lists the last six weeks before this one, and this week\'s completed and missed runs, as history', () => {
        expect(brief.history.map(h => h.week_start).every(w => w >= '2026-02-02' && w <= '2026-03-16')).toBe(true)
        expect(brief.history.filter(h => h.week_start === '2026-03-16')).toEqual([
            { week_start: '2026-03-16', slot: 1, kind: 'tempo', title: tempo.title, status: 'completed', flags: [] },
        ])
    })
})

describe('fitLaps (§7.4)', () => {
    const lap = (n: number): BriefLap => ({ i: n, km: 1, sec: 300, pace: 300, hr: 150 + (n % 2) * 10, max_hr: 160, cad: 170, gain: 2, type: null, step: null })

    it('merges adjacent laps in pairs until at most 40 remain', () => {
        const fit = fitLaps(Array.from({ length: 85 }, (_, n) => lap(n + 1)))
        expect(fit).toHaveLength(22)
        expect(fit[0]).toEqual({ i: 1, km: 4, sec: 1200, pace: 300, hr: 155, max_hr: 160, cad: 170, gain: 8, type: null, step: null })
        expect(fitLaps(Array.from({ length: 41 }, (_, n) => lap(n + 1)))).toHaveLength(21)
        expect(fitLaps(Array.from({ length: 40 }, (_, n) => lap(n + 1)))).toHaveLength(40)
    })
})
```

`src/utils/running/coach/prompt.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { REVIEW_SYSTEM_PROMPT, reviewRetryMessage } from './prompt'

describe('REVIEW_SYSTEM_PROMPT (§7.8)', () => {
    it('quotes the limits code enforces, so the model never spends its retry on a known rule', () => {
        for (const rule of ['at most 3', 'from -2 to +0.5 VDOT', 'at least 0.6 of it', 'more than 20% of moving time', 'above 5%', 'within 21 days']) {
            expect(REVIEW_SYSTEM_PROMPT).toContain(rule)
        }
    })

    it('teaches the principles of §7.8', () => {
        for (const principle of ['Never make one up', 'Protect the long run', 'Heat, hills', 'pace is unreliable', 'Prefer easing a run to cutting fitness', 'Raise fitness only on evidence', 'staying under the HR ceiling matters more than the pace']) {
            expect(REVIEW_SYSTEM_PROMPT).toContain(principle)
        }
    })
})

describe('reviewRetryMessage (§7.7)', () => {
    it('sends the violations back, with the rejected reply when there was one', () => {
        expect(reviewRetryMessage(null, ['The response was declined.'])).toBe(
            'Your previous response for this brief could not be used:\n- The response was declined.\n\nReturn the review for this brief.',
        )
        const rejected = { assessment: 'a', operations: [], rationale: 'r' }
        const message = reviewRetryMessage(rejected, ['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'])
        expect(message).toContain('- cutback_next_week: next week cannot be a cutback')
        expect(message).toContain(JSON.stringify(rejected))
        expect(message).toContain('Return a corrected review. Change only what the rules require.')
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/brief.test.ts src/utils/running/coach/prompt.test.ts`
Expected: FAIL, because neither module exists.

- [ ] **Step 3: Implement `brief.ts`**

`src/utils/running/coach/brief.ts`:

```ts
import { format, parseISO } from 'date-fns'
import { isTreadmillSport } from '@/utils/garmin/sports'
import type { MetricsInput } from '@/utils/planner/agent/types'
import { BRIEF_HISTORY_WEEKS, BRIEF_MAX_LAPS } from '@/utils/running/plan/constants'
import { goalCheck, type GoalStatus } from '@/utils/running/plan/goal-check'
import { raceWeeks } from '@/utils/running/plan/phases'
import { addWeeks, weekStartOf, weeksBetween } from '@/utils/running/plan/season'
import { goalPaceOf } from '@/utils/running/plan/structure'
import type { Environment, FitnessSource, Confidence, Phase, PlanKind, RaceDistance, RunningWorkoutRow, Slot, Structure, WorkoutKind, WorkoutStatus, Intensity } from '@/utils/running/plan/types'
import type { PaceRange } from '@/utils/running/plan/vdot'
import { buildZones, type HrBand, type HrSourceUsed } from '@/utils/running/plan/zones'
import { reviewLimits, scheduledDate, upcomingWorkouts, type ReviewContext, type ReviewLimits } from './ops'
import { byLapIndex, type SignalLap } from './shape'
import type { RunSignals } from './signals'

/**
 * The review's brief (running plan spec §7.4; Wave 3 R28). Pure. Compact
 * JSON that the model reads. It holds the plan with its zones and paces; the
 * runs under review, with their laps (at most 40 each) and signals; the
 * workouts newly missed; the last six weeks; seven days of readiness; the
 * next fourteen days; and the limits validation will hold the operations to.
 */

export type BriefLap = { i: number; km: number; sec: number; pace: number | null; hr: number | null; max_hr: number | null; cad: number | null; gain: number | null; type: string | null; step: number | null }

/** A run under review, with its signals (Task 7) and its workout when it matched one. */
export type ReviewedRun = {
    garmin_activity_id: number
    date: string
    sport: string | null
    workout: RunningWorkoutRow | null
    softened: boolean
    laps: readonly SignalLap[]
    signals: RunSignals
}

export type ReviewBrief = {
    today: { date: string; weekday: string; timezone: string }
    plan: {
        kind: PlanKind
        distance: RaceDistance | null
        goal_seconds: number | null
        race_date: string | null
        weeks_to_race: number | null
        phase: Phase | null
        fitness: { vdot: number; source: FitnessSource; confidence: Confidence; date: string }
        goal_status: GoalStatus | null
        zones: { easy_cap: number | null; tempo: HrBand | null; intervals: HrBand | null; source: HrSourceUsed }
        paces: { E: PaceRange; T: PaceRange; I: PaceRange; goal: number | null }
    }
    reviewed: {
        date: string
        environment: Environment
        sport: string | null
        softened: boolean
        workout: { id: string; kind: WorkoutKind; title: string; structure: Structure } | null
        laps: BriefLap[]
        signals: RunSignals
    }[]
    missed: { id: string; week_start: string; slot: Slot; kind: WorkoutKind; title: string }[]
    history: { week_start: string; slot: Slot; kind: WorkoutKind; title: string; status: WorkoutStatus; flags: string[] }[]
    readiness: MetricsInput[]
    upcoming: {
        id: string; week_start: string; slot: Slot; kind: WorkoutKind; title: string; distance_km: number; est_minutes: number
        intensity: Intensity; phase: Phase; scheduled: string | null; eased: boolean
    }[]
    limits: ReviewLimits
}

const round = (n: number, digits: number) => Math.round(n * 10 ** digits) / 10 ** digits
const environmentOf = (sport: string | null): Environment => (isTreadmillSport(sport) ? 'treadmill' : 'outdoor')
const byWeekSlot = (a: RunningWorkoutRow, b: RunningWorkoutRow) => (a.week_start === b.week_start ? a.slot - b.slot : a.week_start < b.week_start ? -1 : 1)

function briefLap(l: SignalLap): BriefLap {
    const km = (l.distance_m ?? 0) / 1000
    const sec = Math.round(l.duration_seconds ?? 0)
    return {
        i: l.lap_index, km: round(km, 2), sec, pace: km > 0 ? Math.round(sec / km) : null,
        hr: l.avg_hr, max_hr: l.max_hr, cad: l.avg_cadence === null ? null : Math.round(l.avg_cadence),
        gain: l.elevation_gain_m, type: l.intensity_type, step: l.wkt_step_index,
    }
}

function mergePair(a: BriefLap, b: BriefLap): BriefLap {
    const sec = a.sec + b.sec
    const km = round(a.km + b.km, 2)
    const weighted = (x: number | null, y: number | null) =>
        x === null || y === null ? (x ?? y) : sec > 0 ? Math.round((x * a.sec + y * b.sec) / sec) : x
    return {
        i: a.i, km, sec, pace: km > 0 ? Math.round(sec / km) : null,
        hr: weighted(a.hr, b.hr),
        max_hr: a.max_hr === null || b.max_hr === null ? (a.max_hr ?? b.max_hr) : Math.max(a.max_hr, b.max_hr),
        cad: weighted(a.cad, b.cad),
        gain: a.gain === null && b.gain === null ? null : round((a.gain ?? 0) + (b.gain ?? 0), 1),
        type: a.type === b.type ? a.type : null,
        step: a.step === b.step ? a.step : null,
    }
}

/** §7.4: a run with more than 40 laps has adjacent laps merged in pairs until it fits. */
export function fitLaps(laps: readonly BriefLap[], max = BRIEF_MAX_LAPS): BriefLap[] {
    let out = [...laps]
    while (out.length > max) {
        const merged: BriefLap[] = []
        for (let i = 0; i < out.length; i += 2) merged.push(i + 1 < out.length ? mergePair(out[i], out[i + 1]) : out[i])
        out = merged
    }
    return out
}

export function buildReviewBrief(input: {
    ctx: ReviewContext
    timezone: string
    runs: readonly ReviewedRun[]
    missed: readonly RunningWorkoutRow[]
    readiness: readonly MetricsInput[]
}): ReviewBrief {
    const { ctx } = input
    const { plan } = ctx
    const zones = buildZones(plan.fitness.vdot, ctx.hr, ctx.lastTime)
    const thisWeek = weekStartOf(ctx.today)
    const own = ctx.workouts.filter(w => w.week_start >= plan.start_week)
    const race = plan.kind === 'race' && plan.distance && plan.race_date && plan.goal_seconds
        ? { distance: plan.distance, race_date: plan.race_date, goal_seconds: plan.goal_seconds }
        : null
    const goal = race
        ? goalCheck({
            vdot: plan.fitness.vdot, distance: race.distance, goal_seconds: race.goal_seconds,
            weeks: raceWeeks(race.distance, plan.start_week, race.race_date, plan.adjustments?.rhythm_from ?? null),
            fromWeek: thisWeek > plan.start_week ? thisWeek : plan.start_week,
        })
        : null
    const historyFrom = addWeeks(thisWeek, -BRIEF_HISTORY_WEEKS)

    return {
        today: { date: ctx.today, weekday: format(parseISO(ctx.today), 'EEEE'), timezone: input.timezone },
        plan: {
            kind: plan.kind,
            distance: plan.distance,
            goal_seconds: plan.goal_seconds,
            race_date: plan.race_date,
            weeks_to_race: race ? weeksBetween(thisWeek, weekStartOf(race.race_date)) : null,
            phase: own.find(w => w.week_start === thisWeek)?.phase ?? null,
            fitness: { vdot: plan.fitness.vdot, source: plan.fitness.source, confidence: plan.fitness.confidence, date: plan.fitness.date },
            goal_status: goal?.status ?? null,
            zones: { easy_cap: zones.hr.easy_cap, tempo: zones.hr.tempo, intervals: zones.hr.intervals, source: zones.hr.source },
            paces: { E: zones.paces.E, T: zones.paces.T, I: zones.paces.I, goal: race ? goalPaceOf(race.distance, race.goal_seconds) : null },
        },
        reviewed: [...input.runs]
            .sort((a, b) => (a.date === b.date ? a.garmin_activity_id - b.garmin_activity_id : a.date < b.date ? -1 : 1))
            .map(r => ({
                date: r.date,
                environment: environmentOf(r.sport),
                sport: r.sport,
                softened: r.softened,
                workout: r.workout ? { id: r.workout.id, kind: r.workout.kind, title: r.workout.title, structure: r.workout.structure } : null,
                laps: fitLaps(byLapIndex(r.laps).map(briefLap)),
                signals: r.signals,
            })),
        missed: input.missed.map(w => ({ id: w.id, week_start: w.week_start, slot: w.slot, kind: w.kind, title: w.title })),
        history: ctx.workouts
            .filter(w => w.week_start >= historyFrom && (w.week_start < thisWeek || (w.week_start === thisWeek && w.status !== 'planned')))
            .sort(byWeekSlot)
            .map(w => ({ week_start: w.week_start, slot: w.slot, kind: w.kind, title: w.title, status: w.status, flags: w.actual?.flags ?? [] })),
        readiness: [...input.readiness].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0)),
        upcoming: upcomingWorkouts(ctx).sort(byWeekSlot).map(w => ({
            id: w.id, week_start: w.week_start, slot: w.slot, kind: w.kind, title: w.title, distance_km: w.distance_km,
            est_minutes: w.est_minutes, intensity: w.intensity, phase: w.phase, scheduled: scheduledDate(ctx, w.id), eased: w.source === 'review',
        })),
        limits: reviewLimits(ctx),
    }
}
```

If `PaceRange` is not exported from `plan/vdot.ts` under that name, use the name it exports for
`PaceZones['E']`. `vdot.ts` exports `PaceRange` today.

- [ ] **Step 4: Implement `prompt.ts`**

`src/utils/running/coach/prompt.ts`:

```ts
import {
    BRIEF_HISTORY_WEEKS, CUT_SHORT_RATIO, DECOUPLING_HIGH, DECOUPLING_MIN_S, EVIDENCE_FLAGS, EVIDENCE_RUNS, HOLD_WEEKS_MAX,
    HR_ABOVE_CAP_SHARE, MAX_REVIEW_OPERATIONS, MIN_SHORTEN_FRACTION, RAISE_GAP_DAYS, REVIEW_TEXT_LIMITS, UPCOMING_DAYS,
    VDOT_DELTA_MAX, VDOT_DELTA_MIN,
} from '@/utils/running/plan/constants'
import type { ReviewOutput } from './ops-schema'

/**
 * The review's standing instructions (running plan spec §7.8). A constant: it
 * is the cacheable prefix of every call. It quotes the constants validation
 * enforces (ops.ts), so the model never spends its one retry on a known rule.
 */

const pct = (fraction: number) => `${Math.round(fraction * 100)}%`

export const REVIEW_SYSTEM_PROMPT = `You are the running coach for one athlete whose running plan is generated by code. Each morning after their runs sync you receive a JSON brief:
- today's date;
- the plan: goal, phase, fitness as VDOT, HR zones and paces;
- the runs to review, with their laps and the signals code computed;
- the workouts newly missed;
- the last ${BRIEF_HISTORY_WEEKS} weeks of workouts and their flags;
- seven days of Garmin readiness;
- the planned workouts of the next ${UPCOMING_DAYS} days (upcoming);
- the limits your operations must respect.
You judge how the runs went and may adjust the plan through a few bounded operations. Code applies them; you never write the plan.

How to judge
- Read the signals first; the laps explain them. A completion_ratio below ${CUT_SHORT_RATIO} is cut_short.
- Easy, long and recovery runs: HR above the easy cap for more than ${pct(HR_ABOVE_CAP_SHARE)} of moving time is hr_above_cap. Pace:HR decoupling above ${pct(DECOUPLING_HIGH)} on a run of ${DECOUPLING_MIN_S / 60} minutes or more is decoupling_high. Heat, hills and poor sleep raise HR: weigh them before blaming fitness.
- The 3×10 and the 4×4 are steered by HR. pace_at_hr is the pace held over the second half of each rep; reference is the athlete's own recent median.
  - In a 3×10, staying under the HR ceiling matters more than the pace. over_ceiling means it was run too hard: coach it, never reward it.
  - under_band in a 4×4 means the reps were too easy.
- Race pace and the long finish are steered by pace. pace_delta_pct is against the target; positive is slower.
- On the treadmill pace is unreliable (pace_reliable false): judge by HR.
- A softened run (softened true) was eased by the morning coach for readiness. It is an easy run, not a failed session.
- A missed workout stays missed. Never make one up, move it, or add it back.

Operations (at most ${MAX_REVIEW_OPERATIONS}, each at most once; often none is right)
- ease_workout {workout_id, to, distance_km}: one run from upcoming, never the race.
  - to "easy" turns a 3×10, 4×4, race-pace session, time trial or long finish into an easy run that lasts no longer.
  - to "shorter" cuts an easy, long or recovery run to distance_km, at least ${MIN_SHORTEN_FRACTION} of it and below it. A long finish shortened loses its goal-pace finish.
  - Prefer easing a run to cutting fitness.
- hold_progression {weeks}: from next Monday, volume and the long run stay at this week's level for 1–${HOLD_WEEKS_MAX} weeks, then progression resumes. At most limits.hold_weeks_max weeks.
- cutback_next_week: next week becomes a lighter week, and the four-week rhythm restarts from it. Only when limits.cutback_allowed, and never together with hold_progression.
- adjust_fitness {vdot_delta}: from ${VDOT_DELTA_MIN} to +${VDOT_DELTA_MAX} VDOT; paces change from next Monday. Raise fitness only on evidence.
  - Raise only when limits.raise_allowed: quality_strong on ${EVIDENCE_FLAGS} of the last ${EVIDENCE_RUNS} quality runs, and no raise or new result within ${RAISE_GAP_DAYS} days.
  - Cut only when limits.cut_allowed: quality_short on ${EVIDENCE_FLAGS} of the last ${EVIDENCE_RUNS}.
- hold_progression, cutback_next_week and adjust_fitness rebuild every week from next Monday. That replaces any eased run there (upcoming[].eased true). Ease it again in the same reply if it should stay eased.
- Protect the long run: ease or shorten it only when the signals say it would do harm.
- Give every field of an operation, with null for the fields it does not take.

Output
- assessment (at most ${REVIEW_TEXT_LIMITS.assessment} characters): how the runs went and what changes, addressed to the athlete as "you". The morning coach and the athlete both read it.
- operations: the operations, or an empty list when the plan should stand.
- rationale (at most ${REVIEW_TEXT_LIMITS.rationale} characters): why these operations, or why none.
Write in plain English.`

/** The follow-up block of the retry turn (§7.7), in the shape of the Morning Coach's retryMessage. */
export function reviewRetryMessage(rejected: ReviewOutput | null, violations: string[]): string {
    const listed = violations.map(v => `- ${v}`).join('\n')
    if (rejected === null) {
        return `Your previous response for this brief could not be used:\n${listed}\n\nReturn the review for this brief.`
    }
    return `Your previous review for this brief broke the app's rules:\n${listed}\n\nThe rejected review:\n${JSON.stringify(rejected)}\n\nReturn a corrected review. Change only what the rules require.`
}
```

- [ ] **Step 5: Run the tests, then read the golden file**

Run: `npx vitest run src/utils/running/coach/brief.test.ts src/utils/running/coach/prompt.test.ts`
Expected: PASS. The first run writes `__fixtures__/review-brief.golden.json`. Read it before
committing. Check four things:
- the reviewed run has 14 laps;
- the upcoming list starts in the week of 16 March;
- no field holds `undefined`;
- the file holds no id other than the fixture's `yyyy-MM-dd:slot` ones.

- [ ] **Step 6: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/brief.ts src/utils/running/coach/brief.test.ts src/utils/running/coach/prompt.ts src/utils/running/coach/prompt.test.ts src/utils/running/coach/__fixtures__/review-brief.golden.json
git commit -m "feat(running): the review's brief and prompt"
```

---

## Task 12: One transport for both coaches, and the review's call

**Files:**
- Modify: `src/utils/planner/agent/call.ts`
- Create: `src/utils/running/coach/call.ts`, `src/utils/running/coach/call.test.ts`
- Test: `src/utils/planner/agent/call.test.ts`, `src/utils/planner/agent/transport.test.ts` (unchanged tests must stay green; one test added)

**Interfaces:**
- Consumes: `REVIEW_SYSTEM_PROMPT`, `reviewRetryMessage` (Task 11); `REVIEW_JSON_SCHEMA`,
  `reviewOutputSchema`, `clampReviewOutput`, `ReviewOutput` (Task 9); `ReviewBrief` (Task 11).
- Produces:
  - in `planner/agent/call.ts`:
    - `type StructuredSpec<T> = { system: string; schema: Record<string, unknown>; parse: (json: unknown) => T | null; effort: 'low' | 'medium' | 'high' }`;
    - `type StructuredReply<T>`, `type StructuredTransport<T>`;
    - `structuredTransport<T>(spec, client?)`;
    - `type CallResult<T>`;
    - `callWithRetry<T>(args): Promise<CallResult<T>>`.

    `CoachReply`, `CoachTransport`, `anthropicTransport` and `planWithCoach` keep their exact
    signatures.
  - in `running/coach/call.ts`: `REVIEW_ATTEMPT_MS = 45_000`, `REVIEW_SPEC`, `reviewTransport(client?)`,
    `reviewWithCoach(args): Promise<CallResult<ReviewOutput>>`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/call.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { PLANNER_MODEL, type StructuredReply, type StructuredTransport } from '@/utils/planner/agent/call'
import type { ValidationResult } from '@/utils/planner/agent/types'
import { REVIEW_ATTEMPT_MS, reviewWithCoach } from './call'
import type { ReviewBrief } from './brief'
import type { ReviewOutput } from './ops-schema'

const NOW = 1_000_000
const BRIEF = { today: { date: '2026-03-18' } } as unknown as ReviewBrief
const OUTPUT: ReviewOutput = { assessment: 'A good week.', operations: [], rationale: 'Nothing to change.' }
const reply = (parsed: ReviewOutput | null, over: Partial<StructuredReply<ReviewOutput>> = {}): StructuredReply<ReviewOutput> =>
    ({ parsed, stopReason: 'end_turn', model: PLANNER_MODEL, inputTokens: 800, outputTokens: 300, ...over })
const ok = (): ValidationResult => ({ ok: true })

describe('reviewWithCoach (§3.2, §7.7, §7.8; R17)', () => {
    it('makes one attempt of at most 45 s, inside the review slice', async () => {
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(OUTPUT))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: ok, deadline: NOW + 60_000, now: () => NOW })
        expect(result).toMatchObject({ kind: 'ok', value: OUTPUT, firstViolations: [], inputTokens: 800, outputTokens: 300 })
        expect(transport.mock.calls[0]).toEqual([{ brief: JSON.stringify(BRIEF), followUp: null }, { timeoutMs: REVIEW_ATTEMPT_MS }])
    })

    it('retries once, in what is left of the slice, when 30 s or more remain', async () => {
        let clock = NOW
        const transport = vi.fn<StructuredTransport<ReviewOutput>>()
            .mockImplementationOnce(async () => { clock += 20_000; return reply(OUTPUT) })
            .mockResolvedValueOnce(reply(OUTPUT))
        const validate = vi.fn<(o: ReviewOutput) => ValidationResult>()
            .mockReturnValueOnce({ ok: false, violations: ['hold_progression: weeks must be 1 or 2.'] })
            .mockReturnValueOnce({ ok: true })
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate, deadline: NOW + 60_000, now: () => clock })
        expect(result).toMatchObject({ kind: 'ok', firstViolations: ['hold_progression: weeks must be 1 or 2.'] })
        expect(transport.mock.calls[1][1]).toEqual({ timeoutMs: 40_000 })
        expect(transport.mock.calls[1][0].followUp).toContain('- hold_progression: weeks must be 1 or 2.')
    })

    it('ends transient, not invalid, when the retry no longer fits (R17)', async () => {
        let clock = NOW
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockImplementation(async () => { clock += 35_000; return reply(OUTPUT) })
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: () => ({ ok: false, violations: ['x'] }), deadline: NOW + 60_000, now: () => clock })
        expect(result).toMatchObject({ kind: 'transient' })
        expect(transport).toHaveBeenCalledTimes(1)
    })

    it('fails final after two invalid attempts', async () => {
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(OUTPUT))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: () => ({ ok: false, violations: ['x'] }), deadline: NOW + 200_000, now: () => NOW })
        expect(result).toMatchObject({ kind: 'invalid', violations: ['x'] })
    })

    it('clamps the text before validating it (R29)', async () => {
        const long = { ...OUTPUT, assessment: 'x'.repeat(500) }
        const transport = vi.fn<StructuredTransport<ReviewOutput>>().mockResolvedValue(reply(long))
        const result = await reviewWithCoach({ transport, brief: BRIEF, validate: ok, deadline: NOW + 60_000, now: () => NOW })
        expect(result.kind === 'ok' && result.value.assessment.length).toBe(400)
    })
})
```

Append to `src/utils/planner/agent/transport.test.ts`, adding the imports
`import { REVIEW_SPEC, reviewTransport } from '@/utils/running/coach/call'` and
`import { REVIEW_JSON_SCHEMA } from '@/utils/running/coach/ops-schema'`:

```ts
describe('structuredTransport with the review spec (running plan spec §7.8, R30)', () => {
    it('sends the review prompt and schema at effort medium, on the same model, betas and fallback', async () => {
        const output = { assessment: 'Fine.', operations: [], rationale: 'None needed.' }
        const { client, calls } = fakeClient(200, message(JSON.stringify(output), 'end_turn'))
        const reply = await reviewTransport(client)({ brief: 'BRIEF', followUp: null }, { timeoutMs: 45_000 })

        expect(reply).toMatchObject({ parsed: output, stopReason: 'end_turn', model: PLANNER_MODEL })
        const { headers, body } = calls[0]
        expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')
        expect(headers.get('anthropic-beta')).toContain('structured-outputs-2025-12-15')
        expect(body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', max_tokens: 16000, system: REVIEW_SPEC.system })
        const outputConfig = body.output_config as { effort: string; format: Record<string, unknown> }
        expect(outputConfig.effort).toBe('medium')
        expect(outputConfig.format.schema).toEqual(JSON.parse(JSON.stringify(REVIEW_JSON_SCHEMA)))
    })

    it('returns parsed null for a reply that is not a review', async () => {
        const { client } = fakeClient(200, message(JSON.stringify({ plan: [] }), 'end_turn'))
        expect(await reviewTransport(client)({ brief: 'BRIEF', followUp: null }, { timeoutMs: 45_000 })).toMatchObject({ parsed: null })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/call.test.ts src/utils/planner/agent/transport.test.ts`
Expected: FAIL. `./call` does not exist in coach, and `structuredTransport` is not exported.

- [ ] **Step 3: Generalise `planner/agent/call.ts`**

Replace everything from `export type CoachRequest` to the end of the file with the code below. That
range includes `PLAN_FORMAT`, `readPlan`, `anthropicTransport`, `classify`, `describe` and
`planWithCoach`; the code below carries `classify` and `describe` over unchanged. `PLANNER_MODEL`,
`PLANNER_MAX_TOKENS`, `ATTEMPT_TIMEOUT_MS` and `MIN_ATTEMPT_MS` stay above it. Keep the file's
opening comment, and add one sentence to it: "The review (running plan spec §7.8) uses the same
transport through `structuredTransport`, with its own prompt, schema and effort (Wave 3 R30)."

```ts
export type CoachRequest = { brief: string; followUp: string | null }

/** What one structured call sends besides the brief: Wave 3 R30's spec. */
export type StructuredSpec<T> = {
    system: string
    schema: Record<string, unknown>
    /** The reply's JSON as a T, or null when it is not one. */
    parse: (json: unknown) => T | null
    effort: 'low' | 'medium' | 'high'
}
export type StructuredReply<T> = {
    parsed: T | null
    stopReason: string | null
    model: string
    inputTokens: number
    outputTokens: number
}
export type StructuredTransport<T> = (request: CoachRequest, options: { timeoutMs: number }) => Promise<StructuredReply<T>>

export type CoachReply = StructuredReply<AgentPlan>
export type CoachTransport = StructuredTransport<AgentPlan>

/** The reply's last text block, parsed; null for a refusal or anything unreadable. */
function readReply<T>(response: Anthropic.Beta.BetaMessage, parse: (json: unknown) => T | null): T | null {
    if (response.stop_reason === 'refusal') return null
    const text = response.content.findLast(block => block.type === 'text')?.text
    if (text === undefined) return null
    try {
        return parse(JSON.parse(text))
    } catch {
        return null
    }
}

/**
 * The structured-output call, as a plain request field with a hand-written
 * schema (see the comment above PLAN_FORMAT's former home in plan-schema.ts).
 * It uses messages.create and reads the reply itself: an unreadable reply comes
 * back as parsed: null with its real stop reason and gets the corrective retry,
 * and only a genuine API failure throws.
 */
export function structuredTransport<T>(spec: StructuredSpec<T>, client?: Anthropic): StructuredTransport<T> {
    let anthropic = client
    return async (request, { timeoutMs }) => {
        // Lazy: a missing ANTHROPIC_API_KEY fails this run with kind 'error', not the route's module import.
        anthropic ??= new Anthropic({ maxRetries: 0 })
        const response = await anthropic.beta.messages.create(
            {
                model: PLANNER_MODEL,
                max_tokens: PLANNER_MAX_TOKENS,
                // Deviation D2: a classifier false positive re-runs server-side
                // on the recommended fallback model instead of costing the day.
                // structured-outputs is the beta beta.messages.parse used to add.
                betas: ['server-side-fallback-2026-07-01', 'structured-outputs-2025-12-15'],
                fallbacks: 'default',
                system: spec.system,
                messages: [
                    {
                        role: 'user',
                        content: [
                            // The brief is cached, so the retry turn reads it back cheaply.
                            { type: 'text', text: request.brief, cache_control: { type: 'ephemeral' } },
                            ...(request.followUp === null ? [] : [{ type: 'text' as const, text: request.followUp }]),
                        ],
                    },
                ],
                // Opus 5.5 defaults to medium: each caller says what it wants.
                output_config: { effort: spec.effort, format: { type: 'json_schema' as const, schema: spec.schema } },
            },
            { timeout: timeoutMs },
        )
        const usage = response.usage
        return {
            parsed: readReply(response, spec.parse),
            stopReason: response.stop_reason,
            model: response.model,
            inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
        }
    }
}

/** The Morning Coach's transport: its prompt, its plan schema, effort high (spec §6). */
export function anthropicTransport(client?: Anthropic): CoachTransport {
    return structuredTransport<AgentPlan>({
        system: SYSTEM_PROMPT,
        schema: PLAN_JSON_SCHEMA,
        parse: json => {
            const result = agentPlanSchema.safeParse(json)
            return result.success ? result.data : null
        },
        effort: 'high',
    }, client)
}

function classify(error: unknown): 'transient' | 'error' {
    // APIConnectionError (timeouts included) extends APIError with no status.
    if (error instanceof Anthropic.APIError) {
        const status = error.status
        if (status === undefined || status === 408 || status === 409 || status === 429 || status >= 500) return 'transient'
    }
    return 'error'
}

function describe(error: unknown): string {
    if (error instanceof Anthropic.APIConnectionTimeoutError) return 'anthropic timeout'
    if (error instanceof Anthropic.APIError) return `anthropic ${error.status ?? 'connection'}`
    return error instanceof Error ? error.name : 'unknown error'
}

export type CallResult<T> =
    | ({ kind: 'ok'; value: T; firstViolations: string[] } & CoachUsage)
    | ({ kind: 'invalid'; violations: string[] } & CoachUsage)
    | ({ kind: 'transient'; error: string } & CoachUsage)
    | ({ kind: 'error'; error: string } & CoachUsage)

/**
 * Two deadline-bounded attempts, the second with the first's violations
 * (deviation D3). Each attempt's timeout is the smaller of attemptTimeoutMs
 * and the time left; under minAttemptMs left there is no attempt, and the
 * result is transient.
 */
export async function callWithRetry<T>(args: {
    transport: StructuredTransport<T>
    brief: string
    validate: (value: T) => ValidationResult
    retryMessage: (rejected: T | null, violations: string[]) => string
    clamp: (value: T) => T
    deadline: number
    attemptTimeoutMs: number
    minAttemptMs: number
    now?: () => number
}): Promise<CallResult<T>> {
    const now = args.now ?? Date.now
    let usage: CoachUsage = { model: PLANNER_MODEL, inputTokens: 0, outputTokens: 0 }
    let followUp: string | null = null
    let firstViolations: string[] = []

    for (let attempt = 1; attempt <= 2; attempt++) {
        const timeoutMs = Math.min(args.attemptTimeoutMs, args.deadline - now())
        if (timeoutMs < args.minAttemptMs) {
            return { kind: 'transient', error: 'deadline: no time left for a Claude attempt', ...usage }
        }

        let reply: StructuredReply<T>
        try {
            reply = await args.transport({ brief: args.brief, followUp }, { timeoutMs })
        } catch (error) {
            return { kind: classify(error), error: describe(error), ...usage }
        }
        usage = {
            model: reply.model,
            inputTokens: usage.inputTokens + reply.inputTokens,
            outputTokens: usage.outputTokens + reply.outputTokens,
        }

        let violations: string[]
        let rejected: T | null = null
        if (reply.stopReason === 'refusal') {
            violations = ['The response was declined.']
        } else if (reply.parsed === null) {
            violations = [`The response could not be read as a plan (stop reason: ${reply.stopReason ?? 'unknown'}).`]
        } else {
            const value = args.clamp(reply.parsed)
            const verdict = args.validate(value)
            if (verdict.ok) return { kind: 'ok', value, firstViolations, ...usage }
            violations = verdict.violations
            rejected = value
        }

        if (attempt === 2) return { kind: 'invalid', violations, ...usage }
        firstViolations = violations
        followUp = args.retryMessage(rejected, violations)
    }

    // Unreachable: the loop returns on every path of attempt 2.
    return { kind: 'error', error: 'coach loop fell through', ...usage }
}

export async function planWithCoach(args: {
    transport: CoachTransport
    brief: Brief
    validate: (plan: AgentPlan) => ValidationResult
    deadline: number
    now?: () => number
}): Promise<CoachResult> {
    const result = await callWithRetry<AgentPlan>({
        transport: args.transport,
        brief: briefMessage(args.brief),
        validate: args.validate,
        retryMessage,
        clamp: clampAgentPlan,
        deadline: args.deadline,
        attemptTimeoutMs: ATTEMPT_TIMEOUT_MS,
        minAttemptMs: MIN_ATTEMPT_MS,
        now: args.now,
    })
    if (result.kind !== 'ok') return result
    const { value, ...rest } = result
    return { ...rest, plan: value }
}
```

The new code replaces `PLAN_FORMAT` and `readPlan`: the schema reaches the request as
`format: { type: 'json_schema', schema }`, as before. The import line becomes
`import { agentPlanSchema, type AgentPlan, type Brief, type CoachResult, type CoachUsage, type ValidationResult } from './types'`.
That is unchanged unless the linter flags an unused name.

- [ ] **Step 4: Write the review's call**

`src/utils/running/coach/call.ts`:

```ts
import {
    callWithRetry, MIN_ATTEMPT_MS, structuredTransport, type CallResult, type StructuredSpec, type StructuredTransport,
} from '@/utils/planner/agent/call'
import type { ValidationResult } from '@/utils/planner/agent/types'
import type { ReviewBrief } from './brief'
import { REVIEW_JSON_SCHEMA, clampReviewOutput, reviewOutputSchema, type ReviewOutput } from './ops-schema'
import { REVIEW_SYSTEM_PROMPT, reviewRetryMessage } from './prompt'

/**
 * The review's Claude call (running plan spec §7.8; Wave 3 R17, R30): the
 * Morning Coach's model and transport, effort medium, the review's own prompt
 * and schema. Each attempt lasts at most 45 s; a retry needs 30 s of the
 * review's slice. The SDK stays in planner/agent/call.ts.
 */

export const REVIEW_ATTEMPT_MS = 45_000

export const REVIEW_SPEC: StructuredSpec<ReviewOutput> = {
    system: REVIEW_SYSTEM_PROMPT,
    schema: REVIEW_JSON_SCHEMA,
    parse: json => {
        const result = reviewOutputSchema.safeParse(json)
        return result.success ? result.data : null
    },
    effort: 'medium',
}

/** The live transport; the tests pass a client with a fake fetch. */
export function reviewTransport(client?: Parameters<typeof structuredTransport>[1]): StructuredTransport<ReviewOutput> {
    return structuredTransport(REVIEW_SPEC, client)
}

export function reviewWithCoach(args: {
    transport: StructuredTransport<ReviewOutput>
    brief: ReviewBrief
    validate: (output: ReviewOutput) => ValidationResult
    /** The review slice's end (R17). */
    deadline: number
    now?: () => number
}): Promise<CallResult<ReviewOutput>> {
    return callWithRetry({
        transport: args.transport,
        brief: JSON.stringify(args.brief),
        validate: args.validate,
        retryMessage: reviewRetryMessage,
        clamp: clampReviewOutput,
        deadline: args.deadline,
        attemptTimeoutMs: REVIEW_ATTEMPT_MS,
        minAttemptMs: MIN_ATTEMPT_MS,
        now: args.now,
    })
}
```

- [ ] **Step 5: Run every planner and coach test**

Run: `npx vitest run src/utils/planner src/utils/running/coach`
Expected: PASS. `call.test.ts` and the original `transport.test.ts` tests pass unchanged, which is
the proof that the Morning Coach's request is byte-for-byte what it was.

- [ ] **Step 6: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/planner/agent/call.ts src/utils/planner/agent/transport.test.ts src/utils/running/coach/call.ts src/utils/running/coach/call.test.ts
git commit -m "feat(running): the review calls Claude through the Morning Coach's transport"
```

---

## Task 13: The review's reads and writes

**Files:**
- Create: `src/utils/running/coach/review-load.ts`
- Create: `src/utils/running/coach/apply-ops.ts`
- Create: `src/utils/running/coach/review-db.test.ts` (integration, local stack)

**Interfaces:**
- Consumes:
  - `loadWorkouts`, `loadGenerationInputs`, `loadLastTimePaces`, `writeGenerated` (Task 4);
  - `HistoryRun` (Task 8); `SignalLap`, `ShapeKind` (Task 6);
  - `OpsPlan`, `ReviewContext`, `AppliedOp`, `planReviewOps` (Task 10); `MetricsInput`.
- Produces, in `review-load.ts`:
  - `SIGNAL_LAP_COLUMNS`, `toSignalLap(row): SignalLap`;
  - `loadLaps(supabase, userId, ids): Promise<Map<number, SignalLap[]>>`;
  - `loadUnreviewedMissedIds(supabase, userId, planId): Promise<string[]>`;
  - `type ReviewSession = { planned_date: string; running_workout_id: string; intensity: string; notes: string | null; duration_minutes: number | null }`;
  - `type ReviewData = { workouts: RunningWorkoutRow[]; sessions: ReviewSession[]; history: HistoryRun[]; readiness: MetricsInput[]; volume: VolumeInputs; restingMedian: number | null; lastTime: LastTimePaces }`;
  - `loadReviewData(supabase, userId, args: { plan: Pick<RunningPlanRow, 'id'>; today: string; timezone: string; exclude: readonly number[] }): Promise<ReviewData>`.
- Produces, in `apply-ops.ts`:
  - `PLAN_CHANGED_WARNING`, `stableJson(value): string`;
  - `writeRunSignals(supabase, userId, updates: readonly { workout_id: string; actual: WorkoutActual }[], now: string): Promise<void>`;
  - `applyReviewOps(supabase, userId, ctx: ReviewContext, ops: OpsPlan, now: string): Promise<{ applied: AppliedOp[]; warning: string | null }>`;
  - `stampReviewed(supabase, userId, covered: { activities: readonly number[]; missed: readonly string[] }, now: string): Promise<void>`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/review-db.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { mapLaps } from '@/utils/garmin/mapping'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import { loadWorkouts, regeneratePlan } from '@/utils/running/plan/persist'
import type { Fitness, RunningPlanRow } from '@/utils/running/plan/types'
import { PLAN_CHANGED_WARNING, applyReviewOps, stableJson, stampReviewed, writeRunSignals } from './apply-ops'
import { planReviewOps, type ReviewContext } from './ops'
import { loadReviewData, loadUnreviewedMissedIds } from './review-load'

const stackIsUp = await checkStackIsUp()

const TZ = 'Europe/Helsinki'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const at = (iso: string) => () => new Date(iso)

describe('stableJson', () => {
    it('ignores key order, so jsonb\'s own order never reads as a change (R16)', () => {
        expect(stableJson({ b: 1, a: { d: [2, { y: 1, x: 2 }], c: null } })).toBe(stableJson({ a: { c: null, d: [2, { x: 2, y: 1 }] }, b: 1 }))
        expect(stableJson({ a: 1 })).not.toBe(stableJson({ a: 2 }))
    })
})

describe.skipIf(!stackIsUp)('the review\'s reads and writes', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    let nextId = stamp * 10

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    /** A user with a maintenance plan from Monday 2 November 2026, its first block generated. */
    async function withPlan(): Promise<{ user: SupabaseClient; userId: string; plan: RunningPlanRow }> {
        const email = `running-review-db-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const inserted = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-11-02', fitness: FITNESS }).select('*').single()
        expect(inserted.error).toBeNull()
        const user = await signIn(email)
        const plan = inserted.data as RunningPlanRow
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-02', today: '2026-11-02', timezone: TZ, now: at('2026-11-02T06:00:00Z') })
        return { user, userId, plan }
    }

    async function seedRunWithLaps(userId: string, startedAt: string, payload: unknown): Promise<number> {
        const id = nextId++
        const activity = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running', distance_km: 7.3, duration_minutes: 54, laps_synced_at: startedAt,
        })
        expect(activity.error).toBeNull()
        const laps = await admin.from('garmin_activity_laps').insert(mapLaps(userId, id, payload, startedAt))
        expect(laps.error).toBeNull()
        return id
    }

    it('reads unreviewed missed workouts, linked sessions, history with laps and kinds, and readiness', async () => {
        const { user, userId, plan } = await withPlan()
        const rows = await loadWorkouts(user, userId, plan.id)
        const missed = rows.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const intervals = rows.find(w => w.week_start === '2026-11-09' && w.slot === 1)!
        expect(intervals.kind).toBe('intervals')
        expect((await admin.from('running_workouts').update({ status: 'missed' }).eq('id', missed.id)).error).toBeNull()
        const run = await seedRunWithLaps(userId, '2026-11-10T06:00:00Z', splits4x4)
        expect((await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', intervals.id)).error).toBeNull()
        const type = await addActivityType(admin, userId, 'Run', 'RUN')
        const session = { planned_date: '2026-11-11', running_workout_id: intervals.id, intensity: 'easy', notes: 'Softened by your coach from 3×4 min. 40 min easy.', duration_minutes: 40 }
        expect((await admin.from('planned_sessions').insert({ user_id: userId, activity_type_id: type, planned_time: '07:00', source: 'agent', ...session })).error).toBeNull()
        expect((await admin.from('garmin_daily_metrics').insert({ user_id: userId, date: '2026-11-11', resting_hr: 48 })).error).toBeNull()

        expect(await loadUnreviewedMissedIds(user, userId, plan.id)).toEqual([missed.id])
        const data = await loadReviewData(user, userId, { plan, today: '2026-11-12', timezone: TZ, exclude: [] })
        expect(data.workouts).toHaveLength(rows.length)
        expect(data.sessions).toEqual([session])
        expect(data.history).toEqual([expect.objectContaining({ garmin_activity_id: run, date: '2026-11-10', sport: 'running', kind: 'intervals' })])
        expect(data.history[0].laps).toHaveLength(13)
        expect(data.history[0].laps[2]).toMatchObject({ lap_index: 3, duration_seconds: 240, avg_hr: 170, max_hr: 175, intensity_type: 'ACTIVE', wkt_step_index: 1 })
        expect(data.readiness).toEqual([expect.objectContaining({ date: '2026-11-11', resting_hr: 48 })])
        expect(data.restingMedian).toBe(48)
        expect(data.lastTime).toEqual({})

        // A run under review is not its own history.
        expect((await loadReviewData(user, userId, { plan, today: '2026-11-12', timezone: TZ, exclude: [run] })).history).toEqual([])
    })

    it('writes the checked fitness, adjustments, regeneration and eases (R15)', async () => {
        const { user, userId, plan } = await withPlan()
        const workouts = await loadWorkouts(user, userId, plan.id)
        const easy = workouts.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const shorter = Math.round(easy.distance_km * 0.7 * 10) / 10
        const ctx: ReviewContext = {
            today: '2026-11-04', plan, hr: { max: 190, rest: 50, lthr: 172 }, volume: { recent_weekly_km: 20, longest_30d_km: 8 },
            lastTime: {}, workouts, sessions: [],
        }
        const ops = planReviewOps({
            assessment: 'a', rationale: 'r',
            operations: [
                { op: 'cutback_next_week', workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null },
                { op: 'ease_workout', workout_id: easy.id, to: 'shorter', distance_km: shorter, weeks: null, vdot_delta: null },
            ],
        }, ctx)
        expect(ops.violations).toEqual([])

        expect(await applyReviewOps(user, userId, ctx, ops, '2026-11-04T07:00:00.000Z')).toEqual({ applied: ops.applied, warning: null })
        const stored = await admin.from('running_plans').select('adjustments, fitness').eq('id', plan.id).single()
        expect(stored.data!.adjustments).toEqual({ rhythm_from: '2026-11-09' })
        expect(stored.data!.fitness).toEqual(FITNESS)
        const after = await loadWorkouts(user, userId, plan.id)
        expect(after.find(w => w.id === easy.id)).toMatchObject({ source: 'review', distance_km: shorter, status: 'planned' })
        const nextWeek = after.filter(w => w.week_start === '2026-11-09')
        expect(nextWeek.map(w => w.source)).toEqual(['generator', 'generator', 'generator'])
        expect(nextWeek.map(w => w.id).sort()).toEqual(workouts.filter(w => w.week_start === '2026-11-09').map(w => w.id).sort())
    })

    it('applies nothing when the plan changed during the review, and says so (R16)', async () => {
        const { user, userId, plan } = await withPlan()
        const workouts = await loadWorkouts(user, userId, plan.id)
        const ctx: ReviewContext = {
            today: '2026-11-04', plan, hr: { max: 190, rest: 50, lthr: 172 }, volume: { recent_weekly_km: 20, longest_30d_km: 8 },
            lastTime: {}, workouts, sessions: [],
        }
        const ops = planReviewOps({ assessment: 'a', rationale: 'r', operations: [{ op: 'cutback_next_week', workout_id: null, to: null, distance_km: null, weeks: null, vdot_delta: null }] }, ctx)
        expect((await admin.from('running_plans').update({ fitness: { ...FITNESS, vdot: 46 } }).eq('id', plan.id)).error).toBeNull()

        expect(await applyReviewOps(user, userId, ctx, ops, '2026-11-04T07:00:00.000Z')).toEqual({ applied: [], warning: PLAN_CHANGED_WARNING })
        expect((await admin.from('running_plans').select('adjustments').eq('id', plan.id).single()).data!.adjustments).toEqual({})
    })

    it('writes signal flags onto a completed run, and stamps the runs and missed workouts a review covered', async () => {
        const { user, userId, plan } = await withPlan()
        const rows = await loadWorkouts(user, userId, plan.id)
        const done = rows.find(w => w.week_start === '2026-11-02' && w.slot === 1)!
        const missed = rows.find(w => w.week_start === '2026-11-02' && w.slot === 3)!
        const run = await seedRunWithLaps(userId, '2026-11-03T06:00:00Z', splits4x4)
        expect((await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', done.id)).error).toBeNull()
        expect((await admin.from('running_workouts').update({ status: 'missed' }).eq('id', missed.id)).error).toBeNull()

        const actual = { distance_km: 7.3, moving_seconds: 3225, pace_s_per_km: 442, avg_hr: 150, flags: ['quality_short'], pace_at_hr: 297, work_source: 'structure' as const, softened: false }
        await writeRunSignals(user, userId, [{ workout_id: done.id, actual }], '2026-11-04T07:00:00.000Z')
        await stampReviewed(user, userId, { activities: [run], missed: [missed.id] }, '2026-11-04T07:00:00.000Z')

        expect((await loadWorkouts(user, userId, plan.id)).find(w => w.id === done.id)!.actual).toEqual(actual)
        const activity = await admin.from('garmin_activities').select('reviewed_at').eq('garmin_activity_id', run).single()
        expect(activity.data!.reviewed_at).toBe('2026-11-04T07:00:00+00:00')
        expect(await loadUnreviewedMissedIds(user, userId, plan.id)).toEqual([])
    })
})
```

Three facts about this fixture matter:
- The 9 November week is position 1 of the first distance block, so its slot 1 is a 3×4
  (`intervals`).
- On 4 November, next week (9 November) is a distance-block week, so a cutback there is allowed.
- `addActivityType` exists in `@/test/competition-fixtures`; `running-inputs.test.ts` already uses
  it.

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/running/coach/review-db.test.ts` (with the stack up)
Expected: FAIL, because neither module exists.

- [ ] **Step 3: Implement `review-load.ts`**

`src/utils/running/coach/review-load.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import type { MetricsInput } from '@/utils/planner/agent/types'
import { REFERENCE_DAYS } from '@/utils/running/plan/constants'
import { loadGenerationInputs, loadLastTimePaces, loadWorkouts } from '@/utils/running/plan/persist'
import { addDays } from '@/utils/running/plan/season'
import type { RunningPlanRow, RunningWorkoutRow, VolumeInputs } from '@/utils/running/plan/types'
import type { LastTimePaces } from '@/utils/running/plan/zones'
import type { HistoryRun } from './history'
import type { ShapeKind, SignalLap } from './shape'

/**
 * The review's reads (running plan spec §7.1, §7.3, §7.4; Wave 3). Under the
 * caller's session. A failed read throws Error('<table> <step>: <code>'), and
 * the stage records failed_retryable. Nothing here logs.
 */

export const SIGNAL_LAP_COLUMNS = 'garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, avg_speed_mps, avg_hr, max_hr, avg_cadence, elevation_gain_m, intensity_type, wkt_step_index'
/** Laps are read for this many activities at a time, far under PostgREST's 1,000-row cap. */
const LAP_CHUNK = 20
/** §7.4: seven days of the Morning Coach's readiness rows. */
const READINESS_DAYS = 7
const READINESS_COLUMNS = 'date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status, sleep_score, sleep_minutes, body_battery_wake, stress_avg, training_readiness, training_status, acute_load, load_ratio, vo2max, steps'

/** A planned session that carries a running workout: R11 reads whether the coach softened it. */
export type ReviewSession = { planned_date: string; running_workout_id: string; intensity: string; notes: string | null; duration_minutes: number | null }

export type ReviewData = {
    workouts: RunningWorkoutRow[]
    sessions: ReviewSession[]
    history: HistoryRun[]
    readiness: MetricsInput[]
    volume: VolumeInputs
    restingMedian: number | null
    lastTime: LastTimePaces
}

const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))

/** NUMERIC comes back from PostgREST as a number here, but never trust it to (as persist.ts): coerce. */
export function toSignalLap(row: Record<string, unknown>): SignalLap {
    return {
        lap_index: Number(row.lap_index),
        duration_seconds: num(row.duration_seconds),
        moving_seconds: num(row.moving_seconds),
        distance_m: num(row.distance_m),
        avg_speed_mps: num(row.avg_speed_mps),
        avg_hr: num(row.avg_hr),
        max_hr: num(row.max_hr),
        avg_cadence: num(row.avg_cadence),
        elevation_gain_m: num(row.elevation_gain_m),
        intensity_type: (row.intensity_type as string | null) ?? null,
        wkt_step_index: num(row.wkt_step_index),
    }
}

/** The laps of these activities, grouped by activity, in lap order. */
export async function loadLaps(supabase: SupabaseClient, userId: string, ids: readonly number[]): Promise<Map<number, SignalLap[]>> {
    const out = new Map<number, SignalLap[]>()
    for (let i = 0; i < ids.length; i += LAP_CHUNK) {
        const { data, error } = await supabase
            .from('garmin_activity_laps')
            .select(SIGNAL_LAP_COLUMNS)
            .eq('user_id', userId)
            .in('garmin_activity_id', ids.slice(i, i + LAP_CHUNK))
            .order('garmin_activity_id')
            .order('lap_index')
        if (error) throw new Error(`garmin_activity_laps read: ${error.code}`)
        for (const row of (data ?? []) as Record<string, unknown>[]) {
            const id = Number(row.garmin_activity_id)
            out.set(id, [...(out.get(id) ?? []), toSignalLap(row)])
        }
    }
    return out
}

/** §7.1 (R3): the plan's missed workouts that no review has covered. Read first: a quiet morning reads nothing else. */
export async function loadUnreviewedMissedIds(supabase: SupabaseClient, userId: string, planId: string): Promise<string[]> {
    const { data, error } = await supabase
        .from('running_workouts')
        .select('id')
        .eq('user_id', userId)
        .eq('plan_id', planId)
        .eq('status', 'missed')
        .is('reviewed_at', null)
    if (error) throw new Error(`running_workouts missed: ${error.code}`)
    return (data ?? []).map(r => r.id as string)
}

export async function loadReviewData(
    supabase: SupabaseClient,
    userId: string,
    args: { plan: Pick<RunningPlanRow, 'id'>; today: string; timezone: string; exclude: readonly number[] },
): Promise<ReviewData> {
    const workouts = await loadWorkouts(supabase, userId, args.plan.id)

    const sessions = await supabase
        .from('planned_sessions')
        .select('planned_date, running_workout_id, intensity, notes, duration_minutes')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .not('running_workout_id', 'is', null)
    if (sessions.error) throw new Error(`planned_sessions read: ${sessions.error.code}`)

    // R9: the last 84 days of runs, with their laps, for the reference. A day early, for the timezone.
    const since = addDays(args.today, -REFERENCE_DAYS)
    const runs = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id, started_at, sport')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .not('laps_synced_at', 'is', null)
        .gte('started_at', `${addDays(since, -1)}T00:00:00Z`)
    if (runs.error) throw new Error(`garmin_activities history: ${runs.error.code}`)
    const excluded = new Set(args.exclude)
    const past = (runs.data ?? [])
        .map(r => ({ id: Number(r.garmin_activity_id), date: formatInTimeZone(r.started_at as string, args.timezone, 'yyyy-MM-dd'), sport: (r.sport as string | null) ?? null }))
        .filter(r => !excluded.has(r.id) && r.date >= since)
    const laps = await loadLaps(supabase, userId, past.map(r => r.id))
    const kindOf = new Map<number, ShapeKind>()
    for (const w of workouts) {
        if (w.status === 'completed' && w.garmin_activity_id !== null && (w.kind === 'tempo' || w.kind === 'intervals')) kindOf.set(w.garmin_activity_id, w.kind)
    }
    const history: HistoryRun[] = past.map(r => ({ garmin_activity_id: r.id, date: r.date, sport: r.sport, laps: laps.get(r.id) ?? [], kind: kindOf.get(r.id) ?? null }))

    const readiness = await supabase
        .from('garmin_daily_metrics')
        .select(READINESS_COLUMNS)
        .eq('user_id', userId)
        .gte('date', addDays(args.today, -(READINESS_DAYS - 1)))
        .lte('date', args.today)
        .order('date')
    if (readiness.error) throw new Error(`garmin_daily_metrics readiness: ${readiness.error.code}`)

    const { volume, restingMedian } = await loadGenerationInputs(supabase, userId, args.today, args.timezone)
    const lastTime = await loadLastTimePaces(supabase, userId)
    return {
        workouts,
        sessions: (sessions.data ?? []) as ReviewSession[],
        history,
        readiness: (readiness.data ?? []) as MetricsInput[],
        volume,
        restingMedian,
        lastTime,
    }
}
```

- [ ] **Step 4: Implement `apply-ops.ts`**

`src/utils/running/coach/apply-ops.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { writeGenerated } from '@/utils/running/plan/persist'
import type { WorkoutActual } from '@/utils/running/plan/types'
import type { AppliedOp, OpsPlan, ReviewContext } from './ops'

/**
 * The review's writes (running plan spec §7.6, §7.7, §11; Wave 3 R10, R15,
 * R16, R19). Every write names user_id and runs under the caller's session. A
 * database error throws Error('<table> <step>: <code>'). Nothing here logs.
 */

export const PLAN_CHANGED_WARNING = 'review: the plan changed during the review; its operations were not applied'

/** The plan fields a save writes: if any changed since the review read the plan, its operations no longer fit it (R16). */
const GUARDED = ['kind', 'distance', 'goal_seconds', 'race_date', 'start_week', 'fitness', 'adjustments'] as const

/** JSON with every object's keys sorted, so jsonb's own key order never reads as a change. */
export function stableJson(value: unknown): string {
    return JSON.stringify(value, (_key, v: unknown) =>
        v !== null && typeof v === 'object' && !Array.isArray(v)
            ? Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))
            : v,
    )
}

/** R10: each matched run's signals onto its completed workout, before the call and whatever its outcome. */
export async function writeRunSignals(
    supabase: SupabaseClient,
    userId: string,
    updates: readonly { workout_id: string; actual: WorkoutActual }[],
    now: string,
): Promise<void> {
    for (const update of updates) {
        const { error } = await supabase
            .from('running_workouts')
            .update({ actual: update.actual, updated_at: now })
            .eq('user_id', userId)
            .eq('id', update.workout_id)
            .eq('status', 'completed')
        if (error) throw new Error(`running_workouts signals: ${error.code}`)
    }
}

/** Writes exactly what planReviewOps checked (R15), unless the plan changed meanwhile (R16). */
export async function applyReviewOps(
    supabase: SupabaseClient,
    userId: string,
    ctx: ReviewContext,
    ops: OpsPlan,
    now: string,
): Promise<{ applied: AppliedOp[]; warning: string | null }> {
    if (ops.violations.length > 0 || ops.applied.length === 0) return { applied: [], warning: null }

    const current = await supabase.from('running_plans').select(GUARDED.join(', ')).eq('user_id', userId).eq('id', ctx.plan.id).maybeSingle()
    if (current.error) throw new Error(`running_plans read: ${current.error.code}`)
    const stored = current.data as Record<string, unknown> | null
    const reviewed = ctx.plan as unknown as Record<string, unknown>
    const valueOf = (row: Record<string, unknown>, key: (typeof GUARDED)[number]) => row[key] ?? (key === 'adjustments' ? {} : null)
    if (!stored || GUARDED.some(key => stableJson(valueOf(stored, key)) !== stableJson(valueOf(reviewed, key)))) {
        return { applied: [], warning: PLAN_CHANGED_WARNING }
    }

    if (ops.fitness || ops.adjustments) {
        const { error } = await supabase
            .from('running_plans')
            .update({ ...(ops.fitness ? { fitness: ops.fitness } : {}), ...(ops.adjustments ? { adjustments: ops.adjustments } : {}), updated_at: now })
            .eq('user_id', userId)
            .eq('id', ctx.plan.id)
        if (error) throw new Error(`running_plans review: ${error.code}`)
    }
    if (ops.regeneration) {
        await writeGenerated(supabase, userId, ctx.plan, ctx.workouts, ops.regeneration.drafts, ops.regeneration.fromWeek, now)
    }
    for (const { id, row } of ops.eases) {
        const { error } = await supabase
            .from('running_workouts')
            .update({
                kind: row.kind, intensity: row.intensity, distance_km: row.distance_km, est_minutes: row.est_minutes,
                structure: row.structure, title: row.title, notes: row.notes, source: 'review', updated_at: now,
            })
            .eq('user_id', userId)
            .eq('id', id)
            .eq('status', 'planned')
        if (error) throw new Error(`running_workouts ease: ${error.code}`)
    }
    return { applied: ops.applied, warning: null }
}

/** §11 (R19): what a done or failed_final review covered: its runs, and the missed workouts (R3). */
export async function stampReviewed(
    supabase: SupabaseClient,
    userId: string,
    covered: { activities: readonly number[]; missed: readonly string[] },
    now: string,
): Promise<void> {
    if (covered.activities.length > 0) {
        const { error } = await supabase.from('garmin_activities').update({ reviewed_at: now }).eq('user_id', userId).in('garmin_activity_id', covered.activities)
        if (error) throw new Error(`garmin_activities reviewed: ${error.code}`)
    }
    if (covered.missed.length > 0) {
        const { error } = await supabase.from('running_workouts').update({ reviewed_at: now }).eq('user_id', userId).eq('status', 'missed').in('id', covered.missed)
        if (error) throw new Error(`running_workouts reviewed: ${error.code}`)
    }
}
```

- [ ] **Step 5: Run the tests**

Run: `docker ps --format "{{.Names}}" | grep supabase_db_Sport-tracker && npx vitest run src/utils/running/coach/review-db.test.ts`
Expected: PASS, with no test skipped.

- [ ] **Step 6: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running/coach/review-load.ts src/utils/running/coach/apply-ops.ts src/utils/running/coach/review-db.test.ts
git commit -m "feat(running): the review's reads, and writes that apply exactly what was checked"
```

---

## Task 14: The review in the stage

**Files:**
- Create: `src/utils/running/coach/review.ts`, `src/utils/running/coach/review.test.ts`
- Modify: `src/utils/running/coach/apply-reconcile.ts` (R20)
- Modify: `src/utils/running/coach/run.ts` (the deadline, the review, the record)
- Modify: `src/utils/running/plan/render.ts` (export the softened prefix)
- Modify: `src/utils/planner/agent/run.ts` (pass the deadline)
- Test: `src/utils/running/coach/apply-reconcile.test.ts`, `src/utils/running/coach/run.test.ts`, `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes:
  - Tasks 6–13: `runSignals`, `historySessions`, `referenceFor`, `buildReviewBrief`,
    `validateReviewOps`, `planReviewOps`, `reviewWithCoach`, `reviewTransport`;
  - `loadReviewData`, `loadUnreviewedMissedIds`, `writeRunSignals`, `applyReviewOps`,
    `stampReviewed`.
- Produces:
  - `REVIEW_SLICE_MS = 60_000`, `COACH_RESERVE_MS = 140_000`, `REVIEW_FAILED_SUMMARY`;
  - `type ReviewOutcome`, `type ReviewArgs`, `type ReviewDeps`;
  - `withSignals(actual, signals): WorkoutActual`;
  - `runReview(supabase, userId, args, deps?): Promise<ReviewOutcome>`;
  - `type ReviewRun` (in `apply-reconcile.ts`);
  - `ApplyReconcileResult = { applied; activities; runs: ReviewRun[]; plan: RunningPlanRow }`, with
    `ApplyReconcileOptions.progress?`;
  - `RunningCoachArgs.deadline: number`, `RunningCoachDeps.review`;
  - `SOFTENED_PREFIX` (in `plan/render.ts`).

- [ ] **Step 1: Write the failing review tests**

`src/utils/running/coach/review.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import { PLANNER_MODEL, type CallResult } from '@/utils/planner/agent/call'
import type { ReviewRun } from './apply-reconcile'
import type { ReviewOutput } from './ops-schema'
import { COACH_RESERVE_MS, REVIEW_FAILED_SUMMARY, REVIEW_SLICE_MS, runReview, type ReviewDeps } from './review'
import type { ReviewData } from './review-load'
import { PLAN, VOLUME, op, withQuality } from './__fixtures__/review-context'

const DB = {} as SupabaseClient
const NOW = new Date('2026-03-18T07:00:00Z')
const ROOMY = NOW.getTime() + 260_000
const LAPS = mapLaps('u', 1, splits3x10, '2026-03-16T08:00:00Z')
const RUN: ReviewRun = { garmin_activity_id: 1, date: '2026-03-16', sport: 'running', distance_km: 8.7, laps: LAPS, workout_id: '2026-03-16:1' }
const OUTPUT: ReviewOutput = { assessment: 'A steady 3×10.', operations: [op({ op: 'cutback_next_week' })], rationale: 'Rest after a hard block.' }
const USAGE = { model: PLANNER_MODEL, inputTokens: 900, outputTokens: 200 }

function data(over: Partial<ReviewData> = {}): ReviewData {
    return { workouts: withQuality([[], [], []]), sessions: [], history: [], readiness: [], volume: VOLUME, restingMedian: null, lastTime: {}, ...over }
}

function deps(over: Partial<ReviewDeps> = {}, answer: CallResult<ReviewOutput> = { kind: 'ok', value: OUTPUT, firstViolations: [], ...USAGE }): ReviewDeps {
    return {
        loadMissed: vi.fn<ReviewDeps['loadMissed']>().mockResolvedValue([]),
        load: vi.fn<ReviewDeps['load']>().mockResolvedValue(data()),
        call: vi.fn<ReviewDeps['call']>().mockResolvedValue(answer),
        writeSignals: vi.fn<ReviewDeps['writeSignals']>().mockResolvedValue(),
        apply: vi.fn<ReviewDeps['apply']>().mockImplementation(async (_s, _u, _c, ops) => ({ applied: ops.applied, warning: null })),
        stamp: vi.fn<ReviewDeps['stamp']>().mockResolvedValue(),
        ...over,
    }
}

const review = (d: ReviewDeps, over: Partial<Parameters<typeof runReview>[2]> = {}) =>
    runReview(DB, 'u', { plan: PLAN, runs: [RUN], today: '2026-03-18', timezone: 'Europe/Helsinki', deadline: ROOMY, now: () => NOW, ...over }, d)

describe('runReview (§7.1, §7.7, §11)', () => {
    it('has nothing to review with no run and no unreviewed missed workout, and reads nothing else', async () => {
        const d = deps()
        expect(await review(d, { runs: [] })).toMatchObject({ status: 'nothing_to_review', summary: null, applied: [] })
        expect(d.load).not.toHaveBeenCalled()
    })

    it('reviews: signals onto the workout first, then one call in the 60 s slice, the checked operations, the stamps', async () => {
        const d = deps()
        const out = await review(d)

        expect(out).toMatchObject({
            status: 'done', summary: 'A steady 3×10.', output: OUTPUT, violations: null, model: PLANNER_MODEL, input_tokens: 900, output_tokens: 200,
            applied: [{ step: 'op', op: 'cutback_next_week', week: '2026-03-23' }], warnings: [],
        })
        const [, , updates] = vi.mocked(d.writeSignals).mock.calls[0]
        expect(updates).toEqual([{ workout_id: '2026-03-16:1', actual: expect.objectContaining({ work_source: 'structure', pace_at_hr: 358, softened: false }) }])
        expect(vi.mocked(d.writeSignals).mock.invocationCallOrder[0]).toBeLessThan(vi.mocked(d.call).mock.invocationCallOrder[0])
        const [brief, , deadline] = vi.mocked(d.call).mock.calls[0]
        expect(deadline).toBe(NOW.getTime() + REVIEW_SLICE_MS)
        expect(brief.reviewed.map(r => r.workout?.id)).toEqual(['2026-03-16:1'])
        expect(out.signals).toEqual([{ garmin_activity_id: 1, signals: expect.objectContaining({ reps: 3 }) }])
        expect(d.stamp).toHaveBeenCalledWith(DB, 'u', { activities: [1], missed: [] }, NOW.toISOString())
    })

    it('skips the call, and stamps nothing, when the slice and the Morning Coach\'s reserve do not fit (R17)', async () => {
        const d = deps()
        const out = await review(d, { deadline: NOW.getTime() + REVIEW_SLICE_MS + COACH_RESERVE_MS - 1 })
        expect(out).toMatchObject({ status: 'skipped_budget', summary: null })
        expect(out.brief).not.toBeNull()
        expect(d.call).not.toHaveBeenCalled()
        expect(d.stamp).not.toHaveBeenCalled()
        expect(d.writeSignals).toHaveBeenCalledTimes(1)
    })

    it('fails final after two invalid answers: nothing applied, everything stamped (§7.7)', async () => {
        const d = deps({}, { kind: 'invalid', violations: ['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'], ...USAGE })
        const out = await review(d)
        expect(out).toMatchObject({ status: 'failed_final', summary: REVIEW_FAILED_SUMMARY, applied: [], violations: ['cutback_next_week: next week cannot be a cutback (limits.cutback_allowed is false).'] })
        expect(d.apply).not.toHaveBeenCalled()
        expect(d.stamp).toHaveBeenCalledTimes(1)
    })

    it('fails retryable on a transient error, stamping nothing so the next run reviews the same runs', async () => {
        const d = deps({}, { kind: 'transient', error: 'anthropic timeout', ...USAGE })
        expect(await review(d)).toMatchObject({ status: 'failed_retryable', error: 'anthropic timeout', summary: null })
        expect(d.stamp).not.toHaveBeenCalled()
    })

    it('reviews unreviewed missed workouts alone, and stamps them (R3)', async () => {
        const d = deps({ loadMissed: vi.fn<ReviewDeps['loadMissed']>().mockResolvedValue(['2026-03-16:3']) }, { kind: 'ok', value: { ...OUTPUT, operations: [] }, firstViolations: [], ...USAGE })
        const out = await review(d, { runs: [] })
        expect(out.status).toBe('done')
        expect(vi.mocked(d.call).mock.calls[0][0].missed.map(m => m.id)).toEqual(['2026-03-16:3'])
        expect(d.stamp).toHaveBeenCalledWith(DB, 'u', { activities: [], missed: ['2026-03-16:3'] }, NOW.toISOString())
    })

    it('judges a run whose session the Morning Coach softened as an easy run (R11)', async () => {
        const softened = { planned_date: '2026-03-16', running_workout_id: '2026-03-16:1', intensity: 'easy', notes: 'Softened by your coach from 2×10 min. 40 min easy.', duration_minutes: 40 }
        const d = deps({ load: vi.fn<ReviewDeps['load']>().mockResolvedValue(data({ sessions: [softened] })) })
        const out = await review(d)
        expect(out.signals![0].signals).toMatchObject({ softened: true, work_source: null, pace_at_hr: null })
        expect(vi.mocked(d.call).mock.calls[0][0].reviewed[0].softened).toBe(true)
    })

    it('carries at most six runs in the brief, the newest, and stamps them all (R18)', async () => {
        const runs = Array.from({ length: 8 }, (_, i) => ({ ...RUN, garmin_activity_id: 10 + i, date: `2026-03-${String(10 + i).padStart(2, '0')}`, workout_id: null }))
        const d = deps()
        await review(d, { runs })
        expect(vi.mocked(d.call).mock.calls[0][0].reviewed.map(r => r.date)).toEqual(['2026-03-12', '2026-03-13', '2026-03-14', '2026-03-15', '2026-03-16', '2026-03-17'])
        expect(vi.mocked(d.stamp).mock.calls[0][2].activities).toEqual(runs.map(r => r.garmin_activity_id))
    })
})
```

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/running/coach/review.test.ts`
Expected: FAIL. `./review` does not exist, and `apply-reconcile.ts` exports no `ReviewRun`.

- [ ] **Step 3: Export the softened prefix**

In `src/utils/running/plan/render.ts`, above `renderSoftened`, add:

```ts
/** How a softened session's notes begin (Wave 2c C5); the review reads it back (Wave 3 R11). */
export const SOFTENED_PREFIX = 'Softened by your coach'
```

and change `` `Softened by your coach from ${workout.title}.` `` to `` `${SOFTENED_PREFIX} from ${workout.title}.` ``.

- [ ] **Step 4: Change `applyReconcile` (R20)**

In `src/utils/running/coach/apply-reconcile.ts`:
- Import `SIGNAL_LAP_COLUMNS` and `toSignalLap` from `./review-load`, and `SignalLap` (type) from
  `./shape`.
- Replace the opening comment's sentence "Wave 2a has no review call, so a run with something new is
  `done` here; Wave 3 puts the Claude call between the code steps and the stamp." with: "It never
  stamps `reviewed_at`: the review does, by its status (§11, Wave 3 R19), and every step here
  replays idempotently on a retry (Wave 2a)."
- Replace `ApplyReconcileOptions` and `ApplyReconcileResult` with:

```ts
export type ApplyReconcileOptions = {
    plan: RunningPlanRow
    today: string
    timezone: string
    /** The stage fetched changed Garmin HR values; it stores them after this returns. Regenerate from next Monday even with nothing else new. */
    hrChanged: boolean
    now: () => Date
    /** R20: holds the steps decided, from before the first write, so a throw still records them. */
    progress?: { applied: AppliedStep[] }
}

/** A run the review covers: matched (workout_id set) or unplanned, with its full laps. */
export type ReviewRun = {
    garmin_activity_id: number
    date: string
    sport: string | null
    distance_km: number | null
    laps: SignalLap[]
    workout_id: string | null
}

export type ApplyReconcileResult = {
    applied: AppliedStep[]
    /** The Garmin activity ids processed, for `running_reviews.activities`. */
    activities: number[]
    /** The runs the review covers (R18): never a held race-day run. */
    runs: ReviewRun[]
    /** The plan as the reconcile left it: its fitness, kind and start week after any re-anchor or transition. */
    plan: RunningPlanRow
}
```

- In the lap read, change the select to `.select(SIGNAL_LAP_COLUMNS)`. Change the map to hold
  `SignalLap[]`: `const lapsById = new Map<number, SignalLap[]>()`, and push `toSignalLap(l as Record<string, unknown>)`.
  A `SignalLap` carries every `ReconcileLap` field, so `reconcile` reads it unchanged.
- Right after `const applied = [...outcome.applied]`, add:

```ts
    if (opts.progress) opts.progress.applied = applied
```

- Delete the `if (outcome.reviewed.length > 0) { … reviewed_at … }` block.
- Replace the last two lines (`const somethingNew …` and its `return`) with:

```ts
    const workoutOf = new Map(outcome.matches.map(m => [m.garmin_activity_id, m.workout_id]))
    const reviewed = new Set(outcome.reviewed)
    const runs: ReviewRun[] = activities.filter(a => reviewed.has(a.garmin_activity_id)).map(a => ({
        garmin_activity_id: a.garmin_activity_id, date: a.date, sport: a.sport, distance_km: a.distance_km,
        laps: lapsById.get(a.garmin_activity_id) ?? [], workout_id: workoutOf.get(a.garmin_activity_id) ?? null,
    }))
    return { applied, activities: outcome.reviewed, runs, plan }
```

Update `src/utils/running/coach/apply-reconcile.test.ts` to the new contract:
- **"matches a run, marks the rest…":**
  - drop `expect(first.status).toBe('done')`;
  - `expect(await reviewedAt(userId, run)).toBe('2026-11-26T06:00:00+00:00')` becomes
    `expect(await reviewedAt(userId, run)).toBeNull()`, with the comment `// The review stamps it (R20).`;
  - add `expect(first.runs).toEqual([expect.objectContaining({ garmin_activity_id: run, workout_id: long.id, date: '2026-11-18' })])`;
  - the second call's expectation becomes
    `expect(second).toMatchObject({ applied: [{ step: 'match', garmin_activity_id: run, workout_id: long.id, via: 'existing' }], activities: [run] })`.
    The run is still unreviewed, so the replay matches it to the row that already carries it.
  - Rename the test to "matches a run and marks the rest of an ended week missed, stamping nothing;
    a replay matches the same row".
- **"marks nothing missed…":** `expect(waiting).toEqual({ status: 'nothing_to_review', applied: [], activities: [] })`
  becomes `expect(waiting).toMatchObject({ applied: [], activities: [], runs: [] })`.
- **"a retry after a crash…":** the last line becomes `expect(await reviewedAt(userId, run)).toBeNull()`.
- **"adds a maintenance block…":** drop `expect(out.status).toBe('done')`.
- **"regenerates from next Monday…":**
  `expect(out).toEqual({ status: 'nothing_to_review', applied: [...], activities: [] })` becomes
  `expect(out).toMatchObject({ applied: [{ step: 'regenerate', from_week: '2026-11-30' }], activities: [], runs: [] })`.
- **Add:**

```ts
    it('reports the steps it decided before a write fails (R20)', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-16', fitness: { ...FITNESS, date: '2026-11-15' } })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-16', today: '2026-11-16', timezone: TZ, now: at('2026-11-16T06:00:00Z') })
        const progress = { applied: [] as Awaited<ReturnType<typeof applyReconcile>>['applied'] }
        // Every running_workouts update now writes an impossible date, so the first write (the missed one) fails (22007).
        const realFrom = user.from.bind(user)
        const spy = vi.spyOn(user, 'from').mockImplementation((table: string) => {
            const builder = realFrom(table)
            if (table === 'running_workouts') {
                const realUpdate = builder.update.bind(builder)
                vi.spyOn(builder, 'update').mockImplementation(() => realUpdate({ week_start: 'not a date' }))
            }
            return builder
        })
        try {
            await expect(applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z'), progress }))
                .rejects.toThrow(/^running_workouts missed: /)
            expect(progress.applied.filter(s => s.step === 'missed')).toHaveLength(3)
        } finally {
            spy.mockRestore()
        }
    })
```

Add `vi` to the file's vitest import. With no run, the week of 16 November ends unmatched, so its
three workouts are decided missed. The missed write is the first update and fails, and the error
names the step.

- [ ] **Step 5: Write `review.ts`**

`src/utils/running/coach/review.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { isTreadmillSport } from '@/utils/garmin/sports'
import type { CallResult } from '@/utils/planner/agent/call'
import type { ValidationResult } from '@/utils/planner/agent/types'
import { MAX_REVIEW_RUNS } from '@/utils/running/plan/constants'
import { SOFTENED_PREFIX } from '@/utils/running/plan/render'
import type { RunningPlanRow, WorkoutActual } from '@/utils/running/plan/types'
import { buildZones, effectiveHr } from '@/utils/running/plan/zones'
import { applyReviewOps, stampReviewed, writeRunSignals } from './apply-ops'
import type { ReviewRun } from './apply-reconcile'
import { buildReviewBrief, type ReviewBrief, type ReviewedRun } from './brief'
import { reviewTransport, reviewWithCoach } from './call'
import { historySessions, referenceFor } from './history'
import { planReviewOps, validateReviewOps, type AppliedOp, type ReviewContext } from './ops'
import type { ReviewOutput } from './ops-schema'
import { loadReviewData, loadUnreviewedMissedIds, type ReviewSession } from './review-load'
import { runSignals, type RunSignals } from './signals'

/**
 * The review (running plan spec §7.1, §7.3–§7.7, §11; Wave 3). It runs after
 * the reconcile's code steps. With something to review it does five things:
 * - computes each run's signals and writes them onto the workout (R10);
 * - builds the brief;
 * - makes one Claude call in its slice, when the slice and the Morning
 *   Coach's reserve fit (R17);
 * - applies the checked operations (R15, R16);
 * - stamps what it covered according to its status (R19).
 * A thrown read or write propagates; the stage records failed_retryable.
 */

/** §3.2: the review's slice, and what it must leave the Morning Coach (one full attempt plus one minimum retry). */
export const REVIEW_SLICE_MS = 60_000
export const COACH_RESERVE_MS = 140_000
/** §7.7. */
export const REVIEW_FAILED_SUMMARY = "The review couldn't adjust the plan; it stands as it was."

export type ReviewStatus = 'nothing_to_review' | 'skipped_budget' | 'done' | 'failed_retryable' | 'failed_final'

export type ReviewOutcome = {
    status: ReviewStatus
    summary: string | null
    applied: AppliedOp[]
    signals: { garmin_activity_id: number; signals: RunSignals }[] | null
    brief: ReviewBrief | null
    output: ReviewOutput | null
    violations: string[] | null
    model: string | null
    input_tokens: number | null
    output_tokens: number | null
    error: string | null
    warnings: string[]
}

export type ReviewArgs = {
    /** The plan as the reconcile left it. */
    plan: RunningPlanRow
    runs: readonly ReviewRun[]
    today: string
    timezone: string
    /** The Morning Coach's run deadline (ms). */
    deadline: number
    now: () => Date
}

export type ReviewDeps = {
    loadMissed: typeof loadUnreviewedMissedIds
    load: typeof loadReviewData
    call: (brief: ReviewBrief, validate: (output: ReviewOutput) => ValidationResult, deadline: number) => Promise<CallResult<ReviewOutput>>
    writeSignals: typeof writeRunSignals
    apply: typeof applyReviewOps
    stamp: typeof stampReviewed
}

export function defaultReviewDeps(): ReviewDeps {
    const transport = reviewTransport()
    return {
        loadMissed: loadUnreviewedMissedIds,
        load: loadReviewData,
        call: (brief, validate, deadline) => reviewWithCoach({ transport, brief, validate, deadline }),
        writeSignals: writeRunSignals,
        apply: applyReviewOps,
        stamp: stampReviewed,
    }
}

const NOTHING: Omit<ReviewOutcome, 'status'> = {
    summary: null, applied: [], signals: null, brief: null, output: null, violations: null,
    model: null, input_tokens: null, output_tokens: null, error: null, warnings: [],
}

/** R11: the session a run was placed in: the one on its day, else the latest. */
function sessionFor(sessions: readonly ReviewSession[], workoutId: string, date: string): ReviewSession | null {
    const linked = sessions.filter(s => s.running_workout_id === workoutId)
    return linked.find(s => s.planned_date === date) ?? [...linked].sort((a, b) => (a.planned_date < b.planned_date ? 1 : -1))[0] ?? null
}

const isSoftened = (session: ReviewSession) => session.intensity === 'easy' && (session.notes ?? '').startsWith(SOFTENED_PREFIX)

/** R10: a run's facts on its workout's actual. */
export function withSignals(actual: WorkoutActual | null, signals: RunSignals): WorkoutActual {
    const base: WorkoutActual = actual ?? { distance_km: null, moving_seconds: null, pace_s_per_km: null, avg_hr: null, flags: [] }
    return { ...base, flags: [...signals.flags], pace_at_hr: signals.pace_at_hr, work_source: signals.work_source, softened: signals.softened }
}

export async function runReview(
    supabase: SupabaseClient,
    userId: string,
    args: ReviewArgs,
    deps: ReviewDeps = defaultReviewDeps(),
): Promise<ReviewOutcome> {
    const missedIds = await deps.loadMissed(supabase, userId, args.plan.id)
    if (args.runs.length === 0 && missedIds.length === 0) return { ...NOTHING, status: 'nothing_to_review' }

    const data = await deps.load(supabase, userId, {
        plan: args.plan, today: args.today, timezone: args.timezone, exclude: args.runs.map(r => r.garmin_activity_id),
    })
    const hr = effectiveHr(args.plan.hr, data.restingMedian)
    const zones = buildZones(args.plan.fitness.vdot, hr, data.lastTime)
    const references = historySessions(data.history)
    const byId = new Map(data.workouts.map(w => [w.id, w]))

    const reviewed: ReviewedRun[] = args.runs.map(run => {
        const workout = run.workout_id ? byId.get(run.workout_id) ?? null : null
        const session = workout ? sessionFor(data.sessions, workout.id, run.date) : null
        const softened = session !== null && isSoftened(session)
        const kind = workout?.kind
        const reference = !softened && (kind === 'tempo' || kind === 'intervals')
            ? referenceFor(references, kind, isTreadmillSport(run.sport) ? 'treadmill' : 'outdoor', run.date)
            : null
        const signals = runSignals({
            laps: run.laps, sport: run.sport, distance_km: run.distance_km, workout,
            softened: softened ? { duration_minutes: session!.duration_minutes ?? workout!.est_minutes } : null,
            hr: zones.hr, paces: zones.paces, reference,
        })
        return { garmin_activity_id: run.garmin_activity_id, date: run.date, sport: run.sport, workout, softened, laps: run.laps, signals }
    })

    // R10: the facts go onto the workouts first, whatever the call does; the evidence (R12) reads them.
    const updates = reviewed
        .filter((r): r is ReviewedRun & { workout: NonNullable<ReviewedRun['workout']> } => r.workout !== null)
        .map(r => ({ workout_id: r.workout.id, actual: withSignals(r.workout.actual, r.signals) }))
    await deps.writeSignals(supabase, userId, updates, args.now().toISOString())
    const actualOf = new Map(updates.map(u => [u.workout_id, u.actual]))
    const workouts = data.workouts.map(w => (actualOf.has(w.id) ? { ...w, actual: actualOf.get(w.id)! } : w))

    const ctx: ReviewContext = {
        today: args.today, plan: args.plan, hr, volume: data.volume, lastTime: data.lastTime, workouts,
        sessions: data.sessions.map(s => ({ planned_date: s.planned_date, running_workout_id: s.running_workout_id })),
    }
    const missed = new Set(missedIds)
    const newest = [...reviewed]
        .sort((a, b) => (a.date === b.date ? b.garmin_activity_id - a.garmin_activity_id : a.date < b.date ? 1 : -1))
        .slice(0, MAX_REVIEW_RUNS)
    const brief = buildReviewBrief({ ctx, timezone: args.timezone, runs: newest, missed: workouts.filter(w => missed.has(w.id)), readiness: data.readiness })
    const base = { ...NOTHING, signals: reviewed.map(r => ({ garmin_activity_id: r.garmin_activity_id, signals: r.signals })), brief }

    const started = args.now().getTime()
    if (args.deadline - started < REVIEW_SLICE_MS + COACH_RESERVE_MS) return { ...base, status: 'skipped_budget' }

    const result = await deps.call(brief, output => validateReviewOps(output, ctx), started + REVIEW_SLICE_MS)
    const usage = { model: result.model, input_tokens: result.inputTokens, output_tokens: result.outputTokens }
    const covered = { activities: args.runs.map(r => r.garmin_activity_id), missed: missedIds }
    if (result.kind === 'transient' || result.kind === 'error') return { ...base, ...usage, status: 'failed_retryable', error: result.error }
    if (result.kind === 'invalid') {
        await deps.stamp(supabase, userId, covered, args.now().toISOString())
        return { ...base, ...usage, status: 'failed_final', summary: REVIEW_FAILED_SUMMARY, violations: result.violations }
    }

    const done = await deps.apply(supabase, userId, ctx, planReviewOps(result.value, ctx), args.now().toISOString())
    await deps.stamp(supabase, userId, covered, args.now().toISOString())
    return {
        ...base,
        ...usage,
        status: 'done',
        summary: result.value.assessment,
        output: result.value,
        applied: done.applied,
        violations: result.firstViolations.length > 0 ? result.firstViolations : null,
        warnings: done.warning ? [done.warning] : [],
    }
}
```

- [ ] **Step 6: Run the review tests**

Run: `npx vitest run src/utils/running/coach/review.test.ts src/utils/running/coach/apply-reconcile.test.ts`
Expected: PASS.

- [ ] **Step 7: Wire the stage (`run.ts`)**

In `src/utils/running/coach/run.ts`:
- **Opening comment.** Replace "Wave 2a: it syncs laps, … Wave 3 adds the review call. With no plan
  the row records `no_plan`; with nothing new, `nothing_to_review`; otherwise `done`." with:
  "It syncs laps, reads the plan, fetches Garmin's HR inputs into it, applies the reconcile's code
  steps (§7.2) and runs the review (§7.3–§7.7). Its row records the review's status, or `no_plan`.
  Its slices end COACH_RESERVE_MS before the Morning Coach's deadline (§3.2, Wave 3 R17)."
- **Imports.** Add:

```ts
import type { ReviewBrief } from './brief'
import type { AppliedOp } from './ops'
import type { ReviewOutput } from './ops-schema'
import { COACH_RESERVE_MS, runReview, type ReviewOutcome } from './review'
import type { RunSignals } from './signals'
```

- **Types.** `RunningCoachArgs` gains:

```ts
    /** The Morning Coach's run deadline (ms): the stage's slices end COACH_RESERVE_MS before it (R17). */
    deadline: number
```

  `RunningCoachResult.summary`'s comment becomes `/** The review's summary (§7.7), or null. */`.
  `RunningCoachDeps` gains `review: typeof runReview`. `DEFAULT_DEPS` becomes
  `{ syncLaps, fetchHrInputs, applyReconcile, review: (supabase, userId, args) => runReview(supabase, userId, args) }`.
- **`ReviewRecord`.** `applied` becomes `(AppliedStep | AppliedOp)[]`, and it gains:

```ts
    summary: string | null
    signals: ReviewOutcome['signals']
    brief: ReviewBrief | null
    output: ReviewOutput | null
    violations: string[] | null
    model: string | null
    input_tokens: number | null
    output_tokens: number | null
```

  `RunSignals` is reached through `ReviewOutcome['signals']`; drop that import if it ends up unused.
- **The body of `runRunningCoach`.** Replace it with:

```ts
    const startedAt = stageClock(args.now)
    const now = () => stageClock(args.now)
    // R17: no slice of the stage runs into the Morning Coach's reserve.
    const slice = (ms: number) => Math.min(startedAt.getTime() + ms, args.deadline - COACH_RESERVE_MS)
    const warnings: string[] = []
    let status: RunningReviewStatus = 'no_plan'
    let error: string | null = null
    let activities: number[] = []
    let review: ReviewOutcome | null = null
    // R20: the reconcile's decided steps, recorded even when it throws.
    const progress: { applied: AppliedStep[] } = { applied: [] }

    try {
        try {
            // a. Laps. The stage saves the tokens itself, below.
            if (args.client) {
                const laps = await deps.syncLaps(supabase, userId, args.client, { deadline: slice(LAP_SYNC_SLICE_MS), now, persistTokens: false })
                warnings.push(...laps.warnings)
                if (laps.error) warnings.push(`laps: ${laps.error}`)
            } else {
                warnings.push('laps: skipped, the Garmin sync did not complete')
            }

            // b. The plan. Without one only the laps sync (§7.1).
            let plan = await readPlan(supabase, userId)
            if (plan) {
                // HR inputs (§4.4): a manual value is never overwritten; a failure is a warning.
                // A change is applied in memory here and stored after the reconcile.
                let hrChanged = false
                let fetchedHr: GarminHrValues | null = null
                if (args.client) {
                    const hr = await deps.fetchHrInputs(args.client, { deadline: slice(LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS), now })
                    warnings.push(...hr.warnings)
                    const merged = mergeGarminHr(plan.hr, hr.values)
                    if (merged.changed) {
                        plan = { ...plan, hr: merged.hr }
                        hrChanged = true
                        fetchedHr = hr.values
                    }
                }

                // c. The code steps (§7.2).
                const outcome = await deps.applyReconcile(supabase, userId, {
                    plan, today: args.today, timezone: args.timezone, hrChanged, now, progress,
                })
                activities = outcome.activities

                // d. The HR is stored only after the reconcile, so a throw before it re-detects the change next
                // morning. It is merged onto a fresh read: the Running tab's fitness save also writes
                // running_plans.hr, and a manual value saved meanwhile must survive (Wave 2b B9).
                if (fetchedHr) {
                    const current = await supabase.from('running_plans').select('hr').eq('user_id', userId).eq('id', plan.id).maybeSingle()
                    if (current.error) {
                        warnings.push(`hr: running_plans read: ${current.error.code}`)
                    } else if (current.data) {
                        const merged = mergeGarminHr((current.data.hr ?? {}) as HrInputs, fetchedHr)
                        if (merged.changed) {
                            const { error: hrError } = await supabase
                                .from('running_plans')
                                .update({ hr: merged.hr, updated_at: now().toISOString() })
                                .eq('user_id', userId)
                                .eq('id', plan.id)
                            if (hrError) warnings.push(`hr: running_plans update: ${hrError.code}`)
                        }
                    }
                }

                // e. The review (§7.1, §7.3–§7.7). It stamps what it covered by its own status (§11, R19).
                review = await deps.review(supabase, userId, {
                    plan: outcome.plan, runs: outcome.runs, today: args.today, timezone: args.timezone, deadline: args.deadline, now,
                })
                status = review.status
                warnings.push(...review.warnings)
            }
        } finally {
            if (args.client) {
                try {
                    await new SupabaseTokenStore(supabase, userId).save(args.client.dumps())
                } catch (err) {
                    const message = err instanceof Error && err.message.startsWith('garmin_credentials') ? err.message : 'save failed'
                    warnings.push(`tokens: ${message}`)
                }
            }
        }
    } catch (err) {
        status = 'failed_retryable'
        error = stageError(err)
        console.error('Running Coach stage failed:', error)
    }

    const reviewId = await recordReview(supabase, userId, {
        planner_run_id: args.plannerRunId,
        run_date: args.today,
        status,
        activities,
        applied: [...progress.applied, ...(review?.applied ?? [])],
        warnings,
        error: error ?? review?.error ?? null,
        started_at: startedAt.toISOString(),
        finished_at: now().toISOString(),
        summary: review?.summary ?? null,
        signals: review?.signals ?? null,
        brief: review?.brief ?? null,
        output: review?.output ?? null,
        violations: review?.violations ?? null,
        model: review?.model ?? null,
        input_tokens: review?.input_tokens ?? null,
        output_tokens: review?.output_tokens ?? null,
    })
    return { status, reviewId, summary: review?.summary ?? null, warnings }
```

Then, in `src/utils/planner/agent/run.ts`, the `runningCoach` call's argument gains `deadline,` (the
`deadline` constant computed at the top of `runMorningPlanner`). Its comment's "and, from Wave 3,
reviews runs" becomes "and reviews runs".

- [ ] **Step 8: Update the stage's tests**

In `src/utils/running/coach/run.test.ts`:
- **Imports.** Add `import type { runReview, ReviewOutcome } from './review'` and
  `import type { ApplyReconcileResult } from './apply-reconcile'`.
- **`args`.** It becomes
  `({ client, plannerRunId, today: '2026-11-19', timezone: 'Europe/Helsinki', now, deadline: start.getTime() + 260_000 })`.
- **Helpers.** Add above `function deps`:

```ts
    const NOTHING: ReviewOutcome = {
        status: 'nothing_to_review', summary: null, applied: [], signals: null, brief: null, output: null, violations: null,
        model: null, input_tokens: null, output_tokens: null, error: null, warnings: [],
    }
    const reviewing = (over: Partial<ReviewOutcome> = {}) => vi.fn<typeof runReview>().mockResolvedValue({ ...NOTHING, ...over })
    const reconciled = (over: Partial<ApplyReconcileResult> = {}) =>
        vi.fn<typeof applyReconcile>().mockImplementation(async (_s, _u, opts) => ({ applied: [], activities: [], runs: [], plan: opts.plan, ...over }))
```

- **`deps`.** Its default `applyReconcile` becomes `reconciled()`, and it gains `review: reviewing()`.
- **"fetches HR into the plan…":**
  - `applyReconcile: vi.fn<typeof applyReconcile>().mockResolvedValue({ status: 'done', applied: [{ step: 'unplanned', garmin_activity_id: 7 }], activities: [7] })`
    becomes `applyReconcile: reconciled({ applied: [{ step: 'unplanned', garmin_activity_id: 7 }], activities: [7] })`;
  - add `review: reviewing({ status: 'done' })`.
- **"keeps the reconcile's status when the HR write then fails…":** the `applyReconcile` becomes
  `reconciled()`, and add `review: reviewing({ status: 'done' })`. Rename the test to "keeps the
  review's status when the HR write then fails, and says so in a warning".
- **"merges Garmin HR onto a fresh read…":** the `mockImplementation` returns
  `{ applied: [], activities: [], runs: [], plan: opts.plan }`. That needs the third argument:
  `async (_s, _u, opts) => { … }`. Add `review: reviewing({ status: 'done' })`.
- **Append inside `describe('with a plan', …)`:**

```ts
        it('hands the review the reconciled plan and runs, and records what it did', async () => {
            const fresh = await makeUser(true)
            const run = { garmin_activity_id: 7, date: '2026-11-18', sport: 'running', distance_km: 8, laps: [], workout_id: null }
            const applied = [{ step: 'op' as const, op: 'cutback_next_week' as const, week: '2026-11-23' }]
            const d = deps({
                applyReconcile: reconciled({ applied: [{ step: 'unplanned', garmin_activity_id: 7 }], activities: [7], runs: [run] }),
                review: reviewing({ status: 'done', summary: 'A good week.', applied, model: 'claude-opus-5-5', input_tokens: 900, output_tokens: 200, violations: ['x'] }),
            })
            const result = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), d)

            const call = vi.mocked(d.review).mock.calls[0][2]
            expect(call).toMatchObject({ runs: [run], today: '2026-11-19', deadline: start.getTime() + 260_000 })
            expect(call.plan.user_id).toBe(fresh.userId)
            expect(result).toMatchObject({ status: 'done', summary: 'A good week.' })
            const row = await admin.from('running_reviews').select('status, applied, summary, model, input_tokens, output_tokens, violations').eq('id', result.reviewId!).single()
            expect(row.data).toEqual({
                status: 'done', applied: [{ step: 'unplanned', garmin_activity_id: 7 }, ...applied], summary: 'A good week.',
                model: 'claude-opus-5-5', input_tokens: 900, output_tokens: 200, violations: ['x'],
            })
        })

        it('ends every slice 140 s before the Morning Coach\'s deadline (R17)', async () => {
            const d = deps()
            const tight = { ...args(withPlan.plannerRunId, new GarminClient()), deadline: start.getTime() + 150_000 }
            await runRunningCoach(withPlan.user, withPlan.userId, tight, d)
            expect(vi.mocked(d.syncLaps).mock.calls[0][3]).toMatchObject({ deadline: start.getTime() + 10_000 })
            expect(vi.mocked(d.fetchHrInputs).mock.calls[0][1]).toMatchObject({ deadline: start.getTime() + 10_000 })
        })

        it('records the steps the reconcile decided when it then throws (R20)', async () => {
            const d = deps({
                applyReconcile: vi.fn<typeof applyReconcile>().mockImplementation(async (_s, _u, opts) => {
                    opts.progress!.applied = [{ step: 'missed', workout_id: 'w1' }]
                    throw new Error('running_workouts missed: 23514')
                }),
            })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(d.review).not.toHaveBeenCalled()
            expect(await reviewRow(result.reviewId!)).toMatchObject({
                status: 'failed_retryable', error: 'running_workouts missed: 23514', applied: [{ step: 'missed', workout_id: 'w1' }],
            })
        })

        it('records a review that throws as failed_retryable, by its step', async () => {
            const d = deps({ review: vi.fn<typeof runReview>().mockRejectedValue(new Error('running_workouts signals: 42501')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'running_workouts signals: 42501' })
            expect(save).toHaveBeenCalledTimes(1)
        })
```

In `src/utils/planner/agent/run.test.ts`, in the test that asserts
`expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client, plannerRunId: result.runId, timezone: 'Europe/Helsinki' }))`,
add after it:

```ts
        // R17: the stage gets the run deadline and keeps its slices out of the Morning Coach's reserve.
        expect(vi.mocked(d.runningCoach).mock.calls[0][2].deadline).toBe(d.now().getTime() + RUN_BUDGET_MS - APPLY_RESERVE_MS)
```

Import `RUN_BUDGET_MS` and `APPLY_RESERVE_MS` from `./run` if the file does not already. If `d.now`
in that test does not return the run's start, use the start time the test's `deps('09:00')` builds.

- [ ] **Step 9: Run everything the stage touches**

Run: `npx vitest run src/utils/running src/utils/planner`
Expected: PASS, with the stack up.

- [ ] **Step 10: Commit**

```bash
npx tsc --noEmit && npm run lint
git add src/utils/running src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
git commit -m "feat(running): the Running Coach stage reviews the runs"
```

---

## Task 15: The review on the tab's view model, and a result asked for per distance

**Files:**
- Create: `src/utils/running/tab/review.ts`, `src/utils/running/tab/review.test.ts`
- Modify: `src/utils/running/tab/view.ts`, `src/utils/running/tab/load.ts`
- Test: `src/utils/running/tab/view.test.ts`, `src/utils/running/tab/load.test.ts`

**Interfaces:**
- Consumes: `AppliedStep` (`coach/reconcile.ts`), `AppliedOp` (Task 10), `formatKm`, `dayLabel`
  (`tab/format.ts`).
- Produces:
  - `type ReviewRow = { status: string; summary: string | null; applied: (AppliedStep | AppliedOp)[]; started_at: string }`;
  - `type ReviewView = { when: string | null; summary: string | null; changes: string[]; status: string | null } | null`;
  - `REVIEW_STATUS_LINE`, `stepWords(step, workoutOf)`, `reviewView(rows, workouts, timezone)`;
  - `ViewInput` gains `reviews: readonly ReviewRow[]` and `timezone: string`;
  - `RunningView` gains `review: ReviewView`;
  - `FormView.needsResult` becomes `Record<RaceDistance, boolean>`.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/tab/review.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { REVIEW_STATUS_LINE, reviewView, stepWords, type ReviewRow } from './review'

const TZ = 'Europe/Helsinki'
const WORKOUTS = [{ id: 'w1', title: '4×4 min', week_start: '2026-11-09' }]
const workoutOf = (id: string) => WORKOUTS.find(w => w.id === id) ?? null
const row = (over: Partial<ReviewRow>): ReviewRow => ({ status: 'done', summary: 'A good week.', applied: [], started_at: '2026-11-21T06:14:00Z', ...over })

describe('stepWords (R22)', () => {
    it('words each operation', () => {
        expect(stepWords({ step: 'op', op: 'ease_workout', workout_id: 'w', to: 'easy', from_title: '4×4 min', distance_km: null, week_start: '2026-11-23', scheduled: '2026-11-26' }, workoutOf))
            .toBe("Eased Thursday's 4×4 min to an easy run")
        expect(stepWords({ step: 'op', op: 'ease_workout', workout_id: 'w', to: 'easy', from_title: '4×4 min', distance_km: null, week_start: '2026-11-30', scheduled: null }, workoutOf))
            .toBe('Eased 4×4 min (week of 30 Nov) to an easy run')
        expect(stepWords({ step: 'op', op: 'ease_workout', workout_id: 'w', to: 'shorter', from_title: 'Long run 14 km', distance_km: 12, week_start: '2026-11-23', scheduled: '2026-11-29' }, workoutOf))
            .toBe("Shortened Sunday's Long run 14 km to 12 km")
        expect(stepWords({ step: 'op', op: 'hold_progression', weeks: 2, until_week: '2026-11-30' }, workoutOf)).toBe('Held your volume and long run for 2 weeks')
        expect(stepWords({ step: 'op', op: 'hold_progression', weeks: 1, until_week: '2026-11-23' }, workoutOf)).toBe('Held your volume and long run for a week')
        expect(stepWords({ step: 'op', op: 'cutback_next_week', week: '2026-11-30' }, workoutOf)).toBe('Made the week of 30 Nov a cutback week')
        expect(stepWords({ step: 'op', op: 'adjust_fitness', vdot_from: 45, vdot_to: 44 }, workoutOf)).toBe('Paces slowed by 1 VDOT point')
        expect(stepWords({ step: 'op', op: 'adjust_fitness', vdot_from: 45, vdot_to: 45.5 }, workoutOf)).toBe('Paces sped up by 0.5 VDOT points')
    })

    it('words the code steps worth showing, and none of the rest', () => {
        expect(stepWords({ step: 'reanchor', garmin_activity_id: 1, source: 'time_trial', vdot_from: 44, vdot_to: 45.2 }, workoutOf)).toBe('New fitness from your time trial: VDOT 44 → 45.2')
        expect(stepWords({ step: 'reanchor', garmin_activity_id: 1, source: 'race', vdot_from: 45.2, vdot_to: 46 }, workoutOf)).toBe('New fitness from your race: VDOT 45.2 → 46')
        expect(stepWords({ step: 'reanchor_skipped', garmin_activity_id: 1, reason: 'implausibly slow' }, workoutOf)).toBe("Your time trial didn't change your fitness: it was far slower than your current fitness")
        expect(stepWords({ step: 'reanchor_skipped', garmin_activity_id: 1, reason: 'already anchored' }, workoutOf)).toBeNull()
        expect(stepWords({ step: 'detraining', garmin_activity_id: 1, gap_days: 16, factor: 0.97, vdot_from: 45, vdot_to: 43.7 }, workoutOf)).toBe('Paces eased after 16 days without running: VDOT 45 → 43.7')
        expect(stepWords({ step: 'missed', workout_id: 'w1' }, workoutOf)).toBe('Missed: 4×4 min (week of 9 Nov)')
        expect(stepWords({ step: 'missed', workout_id: 'gone' }, workoutOf)).toBe('Missed a run')
        expect(stepWords({ step: 'held', garmin_activity_id: 1, reason: 'race_day' }, workoutOf)).toBe('Waiting for the day after the race to record your race-day runs')
        expect(stepWords({ step: 'maintenance', reason: 'race_completed', start_week: '2026-11-30' }, workoutOf)).toBe('Race recorded. Your maintenance plan starts Mon 30 Nov')
        expect(stepWords({ step: 'maintenance', reason: 'race_missed', start_week: '2026-11-30' }, workoutOf)).toBe("Your race wasn't recorded. Your maintenance plan starts Mon 30 Nov")
        for (const step of [
            { step: 'match', garmin_activity_id: 1, workout_id: 'w1', via: 'week' },
            { step: 'unplanned', garmin_activity_id: 1 },
            { step: 'regenerate', from_week: '2026-11-30' },
            { step: 'extend', from_week: '2026-11-30' },
        ] as const) expect(stepWords(step, workoutOf)).toBeNull()
    })
})

describe('reviewView (§9.2 item 3, R21)', () => {
    it('is null before any review ran', () => {
        expect(reviewView([], WORKOUTS, TZ)).toBeNull()
    })

    it('shows the latest review that ran: when, its summary, and what changed, each once', () => {
        const held = { step: 'held' as const, garmin_activity_id: 1, reason: 'race_day' as const }
        const view = reviewView([row({ applied: [{ step: 'match', garmin_activity_id: 1, workout_id: 'w1', via: 'week' }, held, held, { step: 'missed', workout_id: 'w1' }] })], WORKOUTS, TZ)
        expect(view).toEqual({
            when: 'Sat 21 Nov, 08:14',
            summary: 'A good week.',
            changes: ['Waiting for the day after the race to record your race-day runs', 'Missed: 4×4 min (week of 9 Nov)'],
            status: null,
        })
    })

    it('adds a status line when a later run was skipped or failed, and shows only that before any review ran', () => {
        const rows = [row({ status: 'failed_retryable', summary: null, started_at: '2026-11-22T06:10:00Z' }), row({})]
        expect(reviewView(rows, WORKOUTS, TZ)).toMatchObject({ summary: 'A good week.', status: REVIEW_STATUS_LINE.failed_retryable })
        expect(reviewView([row({ status: 'skipped_budget', summary: null })], WORKOUTS, TZ)).toEqual({
            when: null, summary: null, changes: [], status: REVIEW_STATUS_LINE.skipped_budget,
        })
    })

    it('shows a review that could not adjust the plan by its own summary', () => {
        const summary = "The review couldn't adjust the plan; it stands as it was."
        expect(reviewView([row({ status: 'failed_final', summary })], WORKOUTS, TZ)).toMatchObject({ summary, changes: [], status: null })
    })
})
```

In `src/utils/running/tab/view.test.ts`:
- The `input` helper gains `reviews: [], timezone: 'Europe/Helsinki',` in its defaults.
- In "with no plan, only the form…", the first expectation's object gains `review: null,`. Its
  `form.needsResult: true` becomes `needsResult: { '5k': true, '10k': true, half: true }`, and
  `expect(buildRunningView(input({ plan: null, predictor })).form.needsResult).toBe(false)` becomes
  `.toEqual({ '5k': false, '10k': false, half: false })`.
- Append:

```ts
describe('buildRunningView: the result asked for, per distance (R23)', () => {
    it('asks only for the distances Garmin has no prediction for, and never once a plan exists', () => {
        const predictor = { date: '2026-11-24', race_pred_5k_seconds: null, race_pred_10k_seconds: 2700, race_pred_half_seconds: 6000 }
        expect(buildRunningView(input({ plan: null, predictor })).form.needsResult).toEqual({ '5k': true, '10k': false, half: false })
        expect(buildRunningView(input({ predictor: null })).form.needsResult).toEqual({ '5k': false, '10k': false, half: false })
    })
})

describe('buildRunningView: the latest review (§9.2 item 3)', () => {
    it('shows the latest review with its changes worded against the plan\'s workouts', () => {
        const rows = [workout('w1', '2026-11-16', 1, 'tempo', 9.5, { status: 'missed' })]
        const reviews = [{ status: 'done', summary: 'You missed the 3×10.', applied: [{ step: 'missed' as const, workout_id: 'w1' }], started_at: '2026-11-25T06:14:00Z' }]
        expect(buildRunningView(input({ workouts: rows, reviews })).review).toEqual({
            when: 'Wed 25 Nov, 08:14', summary: 'You missed the 3×10.', changes: ['Missed: tempo 9.5 (week of 16 Nov)'], status: null,
        })
        expect(buildRunningView(input({ plan: null, reviews })).review).toBeNull()
    })
})
```

In `src/utils/running/tab/load.test.ts`, in the test that builds a view for a user with a plan,
insert one `running_reviews` row with the admin client:
`{ user_id, run_date: '<that test's today>', status: 'done', summary: 'Fine.', applied: [], started_at: '<that day>T06:00:00Z' }`.
Then assert `expect(view.review).toMatchObject({ summary: 'Fine.', changes: [] })`. If no test there
builds a view with a plan, add one alongside the file's existing pattern, with the same seeding
helpers.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/tab`
Expected: FAIL, because `./review` does not exist and the view has no `review`.

- [ ] **Step 3: Implement `tab/review.ts`**

`src/utils/running/tab/review.ts`:

```ts
import { format, parseISO } from 'date-fns'
import { formatInTimeZone } from 'date-fns-tz'
import type { AppliedOp } from '@/utils/running/coach/ops'
import type { AppliedStep } from '@/utils/running/coach/reconcile'
import { dayLabel, formatKm } from './format'

/**
 * The review card's words (running plan spec §9.2 item 3; Wave 3 R21, R22).
 * Pure. The card shows the latest review that ran (done or failed_final):
 * when it ran, its summary, and what changed in plain words. A status line
 * appears when a later run was skipped or failed.
 */

export type ReviewRow = { status: string; summary: string | null; applied: (AppliedStep | AppliedOp)[]; started_at: string }
export type ReviewView = { when: string | null; summary: string | null; changes: string[]; status: string | null } | null
type WorkoutRef = { id: string; title: string; week_start: string }

export const REVIEW_STATUS_LINE = {
    skipped_budget: "This morning's review ran out of time. It runs again when the coach next plans, or when you tap Review my run.",
    failed_retryable: "This morning's review couldn't finish. It runs again when the coach next plans, or when you tap Review my run.",
} as const

const REANCHOR_SKIPPED: Record<Extract<AppliedStep, { step: 'reanchor_skipped' }>['reason'], string | null> = {
    'no 5 km of laps': "Your time trial didn't change your fitness: its laps hold no 5 km stretch",
    'implausibly slow': "Your time trial didn't change your fitness: it was far slower than your current fitness",
    'no result': "Your result didn't change your fitness: it couldn't be read",
    'newer anchor': "Your result didn't change your fitness: a newer one already sets it",
    'already anchored': null,
}

const weekOf = (week: string) => `week of ${format(parseISO(week), 'd MMM')}`
const vdot = (v: number) => String(Math.round(v * 10) / 10)
const points = (delta: number) => `${vdot(delta)} VDOT point${delta === 1 ? '' : 's'}`

function opWords(op: AppliedOp): string {
    switch (op.op) {
        case 'ease_workout': {
            const run = op.scheduled ? `${format(parseISO(op.scheduled), 'EEEE')}'s ${op.from_title}` : `${op.from_title} (${weekOf(op.week_start)})`
            return op.to === 'easy' ? `Eased ${run} to an easy run` : `Shortened ${run} to ${formatKm(op.distance_km ?? 0)}`
        }
        case 'hold_progression':
            return `Held your volume and long run for ${op.weeks === 1 ? 'a week' : `${op.weeks} weeks`}`
        case 'cutback_next_week':
            return `Made the ${weekOf(op.week)} a cutback week`
        case 'adjust_fitness': {
            const delta = Math.round((op.vdot_to - op.vdot_from) * 10) / 10
            return delta < 0 ? `Paces slowed by ${points(-delta)}` : `Paces sped up by ${points(delta)}`
        }
    }
}

/** R22: one applied step in plain words; null for the steps the card leaves out. */
export function stepWords(step: AppliedStep | AppliedOp, workoutOf: (id: string) => WorkoutRef | null): string | null {
    switch (step.step) {
        case 'op':
            return opWords(step)
        case 'reanchor':
            return `New fitness from your ${step.source === 'race' ? 'race' : 'time trial'}: VDOT ${vdot(step.vdot_from)} → ${vdot(step.vdot_to)}`
        case 'reanchor_skipped':
            return REANCHOR_SKIPPED[step.reason]
        case 'detraining':
            return `Paces eased after ${step.gap_days} days without running: VDOT ${vdot(step.vdot_from)} → ${vdot(step.vdot_to)}`
        case 'missed': {
            const workout = workoutOf(step.workout_id)
            return workout ? `Missed: ${workout.title} (${weekOf(workout.week_start)})` : 'Missed a run'
        }
        case 'held':
            return 'Waiting for the day after the race to record your race-day runs'
        case 'maintenance':
            return `${step.reason === 'race_completed' ? 'Race recorded.' : "Your race wasn't recorded."} Your maintenance plan starts ${dayLabel(step.start_week)}`
        default:
            return null
    }
}

/** `rows` newest first: the stage's rows that reviewed, failed or were skipped (the loader leaves out no_plan and nothing_to_review). */
export function reviewView(rows: readonly ReviewRow[], workouts: readonly WorkoutRef[], timezone: string): ReviewView {
    const latest = rows.find(r => r.status === 'done' || r.status === 'failed_final') ?? null
    const newest = rows[0]
    const pending = newest && (newest.status === 'skipped_budget' || newest.status === 'failed_retryable') && (!latest || newest.started_at > latest.started_at)
        ? newest.status
        : null
    if (!latest && !pending) return null
    const byId = new Map(workouts.map(w => [w.id, w]))
    const changes = latest ? [...new Set(latest.applied.map(s => stepWords(s, id => byId.get(id) ?? null)).filter((w): w is string => w !== null))] : []
    return {
        when: latest ? formatInTimeZone(latest.started_at, timezone, 'EEE d MMM, HH:mm') : null,
        summary: latest?.summary ?? null,
        changes,
        status: pending ? REVIEW_STATUS_LINE[pending] : null,
    }
}
```

- [ ] **Step 4: Put the review and the per-distance result on the view**

In `src/utils/running/tab/view.ts`:
- Import `reviewView`, `ReviewRow` and `ReviewView` from `./review`.
- `FormView.needsResult` becomes:

```ts
    /** Per distance: no plan, and no race prediction for it, so a result is required to start one (§9.2 empty states, R23). */
    needsResult: Record<RaceDistance, boolean>
```

- `RunningView` gains `review: ReviewView`. `ViewInput` gains:

```ts
    /** running_reviews rows that reviewed, failed or were skipped, newest first (R21). */
    reviews: readonly ReviewRow[]
    /** The planner's timezone, for when the review ran. */
    timezone: string
```

- In `formView`, `needsResult: input.plan === null && input.predictor === null,` becomes:

```ts
        needsResult: {
            '5k': input.plan === null && (input.predictor?.race_pred_5k_seconds ?? null) === null,
            '10k': input.plan === null && (input.predictor?.race_pred_10k_seconds ?? null) === null,
            half: input.plan === null && (input.predictor?.race_pred_half_seconds ?? null) === null,
        },
```

- In `buildRunningView`, the no-plan return gains `review: null,`, and the plan return gains
  `review: reviewView(input.reviews, input.workouts, input.timezone),`.

In `src/utils/running/tab/load.ts`, add:

```ts
/** The stage's rows that reviewed, failed or were skipped, newest first: the card needs the latest of each (R21). */
async function loadReviews(supabase: SupabaseClient, userId: string): Promise<ReviewRow[]> {
    const { data, error } = await supabase
        .from('running_reviews')
        .select('status, summary, applied, started_at')
        .eq('user_id', userId)
        .in('status', ['done', 'failed_final', 'skipped_budget', 'failed_retryable'])
        .order('started_at', { ascending: false })
        .limit(5)
    if (error) throw new Error(`running_reviews read: ${error.code}`)
    return (data ?? []) as ReviewRow[]
}
```

importing `ReviewRow` from `./review`. In `loadRunningView`:
- the no-plan `buildRunningView` call gains `reviews: [], timezone`;
- the plan branch's `Promise.all` gains `loadReviews(supabase, userId)`, destructured as `reviews`;
- that branch's `buildRunningView` call gains `reviews, timezone`.

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/running/tab`
Expected: PASS.

- [ ] **Step 6: Lint, commit**

`npx tsc --noEmit` now reports the client components that read `form.needsResult` as a boolean.
Leave them: Task 16 changes them. Run `npx vitest run src/utils/running/tab && npm run lint`, then:

```bash
git add src/utils/running/tab
git commit -m "feat(running): the Running tab's view carries the latest review"
```

---

## Task 16: The Latest review card, Review my run, and a goal bar that asks per distance

**Files:**
- Create: `src/app/plan/use-replan.ts`
- Create: `src/app/plan/running/review-card.tsx`, `src/app/plan/running/review-card.test.tsx`
- Modify: `src/app/plan/coach-card.tsx`, `src/app/plan/running/running-tab.tsx`, `src/app/plan/running/goal-bar.tsx`, `src/app/plan/page.tsx`
- Test: `src/app/plan/coach-card.test.tsx`, `src/app/plan/running/running-tab.test.tsx`, `src/app/plan/running/goal-bar.test.tsx`, `src/app/plan/running/status-card.test.tsx`

**Interfaces:**
- Consumes: `ReviewView` (Task 15), `ReplanResult` (`src/app/plan/action-types.ts`), `replanNow`.
- Produces:
  - `useReplan(onReplanAction): { isPending: boolean; outcome: { text: string; ok: boolean } | null; replan: () => void }`;
  - `REPLAN_THREW`;
  - `ReviewCard({ review, onReplanAction })`, `NO_REVIEW_YET`;
  - `RunningTab` gains `onReplanAction`;
  - `GoalBar.needsResult: Record<RaceDistance, boolean>`.

- [ ] **Step 1: Write the failing tests**

`src/app/plan/running/review-card.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { REPLAN_THREW } from '../use-replan'
import { NO_REVIEW_YET, ReviewCard } from './review-card'

const REVIEW = {
    when: 'Sat 21 Nov, 08:14',
    summary: 'A steady 3×10, a little hot on the second rep.',
    changes: ["Eased Thursday's 4×4 min to an easy run", 'Paces slowed by 1 VDOT point'],
    status: null,
}

describe('ReviewCard (§9.2 item 3, R21)', () => {
    it('shows when the review ran, its summary and what it changed', () => {
        render(<ReviewCard review={REVIEW} onReplanAction={vi.fn()} />)
        expect(screen.getByText('Latest review')).toBeInTheDocument()
        expect(screen.getByText('Sat 21 Nov, 08:14')).toBeInTheDocument()
        expect(screen.getByText(REVIEW.summary)).toBeInTheDocument()
        expect(screen.getAllByRole('listitem').map(li => li.textContent)).toEqual(REVIEW.changes)
    })

    it('says so before any review, and shows a skipped or failed run\'s status line', () => {
        const { rerender } = render(<ReviewCard review={null} onReplanAction={vi.fn()} />)
        expect(screen.getByText(NO_REVIEW_YET)).toBeInTheDocument()
        rerender(<ReviewCard review={{ when: null, summary: null, changes: [], status: "This morning's review couldn't finish." }} onReplanAction={vi.fn()} />)
        expect(screen.getByText("This morning's review couldn't finish.")).toBeInTheDocument()
        expect(screen.queryByText(NO_REVIEW_YET)).not.toBeInTheDocument()
    })

    it('runs Review my run with a pending state, then the outcome', async () => {
        let resolve: (value: { status: 'done'; message: string }) => void = () => {}
        const onReplanAction = vi.fn(() => new Promise<{ status: 'done'; message: string }>(r => { resolve = r }))
        render(<ReviewCard review={REVIEW} onReplanAction={onReplanAction} />)
        await userEvent.click(screen.getByRole('button', { name: 'Review my run' }))
        expect(screen.getByRole('button', { name: 'Reviewing…' })).toBeDisabled()
        resolve({ status: 'done', message: 'Your plan is updated.' })
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent('Your plan is updated.'))
        expect(screen.getByRole('button', { name: 'Review my run' })).toHaveClass('h-11')
    })

    it('says the coach could not be reached when the action throws, and stays on the page', async () => {
        render(<ReviewCard review={REVIEW} onReplanAction={vi.fn().mockRejectedValue(new Error('Failed to fetch'))} />)
        await userEvent.click(screen.getByRole('button', { name: 'Review my run' }))
        await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(REPLAN_THREW))
        expect(screen.getByRole('button', { name: 'Review my run' })).toBeEnabled()
    })
})
```

Append to `src/app/plan/coach-card.test.tsx` (add `import { REPLAN_THREW } from './use-replan'`):

```tsx
    it('says the coach could not be reached when Re-plan throws, instead of blanking the page (R21)', async () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn().mockRejectedValue(new Error('Failed to fetch'))} />)
        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        await waitFor(() => expect(screen.getByText(REPLAN_THREW)).toBeInTheDocument())
    })
```

In `src/app/plan/running/running-tab.test.tsx`:
- `FORM.needsResult` becomes `{ '5k': false, '10k': false, half: false }`.
- `EMPTY` gains `review: null`.
- `actions` gains `onReplanAction: vi.fn().mockResolvedValue({ status: 'done', message: 'Done.' })`.
- In "with a plan, shows the status card, this week and the plan overview, in that order", add after
  the headings line:

```tsx
        // The review card sits between the status card and This week (§9.2 order).
        const status = screen.getByText('Half marathon plan')
        const review = screen.getByText('Latest review')
        expect(status.compareDocumentPosition(review) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(review.compareDocumentPosition(screen.getByRole('heading', { name: 'This week' })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
        expect(screen.getByRole('button', { name: 'Review my run' })).toBeInTheDocument()
```

  Rename that test to "with a plan, shows the status card, the latest review, this week and the
  plan overview, in that order".

In `src/app/plan/running/status-card.test.tsx`, its form fixture's `needsResult: false` becomes
`needsResult: { '5k': false, '10k': false, half: false }`.

In `src/app/plan/running/goal-bar.test.tsx`:
- Add the constants:

```tsx
const NONE = { '5k': false, '10k': false, half: false }
const ALL = { '5k': true, '10k': true, half: true }
```

- `renderBar`'s `needsResult={false}` becomes `needsResult={NONE}`.
- Both `renderBar({ needsResult: true })` become `renderBar({ needsResult: ALL })`.
- Append:

```tsx
    it('asks for a result for a distance Garmin has no prediction for, and requires it only there (R23)', async () => {
        const { onSaveGoalAction, onStartMaintenanceAction } = renderBar({ needsResult: { '5k': true, '10k': false, half: false } })
        const user = userEvent.setup()
        // Half is chosen and predicted: no result asked for yet.
        expect(screen.queryByRole('group', { name: 'Recent result' })).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: '5K' }))
        expect(screen.getByRole('group', { name: 'Recent result' })).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(screen.getByText("Enter a recent result: there's no Garmin race prediction to start from.")).toBeInTheDocument()
        expect(onSaveGoalAction).not.toHaveBeenCalled()
        // No race anchors on the half, which Garmin predicts: it needs no result.
        await user.click(screen.getByRole('button', { name: 'Start maintenance plan' }))
        expect(onStartMaintenanceAction).toHaveBeenCalledWith({ result: null })
    })
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/app/plan`
Expected: FAIL. `use-replan` and `review-card` do not exist, and the goal bar reads a boolean.

- [ ] **Step 3: Write `use-replan.ts`, and use it in the Coach card**

`src/app/plan/use-replan.ts`:

```ts
'use client'

import { useState, useTransition } from 'react'
import type { ReplanResult } from './action-types'

export const REPLAN_THREW = 'Could not reach the coach. Check your connection and try again.'

/**
 * Re-plan now and Review my run (running plan spec §9.2 item 3; Wave 3 R21):
 * one pending state and one outcome. A thrown action (a dropped connection, a
 * stale action after a deploy) is a failed outcome, never Next's error screen.
 */
export function useReplan(onReplanAction: () => Promise<ReplanResult>) {
    const [isPending, startTransition] = useTransition()
    const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null)

    function replan() {
        setOutcome(null)
        startTransition(async () => {
            try {
                const result = await onReplanAction()
                setOutcome('error' in result ? { text: result.error, ok: false } : { text: result.message, ok: result.status === 'done' })
            } catch {
                setOutcome({ text: REPLAN_THREW, ok: false })
            }
        })
    }

    return { isPending, outcome, replan }
}
```

In `src/app/plan/coach-card.tsx`:
- remove `useState` and `useTransition` from the React import, and import `useReplan` from
  `./use-replan`;
- replace the two state lines and `handleReplan` with
  `const { isPending, outcome, replan } = useReplan(onReplanAction)`;
- change `onClick={handleReplan}` to `onClick={replan}`.

The JSX is otherwise unchanged.

- [ ] **Step 4: Write the review card**

`src/app/plan/running/review-card.tsx`:

```tsx
'use client'

import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import type { ReviewView } from '@/utils/running/tab/review'
import type { ReplanResult } from '../action-types'
import { useReplan } from '../use-replan'

export const NO_REVIEW_YET = 'No review yet. Your runs are reviewed each morning once they sync.'

type ReviewCardProps = {
    review: ReviewView
    onReplanAction: () => Promise<ReplanResult>
}

/**
 * The latest review (running plan spec §9.2 item 3; Wave 3 R21): when it ran,
 * its summary, what it changed, and a status line when a later run was
 * skipped or failed. Review my run is the page's Re-plan, which runs the
 * review first.
 */
export function ReviewCard({ review, onReplanAction }: ReviewCardProps) {
    const { isPending, outcome, replan } = useReplan(onReplanAction)
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">Latest review</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {review?.when && <p className="text-xs text-muted-foreground">{review.when}</p>}
                {review?.summary && <p className="text-sm leading-relaxed">{review.summary}</p>}
                {!review?.summary && !review?.status && <p className="text-sm text-muted-foreground">{NO_REVIEW_YET}</p>}
                {review && review.changes.length > 0 && (
                    <ul className="list-disc space-y-1 pl-5 text-sm">
                        {review.changes.map(change => <li key={change}>{change}</li>)}
                    </ul>
                )}
                {review?.status && <p className="text-xs text-destructive">{review.status}</p>}
                <Button type="button" variant="outline" className="h-11 w-full" onClick={replan} disabled={isPending}>
                    <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
                    {isPending ? 'Reviewing…' : 'Review my run'}
                </Button>
                {outcome && (
                    <p role="status" className={cn('text-sm', outcome.ok ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                        {outcome.text}
                    </p>
                )}
            </CardContent>
        </Card>
    )
}
```

- [ ] **Step 5: Place it, and pass the action down**

In `src/app/plan/running/running-tab.tsx`:
- import `ReviewCard` from `./review-card` and `ReplanResult` (type) from `../action-types`;
- `RunningTabProps` gains `onReplanAction: () => Promise<ReplanResult>`, and the component
  destructures it;
- between `<StatusCard … />` and `<ThisWeek … />`, add
  `<ReviewCard review={view.review} onReplanAction={onReplanAction} />`;
- the component's doc comment becomes: "The Running tab (running plan spec §9.2), top to bottom: the
  goal bar, the status card, the latest review, this week and the plan overview."

In `src/app/plan/page.tsx`, `<RunningTab … />` gains `onReplanAction={replanNow}`. `replanNow` is
already imported there.

- [ ] **Step 6: The goal bar asks per distance (R23)**

In `src/app/plan/running/goal-bar.tsx`:
- `GoalBarProps.needsResult` becomes:

```tsx
    /** Per distance: no plan and no race prediction for it, so a result is required (§9.2 empty states, R23). */
    needsResult: Record<RaceDistance, boolean>
```

- `validated` gains a second parameter, `required: boolean`. Its line
  `if (needsResult && toResult(result) === null) …` becomes
  `if (required && toResult(result) === null) found['result.seconds'] = NEEDS_RESULT_HINT`.
- Replace `resultToSend` with:

```tsx
    /** The result to send: only for an action whose anchor distance has no prediction. No race anchors on the half (§6.2). */
    const resultFor = (required: boolean): ManualResult | null => (required ? toResult(result) : null)
```

- In `saveGoal`:

```tsx
        const required = needsResult[distance]
        const payload = validated(goalSchema(today).safeParse({ distance, goal_seconds: toSeconds(time), race_date: raceDate ?? '', result: resultFor(required) }), required)
```

- In `startMaintenance`:

```tsx
        const required = needsResult.half
        const payload = validated(maintenanceSchema(today).safeParse({ result: resultFor(required) }), required)
```

- The fieldset's condition `{needsResult && <ResultFieldset … required />}` becomes
  `{(needsResult[distance] || needsResult.half) && <ResultFieldset … required />}`.

`running-tab.tsx` already passes `needsResult={view.form.needsResult}`, which is now the record.

- [ ] **Step 7: Run the tests, typecheck, lint**

Run: `npx vitest run src/app/plan src/utils/running/tab && npx tsc --noEmit && npm run lint`
Expected: PASS, with no type or lint errors. The coach-card test "runs Re-plan…" is known to be
flaky under full-suite load. If it fails only in a full run, rerun it alone before suspecting the
change (memory: coach-card test flaky).

- [ ] **Step 8: Commit**

```bash
git add src/app/plan
git commit -m "feat(running): the latest review on the Running tab, with Review my run"
```

---

## Task 17: Seed laps, an eased run and a done review for Ada

**Files:**
- Modify: `supabase/seed.sql` (the running-plan section, before `DROP TABLE seed_running_week;`)

**Interfaces:**
- Consumes: the seed's existing activities `9200000061` (this week's completed quality run, a 3×10)
  and `9200000052` (last week's completed long run). Their ids are `9200000000 + i * 10 + slot`.

- [ ] **Step 1: Update the section's opening comment**

In the comment that opens the "Running plan (Wave 2b)" section, replace the sentence
"No laps and no review row: the review card is Wave 3's." with:

```sql
-- Wave 3 (R27): this week's 3×10 has its structured laps and last week's
-- long run its 1 km auto-laps; this week's long run is eased to 10 km, and
-- today's done review describes both, so the Latest review card has
-- something to show.
```

- [ ] **Step 2: Add the seed rows**

Insert just before `DROP TABLE seed_running_week;`:

```sql
-- Wave 3 (R27). This week's 3×10, as the owner's structured session laps it (spike §8): warm-up, three
-- 10-minute reps each split by the 1 km auto-lap, 2-minute recoveries, cool-down, the stop lap.
INSERT INTO public.garmin_activity_laps
    (user_id, garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, avg_speed_mps,
     avg_hr, max_hr, avg_cadence, intensity_type, wkt_step_index, raw, fetched_at)
SELECT '11111111-1111-4111-8111-111111111111', 9200000061, l.lap_index, l.seconds, l.seconds, l.metres,
       round(l.metres / l.seconds, 3), l.hr, l.max_hr, 172, l.kind, l.step, '{}'::jsonb, now()
FROM (VALUES
    (1, 456, 1000, 130, 145, 'WARMUP', 0), (2, 444, 870, 140, 155, 'WARMUP', 0),
    (3, 319, 1000, 158, 163, 'ACTIVE', 1), (4, 281, 830, 163, 165, 'ACTIVE', 1), (5, 120, 180, 145, 163, 'RECOVERY', 2),
    (6, 347, 1000, 158, 164, 'ACTIVE', 1), (7, 253, 710, 164, 166, 'ACTIVE', 1), (8, 120, 170, 145, 164, 'RECOVERY', 2),
    (9, 376, 1000, 159, 164, 'ACTIVE', 1), (10, 224, 580, 164, 165, 'ACTIVE', 1), (11, 120, 160, 145, 164, 'RECOVERY', 2),
    (12, 559, 1000, 135, 150, 'COOLDOWN', 4), (13, 141, 190, 125, 130, 'COOLDOWN', 4), (14, 1, 3, 125, 125, 'ACTIVE', NULL)
) AS l(lap_index, seconds, metres, hr, max_hr, kind, step)
ON CONFLICT (user_id, garmin_activity_id, lap_index) DO NOTHING;

-- Last week's long run, 11.73 km in 1 km auto-laps: no shape, no structure (§7.3).
INSERT INTO public.garmin_activity_laps
    (user_id, garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, avg_speed_mps,
     avg_hr, max_hr, avg_cadence, raw, fetched_at)
SELECT '11111111-1111-4111-8111-111111111111', 9200000052, n,
       CASE WHEN n = 12 THEN 252 ELSE 345 END, CASE WHEN n = 12 THEN 252 ELSE 345 END,
       CASE WHEN n = 12 THEN 730 ELSE 1000 END, CASE WHEN n = 12 THEN 2.897 ELSE 2.899 END,
       140 + n, 148 + n, 166, '{}'::jsonb, now()
FROM generate_series(1, 12) AS n
ON CONFLICT (user_id, garmin_activity_id, lap_index) DO NOTHING;

-- The 3×10's signals, as the review wrote them (R10).
UPDATE public.running_workouts
SET actual = actual || '{"flags": ["quality_strong"], "pace_at_hr": 358, "work_source": "structure", "softened": false}'::jsonb
WHERE user_id = '11111111-1111-4111-8111-111111111111' AND garmin_activity_id = 9200000061;

-- This week's long run, eased to 10 km by the review (R14): a plain long run, source review.
UPDATE public.running_workouts
SET distance_km = 10.0, est_minutes = 62, title = 'Long run 10 km', source = 'review',
    structure = jsonb_set(structure, '{segments,0,steps,0,distance_m}', '10000'::jsonb)
WHERE user_id = '11111111-1111-4111-8111-111111111111'
  AND plan_id = 'e1000000-0000-4000-8000-000000000001'
  AND week_start = date_trunc('week', CURRENT_DATE)::date AND slot = 2 AND status = 'planned' AND source = 'generator';

-- Today's review: done, describing the 3×10 and the ease. The match step is stored but not shown (R22).
INSERT INTO public.running_reviews (user_id, run_date, status, activities, applied, summary, model, input_tokens, output_tokens, started_at, finished_at)
SELECT '11111111-1111-4111-8111-111111111111', CURRENT_DATE, 'done', '[9200000061]'::jsonb,
       jsonb_build_array(
           jsonb_build_object('step', 'match', 'garmin_activity_id', 9200000061, 'workout_id', q.id, 'via', 'week'),
           jsonb_build_object('step', 'op', 'op', 'ease_workout', 'workout_id', l.id, 'to', 'shorter', 'from_title', 'Long run 12 km',
               'distance_km', 10, 'week_start', to_char(date_trunc('week', CURRENT_DATE), 'YYYY-MM-DD'), 'scheduled', NULL)),
       'A steady 3×10: your second-half HR stayed inside the band and you held the pace a little quicker than your recent sessions. Your legs have three hard weeks in them, so this week''s long run is shorter.',
       'claude-opus-5-5', 9000, 400, now(), now()
FROM public.running_workouts q, public.running_workouts l
WHERE q.user_id = '11111111-1111-4111-8111-111111111111' AND q.week_start = date_trunc('week', CURRENT_DATE)::date AND q.slot = 1
  AND l.user_id = '11111111-1111-4111-8111-111111111111' AND l.week_start = date_trunc('week', CURRENT_DATE)::date AND l.slot = 2
  AND NOT EXISTS (SELECT 1 FROM public.running_reviews r WHERE r.user_id = '11111111-1111-4111-8111-111111111111');
```

The long run this week is `LEAST(14, 9.0 + 6 × 0.5)` = 12 km, so the ease's `from_title`
`Long run 12 km` matches the seeded title. Week 6 is not a cutback week; those are 3 and 7.

- [ ] **Step 3: Replay and look**

Run: `npx supabase db reset`
Expected: no error.

Then:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT garmin_activity_id, count(*) FROM public.garmin_activity_laps WHERE garmin_activity_id IN (9200000061, 9200000052) GROUP BY 1 ORDER BY 1;"
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT status, jsonb_array_length(applied), left(summary, 20) FROM public.running_reviews;"
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT slot, title, source FROM public.running_workouts WHERE week_start = date_trunc('week', CURRENT_DATE)::date ORDER BY slot;"
```

Expected:
- 12 laps for `9200000052` and 14 for `9200000061`;
- one `done` review with two applied steps;
- this week's slot 2 reads `Long run 10 km` with source `review`.

- [ ] **Step 4: Run the seed-dependent suites**

Run: `npx vitest run src/utils/running src/app/plan`
Expected: PASS. No test reads Ada's rows. This step proves the reset left the stack healthy.

- [ ] **Step 5: Commit**

```bash
git add supabase/seed.sql
git commit -m "chore(seed): laps, an eased run and a done review for Ada"
```

---

## Task 18: Hand-over: documentation and full verification

**Files:**
- Modify: `AGENTS.md`, `README.md`

- [ ] **Step 1: Documentation**

In `AGENTS.md`:
- In the project structure, the line
  `├── running/coach/          # Running Coach stage of the morning job: laps, HR inputs, reconcile (running plan spec)`
  becomes
  `├── running/coach/          # Running Coach stage of the morning job: laps, HR inputs, reconcile, the review (signals, brief, Claude call, operations)`.
- In the environment table, the `ANTHROPIC_API_KEY` row's "The Morning Coach's Claude calls
  (Planner 2.0 Wave 2, `src/utils/planner/agent/call.ts`, the only SDK caller)" becomes "The
  Morning Coach's and the running review's Claude calls (`src/utils/planner/agent/call.ts`, the
  only SDK caller among source files)".

In `README.md`, append to the **Running plan (owner)** bullet: "Each morning a review reads the
runs that synced: their laps, heart rate and pace against the athlete's own recent sessions. It
then eases a run, holds progression, makes next week a cutback or adjusts fitness, within limits
code enforces. The Running tab shows the latest review, with **Review my run**."

- [ ] **Step 2: The full verification (Definition of Done)**

Run, in order, with the local stack up (`docker ps` lists `supabase_db_Sport-tracker`):

```bash
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

Expected:
- lint: no errors;
- tsc: no errors;
- test: every test passes and no stack-backed suite reports skipped. If the coach-card
  "runs Re-plan…" test fails only in the full run, rerun it alone; it is known to be flaky.
- build: compiles. That proves the review card's props cross the server–client boundary as plain
  JSON.

- [ ] **Step 3: The browser check (spec §13)**

Against the local stack, `npm run dev:local`. If Turbopack fails to resolve `tailwindcss`, use
`npx next dev --webpack` with `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321` and the local
publishable key (Wave 2c's environment note). Then, with Chrome DevTools MCP, use `emulate` at a
phone viewport (390 × 844); `resize_page` does not change `innerWidth`.
1. Sign in as `ada@arena.test` and open `/plan?tab=running`.
2. The **Latest review** card sits between the status card and **This week**. It shows:
   - today's time;
   - the seeded summary;
   - one change, "Shortened Long run 12 km (week of <this Monday>) to 10 km".
3. **This week** shows slot 2 as `Long run 10 km`.
4. **Review my run** is at least 44 px tall. Tapping it shows "Reviewing…", then an outcome line.
   Locally the Morning Coach stops at the Garmin step: Ada has no credentials. The page must not
   blank.
5. No horizontal overflow: `document.documentElement.scrollWidth === innerWidth`.
6. Repeat 2 to 5 in dark mode (`emulate` with `prefers-color-scheme: dark`). The status line's
   destructive colour stays readable.
7. Sign in as `linus@arena.test` and confirm `/plan` is still out of reach (competitor tier).

Record the result, with a screenshot of step 2, in the hand-over message.

- [ ] **Step 4: roborev, repository-wide**

Run: `node .claude/hooks/roborev-open-findings.mjs </dev/null`
Expected: no open failing review for this repository. If any is open, stop and report it to the
owner, who runs `/roborev-fix`. Do not open the PR with a failing review open (AGENTS.md).

- [ ] **Step 5: Commit**

```bash
git add AGENTS.md README.md
git commit -m "docs(running): the review in the project structure and the README"
```

---

## What the next waves inherit

- **Deploy order:** migrations `20261121000000` and `20261121000100` go to production before the
  merge, with the owner's approval.
- **Wave 4 (the watch):**
  - An eased run (`source: 'review'`) has a changed structure, so the watch reconcile must push
    the eased workout, not the generator's. It reads the row, so this holds as long as it reads
    `structure` from `running_workouts`.
  - A regeneration replaces an eased run (R4), so Wave 4's reconcile sees it as an ordinary update.
  - Wave 2a and 2b's Wave 4 items still stand:
    - `longStructure` allows a finish longer than the total;
    - a 0 m steady step is reachable;
    - "Send runs to my watch" goes in the status card;
    - the orphaned schedule entry must be deleted with the workout.

## Self-review notes

Each spec requirement and the task that builds it:

| Spec requirement | Task |
|---|---|
| §7.1's triggers | Tasks 1 (R3), 13 and 14 |
| §7.3 signals, shapes and reference | Tasks 6, 7 and 8 |
| §7.4 brief and its 40-lap fit | Task 11 |
| §7.5 output | Task 9 |
| §7.6 operations, their limits and their order | Tasks 9 and 10, with Tasks 2–4 for hold and cutback |
| §7.7 validation, retry and outcome | Tasks 10, 12 and 14 |
| §7.8 the call and the prompt | Tasks 11 and 12 |
| §9.2 item 3, the card and Review my run | Tasks 15 and 16 |
| §11 statuses | Task 14 |
| §13 `coach/*` tests | Tasks 6–14, each with its own test file |
| §13 seed | Task 17 |
| §13 browser check | Task 18 |
| §6.4 guide pace | Task 4 |

Every carry-forward item is listed in R1 with the decision that answers it.

