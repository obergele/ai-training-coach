# Running Plan — Wave 2b: the Running tab — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the owner a Running tab on `/plan` where they set a goal (5K, 10K or half, a goal
time and a race day) or start a maintenance plan, edit their fitness inputs, and see the plan:
its status, this week's runs, and a weekly-distance chart over every week. Before any of that,
close the engine gates the Wave 2a review left open, because this is the wave in which the
owner's first real plan is created in production.

**Architecture:**
- **Engine gates first (Tasks 1–5).** Wave 2a's reconcile, invariants, lap sync and stage gain
  the guards that a user-created plan needs: the race-day hold, a race row found by its week,
  a trial read only from contiguous laps, a bounded lap-sync retry, a database guard that keeps
  a completed or missed workout from being reset, and an HR write that merges onto a fresh read.
- **Saving (Tasks 6–9).** Pure decisions in `src/utils/running/plan/lifecycle.ts` (which start
  week, which week to regenerate from, which fitness anchor), Zod schemas shared by the forms and
  the actions, orchestration against the database in `src/utils/running/plan/save.ts`, and three
  thin Server Actions in `src/app/plan/running/actions.ts`.
- **Viewing (Tasks 10–11).** A pure view model in `src/utils/running/tab/` turns rows into plain
  JSON: the status lines, this week's rows, the week list and the chart series. One loader reads
  the rows.
- **UI (Tasks 12–17).** `PlanTabs` on the Radix tabs primitive; the Running tab's components in
  `src/app/plan/running/`, each under 300 lines; the page fetches both tabs' data.
- **Seed and hand-over (Tasks 18–19).**

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind CSS 4, shadcn-ui
(Radix), Supabase (Postgres 17 locally), Zod 4, recharts 3, date-fns 4 and date-fns-tz 3,
vitest with jsdom and Testing Library. All already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §2, the decisions (12 is the tab selector), and §3.1;
- §5.1, the running tables;
- §6.1, §6.2, §6.3 and §6.5 (start week, anchor, goal check, phases);
- §7.1, §7.2 and §11 (what the reconcile does and records);
- **§9, all of it: this wave builds it**;
- §12 and §13.

Also read the Wave 2a plan's "Decisions this plan makes" (`docs/superpowers/plans/2026-11-19-running-plan-wave-2a.md`,
D1–D14). This plan's decisions are numbered **B1–B18** so the two sets never collide.

**Scope.** This plan implements §14 step 2's "plan tabs and the Running tab, without the review card,
plus the chart" and "the seed data". It does **not** build:
- §9.2 item 3, the Latest review card and Review my run: Wave 3;
- §8, the Morning Coach integration: Wave 2c. Until 2c ships, no planned session carries a
  `running_workout_id`, so every row in "This week" reads "Not scheduled yet". That is expected.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-2b`.
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **Stop and report the findings to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start.

## Decisions this plan makes

The spec is binding; where it is silent or ambiguous, this plan decides. Code comments cite these
numbers.

- **B1 — Scope.** See "Scope" above. The Wave 2a carry-forward's "Wave 2b must" list is a hard
  gate on this wave: every item is either built here (B2–B5, B9–B12) or recorded as accepted.
- **B2 — The race-day hold** (carry-forward HARD GATE). While the plan is a race plan, every run
  dated race day is held: not matched, not stamped `reviewed_at`, recorded as an `applied` step
  `{ step: 'held', reason: 'race_day' }`. The hold lasts while `today <= race_date`, and after
  that while any race-day run still waits for its laps (`pendingDates` includes `race_date`). The
  race row then sees every race-day run at once and takes the one closest to the official
  distance, **and only one within `RACE_DISTANCE_TOLERANCE`**; a run with no distance (no
  `distance_km` and no laps) never takes it. Why: Wave 2a's `raceDayRun` chose per batch, so a
  warm-up synced on an earlier morning than the race, or the race's own failed lap fetch, gave
  the race row to the warm-up (`race_completed` with no result), and the real race then came in
  unplanned.
- **B3 — A lap fetch gives up after seven days.** `syncLaps` stamps an activity with no laps once
  Garmin's API (a `connectapi` error, not the token refresh) has refused it and the run is more
  than `LAPS_GIVE_UP_DAYS` (7) old, with the warning `laps <id>: <status>, gave up`. The run is
  then reviewed lap-less, and a race still scores from the activity's totals (`raceResult`
  already falls back to them). Why: with Wave 2a's F2 a run whose laps never sync keeps its week
  from being marked missed forever; if that run is the race, the plan never transitions. Giving
  up by age needs no new column.
- **B4 — A trial reads only from contiguous work laps.** A structured work step's laps are split
  into runs of consecutive laps that share one `wkt_step_index`. Outdoors the longest run is the
  trial; on the treadmill the run closest to 5 km. An interval or 3×10 session (its reps are
  separated by RECOVERY laps, spike §8) therefore never reads as a 5 km trial. There is no VDOT
  ceiling: a plan anchored on Garmin's race predictor (low confidence) can legitimately move by
  more than 10% on its first trial.
- **B5 — A plan's own rows start at its start week.** The race row is the race in race week
  (`raceRowOf`), not the first `kind = 'race'` row. Invariant 4's race count, invariant 5's peak
  week and the reconcile's after-race peak long run look only at weeks from `start_week` on;
  rows before it are the history of an earlier goal. Why: without this, saving a second race
  after a completed one throws in the generator (invariant 4 counts two races), and the morning
  after it the reconcile turns the new plan straight into maintenance (it finds the old,
  completed race row).
- **B6 — Start weeks.** A new plan, or a plan whose kind changes (race ↔ maintenance), starts by
  §6.1's rule, pushed to the week after any week that already holds a completed or missed
  workout. A race plan whose goal changes keeps its start week, so its phases and cutback rhythm
  stay where they were. "No race" on a maintenance plan does nothing. A change of kind first
  deletes the old plan's *planned* workouts from the new start week on, because
  `maintenanceLayout` extends a maintenance plan to its last existing row: without the delete,
  "No race" in the middle of a half plan would write months of maintenance instead of §6.9's
  four-week horizon. Completed and missed rows stay.
- **B7 — A save regenerates from the first open week:** the latest of the start week, this
  Monday, and the week after the latest week holding a completed or missed workout. Never from a
  week that holds a kept slot (carry-forward: the generator does not size a week around kept
  slots, and can throw in a half's taper week −1). §9.2's "regenerates the plan from its start
  week" is what this gives whenever no week is locked yet, which is always the case on creation.
  A race day must fall in or after that week, or the save is refused with the date it may start.
- **B8 — Fitness on save** (§6.2). Creating a plan chooses the anchor. A goal change keeps the
  stored fitness. A fitness save whose result is unchanged keeps the stored fitness, so an
  HR-only edit never undoes a re-anchor or a detraining. A new or removed result re-chooses:
  the more recent of that result and a measured anchor the plan already holds (a time trial or
  race, within 56 days; a manual result wins a same-date tie, as in D6), then Garmin's race
  predictor. No anchor at all refuses the save and asks for a result.
- **B9 — Manual HR.** A value entered is stored with `source: 'manual'`; a manual value left
  empty is removed, so Garmin's value (max, LTHR) or the 7-day median (resting) takes over; a
  Garmin value stays. The stage's HR write re-reads `running_plans.hr` and merges Garmin's values
  onto that read, so a manual value saved during a morning run survives (carry-forward: the tab
  is a second writer of `hr`). A fitness save racing the stage's few seconds can still lose to
  the stage's fitness write; accepted, because the stage runs once a morning and on Re-plan.
- **B10 — A completed or missed workout is never set back to planned**, by a `BEFORE UPDATE`
  trigger on `running_workouts` (migration `20261120000000`). Why: `regeneratePlan` upserts every
  slot it generates with `status: 'planned'`, from a read taken moments earlier. A save racing
  the morning stage would reset a run the stage just matched; that run is then stamped reviewed,
  never matches again, and its workout is later marked missed (for the race: `race_missed`). The
  trigger skips only that one transition, so Wave 3 can still write signal flags into a
  completed row's `actual`.
- **B11 — No backlog on creation.** Creating a plan stamps `reviewed_at` on every running
  activity that started before the start week (local midnight in the planner's timezone), so the
  first stage run after it has nothing old to match. A kind change stamps nothing: those runs
  already went through the stage. With no backlog the pending read in `applyReconcile` needs no
  `.limit()` (carry-forward note on `max_rows`).
- **B12 — Validation** (carry-forward: "validate manual results with Zod; VDOT functions accept
  0/NaN unguarded"). One set of Zod schemas, built per request from the planner's today, runs in
  the form and again in the action:
  - a result: 1–42.195 km, whole seconds above 0, dated in the past year, and a VDOT between
    `VDOT_MIN` (20) and `VDOT_MAX` (85) (plan decision: the range of Daniels' tables, extended
    down for beginners), so no 0, NaN or absurd anchor reaches the model;
  - a goal: 600–14,400 s (§9.2), a race day from tomorrow to 364 days ahead;
  - HR: max 100–230, resting 30–100, LTHR 100–220 (§9.2), LTHR and resting HR below max.
- **B13 — Forms hold their inputs in component state** and validate with the shared schema; they
  do not use React Hook Form. The inputs (three time boxes, a pill, a popover calendar) do not
  map one to one onto the validated payload, and RHF's resolver would report errors on fields
  that are never registered. The shared schema keeps client and server identical.
- **B14 — The pill uses theme tokens.** A `rounded-full` `bg-muted` track, a `bg-background`
  selected pill and `min-h-11` triggers: the Arena's shape (spec decision 12), but not its fixed
  zinc colours, because `/plan` renders in both themes. Both panels stay mounted (`forceMount`,
  hidden by class when inactive), so switching tab never resets the WeeklyPlanner's unsaved state.
- **B15 — "Today" is the planner timezone's**, read strictly (`readPlannerTimezone`), as the stage
  and the Morning Coach read it, not the request cookie.
- **B16 — The seed is hand-shaped**: rows relative to the current week whose season follows the
  plan's own Thursday rule, so they always satisfy invariants 1 and 4 and a local regeneration can
  run over them. Ada also gets a Treadmill activity type. No laps and no review row: the review
  card and its signals are Wave 3, which seeds them.
- **B17 — Chart colours.** Done: `var(--chart-2)`; planned: the same at 25% fill with a 1.5 px
  outline; winter weeks on a `var(--muted)` band; race week a dashed `ReferenceLine` labelled
  "Race". Validated with the dataviz skill's `validate_palette.js`: teal `#009689` passes every
  check on the light surface; emerald `#00bc7d` passes contrast on the dark surface, and its
  lightness-band flag is a categorical-palette check that does not apply to a single series.
- **B18 — The Running tab's data loads on every `/plan` render** (§9.1 "fetches the data for both
  tabs"). A read failure shows an error alert in the Running tab and leaves Overall untouched.

## Global Constraints

**Branch and order**
- Branch `running-plan-wave-2b`, cut from `main` at `6d594f5` (PR #39's merge).
- Tasks run serially, one implementation agent, in order. roborev's per-commit workers run
  alongside; check `roborev status` before starting (AGENTS.md rule 3).

**UI rules**
- Mobile first: design for 360 px, then `sm:`. Touch targets at least 44 × 44 px (`min-h-11`,
  `h-11`). No horizontal overflow at 360 px.
- All copy is English. Inputs that take numbers use `inputMode="numeric"` (or `"decimal"` for
  kilometres) and `text-base`, so iOS does not zoom.
- Every prop that crosses the server–client boundary is plain JSON (strings, numbers, booleans,
  arrays, plain objects) or a Server Action. A real `npm run build` proves it; vitest cannot.
- Function props of client components end in `Action` (Next's serialisable-props rule), as
  `CoachCard`'s `onReplanAction` does.
- `src/components/ui/` is shadcn's: never edit it. Compose around it.
- Colours come from theme tokens (`var(--chart-2)`, `bg-muted`, `text-muted-foreground` and so
  on), never hex.

**Code rules**
- TypeScript strict. No `any`.
- **No new dependencies.**
- Business logic lives in `src/utils/`; components render what the view model hands them.
- Pure modules take dates as `yyyy-MM-dd` strings and never read the clock.
- Every number the spec gives lives in `src/utils/running/plan/constants.ts`; a number this plan
  adds is marked "plan decision" there.
- A component file stays under ~300 lines (AGENTS.md).

**Migrations**
- Idempotent: `CREATE OR REPLACE FUNCTION`, `DROP TRIGGER IF EXISTS` before `CREATE TRIGGER`.
- In `supabase/migrations/`. **Never edit an applied migration.**
- A header comment states the RLS intent. The trigger function is `SECURITY INVOKER` (the
  default) with `SET search_path = ''`, as `reject_tier_change` is.

**Data access**
- Every write takes `user_id` from `auth.getUser()`, never from a payload. Every update or delete
  by id also filters on `user_id`. The actions refuse any tier but `full`, as `replanNow` does.
- **Nothing logged contains a token, an email, a Garmin payload, laps, HR, a result or a plan.**
  Log a step name and a code. A thrown database step carries `'<table> <step>: <code>'`.

**Local stack**
- Ports are remapped: API `55321`, database `55322`. Start it with
  `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`.
- Docker Desktop must be running: check `docker ps` first. Every stack-backed suite
  **self-skips** while it is down, so a green run without Docker proves nothing.
- `psql` is not on PATH: `docker exec supabase_db_Sport-tracker psql -U postgres -c "..."`.
- Browser checks run against the local stack with `npm run dev:local`, never `npm run dev`
  (`.env.local` points at production).

**Production**
- **Never deploy to production.** Task 19 lists the migration the owner applies with explicit
  approval (AGENTS.md, "Migrations: deploying to production").

**Commits and review**
- Commit after every task with a message file: `git commit -F "${TMPDIR:-/tmp}/msg.txt"`. A
  message file keeps the deploy guard's trigger phrases out of the command line.
- roborev reviews every commit. Check `node .claude/hooks/roborev-open-findings.mjs </dev/null`
  before the PR.
- `.gitattributes` normalises line endings to LF on commit.
- The coach-card test `runs Re-plan…` is flaky under full-suite load; rerun it in isolation
  before suspecting your change.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `src/utils/running/coach/reconcile.ts`, `reconcile.test.ts` | Race-day hold, race row by week, race tolerance, contiguous trial laps, `eligible` required, start-week scoping | 1 |
| `src/utils/running/plan/invariants.ts`, `invariants.test.ts` | Invariants 4 and 5 look only from the start week | 2 |
| `src/utils/running/plan/phases.ts`, `phases.test.ts` | `raceWeeks` refuses a race before the start week | 2 |
| `src/utils/garmin/laps.ts`, `laps.test.ts` | Give up on a refused lap fetch after seven days | 3 |
| `supabase/migrations/20261120000000_running_workouts_keep_outcome.sql` (new) | The trigger that keeps a completed or missed workout | 4 |
| `src/utils/running/plan/keep-outcome.test.ts` (new) | The trigger against the local stack | 4 |
| `src/utils/running/coach/run.ts`, `run.test.ts` | The HR write merges onto a fresh read | 5 |
| `src/utils/running/plan/constants.ts` | `VDOT_MIN`, `VDOT_MAX` | 6 |
| `src/utils/running/plan/lifecycle.ts`, `lifecycle.test.ts` (new) | Start week, first open week, race-day check, fitness on save | 6 |
| `src/utils/running/plan/hr-inputs.ts`, `hr-inputs.test.ts` | `applyManualHr` | 6 |
| `src/app/plan/running/schemas.ts`, `schemas.test.ts` (new) | The shared Zod schemas and `fieldErrors` | 7 |
| `src/utils/running/plan/persist.ts` | `loadPlan`, `loadPredictor`, `loadRestingMedian` | 8 |
| `src/utils/running/plan/save.ts`, `save.test.ts` (new) | `saveGoal`, `startMaintenancePlan`, `saveFitness` against the database | 8 |
| `src/app/plan/running/action-types.ts`, `actions.ts`, `actions.test.ts` (new) | The three Server Actions | 9 |
| `src/utils/running/tab/format.ts`, `format.test.ts` (new) | Durations, paces, kilometres, week and day labels, phase names | 10 |
| `src/utils/running/tab/target.ts`, `target.test.ts` (new) | A workout's key target | 10 |
| `src/utils/running/tab/chart.ts`, `chart.test.ts` (new) | `weeklyDistanceSeries`, `chartRange` | 10 |
| `src/utils/running/tab/view.ts`, `view.test.ts` (new) | `buildRunningView` | 11 |
| `src/utils/running/tab/load.ts`, `load.test.ts` (new) | `loadRunningView` | 11 |
| `src/components/segmented-control.tsx` (moved from `src/app/stats/`) | The shared pill control | 12 |
| `src/app/stats/gym-stats.tsx` | Import from the new path | 12 |
| `src/app/plan/plan-tab.ts`, `plan-tab.test.ts` (new) | The tab vocabulary and `parsePlanTab` | 12 |
| `src/app/plan/plan-tabs.tsx`, `plan-tabs.test.tsx` (new) | `PlanTabs` | 12 |
| `src/app/plan/running/form-values.ts`, `form-values.test.ts` (new) | Raw field values ↔ payloads | 13 |
| `src/app/plan/running/time-inputs.tsx`, `date-field.tsx`, `result-fieldset.tsx` (new) | Shared form pieces | 13 |
| `src/app/plan/running/goal-bar.tsx`, `goal-bar.test.tsx` (new) | The goal bar | 14 |
| `src/app/plan/running/status-card.tsx`, `fitness-dialog.tsx`, `status-card.test.tsx` (new) | The status card and its fitness inputs | 15 |
| `src/app/plan/running/this-week.tsx`, `this-week.test.tsx` (new) | This week's runs | 16 |
| `src/app/plan/running/weekly-distance-chart.tsx`, `weekly-distance-chart.test.tsx` (new) | The chart | 16 |
| `src/app/plan/running/plan-overview.tsx`, `plan-overview.test.tsx` (new) | The chart plus one collapsible row per week | 16 |
| `src/app/plan/running/running-tab.tsx`, `running-tab.test.tsx` (new) | The tab's composition and its empty and error states | 17 |
| `src/app/plan/page.tsx` | Reads `?tab=`, loads the running view, renders `PlanTabs` | 17 |
| `supabase/seed.sql` | Ada's half-marathon plan, its runs and a Treadmill type | 18 |
| `AGENTS.md`, `README.md` | Project structure and feature list | 19 |

---

### Task 1: Reconcile guards — race-day hold, race row by week, contiguous trial laps

**Files:**
- Modify: `src/utils/running/coach/reconcile.ts`
- Test: `src/utils/running/coach/reconcile.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - `ReconcileInput['plan']` is now `Pick<RunningPlanRow, 'kind' | 'distance' | 'race_date' | 'start_week' | 'fitness'>`.
    `applyReconcile` already passes a whole `RunningPlanRow`, so it compiles unchanged.
  - `AppliedStep` gains `{ step: 'held'; garmin_activity_id: number; reason: 'race_day' }`.
  - `matchActivities(activities, workouts, sessions, eligible)`: `eligible` is required.
  - `export function raceRowOf(workouts: readonly RunningWorkoutRow[], plan: ReconcileInput['plan']): RunningWorkoutRow | undefined`.

- [ ] **Step 1: Give every plan literal in the test file a start week**

At the top of `reconcile.test.ts`, under `FITNESS`, add:

```ts
/** Every row in these tests is from this Monday on: the plan's own weeks (B5). */
const START = '2026-10-05'
```

Then add `start_week: START` to every plan object literal in the file. `npx tsc --noEmit` lists
each one that is missing it; at the time of writing they are the `input()` default, the
`plan` in "does not let a race-week shakeout take the race", `racePlan`, the maintenance plan in
"reads a replayed race as already anchored", and the `plan` in "does not mark a Sunday race
missed". Also add `const any = () => true` under `START`, and pass `any` as the fourth argument
of every `matchActivities(...)` call in `describe('matchActivities')` (five calls).

Run: `npx vitest run src/utils/running/coach/reconcile.test.ts`
Expected: FAIL to compile on `start_week` (the type does not have it yet).

- [ ] **Step 2: Write the failing tests**

In `describe('results')`, **replace** the test "reads an outdoor structured time trial from its work
step, leaving out the stop lap" with these two, and delete the second `expect` of "scores the
treadmill lap closest to 5 km as exactly 5,000 m" (the one on `splits3x10`; the new test below
covers it):

```ts
    it('reads an outdoor structured time trial from its work step, leaving out the stop lap', () => {
        const laps = [
            lap(1, 2000, 700, 'WARMUP', 0),
            ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)),
            lap(7, 1500, 540, 'COOLDOWN', 2),
            lap(8, 4, 2, 'ACTIVE', null),
        ]
        expect(timeTrialResult(laps, false)).toEqual({ distance_m: 5000, seconds: 1350 })
    })

    it('never reads an interval or 3×10 session as a trial: reps split by recovery laps are not 5 km (B4)', () => {
        // The owner's 3×10: three reps of two auto-laps each (1.83, 1.71, 1.58 km), RECOVERY laps between.
        const threeByTen = mapLaps('u', 1, splits3x10, '2026-11-24T08:00:00Z')
        expect(timeTrialResult(threeByTen, false)).toBeNull()
        expect(timeTrialResult(threeByTen, true)).toBeNull()
        // 6 × 1 km at interval pace: 6 km of work laps in total, never more than 1 km in a row.
        const sixByOne = [lap(1, 2000, 700, 'WARMUP', 0)]
        for (let rep = 0; rep < 6; rep++) sixByOne.push(lap(2 + rep * 2, 1000, 230, 'INTERVAL', 1), lap(3 + rep * 2, 300, 120, 'RECOVERY', 2))
        expect(timeTrialResult(sixByOne, false)).toBeNull()
        expect(timeTrialResult(sixByOne, true)).toBeNull()
    })
```

B2 holds race-day runs on race day itself, so every test that reconciles a race on its own day
moves to the day after. The run dates stay as they are:
- In `describe('race and time-trial guards (final review F1)')`, change the `raceDay` helper's
  `today` from `'2026-11-29'` to `'2026-11-30'`.
- In "does not let a race-week shakeout take the race, only the run on race day", change the
  second `reconcile(...)`'s `today: '2026-11-29'` to `today: '2026-11-30'`.
- In "turns a race plan into maintenance once the race is run, two weeks after race week", change
  `today: '2026-11-29'` to `today: '2026-11-30'`, and the expected `last_reanchor_on` to
  `'2026-11-30'` (it is stamped with today).
- "still turns the plan into maintenance when the race row is already completed or missed" stays
  as it is: its race-day run is already carried by the completed race row, and a carried run is
  never held (Step 3, item 6).

In `src/utils/running/coach/apply-reconcile.test.ts`, the same move, for "turns the plan into
maintenance once the race is run" and "a retry after a crash before the stamp replays nothing":
every `today: '2026-11-29'` becomes `'2026-11-30'`, every `at('2026-11-29T…')` becomes
`at('2026-11-30T…')` with the same time, and the retry's expected `reviewedAt` becomes
`'2026-11-30T13:00:00+00:00'`. The seeded run stays on `2026-11-29T08:00:00Z`; the transition's
`start_week` stays `'2026-12-07'`.

**Replace** "takes no result from a race with no time or a watch distance far off, without a NaN
anywhere, and still turns the plan" with:

```ts
        it('takes no result from a race with no time, without a NaN anywhere, and still turns the plan', () => {
            const noTime = (l: ReconcileLap): ReconcileLap => ({ ...l, duration_seconds: null, moving_seconds: null })
            const cases = [
                run(10, '2026-11-29', 21.1, { laps: [lap(1, 10000, 0), lap(2, 11100, 0)] }),
                run(10, '2026-11-29', 21.1, { laps: [noTime(lap(1, 10000, 0)), noTime(lap(2, 11100, 0))] }),
            ]
            for (const race of cases) {
                const out = raceDay([race])
                expect(out.matches.map(m => m.workout_id)).toEqual(['race'])
                expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 10, reason: 'no result' })
                expect(out.applied.some(s => s.step === 'reanchor')).toBe(false)
                expect(out).toMatchObject({ fitness: FITNESS, fitnessChanged: false })
                expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 18 })
                expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
                expect(numbersIn(out).filter(n => !Number.isFinite(n))).toEqual([])
            }
        })

        it('never gives the race to a race-day run more than 10% off the race distance, or with no distance (B2)', () => {
            const short = run(10, '2026-11-29', 15, { laps: [lap(1, 15000, 4500)] })
            const blank = run(11, '2026-11-29', 0, { distance_km: null, laps: [] })
            const out = raceDay([short, blank])
            expect(out.matches).toEqual([])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 10 })
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 11 })
            expect(out.transition).toBeNull()
        })
```

Add a new `describe` block after `describe('missed, never before the week\'s runs have arrived (final review F2)')`:

```ts
    describe('the race-day hold and this plan\'s own rows (Wave 2b B2, B5)', () => {
        const racePlan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', start_week: START, fitness: FITNESS }
        const raceRow = workout('race', '2026-11-23', 1, 'race', 21.1, 'taper')
        const warmUp = run(20, '2026-11-29', 2.1, { laps: [lap(1, 2100, 780)] })
        const race = run(21, '2026-11-29', 21.2, { laps: [lap(1, 10600, 3000), lap(2, 10600, 3000)] })

        it('holds every race-day run on race day itself, unmatched and unstamped', () => {
            const out = reconcile(input({ today: '2026-11-29', plan: racePlan, workouts: [raceRow], activities: [warmUp], runDates: ['2026-11-29'] }))
            expect(out.matches).toEqual([])
            expect(out.reviewed).toEqual([])
            expect(out.applied).toEqual([{ step: 'held', garmin_activity_id: 20, reason: 'race_day' }])
            expect(out.transition).toBeNull()
        })

        it('gives the race to the race run the day after, even when the warm-up synced a morning earlier', () => {
            const out = reconcile(input({ today: '2026-11-30', plan: racePlan, workouts: [raceRow], activities: [warmUp, race], runDates: ['2026-11-29'] }))
            expect(out.matches.map(m => [m.garmin_activity_id, m.workout_id])).toEqual([[21, 'race']])
            expect(out.applied).toContainEqual({ step: 'unplanned', garmin_activity_id: 20 })
            expect(out.reviewed).toEqual([20, 21])
        })

        it('keeps holding race-day runs after race day while one of them still waits for its laps', () => {
            const out = reconcile(input({ today: '2026-11-30', plan: racePlan, workouts: [raceRow], activities: [warmUp], pendingDates: ['2026-11-29'], runDates: ['2026-11-29'] }))
            expect(out.matches).toEqual([])
            expect(out.reviewed).toEqual([])
            expect(out.applied).toEqual([{ step: 'held', garmin_activity_id: 20, reason: 'race_day' }])
        })

        it('holds nothing on a maintenance plan', () => {
            const maintenance = { kind: 'maintenance' as const, distance: null, race_date: null, start_week: START, fitness: FITNESS }
            // A run three days earlier, so the 2.1 km run is not also a detraining gap.
            const out = reconcile(input({ today: '2026-11-29', plan: maintenance, workouts: [], activities: [warmUp], runDates: ['2026-11-26', '2026-11-29'] }))
            expect(out.reviewed).toEqual([20])
            expect(out.applied).toEqual([{ step: 'unplanned', garmin_activity_id: 20 }])
        })

        it('finds the race in race week, never an earlier plan\'s completed race', () => {
            const oldRace = { ...workout('old', '2026-06-01', 1, 'race', 10, 'taper'), status: 'completed' as const, garmin_activity_id: 5 }
            const plan = { ...racePlan, race_date: '2027-04-11' }
            const out = reconcile(input({ plan, workouts: [oldRace, ...WORKOUTS], activities: [run(1, '2026-11-17', 10.1)], runDates: ['2026-11-15', '2026-11-17'] }))
            expect(out.transition).toBeNull()
            expect(out.applied.some(s => s.step === 'maintenance')).toBe(false)
            expect(raceRowOf([oldRace, ...WORKOUTS], plan)).toBeUndefined()
            expect(raceRowOf([oldRace, raceRow], racePlan)?.id).toBe('race')
        })

        it('takes the after-race long run from this plan\'s peak, not an earlier plan\'s', () => {
            const oldPeak = { ...workout('old-long', '2026-06-01', 2, 'long', 18, 'peak'), status: 'completed' as const }
            const thisPeak = workout('peak-long', '2026-11-09', 2, 'long', 11, 'peak')
            const fiveK = { ...racePlan, distance: '5k' as const }
            const fiveKRace = workout('race', '2026-11-23', 1, 'race', 5, 'taper')
            const out = reconcile(input({
                today: '2026-11-30', plan: fiveK, workouts: [oldPeak, thisPeak, fiveKRace],
                activities: [run(21, '2026-11-29', 5.05, { laps: [lap(1, 5050, 1300)] })], runDates: ['2026-11-26', '2026-11-29'],
            }))
            expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 11 })
        })
    })
```

Add `raceRowOf` to the import from `'./reconcile'`.

Run: `npx vitest run src/utils/running/coach/reconcile.test.ts`
Expected: FAIL (type errors on `start_week`, `raceRowOf` and the `held` step; then the new tests).

- [ ] **Step 3: Implement**

In `src/utils/running/coach/reconcile.ts`:

1. Widen the plan pick and add the `held` step:

```ts
export type ReconcileInput = {
    today: string
    plan: Pick<RunningPlanRow, 'kind' | 'distance' | 'race_date' | 'start_week' | 'fitness'>
    // ...the other fields unchanged
}
```

```ts
export type AppliedStep =
    | { step: 'match'; garmin_activity_id: number; workout_id: string; via: MatchVia }
    | { step: 'unplanned'; garmin_activity_id: number }
    | { step: 'held'; garmin_activity_id: number; reason: 'race_day' }
    // ...the remaining members unchanged
```

2. Make `eligible` required. Replace the signature line of `matchActivities`:

```ts
export function matchActivities(
    activities: readonly ReconcileActivity[],
    workouts: readonly RunningWorkoutRow[],
    sessions: readonly ReconcileSession[],
    // Required (Wave 2b): with a default of "anything goes" a caller that forgot it sent any run to a race or trial row.
    eligible: (run: ReconcileActivity, workout: RunningWorkoutRow, via: 'session' | 'week') => boolean,
): { matches: (Match & { via: MatchVia })[]; unplanned: number[] } {
```

3. Replace `workStepLaps` and `timeTrialResult` with:

```ts
/**
 * The structured work step's laps, as runs of consecutive laps: ACTIVE or
 * INTERVAL laps that carry the same step index. A rep boundary is a RECOVERY
 * lap (spike §8), so an interval or 3×10 session's reps are separate runs and
 * never add up to a trial (B4). The final stop lap carries no index.
 */
function workStepRuns(sorted: readonly ReconcileLap[]): ReconcileLap[][] {
    const runs: ReconcileLap[][] = []
    let current: ReconcileLap[] = []
    for (const l of sorted) {
        const work = l.wkt_step_index !== null && (l.intensity_type === 'ACTIVE' || l.intensity_type === 'INTERVAL')
        if (work && current.length > 0 && current[current.length - 1].wkt_step_index === l.wkt_step_index) {
            current.push(l)
            continue
        }
        if (current.length > 0) runs.push(current)
        current = work ? [l] : []
    }
    if (current.length > 0) runs.push(current)
    return runs
}

/**
 * 3. A time trial's result. Outdoors: the longest contiguous run of the
 * structured work step when there is one, else the fastest run of consecutive
 * laps covering 5 km. On the treadmill the belt is the authority: the work-step
 * run (or, unstructured, the lap) closest to 5 km, scored as exactly 5,000 m. A
 * distance outside the tolerance (D11, Task 14 review) is no result: a
 * forgotten lap press must not score a 1 km lap as 5 km.
 */
export function timeTrialResult(laps: readonly ReconcileLap[], treadmill: boolean): Result | null {
    const sorted = [...laps].sort((a, b) => a.lap_index - b.lap_index)
    const steps = workStepRuns(sorted)
    if (treadmill) {
        const candidates = steps.length > 0 ? steps : sorted.map(l => [l])
        const best = candidates
            .filter(c => sum(c, 'distance_m') > 0)
            .sort((a, b) => Math.abs(sum(a, 'distance_m') - TIME_TRIAL_M) - Math.abs(sum(b, 'distance_m') - TIME_TRIAL_M))[0]
        if (!best || Math.abs(sum(best, 'distance_m') - TIME_TRIAL_M) > TIME_TRIAL_M * TIME_TRIAL_DISTANCE_TOLERANCE) return null
        return { distance_m: TIME_TRIAL_M, seconds: Math.round(sum(best, 'duration_seconds')) }
    }
    if (steps.length > 0) {
        const longest = [...steps].sort((a, b) => sum(b, 'distance_m') - sum(a, 'distance_m'))[0]
        const metres = sum(longest, 'distance_m')
        if (metres < TIME_TRIAL_M * (1 - TIME_TRIAL_DISTANCE_TOLERANCE)) return null
        return { distance_m: Math.round(metres), seconds: Math.round(sum(longest, 'duration_seconds')) }
    }
    let best: Result | null = null
    for (let i = 0; i < sorted.length; i++) {
        let metres = 0
        let seconds = 0
        for (let j = i; j < sorted.length; j++) {
            metres += sorted[j].distance_m ?? 0
            seconds += sorted[j].duration_seconds ?? 0
            if (metres >= TIME_TRIAL_M) {
                if (!best || seconds / metres < best.seconds / best.distance_m) best = { distance_m: Math.round(metres), seconds: Math.round(seconds) }
                break
            }
        }
    }
    return best
}
```

4. Replace `raceDayRun` with a version bounded by the tolerance, and add `raceRowOf` next to it:

```ts
/**
 * The race-day run that can be the race: the one closest to the official
 * distance, ties to the lower id, and only one within RACE_DISTANCE_TOLERANCE
 * of it. A run with no distance never is (B2). Null on any other day.
 */
function raceDayRun(runs: readonly ReconcileActivity[], plan: ReconcileInput['plan']): number | null {
    if (!plan.race_date || !plan.distance) return null
    const official = RACE_DISTANCE_M[plan.distance]
    const metres = (r: ReconcileActivity) => {
        const km = actualOf(r).distance_km
        return km === null ? null : km * 1000
    }
    const near = runs
        .filter(r => r.date === plan.race_date)
        .map(r => ({ r, m: metres(r) }))
        .filter((x): x is { r: ReconcileActivity; m: number } => x.m !== null && Math.abs(x.m - official) <= official * RACE_DISTANCE_TOLERANCE)
        .sort((a, b) => Math.abs(a.m - official) - Math.abs(b.m - official) || a.r.garmin_activity_id - b.r.garmin_activity_id)
    return near[0]?.r.garmin_activity_id ?? null
}

/** The plan's race: the race row in race week. A race of an earlier goal is history (B5). */
export function raceRowOf(workouts: readonly RunningWorkoutRow[], plan: ReconcileInput['plan']): RunningWorkoutRow | undefined {
    if (!plan.race_date) return undefined
    const raceWeek = weekStartOf(plan.race_date)
    return workouts.find(w => w.kind === 'race' && w.week_start === raceWeek)
}
```

5. Scope `peakLongKm` to the plan's own weeks — change its first line to:

```ts
    const longs = workouts.filter(w => w.week_start >= plan.start_week && w.slot === 2 && (w.kind === 'long' || w.kind === 'long_finish') && !w.phase.startsWith('maintenance'))
```

6. In `reconcile`, hold race-day runs. Move the existing `const carried = new Set(...)` line (it
   sits in the match step today) up to just after `const applied: AppliedStep[] = []` and
   `const byId = …`, then replace the line `const runs = sortRuns(input.activities)` with:

```ts
    // B2: race-day runs wait until the day after the race, and until every race-day run has its laps,
    // so the race row sees all of them at once. A held run is neither matched nor stamped. A run a
    // row already carries (a retry) is resolved and never held.
    const raceDay = input.plan.kind === 'race' ? input.plan.race_date : null
    const holding = raceDay !== null && (input.today <= raceDay || input.pendingDates.includes(raceDay))
    const held = holding ? input.activities.filter(a => a.date === raceDay && !carried.has(a.garmin_activity_id)) : []
    const runs = sortRuns(input.activities.filter(a => !held.includes(a)))
    for (const a of sortRuns(held)) applied.push({ step: 'held', garmin_activity_id: a.garmin_activity_id, reason: 'race_day' })
```

   The match step then keeps using `carried` as it does now (`raceDayRun(runs.filter(r => !carried.has(...)), …)`).

7. In the transition block, replace `const race = input.workouts.find(w => w.kind === 'race')` with
   `const race = raceRowOf(input.workouts, input.plan)`.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/`
Expected: PASS, every test in `reconcile.test.ts` and `apply-reconcile.test.ts`. If an
`apply-reconcile.test.ts` case built its race on race day and now sees a `held` step, move its
`today` to the day after the race, as above, and say so in the commit message.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/coach/reconcile.ts src/utils/running/coach/reconcile.test.ts src/utils/running/coach/apply-reconcile.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
fix(running): hold race-day runs, find the race by its week, read trials only from contiguous laps

Wave 2b B2, B4, B5. Race-day runs wait until the day after the race and
until all of them have laps; the race takes only a run within 10% of its
distance. The race row is the one in race week, so an earlier goal's race
never turns a new plan into maintenance. A trial's work step must be one
contiguous run of laps, so intervals and 3x10 sessions never read as 5 km.
matchActivities' eligible predicate is now required.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 2: Invariants look only at this plan's weeks; `raceWeeks` refuses a race before the start

**Files:**
- Modify: `src/utils/running/plan/invariants.ts`, `src/utils/running/plan/phases.ts`
- Test: `src/utils/running/plan/invariants.test.ts`, `src/utils/running/plan/phases.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `raceWeeks(distance, startWeek, raceDate)` throws
  `Error('race week <yyyy-MM-dd> is before the plan start week <yyyy-MM-dd>')` when
  `weekStartOf(raceDate) < startWeek`. Task 6's `raceDateProblem` keeps every caller clear of it.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/running/plan/invariants.test.ts`:

```ts
describe('an earlier goal\'s rows before the start week (Wave 2b B5)', () => {
    const done = (r: PlanWorkout): PlanWorkout => ({ ...r, status: 'completed' })
    // A finished 10K plan's race week in October 2026, long before this plan starts on 1 March 2027.
    const oldRaceWeek = [
        done(row('2026-10-05', 1, 'taper', 'race', 10)),
        done(row('2026-10-05', 2, 'taper', 'easy_strides', 4)),
        done(row('2026-10-05', 3, 'taper', 'easy', 4)),
    ]

    it('counts only this plan\'s race', () => {
        expect(checkPlanInvariants([...oldRaceWeek, ...PLAN], ctx)).toEqual([])
    })

    it('measures the taper against this plan\'s peak, never an earlier plan\'s', () => {
        // A three-week plan (all taper) has no peak of its own: the taper is measured against recent volume.
        const oldPeak = [
            done(row('2026-10-12', 1, 'peak', 'race_pace', 2)), done(row('2026-10-12', 2, 'peak', 'long', 2)), done(row('2026-10-12', 3, 'peak', 'easy', 2)),
        ]
        const short = PLAN.filter(r => r.week_start >= '2027-03-29')
        const shortCtx: InvariantContext = {
            ...ctx, plan: { ...ctx.plan, start_week: '2027-03-29' }, fromWeek: '2027-03-29',
            volume: { recent_weekly_km: 30, longest_30d_km: 8 },
        }
        expect(checkPlanInvariants(short, shortCtx)).toEqual([])
        expect(checkPlanInvariants([...oldPeak, ...short], shortCtx)).toEqual([])
    })
})
```

Append to `src/utils/running/plan/phases.test.ts` (add `raceWeeks` to its import if it is not
there):

```ts
describe('raceWeeks guard (Wave 2b)', () => {
    it('refuses a race before the plan\'s start week instead of laying out no weeks', () => {
        expect(() => raceWeeks('half', '2026-11-23', '2026-11-21')).toThrow('race week 2026-11-16 is before the plan start week 2026-11-23')
    })

    it('accepts a race in the start week: a plan that is all race week', () => {
        expect(raceWeeks('5k', '2026-11-23', '2026-11-29').map(w => w.phase)).toEqual(['taper', 'recovery'])
    })
})
```

Run: `npx vitest run src/utils/running/plan/invariants.test.ts src/utils/running/plan/phases.test.ts`
Expected: FAIL — "counts only this plan's race" reports `4: the plan needs exactly one 21.1 km
race…`; the taper test reports `5: taper week…`; `raceWeeks` does not throw.

- [ ] **Step 2: Implement**

In `src/utils/running/plan/invariants.ts`:

```ts
    // 4. The race workout exists, in race week, unchanged. Only this plan's weeks count: rows
    // before its start week are an earlier goal's history (Wave 2b B5).
    if (ctx.plan.kind === 'race' && ctx.plan.distance && raceWeek) {
        const races = workouts.filter(w => w.kind === 'race' && w.week_start >= ctx.plan.start_week)
```

and in the taper part of check 5:

```ts
        const peakWeek = weeks.filter(w => w >= ctx.plan.start_week && byWeek.get(w)![0].phase === 'peak').at(-1)
```

In `src/utils/running/plan/phases.ts`, at the top of `raceWeeks`:

```ts
export function raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string): PlanWeek[] {
    const raceWeek = weekStartOf(raceDate)
    // Wave 2b: a race before the start would lay out zero weeks and a recovery week; callers check first (raceDateProblem).
    if (raceWeek < startWeek) throw new Error(`race week ${raceWeek} is before the plan start week ${startWeek}`)
    const total = weeksBetween(startWeek, raceWeek) + 1
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/utils/running/plan/`
Expected: PASS (the whole plan model, including `generate.test.ts`).

- [ ] **Step 4: Commit**

```bash
git add src/utils/running/plan/invariants.ts src/utils/running/plan/invariants.test.ts src/utils/running/plan/phases.ts src/utils/running/plan/phases.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
fix(running): invariants judge only this plan's weeks; raceWeeks refuses a race before the start

Wave 2b B5: a second race after a completed one no longer counts two races,
and a short plan's taper is never measured against an earlier plan's peak.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 3: The lap sync gives up on a refused activity after seven days

**Files:**
- Modify: `src/utils/garmin/laps.ts`
- Test: `src/utils/garmin/laps.test.ts`

**Interfaces:**
- Produces: `export const LAPS_GIVE_UP_DAYS = 7` in `laps.ts`.

- [ ] **Step 1: Pin the clock in the existing 500 and refresh-failure tests, and write the failing tests**

The give-up compares the run's start with `now()`, and the existing tests use the real clock, so
pin it where age matters. In "leaves an activity for next time on a 500, with a warning", change
the call to:

```ts
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-08T06:00:00Z') })).toEqual({
```

In "does not stamp an activity when the token refresh itself answers 404", change the call to
(the run is then 17 days old, so this also proves a refresh failure never gives up):

```ts
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-30T06:00:00Z') })).toEqual({
```

Add after "stamps an activity Garmin no longer has (404), with a warning":

```ts
    it('gives up on an activity the API has refused for more than seven days: stamped, no laps, said so (B3)', async () => {
        const id = await seedActivity('running', '2026-11-01T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'boom' }, 500) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-09T06:00:01Z') })).toEqual({
            synced: 1, warnings: [`laps ${id}: 500, gave up`], error: null,
        })
        expect(await stampOf(id)).not.toBeNull()
        expect(await lapCount(id)).toBe(0)
    })

    it('keeps trying an activity refused at exactly seven days', async () => {
        const id = await seedActivity('running', '2026-11-01T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'boom' }, 500) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later(), now: () => new Date('2026-11-08T06:00:00Z') })).toEqual({
            synced: 0, warnings: [`laps ${id}: 500`], error: null,
        })
        expect(await stampOf(id)).toBeNull()
    })
```

Run: `npx vitest run src/utils/garmin/laps.test.ts` (Docker up)
Expected: FAIL on the first new test (not stamped, warning without ", gave up").

- [ ] **Step 2: Implement**

In `src/utils/garmin/laps.ts`, add under `LAP_SYNC_LIMIT`:

```ts
/**
 * Wave 2b B3: an activity Garmin's API still refuses this many days after the
 * run is stamped with no laps, so a week (or a race) never waits on it
 * forever; it is then reviewed lap-less. Only an answer from the API counts:
 * a token-refresh failure says nothing about the activity.
 */
export const LAPS_GIVE_UP_DAYS = 7
const DAY_MS = 86_400_000
```

Select the start time too:

```ts
        .select('garmin_activity_id, started_at')
```

and replace the `catch` block inside the loop with:

```ts
            } catch (err) {
                const status = errorStatus(err)
                const fromApi = err instanceof Error && err.message.startsWith('connectapi ')
                const gone = status === '404' && fromApi
                const stale = fromApi && !gone && now().getTime() - Date.parse(row.started_at as string) > LAPS_GIVE_UP_DAYS * DAY_MS
                warnings.push(stale ? `laps ${aid}: ${status}, gave up` : `laps ${aid}: ${status}`)
                if (!gone && !stale) continue
            }
```

Add one line to the file's header comment, under the 404 bullet:
`- A run the API has refused for more than LAPS_GIVE_UP_DAYS is stamped without laps (Wave 2b B3).`

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/utils/garmin/laps.test.ts src/utils/running/coach/run.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/utils/garmin/laps.ts src/utils/garmin/laps.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
fix(garmin): give up on a lap fetch the API has refused for more than seven days

Wave 2b B3: the run is stamped with no laps and reviewed lap-less, so a week
or a race never stays pending forever. A token-refresh failure never counts.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---
### Task 4: A completed or missed workout is never set back to planned (migration)

**Files:**
- Create: `supabase/migrations/20261120000000_running_workouts_keep_outcome.sql`
- Test: `src/utils/running/plan/keep-outcome.test.ts`

**Interfaces:**
- Produces: the trigger `running_workouts_keep_outcome` (B10). Nothing in TypeScript changes;
  `regeneratePlan`'s upsert is now safe against a concurrent match.

- [ ] **Step 1: Write the failing test**

Create `src/utils/running/plan/keep-outcome.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { Fitness } from './types'

const stackIsUp = await checkStackIsUp()

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const WEEK = '2026-11-16'

/**
 * Wave 2b B10: regeneratePlan upserts status 'planned' onto every slot it
 * generates. A row the morning stage completed (or marked missed) in between
 * must come through untouched; every other update still applies.
 */
describe.skipIf(!stackIsUp)('running_workouts keeps a completed or missed outcome', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `keep-outcome-${stamp}@example.test`
    const activityId = stamp
    let userId = ''
    let planId = ''
    let user: SupabaseClient

    const row = (slot: number, status: string, extra: Record<string, unknown> = {}) => ({
        user_id: userId, plan_id: planId, week_start: WEEK, slot, phase: 'base', environment: 'outdoor', kind: 'easy',
        intensity: 'easy', distance_km: 6, est_minutes: 36, structure: { segments: [] }, title: 'Easy 6 km', notes: '',
        status, source: 'generator', ...extra,
    })

    async function read(slot: number) {
        const { data, error } = await admin.from('running_workouts')
            .select('status, garmin_activity_id, actual, distance_km')
            .eq('user_id', userId).eq('week_start', WEEK).eq('slot', slot).single()
        expect(error).toBeNull()
        return { ...data!, distance_km: Number(data!.distance_km) }
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const plan = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: WEEK, fitness: FITNESS })
            .select('id').single()
        expect(plan.error).toBeNull()
        planId = plan.data!.id as string
        const activity = await admin.from('garmin_activities')
            .insert({ user_id: userId, garmin_activity_id: activityId, started_at: '2026-11-17T06:00:00Z', sport: 'running', distance_km: 6.1 })
        expect(activity.error).toBeNull()
        const workouts = await admin.from('running_workouts').insert([
            row(1, 'completed', { garmin_activity_id: activityId, actual: { distance_km: 6.1, moving_seconds: 2200, pace_s_per_km: 361, avg_hr: 140, flags: [] } }),
            row(2, 'missed'),
            row(3, 'planned'),
        ])
        expect(workouts.error).toBeNull()
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('skips an upsert that would set a completed or missed workout back to planned, and applies it to a planned one', async () => {
        const { error } = await user.from('running_workouts').upsert(
            [row(1, 'planned', { distance_km: 9, garmin_activity_id: null, actual: null }), row(2, 'planned', { distance_km: 9 }), row(3, 'planned', { distance_km: 9 })],
            { onConflict: 'user_id,week_start,slot' },
        )
        expect(error).toBeNull()
        expect(await read(1)).toMatchObject({ status: 'completed', garmin_activity_id: activityId, distance_km: 6 })
        expect(await read(2)).toMatchObject({ status: 'missed', distance_km: 6 })
        expect(await read(3)).toMatchObject({ status: 'planned', distance_km: 9 })
    })

    it('still lets a completed workout change while it stays completed (Wave 3 writes its signal flags)', async () => {
        const { error } = await user.from('running_workouts')
            .update({ actual: { distance_km: 6.1, moving_seconds: 2200, pace_s_per_km: 361, avg_hr: 140, flags: ['hr_above_cap'] } })
            .eq('user_id', userId).eq('week_start', WEEK).eq('slot', 1)
        expect(error).toBeNull()
        expect((await read(1)).actual).toMatchObject({ flags: ['hr_above_cap'] })
    })

    it('still lets a planned workout be completed', async () => {
        const { error } = await user.from('running_workouts')
            .update({ status: 'completed' }).eq('user_id', userId).eq('week_start', WEEK).eq('slot', 3)
        expect(error).toBeNull()
        expect((await read(3)).status).toBe('completed')
    })
})
```

Run: `npx vitest run src/utils/running/plan/keep-outcome.test.ts` (Docker up)
Expected: FAIL on the first test (slot 1 comes back `planned`).

- [ ] **Step 2: Write the migration**

Create `supabase/migrations/20261120000000_running_workouts_keep_outcome.sql`:

```sql
-- running_workouts: a completed or missed workout is never set back to
-- planned (docs/superpowers/plans/2026-11-20-running-plan-wave-2b.md, B10).
--
-- regeneratePlan upserts every slot it generates with status 'planned', from
-- a read taken moments earlier. If the morning stage completes a workout in
-- between (a goal saved on the Running tab while the stage runs), the upsert
-- would reset it: its run is then stamped reviewed and never matches again,
-- and the workout is later marked missed. This trigger skips exactly that
-- transition, row by row. Any other update goes through, including one that
-- keeps a completed row completed (Wave 3 writes signal flags into `actual`).
--
-- RLS intent: unchanged. running_workouts keeps its four ownership policies.
-- The function runs as the invoker (not SECURITY DEFINER) with an empty
-- search_path; a trigger function cannot be called directly, so the default
-- EXECUTE grant exposes nothing.

CREATE OR REPLACE FUNCTION public.running_workouts_keep_outcome()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.status IN ('completed', 'missed') AND NEW.status = 'planned' THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS running_workouts_keep_outcome ON public.running_workouts;
CREATE TRIGGER running_workouts_keep_outcome
    BEFORE UPDATE ON public.running_workouts
    FOR EACH ROW EXECUTE FUNCTION public.running_workouts_keep_outcome();
```

- [ ] **Step 3: Replay and run**

Run: `npx supabase db reset`
Expected: every migration replays, then the seed loads, with no error.

Run: `npx vitest run src/utils/running/ src/utils/ownership-rls.test.ts`
Expected: PASS. The trigger also binds the admin client: if an existing test sets a completed
row back to planned to stage a case, change that test to delete and re-insert the row instead,
and say so in the commit message. The trigger is the point.

- [ ] **Step 4: Commit**

```bash
git add supabase/migrations/20261120000000_running_workouts_keep_outcome.sql src/utils/running/plan/keep-outcome.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): a completed or missed workout is never set back to planned

Wave 2b B10. A BEFORE UPDATE trigger skips that one transition, so a
regeneration racing the morning stage cannot reset a run the stage just
matched. Every other update, including Wave 3's flags on a completed row,
still applies.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 5: The stage's HR write merges onto a fresh read

**Files:**
- Modify: `src/utils/running/coach/run.ts`
- Test: `src/utils/running/coach/run.test.ts`

**Interfaces:**
- Consumes: `mergeGarminHr(stored: HrInputs, fetched: GarminHrValues)` from `plan/hr-inputs.ts`;
  `GarminHrValues` from `@/utils/garmin/mapping`.
- Produces: no signature change. A read failure before the write is the warning
  `hr: running_plans read: <code>`.

- [ ] **Step 1: Write the failing test**

In `run.test.ts`, next to "keeps the reconcile's status when the HR write then fails, and says so
in a warning" (inside the same `describe`), add:

```ts
        it('merges Garmin HR onto a fresh read, so a manual value saved during the run survives (B9)', async () => {
            const fresh = await makeUser(true)
            const d = deps({
                fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }),
                // The Running tab saves a manual resting HR while the stage sits between its read and its write.
                applyReconcile: vi.fn<typeof applyReconcile>().mockImplementation(async () => {
                    const { error } = await admin.from('running_plans')
                        .update({ hr: { max: { value: 186, source: 'manual' }, rest: { value: 52, source: 'manual' } } })
                        .eq('user_id', fresh.userId)
                    expect(error).toBeNull()
                    return { status: 'done', applied: [], activities: [] }
                }),
            })
            const result = await runRunningCoach(fresh.user, fresh.userId, args(fresh.plannerRunId, new GarminClient()), d)

            expect(result).toMatchObject({ status: 'done', warnings: [] })
            const { data } = await admin.from('running_plans').select('hr').eq('user_id', fresh.userId).single()
            expect(data!.hr).toEqual({
                max: { value: 186, source: 'manual' },
                rest: { value: 52, source: 'manual' },
                lthr: { value: 172, source: 'garmin' },
            })
        })
```

Run: `npx vitest run src/utils/running/coach/run.test.ts` (Docker up)
Expected: FAIL — the stored `hr` has no `rest` (the stage wrote its stale copy over it).

- [ ] **Step 2: Implement**

In `src/utils/running/coach/run.ts`, add the imports:

```ts
import type { GarminHrValues } from '@/utils/garmin/mapping'
import type { HrInputs, RunningPlanRow } from '@/utils/running/plan/types'
```

(replacing the existing `import type { RunningPlanRow } …` line). In the HR block, keep the
fetched values:

```ts
                let hrChanged = false
                let fetchedHr: GarminHrValues | null = null
                if (args.client) {
                    const hr = await deps.fetchHrInputs(args.client, {
                        deadline: startedAt.getTime() + LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS,
                        now,
                    })
                    warnings.push(...hr.warnings)
                    const merged = mergeGarminHr(plan.hr, hr.values)
                    if (merged.changed) {
                        plan = { ...plan, hr: merged.hr }
                        hrChanged = true
                        fetchedHr = hr.values
                    }
                }
```

and replace step d with:

```ts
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
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/utils/running/coach/run.test.ts`
Expected: PASS, the new test and every existing one (the HR-write failure test still counts one
`update`; the new read is a `select`).

- [ ] **Step 4: Commit**

```bash
git add src/utils/running/coach/run.ts src/utils/running/coach/run.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
fix(running): the stage merges Garmin HR onto a fresh read of the plan

Wave 2b B9: the Running tab is now a second writer of running_plans.hr, so
the stage no longer writes back the copy it read minutes earlier.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 6: Lifecycle decisions — start week, first open week, race-day check, fitness, manual HR

**Files:**
- Modify: `src/utils/running/plan/constants.ts`, `src/utils/running/plan/hr-inputs.ts`
- Create: `src/utils/running/plan/lifecycle.ts`
- Test: `src/utils/running/plan/lifecycle.test.ts` (new), `src/utils/running/plan/hr-inputs.test.ts`

**Interfaces:**
- Consumes: `chooseAnchor`, `fitnessFromAnchor`, `PredictorRow`, `ResultCandidate` (`anchor.ts`);
  `planStartWeek`, `weekStartOf`, `addWeeks`, `daysBetween` (`season.ts`).
- Produces (all pure):
  - `VDOT_MIN = 20`, `VDOT_MAX = 85` in `constants.ts`.
  - `firstOpenWeek(workouts: readonly LockRow[], today: string, startWeek: string): string`
  - `startWeekFor(current: { kind: PlanKind; start_week: string } | null, kind: PlanKind, workouts: readonly LockRow[], today: string): string`
  - `raceDateProblem(raceDate: string, firstOpen: string): string | null`
  - `resolveFitness(input: { today: string; distance: RaceDistance | null; prior: Fitness | null; priorManual: ManualResult | null; manual: ManualResult | null; predictor: PredictorRow | null }): Fitness | null`
  - `export type LockRow = { week_start: string; status: WorkoutStatus }`
  - `applyManualHr(stored: HrInputs, entered: ManualHr): HrInputs` and
    `export type ManualHr = { max: number | null; rest: number | null; lthr: number | null }` in `hr-inputs.ts`.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/running/plan/lifecycle.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { PredictorRow } from './anchor'
import { firstOpenWeek, raceDateProblem, resolveFitness, startWeekFor, type LockRow } from './lifecycle'
import type { Fitness, ManualResult, WorkoutStatus } from './types'

// Wednesday 18 November 2026: this week is the week of Monday 16 November.
const TODAY = '2026-11-18'
const row = (week_start: string, status: WorkoutStatus): LockRow => ({ week_start, status })

describe('firstOpenWeek (B7)', () => {
    it('is the start week while the plan has not begun', () => {
        expect(firstOpenWeek([], '2026-11-19', '2026-11-23')).toBe('2026-11-23')
    })

    it('is this Monday once the plan runs and nothing this week is done', () => {
        expect(firstOpenWeek([row('2026-11-09', 'completed'), row('2026-11-16', 'planned')], TODAY, '2026-11-02')).toBe('2026-11-16')
    })

    it('is next Monday when this week already holds a completed or missed workout', () => {
        expect(firstOpenWeek([row('2026-11-16', 'completed')], TODAY, '2026-11-02')).toBe('2026-11-23')
        expect(firstOpenWeek([row('2026-11-16', 'missed')], TODAY, '2026-11-02')).toBe('2026-11-23')
    })
})

describe('startWeekFor (B6)', () => {
    it('starts a new plan this week from Monday to Wednesday, and next Monday from Thursday (§6.1)', () => {
        expect(startWeekFor(null, 'race', [], TODAY)).toBe('2026-11-16')
        expect(startWeekFor(null, 'race', [], '2026-11-19')).toBe('2026-11-23')
    })

    it("keeps a race plan's start week when its goal changes", () => {
        expect(startWeekFor({ kind: 'race', start_week: '2026-10-05' }, 'race', [row('2026-11-16', 'completed')], TODAY)).toBe('2026-10-05')
    })

    it('restarts on a change of kind, after any week that already holds a completed workout', () => {
        const racePlan = { kind: 'race' as const, start_week: '2026-10-05' }
        expect(startWeekFor(racePlan, 'maintenance', [row('2026-11-09', 'completed')], TODAY)).toBe('2026-11-16')
        expect(startWeekFor(racePlan, 'maintenance', [row('2026-11-16', 'completed')], TODAY)).toBe('2026-11-23')
    })
})

describe('raceDateProblem (B7)', () => {
    it('accepts a race in or after the first open week', () => {
        expect(raceDateProblem('2026-11-22', '2026-11-16')).toBeNull()
        expect(raceDateProblem('2027-04-11', '2026-11-23')).toBeNull()
    })

    it('names the first week a race can go in', () => {
        expect(raceDateProblem('2026-11-21', '2026-11-23')).toBe('Pick a race day on or after Mon 23 Nov: the plan can only change from that week.')
    })
})

describe('resolveFitness (B8)', () => {
    const result = (date: string, seconds = 1340): ManualResult => ({ distance_m: 5000, seconds, date })
    const predictor: PredictorRow = { date: '2026-11-17', race_pred_5k_seconds: 1300, race_pred_10k_seconds: 2700, race_pred_half_seconds: 6000 }
    const fromResult: Fitness = {
        vdot: 43.8, source: 'manual', distance_m: 5000, seconds: 1340, date: '2026-11-08', confidence: 'high',
        last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
    }
    const trial: Fitness = {
        vdot: 46, source: 'time_trial', distance_m: 5000, seconds: 1290, date: '2026-11-10', confidence: 'high',
        last_raise_on: null, last_reanchor_on: '2026-11-10', last_detrain_on: null,
    }
    const base = { today: TODAY, distance: 'half' as const, prior: null, priorManual: null, manual: null, predictor }

    it('creates from a result dated within 56 days, with high confidence', () => {
        expect(resolveFitness({ ...base, manual: result('2026-11-08') })).toMatchObject({
            source: 'manual', confidence: 'high', date: '2026-11-08', distance_m: 5000, seconds: 1340,
        })
    })

    it("creates from Garmin's race predictor when the result is older than 56 days, and from nothing returns null", () => {
        expect(resolveFitness({ ...base, manual: result('2026-09-01') })).toMatchObject({
            source: 'race_predictor', confidence: 'low', distance_m: 21097.5, seconds: 6120,
        })
        expect(resolveFitness({ ...base, predictor: null })).toBeNull()
    })

    it('keeps the stored fitness, a detraining included, when the result is unchanged', () => {
        const detrained = { ...fromResult, vdot: 41.2, last_detrain_on: '2026-11-15' }
        expect(resolveFitness({ ...base, prior: detrained, priorManual: result('2026-11-08'), manual: result('2026-11-08') })).toBe(detrained)
    })

    it('re-anchors on a new result newer than a measured anchor, keeping its stamps', () => {
        expect(resolveFitness({ ...base, prior: trial, manual: result('2026-11-15') })).toMatchObject({
            source: 'manual', date: '2026-11-15', last_reanchor_on: '2026-11-10',
        })
    })

    it('keeps a measured anchor newer than the new result; a result on the same date wins (D6)', () => {
        expect(resolveFitness({ ...base, prior: trial, manual: result('2026-11-05') })).toBe(trial)
        expect(resolveFitness({ ...base, prior: trial, manual: result('2026-11-10') })).toMatchObject({ source: 'manual' })
    })

    it('falls back to the predictor when the result is removed', () => {
        expect(resolveFitness({ ...base, prior: fromResult, priorManual: result('2026-11-08'), manual: null })).toMatchObject({ source: 'race_predictor' })
    })
})
```

Append to `src/utils/running/plan/hr-inputs.test.ts` (add `applyManualHr` to its import, and
`HrInputs` from `./types` if it is not imported):

```ts
describe('applyManualHr (B9)', () => {
    const stored: HrInputs = { max: { value: 190, source: 'garmin' }, rest: { value: 50, source: 'manual' }, lthr: { value: 170, source: 'manual' } }

    it('stores what was entered as manual, drops a manual value left empty, and keeps a Garmin value', () => {
        expect(applyManualHr(stored, { max: null, rest: null, lthr: 168 })).toEqual({
            max: { value: 190, source: 'garmin' },
            lthr: { value: 168, source: 'manual' },
        })
        expect(applyManualHr(stored, { max: 186, rest: 48, lthr: null })).toEqual({
            max: { value: 186, source: 'manual' },
            rest: { value: 48, source: 'manual' },
        })
    })
})
```

Run: `npx vitest run src/utils/running/plan/lifecycle.test.ts src/utils/running/plan/hr-inputs.test.ts`
Expected: FAIL (modules and exports missing).

- [ ] **Step 2: Implement**

Append to `src/utils/running/plan/constants.ts`:

```ts
// ── Wave 2b: the Running tab's inputs ────────────────────────────────────
/** Plan decision B12: a result outside this VDOT range is refused, so no 0, NaN or absurd anchor reaches the model. Daniels' tables span 30–85; 20 leaves room for a beginner. */
export const VDOT_MIN = 20
export const VDOT_MAX = 85
```

Append to `src/utils/running/plan/hr-inputs.ts`:

```ts
export type ManualHr = { max: number | null; rest: number | null; lthr: number | null }

/**
 * The owner's own HR values from the fitness inputs (§9.2, Wave 2b B9). Pure.
 * A value entered is stored as manual; a manual value left empty is removed,
 * so Garmin's value (or, for resting HR, the 7-day median) takes over again;
 * a Garmin value stays.
 */
export function applyManualHr(stored: HrInputs, entered: ManualHr): HrInputs {
    const hr: HrInputs = {}
    for (const key of ['max', 'rest', 'lthr'] as const) {
        const value = entered[key]
        const kept = stored[key]
        if (value !== null) hr[key] = { value, source: 'manual' }
        else if (kept && kept.source !== 'manual') hr[key] = kept
    }
    return hr
}
```

Create `src/utils/running/plan/lifecycle.ts`:

```ts
import { format, parseISO } from 'date-fns'
import { chooseAnchor, fitnessFromAnchor, type PredictorRow, type ResultCandidate } from './anchor'
import { ANCHOR_MAX_AGE_DAYS } from './constants'
import { addWeeks, daysBetween, planStartWeek, weekStartOf } from './season'
import type { Fitness, ManualResult, PlanKind, RaceDistance, WorkoutStatus } from './types'

/**
 * What a save on the Running tab decides before it writes (running plan spec
 * §6.1, §6.2, §9.2; Wave 2b B6–B8). Pure.
 */

export type LockRow = { week_start: string; status: WorkoutStatus }

/** The Monday after the latest week holding a completed or missed workout; null when none is. */
function weekAfterLocked(workouts: readonly LockRow[]): string | null {
    const latest = workouts.filter(w => w.status !== 'planned').map(w => w.week_start).sort().at(-1)
    return latest ? addWeeks(latest, 1) : null
}

/**
 * The first week a save may regenerate from (B7): never before the plan's
 * start, never in the past, and never a week holding a completed or missed
 * workout, because the generator does not size a week around kept slots.
 */
export function firstOpenWeek(workouts: readonly LockRow[], today: string, startWeek: string): string {
    return [startWeek, weekStartOf(today), weekAfterLocked(workouts) ?? startWeek].sort().at(-1)!
}

/**
 * The start week a save gives the plan (B6). A new plan, or a change of kind,
 * starts by §6.1's rule, pushed past any week that already holds a completed
 * or missed workout. A race plan whose goal changes keeps its start, so its
 * phases and cutback rhythm stay where they were.
 */
export function startWeekFor(
    current: { kind: PlanKind; start_week: string } | null,
    kind: PlanKind,
    workouts: readonly LockRow[],
    today: string,
): string {
    if (current && current.kind === kind) return current.start_week
    const rule = planStartWeek(today)
    const after = weekAfterLocked(workouts)
    return after !== null && after > rule ? after : rule
}

/** Null when the race can go in the plan; otherwise the first week it can (B7). */
export function raceDateProblem(raceDate: string, firstOpen: string): string | null {
    if (weekStartOf(raceDate) >= firstOpen) return null
    return `Pick a race day on or after ${format(parseISO(firstOpen), 'EEE d MMM')}: the plan can only change from that week.`
}

const sameResult = (a: ManualResult | null, b: ManualResult | null) =>
    a === b || (a !== null && b !== null && a.distance_m === b.distance_m && a.seconds === b.seconds && a.date === b.date)

/**
 * The fitness a save stores (§6.2, B8). An unchanged result keeps the stored
 * fitness, so an HR-only edit never undoes a re-anchor or a detraining. A new
 * or removed result re-chooses: the more recent of that result and a measured
 * anchor the plan already holds (a time trial or race within 56 days; a
 * manual result wins a same-date tie, D6), else Garmin's race predictor.
 * Null when there is no anchor at all: the form then asks for a result.
 */
export function resolveFitness(input: {
    today: string
    distance: RaceDistance | null
    prior: Fitness | null
    priorManual: ManualResult | null
    manual: ManualResult | null
    predictor: PredictorRow | null
}): Fitness | null {
    const { prior } = input
    if (prior && sameResult(input.manual, input.priorManual)) return prior
    const results: ResultCandidate[] = input.manual ? [{ source: 'manual', ...input.manual, environment: 'outdoor' }] : []
    const anchor = chooseAnchor({ today: input.today, distance: input.distance, results, predictor: input.predictor })
    const measured = prior && (prior.source === 'time_trial' || prior.source === 'race')
        && daysBetween(prior.date, input.today) <= ANCHOR_MAX_AGE_DAYS ? prior : null
    if (measured && (!anchor || anchor.source === 'race_predictor' || measured.date > anchor.date)) return measured
    return anchor ? fitnessFromAnchor(anchor, prior) : null
}
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/utils/running/plan/`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/utils/running/plan/constants.ts src/utils/running/plan/hr-inputs.ts src/utils/running/plan/hr-inputs.test.ts src/utils/running/plan/lifecycle.ts src/utils/running/plan/lifecycle.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): what a save decides: start week, first open week, race day, fitness, manual HR

Wave 2b B6-B9, pure: a save never regenerates a week holding a kept slot,
an HR-only edit keeps the fitness, and a manual HR left empty hands the
value back to Garmin.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 7: The shared input schemas

**Files:**
- Create: `src/app/plan/running/schemas.ts`
- Test: `src/app/plan/running/schemas.test.ts`

**Interfaces:**
- Consumes: `VDOT_MIN`, `VDOT_MAX` (Task 6); `vdotFromResult`; `addDays`.
- Produces:
  - `goalSchema(today)`, `maintenanceSchema(today)`, `fitnessSchema(today)`, `resultSchema(today)`
  - `type GoalPayload = { distance: '5k' | '10k' | 'half'; goal_seconds: number; race_date: string; result: ManualResult | null }`
  - `type MaintenancePayload = { result: ManualResult | null }`
  - `type FitnessPayload = { result: ManualResult | null; max_hr: number | null; rest_hr: number | null; lthr: number | null }`
    (all three as `z.infer` of the schemas; they match `GoalInput`, `MaintenanceInput` and `FitnessInput` of Task 8)
  - `fieldErrors(error: z.ZodError): Record<string, string>` keyed `'goal_seconds'`, `'result.date'` …
  - `firstIssue(error: z.ZodError): string`
  - `RACE_DISTANCES`, `RACE_DAY_MAX_DAYS = 364`, `RESULT_MAX_AGE_DAYS = 365`, `HR_LIMITS`.

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/schemas.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { fieldErrors, firstIssue, fitnessSchema, goalSchema, resultSchema } from './schemas'

const TODAY = '2026-11-18'
const errorsOf = (r: { success: boolean; error?: Parameters<typeof fieldErrors>[0] }) => (r.success ? {} : fieldErrors(r.error!))

describe('goalSchema', () => {
    const ok = { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: null }

    it('accepts a goal and strips anything else, a user id included', () => {
        expect(goalSchema(TODAY).parse({ ...ok, user_id: 'someone-else' })).toEqual(ok)
    })

    it('bounds the goal time to 10 minutes – 4 hours, whole seconds', () => {
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: 599 }))).toEqual({ goal_seconds: 'A goal time is at least 10 minutes.' })
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: 14_401 }))).toEqual({ goal_seconds: 'A goal time is at most 4 hours.' })
        expect(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: Number.NaN }).success).toBe(false)
        expect(goalSchema(TODAY).safeParse({ ...ok, goal_seconds: 6300.5 }).success).toBe(false)
    })

    it('takes a race day from tomorrow to 364 days ahead', () => {
        expect(goalSchema(TODAY).safeParse({ ...ok, race_date: '2026-11-18' }).success).toBe(false)
        expect(goalSchema(TODAY).safeParse({ ...ok, race_date: '2026-11-19' }).success).toBe(true)
        expect(goalSchema(TODAY).safeParse({ ...ok, race_date: '2027-11-17' }).success).toBe(true)
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, race_date: '2027-11-18' }))).toEqual({ race_date: 'Pick a race day from tomorrow to a year ahead.' })
        expect(errorsOf(goalSchema(TODAY).safeParse({ ...ok, race_date: '' }))).toEqual({ race_date: 'Pick a date.' })
    })

    it('refuses a distance the plan does not train for', () => {
        expect(goalSchema(TODAY).safeParse({ ...ok, distance: 'marathon' }).success).toBe(false)
    })
})

describe('resultSchema (B12)', () => {
    const ok = { distance_m: 5000, seconds: 1340, date: '2026-11-08' }

    it('accepts a 5K in 22:20 and a half at its official 21,097.5 m', () => {
        expect(resultSchema(TODAY).parse(ok)).toEqual(ok)
        expect(resultSchema(TODAY).safeParse({ distance_m: 21_097.5, seconds: 6300, date: '2026-11-01' }).success).toBe(true)
    })

    it('refuses 0, NaN, a fraction of a second, and a time no runner can run or would plan from', () => {
        for (const seconds of [0, Number.NaN, 1.5, 30, 5400]) expect(resultSchema(TODAY).safeParse({ ...ok, seconds }).success).toBe(false)
        expect(errorsOf(resultSchema(TODAY).safeParse({ ...ok, seconds: 600 }))).toEqual({
            seconds: 'That time is outside what the plan can use. Check the distance and the time.',
        })
    })

    it('takes a date in the past year, never the future', () => {
        expect(resultSchema(TODAY).safeParse({ ...ok, date: '2026-11-19' }).success).toBe(false)
        expect(resultSchema(TODAY).safeParse({ ...ok, date: '2025-11-18', seconds: 1500 }).success).toBe(true)
        expect(errorsOf(resultSchema(TODAY).safeParse({ ...ok, date: '2025-11-17' }))).toEqual({ date: 'Pick a date in the past year.' })
    })

    it('refuses under 1 km and over a marathon', () => {
        expect(resultSchema(TODAY).safeParse({ ...ok, distance_m: 999 }).success).toBe(false)
        expect(resultSchema(TODAY).safeParse({ ...ok, distance_m: 42_196, seconds: 14_000 }).success).toBe(false)
    })
})

describe('fitnessSchema', () => {
    const ok = { result: null, max_hr: 190, rest_hr: 50, lthr: 172 }

    it('accepts every HR field empty', () => {
        expect(fitnessSchema(TODAY).parse({ result: null, max_hr: null, rest_hr: null, lthr: null })).toEqual({ result: null, max_hr: null, rest_hr: null, lthr: null })
    })

    it("bounds each HR value to §9.2's range", () => {
        expect(errorsOf(fitnessSchema(TODAY).safeParse({ ...ok, max_hr: 99 }))).toMatchObject({ max_hr: 'Max HR: whole beats per minute, 100–230.' })
        expect(fitnessSchema(TODAY).safeParse({ ...ok, rest_hr: 101 }).success).toBe(false)
        expect(fitnessSchema(TODAY).safeParse({ ...ok, lthr: 221 }).success).toBe(false)
    })

    it('wants LTHR and resting HR below max HR', () => {
        expect(errorsOf(fitnessSchema(TODAY).safeParse({ ...ok, lthr: 195 }))).toEqual({ lthr: 'LTHR must be below max HR.' })
    })

    it("files a result's errors under result", () => {
        const r = fitnessSchema(TODAY).safeParse({ ...ok, result: { distance_m: 5000, seconds: 0, date: '2026-11-08' } })
        expect(Object.keys(errorsOf(r))).toEqual(['result.seconds'])
        expect(firstIssue(r.error!)).toBe('Enter a time.')
    })
})
```

Run: `npx vitest run src/app/plan/running/schemas.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 2: Implement**

Create `src/app/plan/running/schemas.ts`:

```ts
import { z } from 'zod'
import { VDOT_MAX, VDOT_MIN } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'
import { vdotFromResult } from '@/utils/running/plan/vdot'

/**
 * The Running tab's inputs (running plan spec §9.2; Wave 2b B12, B13). One
 * set of schemas, built from the planner's today, validates in the form and
 * again in the Server Action. Not a 'use server' file: both sides import it.
 */

export const RACE_DISTANCES = ['5k', '10k', 'half'] as const
export const GOAL_SECONDS_MIN = 600
export const GOAL_SECONDS_MAX = 14_400
/** A race day from tomorrow to 52 weeks ahead (§9.2). */
export const RACE_DAY_MAX_DAYS = 364
/** A result from the past year (§9.2). */
export const RESULT_MAX_AGE_DAYS = 365
export const HR_LIMITS = { max: [100, 230], rest: [30, 100], lthr: [100, 220] } as const

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.')

export function resultSchema(today: string) {
    return z
        .object({
            distance_m: z.number({ error: 'Enter a distance.' })
                .min(1000, 'A result must be at least 1 km.')
                .max(42_195, 'A result can be at most a marathon.'),
            seconds: z.number({ error: 'Enter a time.' }).int('Enter a time in whole seconds.').positive('Enter a time.'),
            date: isoDate,
        })
        .refine(r => r.date <= today && r.date >= addDays(today, -RESULT_MAX_AGE_DAYS), { error: 'Pick a date in the past year.', path: ['date'] })
        .refine(r => {
            const vdot = vdotFromResult(r.distance_m, r.seconds)
            return Number.isFinite(vdot) && vdot >= VDOT_MIN && vdot <= VDOT_MAX
        }, { error: 'That time is outside what the plan can use. Check the distance and the time.', path: ['seconds'] })
}

export function goalSchema(today: string) {
    return z.object({
        distance: z.enum(RACE_DISTANCES, { error: 'Pick a distance.' }),
        goal_seconds: z.number({ error: 'Enter a goal time.' })
            .int('Enter a goal time in whole seconds.')
            .min(GOAL_SECONDS_MIN, 'A goal time is at least 10 minutes.')
            .max(GOAL_SECONDS_MAX, 'A goal time is at most 4 hours.'),
        race_date: isoDate.refine(d => d > today && d <= addDays(today, RACE_DAY_MAX_DAYS), {
            error: 'Pick a race day from tomorrow to a year ahead.',
        }),
        result: resultSchema(today).nullable(),
    })
}

export function maintenanceSchema(today: string) {
    return z.object({ result: resultSchema(today).nullable() })
}

function hrField(key: keyof typeof HR_LIMITS, label: string) {
    const [min, max] = HR_LIMITS[key]
    const message = `${label}: whole beats per minute, ${min}–${max}.`
    return z.number({ error: message }).int(message).min(min, message).max(max, message).nullable()
}

export function fitnessSchema(today: string) {
    return z
        .object({
            result: resultSchema(today).nullable(),
            max_hr: hrField('max', 'Max HR'),
            rest_hr: hrField('rest', 'Resting HR'),
            lthr: hrField('lthr', 'LTHR'),
        })
        .refine(v => v.max_hr === null || v.lthr === null || v.lthr < v.max_hr, { error: 'LTHR must be below max HR.', path: ['lthr'] })
        .refine(v => v.max_hr === null || v.rest_hr === null || v.rest_hr < v.max_hr, { error: 'Resting HR must be below max HR.', path: ['rest_hr'] })
}

export type GoalPayload = z.infer<ReturnType<typeof goalSchema>>
export type MaintenancePayload = z.infer<ReturnType<typeof maintenanceSchema>>
export type FitnessPayload = z.infer<ReturnType<typeof fitnessSchema>>

/** One message per field, keyed by its dotted path ('goal_seconds', 'result.date'); the first issue wins. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
    const out: Record<string, string> = {}
    for (const issue of error.issues) {
        const key = issue.path.map(String).join('.')
        if (!(key in out)) out[key] = issue.message
    }
    return out
}

/** The first issue's message, for an action's single error line. */
export function firstIssue(error: z.ZodError): string {
    return error.issues[0]?.message ?? 'Check the form and try again.'
}
```

If Zod 4 reports a type error for a missing or `NaN` number with its own default message instead
of the `{ error }` given (check `firstIssue` in the last test), keep the `{ error }` form and
assert on whatever message the installed Zod produces only if it is still specific; never weaken
the test to `success === false` alone for that case.

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/app/plan/running/schemas.test.ts`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/app/plan/running/schemas.ts src/app/plan/running/schemas.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): the Running tab's input schemas, shared by the forms and the actions

Wave 2b B12: a result must be a real, recent, plausible run (VDOT 20-85),
so no 0 or NaN reaches the VDOT functions; goal time, race day and HR are
bounded as spec section 9.2 says.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 8: Saving against the database — `saveGoal`, `startMaintenancePlan`, `saveFitness`

**Files:**
- Modify: `src/utils/running/plan/persist.ts`
- Create: `src/utils/running/plan/save.ts`
- Test: `src/utils/running/plan/save.test.ts`

**Interfaces:**
- Consumes: Task 6's lifecycle functions and `applyManualHr`; `regeneratePlan`, `loadWorkouts`
  (`persist.ts`); `shortPlanWarning` (`phases.ts`).
- Produces:
  - in `persist.ts`: `loadPlan(supabase, userId): Promise<RunningPlanRow | null>`,
    `loadPredictor(supabase, userId): Promise<PredictorRow | null>`,
    `loadRestingMedian(supabase, userId, today): Promise<number | null>` (extracted from
    `loadGenerationInputs`, which now calls it).
  - in `save.ts`:
    - `type SaveContext = { today: string; timezone: string; now?: () => Date }`
    - `type SaveOutcome = { ok: true; warning?: string } | { error: string }`
    - `type GoalInput = { distance: RaceDistance; goal_seconds: number; race_date: string; result: ManualResult | null }`
    - `type MaintenanceInput = { result: ManualResult | null }`
    - `type FitnessInput = { result: ManualResult | null; max_hr: number | null; rest_hr: number | null; lthr: number | null }`
    - `saveGoal(supabase, userId, input: GoalInput, ctx: SaveContext): Promise<SaveOutcome>`
    - `startMaintenancePlan(supabase, userId, input: MaintenanceInput, ctx): Promise<SaveOutcome>`
    - `saveFitness(supabase, userId, input: FitnessInput, ctx): Promise<SaveOutcome>`
    - `NEEDS_RESULT`, `NO_PLAN` (the two refusal messages)
    - `saveErrorCode(err: unknown): string` — `'<table> <step>: <code>'` or `'unexpected: <name>'`, safe to log.

  A database failure throws `Error('<table> <step>: <code>')`; a `PlanInvariantError` from the
  generator passes through. Task 9's actions catch both.

- [ ] **Step 1: Extract the persist helpers**

In `src/utils/running/plan/persist.ts`, add (and import `PredictorRow` from `./anchor`):

```ts
export async function loadPlan(supabase: SupabaseClient, userId: string): Promise<RunningPlanRow | null> {
    const { data, error } = await supabase.from('running_plans').select('*').eq('user_id', userId).maybeSingle()
    if (error) throw new Error(`running_plans read: ${error.code}`)
    return (data as RunningPlanRow | null) ?? null
}

/** The latest garmin_daily_metrics row that carries a race prediction (§6.2), or null. */
export async function loadPredictor(supabase: SupabaseClient, userId: string): Promise<PredictorRow | null> {
    const { data, error } = await supabase
        .from('garmin_daily_metrics')
        .select('date, race_pred_5k_seconds, race_pred_10k_seconds, race_pred_half_seconds')
        .eq('user_id', userId)
        .or('race_pred_5k_seconds.not.is.null,race_pred_10k_seconds.not.is.null,race_pred_half_seconds.not.is.null')
        .order('date', { ascending: false })
        .limit(1)
        .maybeSingle()
    if (error) throw new Error(`garmin_daily_metrics predictor: ${error.code}`)
    return (data as PredictorRow | null) ?? null
}

/** The median of the last seven days' resting HR (§4.4), or null. */
export async function loadRestingMedian(supabase: SupabaseClient, userId: string, today: string): Promise<number | null> {
    const { data, error } = await supabase
        .from('garmin_daily_metrics')
        .select('resting_hr')
        .eq('user_id', userId)
        .gte('date', addDays(today, -(RESTING_HR_DAYS - 1)))
        .lte('date', today)
    if (error) throw new Error(`garmin_daily_metrics read: ${error.code}`)
    return medianRestingHr((data ?? []).map(m => (m.resting_hr as number | null) ?? null))
}
```

and replace the `metrics` query at the end of `loadGenerationInputs` with
`const restingMedian = await loadRestingMedian(supabase, userId, today)`. Run
`npx vitest run src/utils/running/plan/persist.test.ts` — still PASS.

- [ ] **Step 2: Write the failing tests**

Create `src/utils/running/plan/save.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadWorkouts } from './persist'
import { NEEDS_RESULT, NO_PLAN, saveFitness, saveGoal, startMaintenancePlan, type SaveContext } from './save'
import type { Fitness, ManualResult, RunningPlanRow } from './types'

const stackIsUp = await checkStackIsUp()

// Wednesday 18 November 2026, 10:00 in Helsinki: the plan starts this week (§6.1).
const CTX: SaveContext = { today: '2026-11-18', timezone: 'Europe/Helsinki', now: () => new Date('2026-11-18T08:00:00Z') }
const RESULT: ManualResult = { distance_m: 5000, seconds: 1340, date: '2026-11-08' }
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

describe.skipIf(!stackIsUp)('saving the Running tab', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    let nextActivity = stamp * 10

    async function makeUser(): Promise<{ user: SupabaseClient; userId: string }> {
        const email = `running-save-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        users.push(created.data.user!.id)
        return { user: await signIn(email), userId: created.data.user!.id }
    }

    async function seedRun(userId: string, startedAt: string, km: number): Promise<number> {
        const id = nextActivity++
        const { error } = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running', distance_km: km, duration_minutes: Math.round(km * 6),
        })
        expect(error).toBeNull()
        return id
    }

    async function planRow(userId: string): Promise<RunningPlanRow | null> {
        const { data, error } = await admin.from('running_plans').select('*').eq('user_id', userId).maybeSingle()
        expect(error).toBeNull()
        return data as RunningPlanRow | null
    }

    async function reviewedAt(userId: string, id: number): Promise<string | null> {
        const { data } = await admin.from('garmin_activities').select('reviewed_at').eq('user_id', userId).eq('garmin_activity_id', id).single()
        return (data?.reviewed_at as string | null) ?? null
    }

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('creates a race plan from a result: this week, every earlier run stamped reviewed, the short-plan warning (B6, B11)', async () => {
        const { user, userId } = await makeUser()
        const before = await seedRun(userId, '2026-11-14T08:00:00Z', 8)
        const inWeek = await seedRun(userId, '2026-11-16T05:00:00Z', 6)

        const out = await saveGoal(user, userId, { distance: 'half', goal_seconds: 6300, race_date: '2027-01-10', result: RESULT }, CTX)

        expect(out).toEqual({ ok: true, warning: 'Only 8 weeks to race day: a half-marathon plan wants at least 10. The base phase is shortened first.' })
        const plan = (await planRow(userId))!
        expect(plan).toMatchObject({
            kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-01-10', start_week: '2026-11-16',
            manual_result: RESULT, fitness: { source: 'manual', confidence: 'high', date: '2026-11-08' },
        })
        expect(await reviewedAt(userId, before)).not.toBeNull()
        expect(await reviewedAt(userId, inWeek)).toBeNull()
        const rows = await loadWorkouts(user, userId, plan.id)
        expect(rows[0].week_start).toBe('2026-11-16')
        expect(rows.filter(r => r.kind === 'race').map(r => [r.week_start, r.slot])).toEqual([['2027-01-04', 1]])
    })

    it('refuses to create a plan with no result and no race prediction, and writes nothing', async () => {
        const { user, userId } = await makeUser()
        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2027-03-07', result: null }, CTX)).toEqual({ error: NEEDS_RESULT })
        expect(await planRow(userId)).toBeNull()
    })

    it("starts a maintenance plan from Garmin's latest race prediction, skipping a newer row without one", async () => {
        const { user, userId } = await makeUser()
        const metrics = await admin.from('garmin_daily_metrics').insert([
            { user_id: userId, date: '2026-11-17', race_pred_5k_seconds: 1290, race_pred_10k_seconds: 2690, race_pred_half_seconds: 5950 },
            { user_id: userId, date: '2026-11-18', resting_hr: 50 },
        ])
        expect(metrics.error).toBeNull()

        expect(await startMaintenancePlan(user, userId, { result: null }, CTX)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({
            kind: 'maintenance', start_week: '2026-11-16',
            fitness: { source: 'race_predictor', confidence: 'low', distance_m: 21097.5, seconds: 6069, date: '2026-11-17' },
        })
    })

    it('a goal change keeps the start and the fitness, regenerates from the first open week, refuses an earlier race day; "No race" then restarts as maintenance (B5–B7, B10)', async () => {
        const { user, userId } = await makeUser()
        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: RESULT }, CTX)).toEqual({ ok: true })
        const plan = (await planRow(userId))!
        const rows = await loadWorkouts(user, userId, plan.id)
        const monday = rows.find(r => r.week_start === '2026-11-16' && r.slot === 1)!
        const run = await seedRun(userId, '2026-11-16T05:00:00Z', 9)
        const done = await admin.from('running_workouts').update({ status: 'completed', garmin_activity_id: run }).eq('id', monday.id)
        expect(done.error).toBeNull()
        const restOfThisWeek = rows.filter(r => r.week_start === '2026-11-16' && r.slot !== 1).map(r => [r.id, r.distance_km, r.title])

        // The goal changes: a later race, a faster time.
        expect(await saveGoal(user, userId, { distance: 'half', goal_seconds: 6000, race_date: '2027-05-09', result: null }, CTX)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({ goal_seconds: 6000, race_date: '2027-05-09', start_week: '2026-11-16', fitness: plan.fitness })
        const after = await loadWorkouts(user, userId, plan.id)
        expect(after.find(r => r.id === monday.id)).toMatchObject({ status: 'completed', garmin_activity_id: run })
        expect(after.filter(r => r.week_start === '2026-11-16' && r.slot !== 1).map(r => [r.id, r.distance_km, r.title])).toEqual(restOfThisWeek)
        expect(after.filter(r => r.kind === 'race').map(r => r.week_start)).toEqual(['2027-05-03'])

        // This week holds a completed run, so a race this Sunday cannot go in.
        expect(await saveGoal(user, userId, { distance: '5k', goal_seconds: 1300, race_date: '2026-11-22', result: null }, CTX)).toEqual({
            error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.',
        })

        // "No race": maintenance from next Monday, one block, the race plan's future gone.
        expect(await startMaintenancePlan(user, userId, { result: null }, CTX)).toEqual({ ok: true })
        const maintenance = (await planRow(userId))!
        expect(maintenance).toMatchObject({ kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-11-23', fitness: plan.fitness })
        const future = (await loadWorkouts(user, userId, plan.id)).filter(r => r.week_start >= '2026-11-23')
        expect([...new Set(future.map(r => r.week_start))]).toEqual(['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'])
        expect(future.every(r => r.phase.startsWith('maintenance'))).toBe(true)

        // Again: nothing to do.
        expect(await startMaintenancePlan(user, userId, { result: null }, { ...CTX, now: () => new Date('2026-11-18T09:00:00Z') })).toEqual({ ok: true })
        expect((await planRow(userId))!.generated_at).toBe(maintenance.generated_at)
    })

    it("starts a second race after a completed one, keeping the old race as history (B5)", async () => {
        const { user, userId } = await makeUser()
        const raced = await seedRun(userId, '2026-10-11T07:00:00Z', 10)
        const inserted = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-10-19', fitness: FITNESS })
            .select('id').single()
        expect(inserted.error).toBeNull()
        const planId = inserted.data!.id as string
        const old = (slot: number, kind: string, km: number, status: string, garmin_activity_id: number | null = null) => ({
            user_id: userId, plan_id: planId, week_start: '2026-10-05', slot, phase: 'taper', environment: 'outdoor', kind,
            intensity: kind === 'race' ? 'hard' : 'easy', distance_km: km, est_minutes: Math.round(km * 6),
            structure: { segments: [] }, title: kind, notes: '', status, garmin_activity_id, source: 'generator',
        })
        const history = await admin.from('running_workouts').insert([
            old(1, 'race', 10, 'completed', raced), old(2, 'easy_strides', 5, 'completed'), old(3, 'easy', 4, 'missed'),
        ])
        expect(history.error).toBeNull()

        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2640, race_date: '2027-03-07', result: null }, CTX)).toEqual({ ok: true })
        const rows = await loadWorkouts(user, userId, planId)
        expect(rows.filter(r => r.kind === 'race').map(r => [r.week_start, r.status])).toEqual([['2026-10-05', 'completed'], ['2027-03-01', 'planned']])
    })

    it('saves HR alone without touching the fitness, re-anchors on a new result, and refuses without a plan (B8, B9)', async () => {
        const { user, userId } = await makeUser()
        expect(await saveFitness(user, userId, { result: null, max_hr: 190, rest_hr: null, lthr: null }, CTX)).toEqual({ error: NO_PLAN })

        expect(await saveGoal(user, userId, { distance: '10k', goal_seconds: 2700, race_date: '2027-03-07', result: RESULT }, CTX)).toEqual({ ok: true })
        // The stage detrained the plan since, and Garmin and the owner each gave an HR value.
        const detrained = { ...(await planRow(userId))!.fitness, vdot: 41, last_detrain_on: '2026-11-17' }
        const staged = await admin.from('running_plans')
            .update({ fitness: detrained, hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 175, source: 'manual' } } })
            .eq('user_id', userId)
        expect(staged.error).toBeNull()

        const later = { ...CTX, now: () => new Date('2026-11-18T09:00:00Z') }
        expect(await saveFitness(user, userId, { result: RESULT, max_hr: null, rest_hr: 52, lthr: null }, later)).toEqual({ ok: true })
        const hrOnly = (await planRow(userId))!
        expect(hrOnly.fitness).toEqual(detrained)
        expect(hrOnly.hr).toEqual({ max: { value: 190, source: 'garmin' }, rest: { value: 52, source: 'manual' } })
        expect(hrOnly.generated_at).toBe('2026-11-18T09:00:00+00:00')

        const newer: ManualResult = { distance_m: 10_000, seconds: 2760, date: '2026-11-15' }
        expect(await saveFitness(user, userId, { result: newer, max_hr: null, rest_hr: 52, lthr: null }, later)).toEqual({ ok: true })
        expect(await planRow(userId)).toMatchObject({
            manual_result: newer,
            fitness: { source: 'manual', distance_m: 10_000, seconds: 2760, date: '2026-11-15', last_detrain_on: '2026-11-17' },
        })
    })
})
```

Run: `npx vitest run src/utils/running/plan/save.test.ts` (Docker up)
Expected: FAIL (module `./save` missing).

- [ ] **Step 3: Implement**

Create `src/utils/running/plan/save.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { fromZonedTime } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { applyManualHr } from './hr-inputs'
import { firstOpenWeek, raceDateProblem, resolveFitness, startWeekFor } from './lifecycle'
import { loadPlan, loadPredictor, loadWorkouts, regeneratePlan } from './persist'
import { shortPlanWarning } from './phases'
import { weekStartOf, weeksBetween } from './season'
import type { Fitness, ManualResult, PlanKind, RaceDistance, RunningPlanRow } from './types'

/**
 * The Running tab's saves against the database (running plan spec §9.2;
 * Wave 2b B5–B11). The Server Actions validate, then call these. Every write
 * names user_id and runs under the caller's session. A database error throws
 * Error('<table> <step>: <code>'); a PlanInvariantError from the generator
 * passes through. A refusal the owner can act on is returned, not thrown.
 */

export type SaveContext = { today: string; timezone: string; now?: () => Date }
export type SaveOutcome = { ok: true; warning?: string } | { error: string }
export type GoalInput = { distance: RaceDistance; goal_seconds: number; race_date: string; result: ManualResult | null }
export type MaintenanceInput = { result: ManualResult | null }
export type FitnessInput = { result: ManualResult | null; max_hr: number | null; rest_hr: number | null; lthr: number | null }

export const NEEDS_RESULT = "Enter a recent result: there's no Garmin race prediction to start from."
export const NO_PLAN = 'Save a goal or start a maintenance plan first.'

/** A thrown step as something safe to log: '<table> <step>: <code>', or the error's name. */
export function saveErrorCode(err: unknown): string {
    if (err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z_]+$/.test(err.message)) return err.message
    return `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
}

type PlanFields = Pick<RunningPlanRow, 'kind' | 'distance' | 'goal_seconds' | 'race_date' | 'start_week' | 'fitness' | 'manual_result'>

async function upsertPlan(supabase: SupabaseClient, userId: string, fields: PlanFields, stamp: string): Promise<RunningPlanRow> {
    const { data, error } = await supabase
        .from('running_plans')
        .upsert({ user_id: userId, ...fields, updated_at: stamp }, { onConflict: 'user_id' })
        .select('*')
        .single()
    if (error || !data) throw new Error(`running_plans upsert: ${error?.code ?? 'no_row'}`)
    return data as RunningPlanRow
}

/** B11: a new plan starts with no backlog. Every running activity before the start week (local midnight) is stamped reviewed. */
async function stampHistoryReviewed(supabase: SupabaseClient, userId: string, startWeek: string, timezone: string, stamp: string) {
    const before = fromZonedTime(`${startWeek}T00:00:00`, timezone).toISOString()
    const { error } = await supabase
        .from('garmin_activities')
        .update({ reviewed_at: stamp })
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .is('reviewed_at', null)
        .lt('started_at', before)
    if (error) throw new Error(`garmin_activities stamp: ${error.code}`)
}

/** B6: a change of kind replaces the old plan's future. Its planned workouts from the new start go first; completed and missed rows stay. */
async function clearPlannedFrom(supabase: SupabaseClient, userId: string, planId: string, week: string) {
    const { error } = await supabase
        .from('running_workouts')
        .delete()
        .eq('user_id', userId)
        .eq('plan_id', planId)
        .eq('status', 'planned')
        .gte('week_start', week)
    if (error) throw new Error(`running_workouts clear: ${error.code}`)
}

/** The fitness and result a new plan starts from (B8), or null when there is no anchor. */
async function initialFitness(supabase: SupabaseClient, userId: string, today: string, distance: RaceDistance | null, result: ManualResult | null) {
    const fitness = resolveFitness({ today, distance, prior: null, priorManual: null, manual: result, predictor: await loadPredictor(supabase, userId) })
    return fitness ? { fitness, manual_result: result } : null
}

async function writePlan(
    supabase: SupabaseClient,
    userId: string,
    kind: PlanKind,
    goal: Pick<RunningPlanRow, 'distance' | 'goal_seconds' | 'race_date'>,
    result: ManualResult | null,
    ctx: SaveContext,
): Promise<{ error: string } | { ok: true; plan: RunningPlanRow }> {
    const stamp = (ctx.now ?? (() => new Date()))()
    const current = await loadPlan(supabase, userId)
    const workouts = current ? await loadWorkouts(supabase, userId, current.id) : []
    const start = startWeekFor(current, kind, workouts, ctx.today)
    const from = firstOpenWeek(workouts, ctx.today, start)
    if (goal.race_date) {
        const problem = raceDateProblem(goal.race_date, from)
        if (problem) return { error: problem }
    }

    // A goal change keeps the stored fitness (B8); only a new plan chooses an anchor.
    const anchor: { fitness: Fitness; manual_result: ManualResult | null } | null = current
        ? { fitness: current.fitness, manual_result: current.manual_result }
        : await initialFitness(supabase, userId, ctx.today, goal.distance, result)
    if (!anchor) return { error: NEEDS_RESULT }

    const plan = await upsertPlan(supabase, userId, { kind, ...goal, start_week: start, ...anchor }, stamp.toISOString())
    if (!current) await stampHistoryReviewed(supabase, userId, start, ctx.timezone, stamp.toISOString())
    if (current && current.kind !== kind) await clearPlannedFrom(supabase, userId, plan.id, start)
    await regeneratePlan(supabase, userId, plan, { fromWeek: from, today: ctx.today, timezone: ctx.timezone, now: () => stamp })
    return { ok: true, plan }
}

/**
 * Save goal (§9.2): a race plan for this distance, goal time and race day.
 * `input.result` is read only when the plan is created; afterwards the
 * fitness inputs own it (B8).
 */
export async function saveGoal(supabase: SupabaseClient, userId: string, input: GoalInput, ctx: SaveContext): Promise<SaveOutcome> {
    const out = await writePlan(supabase, userId, 'race', { distance: input.distance, goal_seconds: input.goal_seconds, race_date: input.race_date }, input.result, ctx)
    if ('error' in out) return out
    const warning = shortPlanWarning(input.distance, weeksBetween(out.plan.start_week, weekStartOf(input.race_date)) + 1)
    return warning ? { ok: true, warning } : { ok: true }
}

/** No race / Start maintenance plan (§9.2). Already a maintenance plan: nothing to do. */
export async function startMaintenancePlan(supabase: SupabaseClient, userId: string, input: MaintenanceInput, ctx: SaveContext): Promise<SaveOutcome> {
    const current = await loadPlan(supabase, userId)
    if (current?.kind === 'maintenance') return { ok: true }
    const out = await writePlan(supabase, userId, 'maintenance', { distance: null, goal_seconds: null, race_date: null }, input.result, ctx)
    return 'error' in out ? out : { ok: true }
}

/** Edit fitness inputs (§9.2): the result and the three HR values, then a regeneration from the first open week (B7–B9). */
export async function saveFitness(supabase: SupabaseClient, userId: string, input: FitnessInput, ctx: SaveContext): Promise<SaveOutcome> {
    const stamp = (ctx.now ?? (() => new Date()))()
    const current = await loadPlan(supabase, userId)
    if (!current) return { error: NO_PLAN }
    const fitness = resolveFitness({
        today: ctx.today,
        distance: current.distance,
        prior: current.fitness,
        priorManual: current.manual_result,
        manual: input.result,
        predictor: await loadPredictor(supabase, userId),
    })
    if (!fitness) return { error: NEEDS_RESULT }
    const hr = applyManualHr(current.hr, { max: input.max_hr, rest: input.rest_hr, lthr: input.lthr })
    const { error } = await supabase
        .from('running_plans')
        .update({ fitness, manual_result: input.result, hr, updated_at: stamp.toISOString() })
        .eq('user_id', userId)
        .eq('id', current.id)
    if (error) throw new Error(`running_plans update: ${error.code}`)
    const workouts = await loadWorkouts(supabase, userId, current.id)
    const plan: RunningPlanRow = { ...current, fitness, manual_result: input.result, hr }
    await regeneratePlan(supabase, userId, plan, {
        fromWeek: firstOpenWeek(workouts, ctx.today, current.start_week), today: ctx.today, timezone: ctx.timezone, now: () => stamp,
    })
    return { ok: true }
}
```

`startMaintenancePlan` reads the plan twice (once to return early, once in `writePlan`): one
extra small read, kept for the early return's clarity. `writePlan` returns the stored plan so
`saveGoal` can compute the short-plan warning from the start week it actually got.

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/`
Expected: PASS. If the half plan in the first test throws a `PlanInvariantError`, that is a
generator bug in a short plan with winter weeks: stop and report it with the violation text,
do not loosen the test.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/persist.ts src/utils/running/plan/save.ts src/utils/running/plan/save.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): save a goal, start maintenance, save fitness inputs

Wave 2b B5-B11 against the database: a new plan stamps its history
reviewed; a goal change keeps the start and the fitness and regenerates
only from the first open week; a change of kind replaces the old plan's
future; an HR-only edit keeps the fitness.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 9: The Server Actions

**Files:**
- Create: `src/app/plan/running/action-types.ts`, `src/app/plan/running/actions.ts`
- Test: `src/app/plan/running/actions.test.ts`

**Interfaces:**
- Consumes: Task 7's schemas; Task 8's `saveGoal`, `startMaintenancePlan`, `saveFitness`,
  `saveErrorCode`; `readPlannerTimezone` (`@/utils/planner/settings`); `getMyTier`.
- Produces:
  - `type RunningActionResult = { ok: true; warning?: string } | { error: string }` in `action-types.ts`
  - `saveRunningGoal(payload: unknown): Promise<RunningActionResult>`
  - `startMaintenance(payload: unknown): Promise<RunningActionResult>`
  - `saveFitnessInputs(payload: unknown): Promise<RunningActionResult>`
  - `RUNNING_SAVE_FAILED = 'Could not update your running plan. Try again.'` (exported from `action-types.ts`)

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/actions.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'

const getUser = vi.fn()
const getMyTier = vi.fn()
const readPlannerTimezone = vi.fn()
const revalidatePath = vi.fn()
const saveGoal = vi.fn()
const startMaintenancePlan = vi.fn()
const saveFitness = vi.fn()
const client = { auth: { getUser: (...args: unknown[]) => getUser(...args) } }

vi.mock('@/utils/supabase/server', () => ({ createClient: async () => client }))
vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: (...args: unknown[]) => getMyTier(...args) }))
vi.mock('@/utils/planner/settings', () => ({ readPlannerTimezone: (...args: unknown[]) => readPlannerTimezone(...args) }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))
vi.mock('@/utils/running/plan/save', async importOriginal => ({
    ...(await importOriginal<typeof import('@/utils/running/plan/save')>()),
    saveGoal: (...args: unknown[]) => saveGoal(...args),
    startMaintenancePlan: (...args: unknown[]) => startMaintenancePlan(...args),
    saveFitness: (...args: unknown[]) => saveFitness(...args),
}))

import { RUNNING_SAVE_FAILED } from './action-types'
import { saveFitnessInputs, saveRunningGoal, startMaintenance } from './actions'

const CTX = { today: '2026-11-18', timezone: 'Europe/Helsinki' }
const GOAL = { distance: 'half', goal_seconds: 6300, race_date: '2027-04-11', result: null }

beforeEach(() => {
    vi.clearAllMocks()
    // 23:30 UTC on 17 November is 01:30 on the 18th in Helsinki: "today" is the planner's day.
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-17T23:30:00Z'))
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    getMyTier.mockResolvedValue('full')
    readPlannerTimezone.mockResolvedValue({ ok: true, timezone: 'Europe/Helsinki' })
    saveGoal.mockResolvedValue({ ok: true })
    startMaintenancePlan.mockResolvedValue({ ok: true })
    saveFitness.mockResolvedValue({ ok: true })
})

afterEach(() => {
    vi.useRealTimers()
})

describe('saveRunningGoal', () => {
    it("saves as the signed-in user, never a user id from the payload, on the planner's today, and refreshes /plan", async () => {
        expect(await saveRunningGoal({ ...GOAL, user_id: 'someone-else' })).toEqual({ ok: true })
        expect(saveGoal).toHaveBeenCalledWith(client, 'user-1', GOAL, CTX)
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('passes the short-plan warning through', async () => {
        saveGoal.mockResolvedValue({ ok: true, warning: 'Only 8 weeks to race day…' })
        expect(await saveRunningGoal(GOAL)).toEqual({ ok: true, warning: 'Only 8 weeks to race day…' })
    })

    it('refuses an invalid goal without saving', async () => {
        expect(await saveRunningGoal({ ...GOAL, goal_seconds: 300 })).toEqual({ error: 'A goal time is at least 10 minutes.' })
        expect(saveGoal).not.toHaveBeenCalled()
    })

    it("returns the save's own refusal and does not refresh", async () => {
        saveGoal.mockResolvedValue({ error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.' })
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.' })
        expect(revalidatePath).not.toHaveBeenCalled()
    })

    it('turns a thrown save into a plain error and logs only its code', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        saveGoal.mockRejectedValue(new Error('running_plans upsert: 23505'))
        expect(await saveRunningGoal(GOAL)).toEqual({ error: RUNNING_SAVE_FAILED })
        expect(log).toHaveBeenCalledWith('saveRunningGoal failed:', 'running_plans upsert: 23505')
        log.mockRestore()
    })

    it('refuses a signed-out caller, a competitor, and an unreadable timezone, saving nothing', async () => {
        getUser.mockResolvedValueOnce({ data: { user: null } })
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'Not authenticated' })
        getMyTier.mockResolvedValueOnce('competitor')
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'The running plan is not available on this account.' })
        readPlannerTimezone.mockResolvedValueOnce({ ok: false, error: 'planner_settings read: 08006' })
        expect(await saveRunningGoal(GOAL)).toEqual({ error: 'Could not read your timezone. Try again.' })
        expect(saveGoal).not.toHaveBeenCalled()
    })
})

describe('startMaintenance and saveFitnessInputs', () => {
    it('start a maintenance plan as the signed-in user', async () => {
        expect(await startMaintenance({ result: null })).toEqual({ ok: true })
        expect(startMaintenancePlan).toHaveBeenCalledWith(client, 'user-1', { result: null }, CTX)
    })

    it('save fitness inputs as the signed-in user, and refuse an LTHR above max HR', async () => {
        const inputs = { result: null, max_hr: 190, rest_hr: null, lthr: 172 }
        expect(await saveFitnessInputs(inputs)).toEqual({ ok: true })
        expect(saveFitness).toHaveBeenCalledWith(client, 'user-1', inputs, CTX)
        expect(await saveFitnessInputs({ ...inputs, lthr: 195 })).toEqual({ error: 'LTHR must be below max HR.' })
        expect(saveFitness).toHaveBeenCalledTimes(1)
    })
})
```

Run: `npx vitest run src/app/plan/running/actions.test.ts`
Expected: FAIL (modules missing).

- [ ] **Step 2: Implement**

Create `src/app/plan/running/action-types.ts`:

```ts
/** What the Running tab's Server Actions return to its forms. */
export type RunningActionResult = { ok: true; warning?: string } | { error: string }

export const RUNNING_SAVE_FAILED = 'Could not update your running plan. Try again.'
```

Create `src/app/plan/running/actions.ts`:

```ts
'use server'

import { revalidatePath } from 'next/cache'
import { formatInTimeZone } from 'date-fns-tz'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/utils/supabase/server'
import { getMyTier } from '@/utils/profile/get-tier'
import { readPlannerTimezone } from '@/utils/planner/settings'
import {
    saveErrorCode, saveFitness, saveGoal, startMaintenancePlan, type SaveContext, type SaveOutcome,
} from '@/utils/running/plan/save'
import { firstIssue, fitnessSchema, goalSchema, maintenanceSchema } from './schemas'
import { RUNNING_SAVE_FAILED, type RunningActionResult } from './action-types'

/**
 * The Running tab's Server Actions (running plan spec §9.2, §12.2). Each one
 * takes the user from the session, never from the payload; refuses any tier
 * but full, as Re-plan does; validates with the same schema the form used,
 * on the planner's today (B15); and hands the work to plan/save.ts.
 */

type Session = { supabase: SupabaseClient; userId: string; ctx: SaveContext }

async function session(): Promise<Session | { error: string }> {
    const supabase = await createClient()
    const { data } = await supabase.auth.getUser()
    if (!data?.user) return { error: 'Not authenticated' }
    if ((await getMyTier()) !== 'full') return { error: 'The running plan is not available on this account.' }
    const tz = await readPlannerTimezone(supabase, data.user.id)
    if (!tz.ok) return { error: 'Could not read your timezone. Try again.' }
    return { supabase, userId: data.user.id, ctx: { today: formatInTimeZone(new Date(), tz.timezone, 'yyyy-MM-dd'), timezone: tz.timezone } }
}

async function run(step: string, save: () => Promise<SaveOutcome>): Promise<RunningActionResult> {
    try {
        const outcome = await save()
        if ('ok' in outcome) revalidatePath('/plan')
        return outcome
    } catch (err) {
        console.error(`${step} failed:`, saveErrorCode(err))
        return { error: RUNNING_SAVE_FAILED }
    }
}

export async function saveRunningGoal(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = goalSchema(s.ctx.today).safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('saveRunningGoal', () => saveGoal(s.supabase, s.userId, parsed.data, s.ctx))
}

export async function startMaintenance(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = maintenanceSchema(s.ctx.today).safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('startMaintenance', () => startMaintenancePlan(s.supabase, s.userId, parsed.data, s.ctx))
}

export async function saveFitnessInputs(payload: unknown): Promise<RunningActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = fitnessSchema(s.ctx.today).safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    return run('saveFitnessInputs', () => saveFitness(s.supabase, s.userId, parsed.data, s.ctx))
}
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/app/plan/running/`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/app/plan/running/action-types.ts src/app/plan/running/actions.ts src/app/plan/running/actions.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): Server Actions for the goal, maintenance and fitness inputs

User from the session, full tier only, validated on the planner's today,
a thrown save logged by code only.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---
### Task 10: Formatting, the key target, and the weekly distance series

**Files:**
- Create: `src/utils/running/tab/format.ts`, `src/utils/running/tab/target.ts`, `src/utils/running/tab/chart.ts`
- Test: `src/utils/running/tab/format.test.ts`, `target.test.ts`, `chart.test.ts`

**Interfaces:**
- Consumes: `isCutbackWeek` (`phases.ts`); `addDays`, `addWeeks`, `seasonOf`, `weekStartOf`,
  `weeksBetween` (`season.ts`).
- Produces (all pure):
  - `format.ts`: `formatDuration(s)`, `formatPace(sPerKm)`, `formatPaceRange([fast, slow])`,
    `formatKm(km)`, `weekLabel(weekStart)`, `dayLabel(date)`, `PHASE_LABEL: Record<Phase, string>`,
    `DISTANCE_LABEL: Record<RaceDistance, string>`.
  - `target.ts`: `keyTarget(structure: Structure): string | null`.
  - `chart.ts`:
    - `type WeekMarker = 'race' | 'time_trial' | 'cutback'`
    - `type WeekDistance = { week_start: string; actual_km: number | null; planned_km: number | null; remaining_km: number | null; season: Season; phase: Phase | null; marker: WeekMarker | null }`
    - `type ChartWorkout = { week_start: string; distance_km: number; kind: WorkoutKind; phase: Phase }`
    - `chartRange(plan: { kind: PlanKind; start_week: string; race_date: string | null }, today: string): { from: string; to: string }`
    - `weeklyDistanceSeries(runs: readonly { date: string; km: number }[], workouts: readonly ChartWorkout[], plan: { kind; start_week; race_date }, today: string): WeekDistance[]`

  §9.3 names the function `weeklyDistanceSeries(activities, workouts, weeks, today)`; this plan
  passes the plan's three fields instead of a week list, because the range and the cutback
  markers need the start week and the race date, not the generator's layout.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/running/tab/format.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { dayLabel, formatDuration, formatKm, formatPace, formatPaceRange, weekLabel } from './format'

describe('format', () => {
    it('writes durations as h:mm:ss, or m:ss under an hour', () => {
        expect(formatDuration(6300)).toBe('1:45:00')
        expect(formatDuration(3605)).toBe('1:00:05')
        expect(formatDuration(1340)).toBe('22:20')
        expect(formatDuration(599)).toBe('9:59')
    })

    it('writes paces per km, and a range only when its ends differ', () => {
        expect(formatPace(268)).toBe('4:28/km')
        expect(formatPace(299.4)).toBe('4:59/km')
        expect(formatPaceRange([330, 372])).toBe('5:30–6:12/km')
        expect(formatPaceRange([299, 299])).toBe('4:59/km')
    })

    it('writes kilometres with at most one decimal', () => {
        expect(formatKm(12)).toBe('12 km')
        expect(formatKm(12.5)).toBe('12.5 km')
        expect(formatKm(21.1)).toBe('21.1 km')
        expect(formatKm(9.96)).toBe('10 km')
    })

    it('labels a week by its dates, across a month or a year, and a day by its weekday', () => {
        expect(weekLabel('2026-11-16')).toBe('16–22 Nov')
        expect(weekLabel('2026-11-30')).toBe('30 Nov – 6 Dec')
        expect(weekLabel('2026-12-28')).toBe('28 Dec – 3 Jan')
        expect(dayLabel('2026-11-24')).toBe('Tue 24 Nov')
    })
})
```

Create `src/utils/running/tab/target.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { Step, Structure } from '@/utils/running/plan/types'
import { keyTarget } from './target'

const main = (...steps: Step[]): Structure => ({
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 3, steps },
    ],
})

describe('keyTarget (§9.2)', () => {
    it('shows an HR band with its guide pace outdoors, or its starting belt speed on the treadmill', () => {
        expect(keyTarget(main({ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 })))
            .toBe('158–166 bpm (~4:41/km)')
        expect(keyTarget(main({ kind: 'work', seconds: 240, hr_range: [170, 179], speed_kmh: 13.6, incline_pct: 1 })))
            .toBe('170–179 bpm (start 13.6 km/h)')
    })

    it('shows a pace for race-pace work outdoors, a belt speed on the treadmill', () => {
        expect(keyTarget(main({ kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }))).toBe('4:59/km')
        expect(keyTarget(main({ kind: 'work', distance_m: 3000, speed_kmh: 12, incline_pct: 1 }))).toBe('12.0 km/h')
    })

    it("shows a long finish's goal pace, not its easy part", () => {
        expect(keyTarget(main({ kind: 'steady', distance_m: 12000, hr_max: 152 }, { kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }))).toBe('4:59/km')
    })

    it('shows the HR cap of an easy run, else its E range, else its belt speed', () => {
        expect(keyTarget(main({ kind: 'steady', distance_m: 6000, hr_max: 152, pace_s_per_km: [330, 372] }))).toBe('≤ 152 bpm')
        expect(keyTarget(main({ kind: 'steady', distance_m: 6000, pace_s_per_km: [330, 372] }))).toBe('5:30–6:12/km')
        expect(keyTarget(main({ kind: 'steady', seconds: 1800, speed_kmh: 10.2, incline_pct: 1 }))).toBe('10.2 km/h')
    })

    it('has nothing to show without a Main segment', () => {
        expect(keyTarget({ segments: [] })).toBeNull()
    })
})
```

Create `src/utils/running/tab/chart.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { Phase, WorkoutKind } from '@/utils/running/plan/types'
import { chartRange, weeklyDistanceSeries, type ChartWorkout } from './chart'

// Wednesday 25 November 2026: this week is the week of Monday 23 November.
const TODAY = '2026-11-25'
const PLAN = { kind: 'race' as const, start_week: '2026-11-16', race_date: '2026-12-20' }
const w = (week_start: string, distance_km: number, kind: WorkoutKind = 'easy', phase: Phase = 'base'): ChartWorkout =>
    ({ week_start, distance_km, kind, phase })

describe('chartRange (§9.3)', () => {
    it('runs from eight weeks before a race plan started through race week', () => {
        expect(chartRange(PLAN, TODAY)).toEqual({ from: '2026-09-21', to: '2026-12-14' })
    })

    it('shows a maintenance plan eight weeks back and four ahead', () => {
        expect(chartRange({ kind: 'maintenance', start_week: '2026-11-16', race_date: null }, TODAY)).toEqual({ from: '2026-09-28', to: '2026-12-21' })
    })
})

describe('weeklyDistanceSeries (§9.3)', () => {
    it('has one entry per week of the range', () => {
        const series = weeklyDistanceSeries([], [], PLAN, TODAY)
        expect(series).toHaveLength(13)
        expect(series[0].week_start).toBe('2026-09-21')
        expect(series.at(-1)!.week_start).toBe('2026-12-14')
    })

    it('shows actual km for past weeks, planned km ahead, and done plus remaining this week', () => {
        const runs = [{ date: '2026-09-22', km: 5 }, { date: '2026-11-17', km: 6 }, { date: '2026-11-19', km: 4.5 }, { date: '2026-11-24', km: 7 }]
        const workouts = [
            w('2026-11-16', 8, 'tempo'), w('2026-11-16', 10, 'long'),
            w('2026-11-23', 8, 'intervals'), w('2026-11-23', 11, 'long'), w('2026-11-23', 5, 'easy_strides'),
            w('2026-11-30', 9, 'tempo'), w('2026-11-30', 11.5, 'long'),
        ]
        const byWeek = new Map(weeklyDistanceSeries(runs, workouts, PLAN, TODAY).map(e => [e.week_start, e]))
        expect(byWeek.get('2026-09-21')).toEqual({
            week_start: '2026-09-21', actual_km: 5, planned_km: null, remaining_km: null, season: 'summer', phase: null, marker: null,
        })
        expect(byWeek.get('2026-10-05')).toMatchObject({ actual_km: 0, planned_km: null })
        expect(byWeek.get('2026-11-16')).toMatchObject({ actual_km: 10.5, planned_km: null, phase: 'base' })
        expect(byWeek.get('2026-11-23')).toMatchObject({ actual_km: 7, planned_km: 24, remaining_km: 17 })
        expect(byWeek.get('2026-11-30')).toMatchObject({ actual_km: null, planned_km: 20.5, remaining_km: null, season: 'winter' })
    })

    it('marks race week, a time-trial week and a cutback week', () => {
        const workouts = [w('2026-11-16', 8.5, 'time_trial'), w('2026-12-07', 8, 'tempo', 'build'), w('2026-12-14', 21.1, 'race', 'taper')]
        const byWeek = new Map(weeklyDistanceSeries([], workouts, PLAN, TODAY).map(e => [e.week_start, e]))
        expect(byWeek.get('2026-11-16')!.marker).toBe('time_trial')
        expect(byWeek.get('2026-12-07')!.marker).toBe('cutback')
        expect(byWeek.get('2026-12-14')!.marker).toBe('race')
        expect(byWeek.get('2026-11-23')!.marker).toBeNull()
    })
})
```

Run: `npx vitest run src/utils/running/tab/`
Expected: FAIL (modules missing).

- [ ] **Step 2: Implement**

Create `src/utils/running/tab/format.ts`:

```ts
import { format, parseISO } from 'date-fns'
import { addDays } from '@/utils/running/plan/season'
import type { Phase, RaceDistance } from '@/utils/running/plan/types'

/** The Running tab's words and numbers (running plan spec §9.2). Pure. */

export const PHASE_LABEL: Record<Phase, string> = {
    base: 'Base', build: 'Build', peak: 'Peak', taper: 'Taper', recovery: 'Recovery',
    maintenance_distance: 'Distance block', maintenance_pace: 'Pace block',
}

export const DISTANCE_LABEL: Record<RaceDistance, string> = { '5k': '5K', '10k': '10K', half: 'Half marathon' }

/** 6300 → '1:45:00'; 1340 → '22:20'. */
export function formatDuration(totalSeconds: number): string {
    const s = Math.round(totalSeconds)
    const h = Math.floor(s / 3600)
    const m = Math.floor((s % 3600) / 60)
    const sec = String(s % 60).padStart(2, '0')
    return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${m}:${sec}`
}

/** 268 → '4:28/km'. */
export function formatPace(sPerKm: number): string {
    const s = Math.round(sPerKm)
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}/km`
}

/** [fast, slow]: one pace when they agree, else '5:30–6:12/km'. */
export function formatPaceRange([fast, slow]: readonly [number, number]): string {
    if (Math.round(fast) === Math.round(slow)) return formatPace(fast)
    return `${formatPace(fast).replace('/km', '')}–${formatPace(slow)}`
}

/** At most one decimal: 12 → '12 km', 12.5 → '12.5 km'. */
export function formatKm(km: number): string {
    const rounded = Math.round(km * 10) / 10
    return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} km`
}

/** '16–22 Nov', or across a month '30 Nov – 6 Dec'. */
export function weekLabel(weekStart: string): string {
    const start = parseISO(weekStart)
    const end = parseISO(addDays(weekStart, 6))
    return start.getMonth() === end.getMonth()
        ? `${format(start, 'd')}–${format(end, 'd MMM')}`
        : `${format(start, 'd MMM')} – ${format(end, 'd MMM')}`
}

/** 'Tue 24 Nov'. */
export function dayLabel(date: string): string {
    return format(parseISO(date), 'EEE d MMM')
}
```

Create `src/utils/running/tab/target.ts`:

```ts
import type { Step, Structure } from '@/utils/running/plan/types'
import { formatPace, formatPaceRange } from './format'

const speed = (kmh: number) => `${kmh.toFixed(1)} km/h`

/**
 * The one target a row shows (running plan spec §9.2): an HR band with its
 * guide pace or starting belt speed, a pace (range), an HR cap, or a belt
 * speed. Read from the Main segment: its work step when it has one (the reps,
 * a long finish's goal-pace part, the race), else its first step. Pure.
 */
export function keyTarget(structure: Structure): string | null {
    const main = structure.segments.find(s => s.label === 'Main')
    const step: Step | undefined = main?.steps.find(s => s.kind === 'work') ?? main?.steps[0]
    if (!step) return null
    if (step.hr_range) {
        const guide = step.speed_kmh !== undefined ? `start ${speed(step.speed_kmh)}`
            : step.pace_s_per_km ? `~${formatPace(step.pace_s_per_km[0])}`
            : null
        return `${step.hr_range[0]}–${step.hr_range[1]} bpm${guide ? ` (${guide})` : ''}`
    }
    if (step.kind === 'work' && step.pace_s_per_km) return formatPaceRange(step.pace_s_per_km)
    if (step.kind === 'work' && step.speed_kmh !== undefined) return speed(step.speed_kmh)
    if (step.hr_max !== undefined) return `≤ ${step.hr_max} bpm`
    if (step.pace_s_per_km) return formatPaceRange(step.pace_s_per_km)
    if (step.speed_kmh !== undefined) return speed(step.speed_kmh)
    return null
}
```

Create `src/utils/running/tab/chart.ts`:

```ts
import { isCutbackWeek } from '@/utils/running/plan/phases'
import { addDays, addWeeks, seasonOf, weekStartOf, weeksBetween } from '@/utils/running/plan/season'
import type { Phase, PlanKind, Season, WorkoutKind } from '@/utils/running/plan/types'

/**
 * The weekly distance chart's series (running plan spec §9.3). Pure. Past
 * weeks carry the actual kilometres from garmin_activities, so unplanned runs
 * count; future weeks the planned kilometres; the current week both.
 */

/** §9.3: the range starts this many weeks before the plan (or, for maintenance, before this week). */
export const CHART_WEEKS_BEFORE = 8
/** §9.3: a maintenance plan shows this many weeks ahead. */
export const CHART_MAINTENANCE_WEEKS_AHEAD = 4

export type WeekMarker = 'race' | 'time_trial' | 'cutback'
export type WeekDistance = {
    week_start: string
    /** Past and current weeks: every running activity's km. */
    actual_km: number | null
    /** Current and future weeks: the plan's km. */
    planned_km: number | null
    /** The current week only: planned minus done, never below 0. */
    remaining_km: number | null
    season: Season
    /** Null for a week the plan holds no workout in. */
    phase: Phase | null
    marker: WeekMarker | null
}
export type ChartWorkout = { week_start: string; distance_km: number; kind: WorkoutKind; phase: Phase }
type ChartPlan = { kind: PlanKind; start_week: string; race_date: string | null }

const round1 = (n: number) => Math.round(n * 10) / 10

export function chartRange(plan: ChartPlan, today: string): { from: string; to: string } {
    const thisMonday = weekStartOf(today)
    if (plan.kind === 'race' && plan.race_date) {
        return { from: addWeeks(plan.start_week, -CHART_WEEKS_BEFORE), to: weekStartOf(plan.race_date) }
    }
    return { from: addWeeks(thisMonday, -CHART_WEEKS_BEFORE), to: addWeeks(thisMonday, CHART_MAINTENANCE_WEEKS_AHEAD) }
}

export function weeklyDistanceSeries(
    runs: readonly { date: string; km: number }[],
    workouts: readonly ChartWorkout[],
    plan: ChartPlan,
    today: string,
): WeekDistance[] {
    const thisMonday = weekStartOf(today)
    const { from, to } = chartRange(plan, today)
    const out: WeekDistance[] = []
    for (let week = from; week <= to; week = addWeeks(week, 1)) {
        const end = addDays(week, 7)
        const rows = workouts.filter(r => r.week_start === week)
        const actual = week <= thisMonday ? round1(runs.filter(r => r.date >= week && r.date < end).reduce((s, r) => s + r.km, 0)) : null
        const planned = week >= thisMonday && rows.length > 0 ? round1(rows.reduce((s, r) => s + r.distance_km, 0)) : null
        const phase = rows[0]?.phase ?? null
        const marker: WeekMarker | null = rows.some(r => r.kind === 'race') ? 'race'
            : rows.some(r => r.kind === 'time_trial') ? 'time_trial'
            : phase !== null && week >= plan.start_week && isCutbackWeek(weeksBetween(plan.start_week, week), phase) ? 'cutback'
            : null
        out.push({
            week_start: week,
            actual_km: actual,
            planned_km: planned,
            remaining_km: week === thisMonday && planned !== null ? round1(Math.max(0, planned - (actual ?? 0))) : null,
            season: seasonOf(week),
            phase,
            marker,
        })
    }
    return out
}
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/utils/running/tab/`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/utils/running/tab/format.ts src/utils/running/tab/format.test.ts src/utils/running/tab/target.ts src/utils/running/tab/target.test.ts src/utils/running/tab/chart.ts src/utils/running/tab/chart.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): the Running tab's formatting, key targets and weekly distance series

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 11: The view model and its loader

**Files:**
- Create: `src/utils/running/tab/view.ts`, `src/utils/running/tab/load.ts`
- Test: `src/utils/running/tab/view.test.ts`, `src/utils/running/tab/load.test.ts`

**Interfaces:**
- Consumes: Task 10; `goalCheck` (`goal-check.ts`); `raceWeeks`, `shortPlanWarning`,
  `isCutbackWeek` (`phases.ts`); `hrZones`, `effectiveHr` (`zones.ts`); `loadPlan`,
  `loadPredictor`, `loadRestingMedian`, `loadWorkouts` (`persist.ts`).
- Produces:
  - `view.ts`:
    - `type WorkoutView = { id: string; slot: Slot; title: string; notes: string; distance: string; target: string | null; status: WorkoutStatus; actual: string | null; scheduled: string | null }`
    - `type WeekView = { week_start: string; label: string; summary: string; markers: WeekMarker[]; current: boolean; workouts: { id: string; title: string; distance: string }[] }`
    - `type GoalView = { status: GoalStatus; label: string; goal: string; predicted_now: string; predicted_race: string }`
    - `type StatusView = { title: string; goal: GoalView | null; fitness: string; timeline: string; warnings: string[] }`
    - `type FormView = { needsResult: boolean; result: ManualResult | null; hr: { max: number | null; rest: number | null; lthr: number | null }; placeholders: { max: number | null; rest: number | null; lthr: number | null } }`
    - `type RunningView = { today: string; plan: { kind: PlanKind; distance: RaceDistance | null; goal_seconds: number | null; race_date: string | null } | null; status: StatusView | null; startsOn: string | null; thisWeek: WorkoutView[]; weeks: WeekView[]; chart: WeekDistance[]; form: FormView }`
    - `type ViewInput = { today: string; plan: RunningPlanRow | null; workouts: readonly RunningWorkoutRow[]; sessions: readonly { planned_date: string; running_workout_id: string }[]; runs: readonly { date: string; km: number }[]; predictor: PredictorRow | null; restingMedian: number | null; categories: readonly string[] }`
    - `buildRunningView(input: ViewInput): RunningView`
    - `seasonLabel(weekStart: string): string`
    - `NO_HR_WARNING`, `NO_RUN_TYPE_WARNING`, `NO_TREADMILL_TYPE_WARNING`
  - `load.ts`: `loadRunningView(supabase, userId, today, timezone): Promise<RunningView>`;
    a failed read throws `Error('<table> read: <code>')`.

  Every field of `RunningView` is plain JSON: it crosses into client components.

- [ ] **Step 1: Write the failing view tests**

Create `src/utils/running/tab/view.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { Fitness, Phase, RunningPlanRow, RunningWorkoutRow, Slot, Structure, WorkoutKind } from '@/utils/running/plan/types'
import { buildRunningView, NO_HR_WARNING, NO_TREADMILL_TYPE_WARNING, seasonLabel, type ViewInput } from './view'

// Wednesday 25 November 2026: this week is the week of Monday 23 November.
const TODAY = '2026-11-25'
const FITNESS: Fitness = {
    vdot: 43.8, source: 'time_trial', distance_m: 5000, seconds: 1340, date: '2026-11-04', confidence: 'high',
    last_raise_on: null, last_reanchor_on: '2026-11-04', last_detrain_on: null,
}
const PLAN: RunningPlanRow = {
    id: 'p', user_id: 'u', kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-03-14', start_week: '2026-11-02',
    fitness: FITNESS, manual_result: null, hr: { max: { value: 188, source: 'manual' }, lthr: { value: 171, source: 'garmin' } },
    send_to_watch: false, generated_at: '2026-11-02T06:00:00Z',
}
const easy: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152, pace_s_per_km: [330, 372] }] }] }
const tempo: Structure = { segments: [{ label: 'Main', repeat: 3, steps: [{ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }] }] }

function workout(id: string, week_start: string, slot: Slot, kind: WorkoutKind, distance_km: number, over: Partial<RunningWorkoutRow> = {}): RunningWorkoutRow {
    return {
        id, user_id: 'u', plan_id: 'p', week_start, slot, phase: 'build' as Phase, environment: 'outdoor', kind, intensity: 'easy',
        distance_km, est_minutes: 50, structure: kind === 'tempo' ? tempo : easy, title: `${kind} ${distance_km}`, notes: `${id} notes`,
        status: 'planned', garmin_activity_id: null, actual: null, source: 'generator', ...over,
    }
}

const input = (over: Partial<ViewInput> = {}): ViewInput => ({
    today: TODAY, plan: PLAN, workouts: [], sessions: [], runs: [], predictor: null, restingMedian: 49, categories: ['RUN', 'TREADMILL'], ...over,
})

describe('buildRunningView', () => {
    it('with no plan, only the form, which asks for a result when Garmin has no race prediction', () => {
        expect(buildRunningView(input({ plan: null }))).toEqual({
            today: TODAY, plan: null, status: null, startsOn: null, thisWeek: [], weeks: [], chart: [],
            form: { needsResult: true, result: null, hr: { max: null, rest: null, lthr: null }, placeholders: { max: null, rest: 49, lthr: null } },
        })
        const predictor = { date: '2026-11-24', race_pred_5k_seconds: 1300, race_pred_10k_seconds: 2700, race_pred_half_seconds: 6000 }
        expect(buildRunningView(input({ plan: null, predictor })).form.needsResult).toBe(false)
    })

    it("shows this week's runs with their day, distance, key target, status and the run itself", () => {
        const rows = [
            workout('w1', '2026-11-23', 1, 'tempo', 9.5, {
                status: 'completed', garmin_activity_id: 7,
                actual: { distance_km: 9.6, moving_seconds: 2900, pace_s_per_km: 302, avg_hr: 158, flags: [] },
            }),
            workout('w2', '2026-11-23', 2, 'long', 14),
            workout('w3', '2026-11-23', 3, 'easy_strides', 6, { status: 'missed' }),
        ]
        const view = buildRunningView(input({ workouts: rows, sessions: [{ planned_date: '2026-11-28', running_workout_id: 'w2' }] }))
        expect(view.thisWeek).toEqual([
            { id: 'w1', slot: 1, title: 'tempo 9.5', notes: 'w1 notes', distance: '9.5 km', target: '158–166 bpm (~4:41/km)', status: 'completed', actual: '9.6 km · 5:02/km · 158 bpm', scheduled: null },
            { id: 'w2', slot: 2, title: 'long 14', notes: 'w2 notes', distance: '14 km', target: '≤ 152 bpm', status: 'planned', actual: null, scheduled: 'Sat 28 Nov' },
            { id: 'w3', slot: 3, title: 'easy_strides 6', notes: 'w3 notes', distance: '6 km', target: '≤ 152 bpm', status: 'missed', actual: null, scheduled: null },
        ])
        expect(view.form).toMatchObject({ hr: { max: 188, rest: null, lthr: null }, placeholders: { max: null, rest: 49, lthr: 171 } })
    })

    it('reports the goal check, the fitness source, the phase, the weeks to race and the season', () => {
        const view = buildRunningView(input({ workouts: [workout('w1', '2026-11-23', 1, 'tempo', 9.5)] }))
        expect(view.status).toMatchObject({
            title: 'Half marathon plan',
            fitness: 'VDOT 43.8 · Time trial, 4 Nov · high confidence',
            timeline: 'Build · 15 weeks to race day · Outdoor season until 29 Nov',
            warnings: [],
        })
        expect(view.status!.goal).toMatchObject({ goal: '1:45:00' })
        expect(['on_track', 'stretch', 'unrealistic']).toContain(view.status!.goal!.status)
        expect(view.status!.goal!.predicted_now).toMatch(/^\d:\d{2}:\d{2}$/)
        expect(view.status!.goal!.predicted_race).toMatch(/^\d:\d{2}:\d{2}$/)
    })

    it('warns of a short plan, of no HR, and of a missing activity type for the weeks ahead', () => {
        const short = { ...PLAN, start_week: '2026-11-23', race_date: '2027-01-10', hr: {} }
        const rows = [workout('w1', '2026-11-23', 1, 'tempo', 9.5), workout('w2', '2026-12-07', 1, 'tempo', 9.5, { environment: 'treadmill' })]
        const view = buildRunningView(input({ plan: short, workouts: rows, restingMedian: null, categories: ['RUN'] }))
        expect(view.status!.warnings).toEqual([
            'Only 7 weeks to race day: a half-marathon plan wants at least 10. The base phase is shortened first.',
            NO_HR_WARNING,
            NO_TREADMILL_TYPE_WARNING,
        ])
    })

    it("lists the plan's weeks from its start, with phase, environment, totals and markers, this week marked", () => {
        const rows = [
            workout('old', '2026-10-26', 1, 'easy', 5),
            workout('t1', '2026-11-02', 1, 'time_trial', 8.5, { phase: 'base' }), workout('t2', '2026-11-02', 2, 'long', 10, { phase: 'base' }), workout('t3', '2026-11-02', 3, 'easy_strides', 4, { phase: 'base' }),
            workout('c1', '2026-11-23', 1, 'tempo', 8, { phase: 'base' }), workout('c2', '2026-11-23', 2, 'long', 9, { phase: 'base' }), workout('c3', '2026-11-23', 3, 'easy_strides', 4, { phase: 'base' }),
        ]
        const weeks = buildRunningView(input({ workouts: rows })).weeks
        expect(weeks.map(w => w.week_start)).toEqual(['2026-11-02', '2026-11-23'])
        expect(weeks[0]).toEqual({
            week_start: '2026-11-02', label: '2–8 Nov', summary: 'Base · Outdoor · 22.5 km · long 10 km', markers: ['time_trial'], current: false,
            workouts: [{ id: 't1', title: 'time_trial 8.5', distance: '8.5 km' }, { id: 't2', title: 'long 10', distance: '10 km' }, { id: 't3', title: 'easy_strides 4', distance: '4 km' }],
        })
        expect(weeks[1]).toMatchObject({ markers: ['cutback'], current: true })
    })

    it('says when a plan that starts next week begins', () => {
        const view = buildRunningView(input({ plan: { ...PLAN, start_week: '2026-11-30' } }))
        expect(view.startsOn).toBe('Mon 30 Nov')
        expect(view.thisWeek).toEqual([])
    })

    it('gives a maintenance plan no goal, and names its block', () => {
        const maintenance = { ...PLAN, kind: 'maintenance' as const, distance: null, goal_seconds: null, race_date: null }
        const view = buildRunningView(input({ plan: maintenance, workouts: [workout('m1', '2026-11-23', 1, 'tempo', 9.5, { phase: 'maintenance_pace' })] }))
        expect(view.status).toMatchObject({ title: 'Maintenance plan', goal: null, timeline: 'Pace block · Outdoor season until 29 Nov' })
    })
})

describe('seasonLabel', () => {
    it("names the season and the Sunday it ends on, by the Thursday rule", () => {
        expect(seasonLabel('2026-11-23')).toBe('Outdoor season until 29 Nov')
        expect(seasonLabel('2027-01-04')).toBe('Treadmill season until 28 Feb')
    })
})
```

Run: `npx vitest run src/utils/running/tab/view.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 2: Implement the view**

Create `src/utils/running/tab/view.ts`:

```ts
import { format, parseISO } from 'date-fns'
import type { PredictorRow } from '@/utils/running/plan/anchor'
import { goalCheck, type GoalStatus } from '@/utils/running/plan/goal-check'
import { isCutbackWeek, raceWeeks, shortPlanWarning } from '@/utils/running/plan/phases'
import { addDays, addWeeks, seasonOf, weekStartOf, weeksBetween } from '@/utils/running/plan/season'
import type {
    Fitness, ManualResult, PlanKind, RaceDistance, RunningPlanRow, RunningWorkoutRow, Slot, WorkoutActual, WorkoutStatus,
} from '@/utils/running/plan/types'
import { effectiveHr, hrZones } from '@/utils/running/plan/zones'
import { weeklyDistanceSeries, type WeekDistance, type WeekMarker } from './chart'
import { DISTANCE_LABEL, PHASE_LABEL, dayLabel, formatDuration, formatKm, formatPace, weekLabel } from './format'
import { keyTarget } from './target'

/**
 * The Running tab's view model (running plan spec §9.2, §9.3). Pure: rows in,
 * plain JSON out, every string already formatted, because all of it crosses
 * into client components. The components render it and decide nothing.
 */

export type WorkoutView = {
    id: string
    slot: Slot
    title: string
    notes: string
    distance: string
    target: string | null
    status: WorkoutStatus
    /** The matched run: '9.6 km · 5:02/km · 158 bpm'. */
    actual: string | null
    /** The planned session's day (Wave 2c); null until the coach schedules it. */
    scheduled: string | null
}
export type WeekView = {
    week_start: string
    label: string
    summary: string
    markers: WeekMarker[]
    current: boolean
    workouts: { id: string; title: string; distance: string }[]
}
export type GoalView = { status: GoalStatus; label: string; goal: string; predicted_now: string; predicted_race: string }
export type StatusView = { title: string; goal: GoalView | null; fitness: string; timeline: string; warnings: string[] }
export type HrNumbers = { max: number | null; rest: number | null; lthr: number | null }
export type FormView = {
    /** No plan and no race prediction: a result is required to start one (§9.2 empty states). */
    needsResult: boolean
    result: ManualResult | null
    /** The owner's own values, to prefill. */
    hr: HrNumbers
    /** Garmin's values and the resting-HR median, shown as placeholders. */
    placeholders: HrNumbers
}
export type RunningView = {
    today: string
    plan: { kind: PlanKind; distance: RaceDistance | null; goal_seconds: number | null; race_date: string | null } | null
    status: StatusView | null
    /** 'Mon 30 Nov' when the plan starts after this week. */
    startsOn: string | null
    thisWeek: WorkoutView[]
    weeks: WeekView[]
    chart: WeekDistance[]
    form: FormView
}
export type ViewInput = {
    today: string
    plan: RunningPlanRow | null
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly { planned_date: string; running_workout_id: string }[]
    runs: readonly { date: string; km: number }[]
    predictor: PredictorRow | null
    restingMedian: number | null
    /** The categories of the owner's activity types. */
    categories: readonly string[]
}

export const NO_HR_WARNING = 'No heart-rate values yet, so runs are steered by pace. Add your max HR or LTHR under Edit fitness inputs.'
export const NO_RUN_TYPE_WARNING = 'No activity type in the Run category: add one in Settings so the coach can schedule outdoor runs.'
export const NO_TREADMILL_TYPE_WARNING = 'No activity type in the Treadmill category: add one in Settings so the coach can schedule treadmill runs.'

const GOAL_LABEL: Record<GoalStatus, string> = { on_track: 'On track', stretch: 'Stretch', unrealistic: 'Unrealistic' }
const SOURCE_LABEL: Record<Fitness['source'], string> = {
    manual: 'Your result', time_trial: 'Time trial', race: 'Race', race_predictor: 'Garmin race predictor',
}

/** 'Outdoor season until 29 Nov': the season of this week and the Sunday its run of weeks ends (§6.1's Thursday rule). */
export function seasonLabel(weekStart: string): string {
    const season = seasonOf(weekStart)
    let last = weekStart
    for (let i = 0; i < 53 && seasonOf(addWeeks(last, 1)) === season; i++) last = addWeeks(last, 1)
    return `${season === 'winter' ? 'Treadmill' : 'Outdoor'} season until ${format(parseISO(addDays(last, 6)), 'd MMM')}`
}

function actualText(a: WorkoutActual): string {
    return [
        a.distance_km !== null ? formatKm(a.distance_km) : null,
        a.pace_s_per_km !== null ? formatPace(a.pace_s_per_km) : null,
        a.avg_hr !== null ? `${a.avg_hr} bpm` : null,
    ].filter(Boolean).join(' · ')
}

function workoutView(w: RunningWorkoutRow, plannedDate: string | null): WorkoutView {
    return {
        id: w.id,
        slot: w.slot,
        title: w.title,
        notes: w.notes,
        distance: formatKm(w.distance_km),
        target: keyTarget(w.structure),
        status: w.status,
        actual: w.status === 'completed' && w.actual ? actualText(w.actual) : null,
        scheduled: plannedDate ? dayLabel(plannedDate) : null,
    }
}

function formView(input: ViewInput): FormView {
    const hr = input.plan?.hr ?? {}
    const pick = (source: 'manual' | 'garmin') => (key: 'max' | 'rest' | 'lthr') => (hr[key]?.source === source ? hr[key]!.value : null)
    const manual = pick('manual')
    const garmin = pick('garmin')
    return {
        needsResult: input.plan === null && input.predictor === null,
        result: input.plan?.manual_result ?? null,
        hr: { max: manual('max'), rest: manual('rest'), lthr: manual('lthr') },
        placeholders: { max: garmin('max'), rest: input.restingMedian, lthr: garmin('lthr') },
    }
}

function statusView(input: ViewInput, plan: RunningPlanRow, own: readonly RunningWorkoutRow[], thisMonday: string): StatusView {
    const warnings: string[] = []
    let goal: GoalView | null = null
    let toRace: string | null = null
    if (plan.kind === 'race' && plan.distance && plan.goal_seconds && plan.race_date) {
        const raceWeek = weekStartOf(plan.race_date)
        const short = shortPlanWarning(plan.distance, weeksBetween(plan.start_week, raceWeek) + 1)
        if (short) warnings.push(short)
        const check = goalCheck({
            vdot: plan.fitness.vdot,
            distance: plan.distance,
            goal_seconds: plan.goal_seconds,
            weeks: raceWeeks(plan.distance, plan.start_week, plan.race_date),
            fromWeek: thisMonday > plan.start_week ? thisMonday : plan.start_week,
        })
        goal = {
            status: check.status,
            label: GOAL_LABEL[check.status],
            goal: formatDuration(plan.goal_seconds),
            predicted_now: formatDuration(check.predicted_now_seconds),
            predicted_race: formatDuration(check.predicted_seconds),
        }
        const left = weeksBetween(thisMonday, raceWeek)
        toRace = left > 1 ? `${left} weeks to race day` : left === 1 ? '1 week to race day' : left === 0 ? 'Race week' : null
    }
    if (hrZones(effectiveHr(plan.hr, input.restingMedian)).source === 'none') warnings.push(NO_HR_WARNING)
    const ahead = own.filter(w => w.week_start >= thisMonday && w.status === 'planned')
    if (ahead.some(w => w.environment === 'outdoor') && !input.categories.includes('RUN')) warnings.push(NO_RUN_TYPE_WARNING)
    if (ahead.some(w => w.environment === 'treadmill') && !input.categories.includes('TREADMILL')) warnings.push(NO_TREADMILL_TYPE_WARNING)

    const phase = own.find(w => w.week_start === thisMonday)?.phase ?? null
    const f = plan.fitness
    return {
        title: plan.kind === 'race' && plan.distance ? `${DISTANCE_LABEL[plan.distance]} plan` : 'Maintenance plan',
        goal,
        fitness: `VDOT ${f.vdot.toFixed(1)} · ${SOURCE_LABEL[f.source]}, ${format(parseISO(f.date), 'd MMM')} · ${f.confidence} confidence`,
        timeline: [phase ? PHASE_LABEL[phase] : null, toRace, seasonLabel(thisMonday)].filter(Boolean).join(' · '),
        warnings,
    }
}

function weekViews(own: readonly RunningWorkoutRow[], plan: RunningPlanRow, thisMonday: string): WeekView[] {
    const byWeek = new Map<string, RunningWorkoutRow[]>()
    for (const w of own) byWeek.set(w.week_start, [...(byWeek.get(w.week_start) ?? []), w])
    return [...byWeek.keys()].sort().map(week => {
        const rows = byWeek.get(week)!.sort((a, b) => a.slot - b.slot)
        const phase = rows[0].phase
        const environment = (rows.find(r => r.slot === 2) ?? rows[0]).environment
        const total = rows.reduce((s, r) => s + r.distance_km, 0)
        const long = rows.find(r => r.slot === 2 && (r.kind === 'long' || r.kind === 'long_finish'))
        const markers: WeekMarker[] = []
        if (isCutbackWeek(weeksBetween(plan.start_week, week), phase)) markers.push('cutback')
        if (rows.some(r => r.kind === 'time_trial')) markers.push('time_trial')
        if (rows.some(r => r.kind === 'race')) markers.push('race')
        return {
            week_start: week,
            label: weekLabel(week),
            summary: [PHASE_LABEL[phase], environment === 'treadmill' ? 'Treadmill' : 'Outdoor', formatKm(total), long ? `long ${formatKm(long.distance_km)}` : null]
                .filter(Boolean).join(' · '),
            markers,
            current: week === thisMonday,
            workouts: rows.map(r => ({ id: r.id, title: r.title, distance: formatKm(r.distance_km) })),
        }
    })
}

export function buildRunningView(input: ViewInput): RunningView {
    const { today, plan } = input
    const form = formView(input)
    if (!plan) return { today, plan: null, status: null, startsOn: null, thisWeek: [], weeks: [], chart: [], form }

    const thisMonday = weekStartOf(today)
    // The plan's own weeks; rows before its start are an earlier goal's history (B5).
    const own = input.workouts.filter(w => w.week_start >= plan.start_week)
    const scheduled = new Map(input.sessions.map(s => [s.running_workout_id, s.planned_date]))
    return {
        today,
        plan: { kind: plan.kind, distance: plan.distance, goal_seconds: plan.goal_seconds, race_date: plan.race_date },
        status: statusView(input, plan, own, thisMonday),
        startsOn: plan.start_week > thisMonday ? dayLabel(plan.start_week) : null,
        thisWeek: input.workouts
            .filter(w => w.week_start === thisMonday)
            .sort((a, b) => a.slot - b.slot)
            .map(w => workoutView(w, scheduled.get(w.id) ?? null)),
        weeks: weekViews(own, plan, thisMonday),
        chart: weeklyDistanceSeries(input.runs, own, plan, today),
        form,
    }
}
```

Run: `npx vitest run src/utils/running/tab/view.test.ts`
Expected: PASS.

- [ ] **Step 3: Write the failing loader test**

Create `src/utils/running/tab/load.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { Fitness } from '@/utils/running/plan/types'
import { loadRunningView } from './load'

const stackIsUp = await checkStackIsUp()

const TODAY = '2026-11-25'
const TZ = 'Europe/Helsinki'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

describe.skipIf(!stackIsUp)('loadRunningView', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `running-view-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('reads nothing but the form without a plan', async () => {
        const view = await loadRunningView(user, userId, TODAY, TZ)
        expect(view).toMatchObject({ plan: null, status: null, form: { needsResult: true } })
    })

    it("reads the plan, its workouts, their sessions, the runs and the activity types into the view", async () => {
        const type = await admin.from('activity_types').insert({ user_id: userId, name: 'Run', category: 'RUN', has_distance: true }).select('id').single()
        expect(type.error).toBeNull()
        const plan = await admin.from('running_plans')
            .insert({ user_id: userId, kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-03-14', start_week: '2026-11-16', fitness: FITNESS })
            .select('id').single()
        expect(plan.error).toBeNull()
        const row = (slot: number, kind: string, km: number) => ({
            user_id: userId, plan_id: plan.data!.id, week_start: '2026-11-23', slot, phase: 'base', environment: 'outdoor', kind,
            intensity: 'easy', distance_km: km, est_minutes: 40, structure: { segments: [] }, title: `${kind} ${km}`, notes: '', source: 'generator',
        })
        const workouts = await admin.from('running_workouts').insert([row(1, 'tempo', 9), row(2, 'long', 12), row(3, 'easy_strides', 5)]).select('id, slot')
        expect(workouts.error).toBeNull()
        const tempoId = workouts.data!.find(w => w.slot === 1)!.id
        const session = await admin.from('planned_sessions').insert({
            user_id: userId, activity_type_id: type.data!.id, planned_date: '2026-11-26', title: 'tempo 9', source: 'agent', running_workout_id: tempoId,
        })
        expect(session.error).toBeNull()
        // 23:30 UTC on Sunday 22 November is 01:30 on Monday 23 November in Helsinki: this week.
        const run = await admin.from('garmin_activities').insert({ user_id: userId, garmin_activity_id: stamp, started_at: '2026-11-22T23:30:00Z', sport: 'running', distance_km: 7 })
        expect(run.error).toBeNull()

        const view = await loadRunningView(user, userId, TODAY, TZ)
        expect(view.thisWeek.map(w => [w.slot, w.scheduled])).toEqual([[1, 'Thu 26 Nov'], [2, null], [3, null]])
        expect(view.chart.find(w => w.week_start === '2026-11-23')).toMatchObject({ actual_km: 7, planned_km: 26, remaining_km: 19 })
        expect(view.status!.warnings).not.toContain('No activity type in the Run category: add one in Settings so the coach can schedule outdoor runs.')
    })
})
```

Run: `npx vitest run src/utils/running/tab/load.test.ts` (Docker up)
Expected: FAIL (module `./load` missing).

- [ ] **Step 4: Implement the loader**

Create `src/utils/running/tab/load.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { loadPlan, loadPredictor, loadRestingMedian, loadWorkouts } from '@/utils/running/plan/persist'
import { addDays } from '@/utils/running/plan/season'
import { chartRange } from './chart'
import { buildRunningView, type RunningView } from './view'

/**
 * Reads everything the Running tab shows (running plan spec §9) and builds
 * its view. Runs under the page's session; a failed read throws
 * Error('<table> read: <code>') and the page shows the tab's error state (B18).
 */

async function loadCategories(supabase: SupabaseClient, userId: string): Promise<string[]> {
    const { data, error } = await supabase.from('activity_types').select('category').eq('user_id', userId)
    if (error) throw new Error(`activity_types read: ${error.code}`)
    return (data ?? []).map(t => t.category as string)
}

async function loadRunSessions(supabase: SupabaseClient, userId: string) {
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('planned_date, running_workout_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .not('running_workout_id', 'is', null)
    if (error) throw new Error(`planned_sessions read: ${error.code}`)
    return (data ?? []).map(s => ({ planned_date: s.planned_date as string, running_workout_id: s.running_workout_id as string }))
}

async function loadRuns(supabase: SupabaseClient, userId: string, from: string, timezone: string) {
    const { data, error } = await supabase
        .from('garmin_activities')
        .select('started_at, distance_km')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        // A day early, for the timezone; the series filters by local date exactly.
        .gte('started_at', `${addDays(from, -1)}T00:00:00Z`)
    if (error) throw new Error(`garmin_activities read: ${error.code}`)
    return (data ?? []).map(r => ({ date: formatInTimeZone(r.started_at as string, timezone, 'yyyy-MM-dd'), km: Number(r.distance_km ?? 0) }))
}

export async function loadRunningView(supabase: SupabaseClient, userId: string, today: string, timezone: string): Promise<RunningView> {
    const [plan, predictor, restingMedian, categories] = await Promise.all([
        loadPlan(supabase, userId),
        loadPredictor(supabase, userId),
        loadRestingMedian(supabase, userId, today),
        loadCategories(supabase, userId),
    ])
    if (!plan) return buildRunningView({ today, plan: null, workouts: [], sessions: [], runs: [], predictor, restingMedian, categories })
    const [workouts, sessions, runs] = await Promise.all([
        loadWorkouts(supabase, userId, plan.id),
        loadRunSessions(supabase, userId),
        loadRuns(supabase, userId, chartRange(plan, today).from, timezone),
    ])
    return buildRunningView({ today, plan, workouts, sessions, runs, predictor, restingMedian, categories })
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/running/tab/`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/utils/running/tab/view.ts src/utils/running/tab/view.test.ts src/utils/running/tab/load.ts src/utils/running/tab/load.test.ts
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): the Running tab's view model and its loader

Status, this week, the week list and the chart series as plain JSON, built
from the plan's own weeks; warnings for a short plan, no HR and a missing
Run or Treadmill activity type.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 12: The shared pill, and the plan tabs

**Files:**
- Move: `src/app/stats/segmented-control.tsx` → `src/components/segmented-control.tsx`
- Modify: `src/app/stats/gym-stats.tsx` (its import)
- Create: `src/app/plan/plan-tab.ts`, `src/app/plan/plan-tabs.tsx`
- Test: `src/app/plan/plan-tab.test.ts`, `src/app/plan/plan-tabs.test.tsx`

**Interfaces:**
- Produces:
  - `SegmentedControl` from `@/components/segmented-control` (unchanged API: `label`, `options`, `value`, `onChange`).
  - `PLAN_TABS = ['overall', 'running'] as const`, `type PlanTab`, `parsePlanTab(value: string | string[] | undefined): PlanTab`.
  - `PlanTabs({ initialTab, overall, running }: { initialTab: PlanTab; overall: ReactNode; running: ReactNode })`.

- [ ] **Step 1: Move the pill**

```bash
git mv src/app/stats/segmented-control.tsx src/components/segmented-control.tsx
```

In `src/app/stats/gym-stats.tsx`, change `import { SegmentedControl } from './segmented-control'` to
`import { SegmentedControl } from '@/components/segmented-control'`.

Run: `npx vitest run src/app/stats/`
Expected: PASS (nothing else imports it; `grep -rn "segmented-control" src` shows only the new path).

- [ ] **Step 2: Write the failing tests**

Create `src/app/plan/plan-tab.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { parsePlanTab } from './plan-tab'

describe('parsePlanTab', () => {
    it('reads overall and running, and falls back to overall for anything else', () => {
        expect(parsePlanTab('running')).toBe('running')
        expect(parsePlanTab('overall')).toBe('overall')
        expect(parsePlanTab(undefined)).toBe('overall')
        expect(parsePlanTab('arena')).toBe('overall')
        expect(parsePlanTab(['running', 'overall'])).toBe('overall')
    })
})
```

Create `src/app/plan/plan-tabs.test.tsx`:

```tsx
import { describe, it, expect, vi, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { PlanTabs } from './plan-tabs'

afterEach(() => {
    vi.restoreAllMocks()
})

function renderTabs(initialTab: 'overall' | 'running' = 'overall') {
    return render(<PlanTabs initialTab={initialTab} overall={<p>overall content</p>} running={<p>running content</p>} />)
}

describe('PlanTabs (§9.1)', () => {
    it('is a labelled tablist of Overall and Running, Overall selected by default', () => {
        renderTabs()
        expect(screen.getByRole('tablist', { name: 'Plan view' })).toBeInTheDocument()
        expect(screen.getByRole('tab', { name: 'Overall' })).toHaveAttribute('aria-selected', 'true')
        expect(screen.getByRole('tab', { name: 'Running' })).toHaveAttribute('aria-selected', 'false')
    })

    it('starts on the tab the URL named', () => {
        renderTabs('running')
        expect(screen.getByRole('tab', { name: 'Running' })).toHaveAttribute('aria-selected', 'true')
    })

    it('switches tab, keeps both panels mounted, and writes ?tab= keeping every other parameter', async () => {
        window.history.replaceState(null, '', '/plan?from=push')
        const replace = vi.spyOn(window.history, 'replaceState')
        renderTabs()

        await userEvent.click(screen.getByRole('tab', { name: 'Running' }))

        expect(screen.getByRole('tab', { name: 'Running' })).toHaveAttribute('aria-selected', 'true')
        expect(replace).toHaveBeenLastCalledWith(null, '', '/plan?from=push&tab=running')
        expect(screen.getByText('overall content').closest('[role="tabpanel"]')).toHaveAttribute('data-state', 'inactive')
        expect(screen.getByText('running content').closest('[role="tabpanel"]')).toHaveAttribute('data-state', 'active')
    })

    it('gives each tab a 44 px touch target', () => {
        renderTabs()
        for (const tab of screen.getAllByRole('tab')) expect(tab).toHaveClass('min-h-11')
    })
})
```

Run: `npx vitest run src/app/plan/plan-tab.test.ts src/app/plan/plan-tabs.test.tsx`
Expected: FAIL (modules missing).

- [ ] **Step 3: Implement**

Create `src/app/plan/plan-tab.ts`:

```ts
/** The plan page's tab vocabulary (running plan spec §9.1). Read by the server page and the client tabs. */
export const PLAN_TABS = ['overall', 'running'] as const

export type PlanTab = (typeof PLAN_TABS)[number]

export const DEFAULT_PLAN_TAB: PlanTab = 'overall'

/** Validates ?tab=. Next hands back an array when the key repeats: never a valid tab. */
export function parsePlanTab(value: string | string[] | undefined): PlanTab {
    return PLAN_TABS.find(tab => tab === value) ?? DEFAULT_PLAN_TAB
}
```

Create `src/app/plan/plan-tabs.tsx`:

```tsx
'use client'

import { useState, type ReactNode } from 'react'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { parsePlanTab, type PlanTab } from './plan-tab'

const TRIGGER = 'h-auto min-h-11 rounded-full px-4 text-sm font-medium'

/**
 * The plan page's two views (running plan spec §9.1, decision 12; Wave 2b
 * B14): Radix tabs, styled as the Arena's pill in theme tokens. A change
 * rewrites ?tab= with replaceState, keeping every other parameter, so it is
 * never a navigation. Both panels stay mounted (forceMount, hidden by class),
 * so the WeeklyPlanner's unsaved edits survive a look at the Running tab.
 */
export function PlanTabs({ initialTab, overall, running }: { initialTab: PlanTab; overall: ReactNode; running: ReactNode }) {
    const [tab, setTab] = useState<PlanTab>(initialTab)

    function change(value: string) {
        const next = parsePlanTab(value)
        setTab(next)
        const params = new URLSearchParams(window.location.search)
        params.set('tab', next)
        window.history.replaceState(null, '', `${window.location.pathname}?${params.toString()}`)
    }

    return (
        <Tabs value={tab} onValueChange={change} className="gap-4">
            <TabsList aria-label="Plan view" className="w-full rounded-full p-1 group-data-[orientation=horizontal]/tabs:h-auto">
                <TabsTrigger value="overall" className={TRIGGER}>Overall</TabsTrigger>
                <TabsTrigger value="running" className={TRIGGER}>Running</TabsTrigger>
            </TabsList>
            <TabsContent value="overall" forceMount className="space-y-6 data-[state=inactive]:hidden">
                {overall}
            </TabsContent>
            <TabsContent value="running" forceMount className="data-[state=inactive]:hidden">
                {running}
            </TabsContent>
        </Tabs>
    )
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/app/plan/ src/app/stats/`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/components/segmented-control.tsx src/app/stats/gym-stats.tsx src/app/plan/plan-tab.ts src/app/plan/plan-tab.test.ts src/app/plan/plan-tabs.tsx src/app/plan/plan-tabs.test.tsx
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(plan): Overall and Running tabs on the Radix primitive; the pill control moves to components

Wave 2b B14: the Arena's pill shape in theme tokens, 44 px triggers, ?tab=
written with replaceState, both panels kept mounted.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---
### Task 13: The shared form pieces — field values, time boxes, date picker, result fieldset

**Files:**
- Create: `src/app/plan/running/form-values.ts`, `time-inputs.tsx`, `date-field.tsx`, `result-fieldset.tsx`
- Test: `src/app/plan/running/form-values.test.ts`

**Interfaces:**
- Consumes: `RACE_DISTANCE_M` (`constants.ts`); `SegmentedControl` (Task 12);
  `RESULT_MAX_AGE_DAYS` (Task 7).
- Produces:
  - `form-values.ts` (pure): `type TimeFields = { h: string; m: string; s: string }`,
    `type ResultChoice = RaceDistance | 'other'`,
    `type ResultFields = { distance: ResultChoice; km: string; time: TimeFields; date: string | null }`,
    `type HrFields = { max: string; rest: string; lthr: string }`, `EMPTY_TIME`, `EMPTY_RESULT`,
    `toSeconds(t)`, `fromSeconds(n)`, `toResult(f): ManualResult | null`, `fromResult(r)`,
    `toHr(v): number | null`, `fromHr(n): string`.
  - `TimeInputs({ label, value, onChange, error? })` — three boxes, each named `"<label>, hours"`,
    `"<label>, minutes"`, `"<label>, seconds"`.
  - `DateField({ label, value, onChange, min, max, openAt, error? })` — `value` is `yyyy-MM-dd | null`;
    `openAt: 'start' | 'end'` picks the month the calendar opens on when empty.
  - `ResultFieldset({ value, onChange, today, errors, required })` — errors keyed `'result.distance_m'`,
    `'result.seconds'`, `'result.date'`.

  A value the user typed that is not a number becomes `NaN`, never a silent 0, so the shared
  schema refuses it with its own message (B12).

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/form-values.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { EMPTY_RESULT, fromResult, fromSeconds, toHr, toResult, toSeconds } from './form-values'

describe('form values', () => {
    it('reads the three time boxes as seconds, an empty box as 0, anything else as NaN', () => {
        expect(toSeconds({ h: '1', m: '45', s: '' })).toBe(6300)
        expect(toSeconds({ h: '', m: '22', s: '20' })).toBe(1340)
        expect(toSeconds({ h: ' 1', m: '4x', s: '' })).toBeNaN()
    })

    it('fills the boxes from seconds', () => {
        expect(fromSeconds(6300)).toEqual({ h: '1', m: '45', s: '00' })
        expect(fromSeconds(1340)).toEqual({ h: '', m: '22', s: '20' })
    })

    it('reads no result from empty fields, a named distance at its official metres, and another in km', () => {
        expect(toResult(EMPTY_RESULT)).toBeNull()
        expect(toResult({ distance: '10k', km: '', time: { h: '', m: '45', s: '00' }, date: '2026-11-08' })).toEqual({ distance_m: 10_000, seconds: 2700, date: '2026-11-08' })
        expect(toResult({ distance: 'half', km: '', time: { h: '1', m: '45', s: '0' }, date: '2026-11-08' })).toEqual({ distance_m: 21_097.5, seconds: 6300, date: '2026-11-08' })
        expect(toResult({ distance: 'other', km: '7,5', time: { h: '', m: '35', s: '0' }, date: '2026-11-08' })).toEqual({ distance_m: 7500, seconds: 2100, date: '2026-11-08' })
    })

    it('leaves a half-filled result for the schema to refuse: no date is an empty one, no km is NaN', () => {
        expect(toResult({ distance: '5k', km: '', time: { h: '', m: '22', s: '20' }, date: null })).toEqual({ distance_m: 5000, seconds: 1340, date: '' })
        expect(toResult({ distance: 'other', km: '', time: { h: '', m: '22', s: '20' }, date: '2026-11-08' })!.distance_m).toBeNaN()
    })

    it('fills the fields from a stored result', () => {
        expect(fromResult({ distance_m: 5000, seconds: 1340, date: '2026-11-08' })).toEqual({ distance: '5k', km: '', time: { h: '', m: '22', s: '20' }, date: '2026-11-08' })
        expect(fromResult({ distance_m: 7500, seconds: 2100, date: '2026-11-08' })).toMatchObject({ distance: 'other', km: '7.5' })
        expect(fromResult(null)).toEqual(EMPTY_RESULT)
    })

    it('reads an HR box as null when empty, a number when digits, NaN otherwise', () => {
        expect(toHr('')).toBeNull()
        expect(toHr(' 188 ')).toBe(188)
        expect(toHr('18o')).toBeNaN()
    })
})
```

Run: `npx vitest run src/app/plan/running/form-values.test.ts`
Expected: FAIL (module missing).

- [ ] **Step 2: Implement**

Create `src/app/plan/running/form-values.ts`:

```ts
import { RACE_DISTANCE_M } from '@/utils/running/plan/constants'
import type { ManualResult, RaceDistance } from '@/utils/running/plan/types'

/**
 * The Running tab's raw field values and the payloads they make (Wave 2b
 * B13). Pure. Text the user typed that is not a number becomes NaN, never a
 * silent 0, so the shared schema refuses it with its own message.
 */

export type TimeFields = { h: string; m: string; s: string }
export type ResultChoice = RaceDistance | 'other'
export type ResultFields = { distance: ResultChoice; km: string; time: TimeFields; date: string | null }
export type HrFields = { max: string; rest: string; lthr: string }

export const EMPTY_TIME: TimeFields = { h: '', m: '', s: '' }
export const EMPTY_RESULT: ResultFields = { distance: '5k', km: '', time: EMPTY_TIME, date: null }

const DIGITS = /^\d+$/
const blank = (v: string) => v.trim() === ''

/** Seconds from the h / min / s boxes; an empty box is 0. */
export function toSeconds(t: TimeFields): number {
    const parts = [t.h, t.m, t.s].map(v => v.trim())
    if (parts.some(v => v !== '' && !DIGITS.test(v))) return Number.NaN
    const [h, m, s] = parts.map(v => (v === '' ? 0 : Number(v)))
    return h * 3600 + m * 60 + s
}

export function fromSeconds(total: number): TimeFields {
    const h = Math.floor(total / 3600)
    const m = Math.floor((total % 3600) / 60)
    return { h: h > 0 ? String(h) : '', m: String(m), s: String(total % 60).padStart(2, '0') }
}

/** The result the fields describe; null when nothing was entered. */
export function toResult(f: ResultFields): ManualResult | null {
    const timeBlank = blank(f.time.h) && blank(f.time.m) && blank(f.time.s)
    if (timeBlank && f.date === null && (f.distance !== 'other' || blank(f.km))) return null
    const km = Number(f.km.trim().replace(',', '.'))
    const distance_m = f.distance !== 'other' ? RACE_DISTANCE_M[f.distance]
        : blank(f.km) || !Number.isFinite(km) ? Number.NaN
        : Math.round(km * 1000)
    return { distance_m, seconds: toSeconds(f.time), date: f.date ?? '' }
}

export function fromResult(r: ManualResult | null): ResultFields {
    if (!r) return EMPTY_RESULT
    const named = (Object.keys(RACE_DISTANCE_M) as RaceDistance[]).find(d => RACE_DISTANCE_M[d] === r.distance_m)
    return { distance: named ?? 'other', km: named ? '' : String(r.distance_m / 1000), time: fromSeconds(r.seconds), date: r.date }
}

/** An HR box: empty is null. */
export function toHr(v: string): number | null {
    const t = v.trim()
    if (t === '') return null
    return DIGITS.test(t) ? Number(t) : Number.NaN
}

export function fromHr(v: number | null): string {
    return v === null ? '' : String(v)
}
```

Create `src/app/plan/running/time-inputs.tsx`:

```tsx
'use client'

import { Input } from '@/components/ui/input'
import type { TimeFields } from './form-values'

const PARTS = [
    { key: 'h', unit: 'h', name: 'hours' },
    { key: 'm', unit: 'min', name: 'minutes' },
    { key: 's', unit: 's', name: 'seconds' },
] as const

/** Three numeric boxes, h / min / s (running plan spec §9.2): 44 px tall, 16 px text so iOS does not zoom. */
export function TimeInputs({ label, value, onChange, error }: {
    label: string
    value: TimeFields
    onChange: (next: TimeFields) => void
    error?: string
}) {
    return (
        <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{label}</legend>
            <div className="flex items-center gap-3">
                {PARTS.map(part => (
                    <span key={part.key} className="flex items-center gap-1 text-sm text-muted-foreground">
                        <Input
                            aria-label={`${label}, ${part.name}`}
                            inputMode="numeric"
                            maxLength={2}
                            value={value[part.key]}
                            onChange={e => onChange({ ...value, [part.key]: e.target.value })}
                            aria-invalid={error ? true : undefined}
                            className="h-11 w-14 text-center text-base"
                        />
                        {part.unit}
                    </span>
                ))}
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
        </fieldset>
    )
}
```

Create `src/app/plan/running/date-field.tsx`:

```tsx
'use client'

import { useState } from 'react'
import { format, parseISO } from 'date-fns'
import { CalendarIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** A date from the popover calendar (running plan spec §9.2), as yyyy-MM-dd, from `min` to `max` inclusive. */
export function DateField({ label, value, onChange, min, max, openAt, error }: {
    label: string
    value: string | null
    onChange: (next: string | null) => void
    min: string
    max: string
    /** The month the calendar opens on while empty: the first allowed day's, or the last's. */
    openAt: 'start' | 'end'
    error?: string
}) {
    const [open, setOpen] = useState(false)
    const shown = value ? format(parseISO(value), 'EEE d MMM yyyy') : null
    return (
        <div className="space-y-1">
            <p className="text-sm font-medium">{label}</p>
            <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                    <Button
                        type="button"
                        variant="outline"
                        aria-label={`${label}: ${shown ?? 'not set'}`}
                        aria-invalid={error ? true : undefined}
                        className={cn('h-11 w-full justify-start gap-2 font-normal', !value && 'text-muted-foreground')}
                    >
                        <CalendarIcon className="h-4 w-4" aria-hidden />
                        {shown ?? 'Pick a date'}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                        mode="single"
                        selected={value ? parseISO(value) : undefined}
                        defaultMonth={parseISO(value ?? (openAt === 'end' ? max : min))}
                        startMonth={parseISO(min)}
                        endMonth={parseISO(max)}
                        disabled={(date: Date) => {
                            const day = format(date, 'yyyy-MM-dd')
                            return day < min || day > max
                        }}
                        onSelect={(date?: Date) => {
                            onChange(date ? format(date, 'yyyy-MM-dd') : null)
                            setOpen(false)
                        }}
                    />
                </PopoverContent>
            </Popover>
            {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
    )
}
```

Create `src/app/plan/running/result-fieldset.tsx`:

```tsx
'use client'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl } from '@/components/segmented-control'
import { addDays } from '@/utils/running/plan/season'
import { DateField } from './date-field'
import type { ResultChoice, ResultFields } from './form-values'
import { RESULT_MAX_AGE_DAYS } from './schemas'
import { TimeInputs } from './time-inputs'

const OPTIONS: readonly { value: ResultChoice; label: string }[] = [
    { value: '5k', label: '5K' },
    { value: '10k', label: '10K' },
    { value: 'half', label: 'Half' },
    { value: 'other', label: 'Other' },
]

/** A recent result (running plan spec §9.2): a distance, the time and the date within the past year. */
export function ResultFieldset({ value, onChange, today, errors, required }: {
    value: ResultFields
    onChange: (next: ResultFields) => void
    today: string
    /** Keyed 'result.distance_m', 'result.seconds', 'result.date'. */
    errors: Record<string, string>
    required: boolean
}) {
    return (
        <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{required ? 'Recent result' : 'Recent result (optional)'}</legend>
            <SegmentedControl label="Result distance" options={OPTIONS} value={value.distance} onChange={distance => onChange({ ...value, distance })} />
            {value.distance === 'other' && (
                <div className="space-y-1">
                    <Label htmlFor="result-km">Distance (km)</Label>
                    <Input id="result-km" inputMode="decimal" value={value.km} onChange={e => onChange({ ...value, km: e.target.value })} className="h-11 text-base" />
                    {errors['result.distance_m'] && <p className="text-sm text-destructive">{errors['result.distance_m']}</p>}
                </div>
            )}
            <TimeInputs label="Result time" value={value.time} onChange={time => onChange({ ...value, time })} error={errors['result.seconds']} />
            <DateField
                label="Result date"
                value={value.date}
                onChange={date => onChange({ ...value, date })}
                min={addDays(today, -RESULT_MAX_AGE_DAYS)}
                max={today}
                openAt="end"
                error={errors['result.date']}
            />
        </fieldset>
    )
}
```

- [ ] **Step 3: Run the tests and the type check**

Run: `npx vitest run src/app/plan/running/form-values.test.ts && npx tsc --noEmit`
Expected: PASS, no type errors. (`startMonth` and `endMonth` are react-day-picker 9 props that
`Calendar` passes through.)

- [ ] **Step 4: Commit**

```bash
git add src/app/plan/running/form-values.ts src/app/plan/running/form-values.test.ts src/app/plan/running/time-inputs.tsx src/app/plan/running/date-field.tsx src/app/plan/running/result-fieldset.tsx
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): the Running tab's form pieces: time boxes, date picker, result fieldset

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 14: The goal bar

**Files:**
- Create: `src/app/plan/running/goal-bar.tsx`
- Test: `src/app/plan/running/goal-bar.test.tsx`

**Interfaces:**
- Consumes: Task 13's pieces; Task 7's `goalSchema`, `maintenanceSchema`, `fieldErrors`,
  `RACE_DAY_MAX_DAYS`, `GoalPayload`, `MaintenancePayload`; `RunningActionResult` (Task 9).
- Produces: `GoalBar({ today, plan, needsResult, onSaveGoalAction, onStartMaintenanceAction })`
  where `plan` is `RunningView['plan']`.

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/goal-bar.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { GoalBar } from './goal-bar'

const TODAY = '2026-11-18'
const RACE_PLAN = { kind: 'race' as const, distance: '10k' as const, goal_seconds: 2700, race_date: '2027-03-07' }

function renderBar(props: Partial<Parameters<typeof GoalBar>[0]> = {}) {
    const onSaveGoalAction = vi.fn().mockResolvedValue({ ok: true })
    const onStartMaintenanceAction = vi.fn().mockResolvedValue({ ok: true })
    render(<GoalBar today={TODAY} plan={null} needsResult={false} onSaveGoalAction={onSaveGoalAction} onStartMaintenanceAction={onStartMaintenanceAction} {...props} />)
    return { onSaveGoalAction, onStartMaintenanceAction }
}

describe('GoalBar (§9.2 item 1)', () => {
    it('shows the saved goal', () => {
        renderBar({ plan: RACE_PLAN })
        expect(screen.getByRole('button', { name: '10K' })).toHaveAttribute('aria-pressed', 'true')
        expect(screen.getByLabelText('Goal time, minutes')).toHaveValue('45')
        expect(screen.getByRole('button', { name: 'Race day: Sun 7 Mar 2027' })).toBeInTheDocument()
    })

    it('saves the goal with the time from its three boxes, and says so', async () => {
        const { onSaveGoalAction } = renderBar({ plan: RACE_PLAN })
        const user = userEvent.setup()
        await user.clear(screen.getByLabelText('Goal time, minutes'))
        await user.type(screen.getByLabelText('Goal time, minutes'), '42')
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(onSaveGoalAction).toHaveBeenCalledWith({ distance: '10k', goal_seconds: 2520, race_date: '2027-03-07', result: null })
        expect(await screen.findByRole('status')).toHaveTextContent('Goal saved. Your plan is updated.')
    })

    it("shows the action's short-plan warning, or its error", async () => {
        const { onSaveGoalAction } = renderBar({ plan: RACE_PLAN })
        const user = userEvent.setup()
        onSaveGoalAction.mockResolvedValueOnce({ ok: true, warning: 'Only 8 weeks to race day.' })
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(await screen.findByRole('status')).toHaveTextContent('Only 8 weeks to race day.')
        onSaveGoalAction.mockResolvedValueOnce({ error: 'Pick a race day on or after Mon 23 Nov: the plan can only change from that week.' })
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(await screen.findByText('Pick a race day on or after Mon 23 Nov: the plan can only change from that week.')).toBeInTheDocument()
    })

    it('refuses a goal time out of range and a missing race day without calling the action', async () => {
        const { onSaveGoalAction } = renderBar()
        const user = userEvent.setup()
        await user.type(screen.getByLabelText('Goal time, minutes'), '5')
        await user.click(screen.getByRole('button', { name: 'Save goal' }))
        expect(screen.getByText('A goal time is at least 10 minutes.')).toBeInTheDocument()
        expect(screen.getByText('Pick a date.')).toBeInTheDocument()
        expect(onSaveGoalAction).not.toHaveBeenCalled()
    })

    it('with no plan and no race prediction, asks for a result before starting anything', async () => {
        const { onStartMaintenanceAction } = renderBar({ needsResult: true })
        const user = userEvent.setup()
        expect(screen.getByRole('group', { name: 'Recent result' })).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Start maintenance plan' }))
        expect(screen.getByText("Enter a recent result: there's no Garmin race prediction to start from.")).toBeInTheDocument()
        await user.type(screen.getByLabelText('Result time, minutes'), '22')
        await user.type(screen.getByLabelText('Result time, seconds'), '20')
        await user.click(screen.getByRole('button', { name: 'Start maintenance plan' }))
        expect(screen.getByText('Pick a date.')).toBeInTheDocument()
        expect(onStartMaintenanceAction).not.toHaveBeenCalled()
    })

    it('offers No race on a race plan, and starts maintenance with it', async () => {
        const { onStartMaintenanceAction } = renderBar({ plan: RACE_PLAN })
        await userEvent.setup().click(screen.getByRole('button', { name: 'No race' }))
        expect(onStartMaintenanceAction).toHaveBeenCalledWith({ result: null })
        expect(await screen.findByRole('status')).toHaveTextContent('Maintenance plan started.')
    })

    it('offers neither No race nor Start maintenance plan on a maintenance plan', () => {
        renderBar({ plan: { kind: 'maintenance', distance: null, goal_seconds: null, race_date: null } })
        expect(screen.queryByRole('button', { name: 'No race' })).not.toBeInTheDocument()
        expect(screen.queryByRole('button', { name: 'Start maintenance plan' })).not.toBeInTheDocument()
    })

    it('gives every control a 44 px touch target', () => {
        renderBar({ plan: RACE_PLAN })
        for (const name of ['Save goal', 'No race', 'Race day: Sun 7 Mar 2027']) expect(screen.getByRole('button', { name })).toHaveClass('h-11')
        expect(screen.getByLabelText('Goal time, hours')).toHaveClass('h-11')
    })
})
```

Run: `npx vitest run src/app/plan/running/goal-bar.test.tsx`
Expected: FAIL (module missing).

- [ ] **Step 2: Implement**

Create `src/app/plan/running/goal-bar.tsx`:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { SegmentedControl } from '@/components/segmented-control'
import { cn } from '@/lib/utils'
import { addDays } from '@/utils/running/plan/season'
import type { ManualResult, RaceDistance } from '@/utils/running/plan/types'
import type { RunningView } from '@/utils/running/tab/view'
import type { RunningActionResult } from './action-types'
import { DateField } from './date-field'
import { EMPTY_RESULT, EMPTY_TIME, fromSeconds, toResult, toSeconds, type ResultFields, type TimeFields } from './form-values'
import { ResultFieldset } from './result-fieldset'
import { RACE_DAY_MAX_DAYS, fieldErrors, goalSchema, maintenanceSchema, type GoalPayload, type MaintenancePayload } from './schemas'
import { TimeInputs } from './time-inputs'

const DISTANCES: readonly { value: RaceDistance; label: string }[] = [
    { value: '5k', label: '5K' },
    { value: '10k', label: '10K' },
    { value: 'half', label: 'Half' },
]
const NEEDS_RESULT_HINT = "Enter a recent result: there's no Garmin race prediction to start from."

type GoalBarProps = {
    today: string
    plan: RunningView['plan']
    /** No plan and no race prediction: the result is required (§9.2 empty states). */
    needsResult: boolean
    onSaveGoalAction: (payload: GoalPayload) => Promise<RunningActionResult>
    onStartMaintenanceAction: (payload: MaintenancePayload) => Promise<RunningActionResult>
}

/**
 * The goal bar (running plan spec §9.2 item 1): distance, goal time and race
 * day, then Save goal; or No race (Start maintenance plan before any plan
 * exists). It validates with the action's own schema first (B13); the action
 * validates again.
 */
export function GoalBar({ today, plan, needsResult, onSaveGoalAction, onStartMaintenanceAction }: GoalBarProps) {
    const [distance, setDistance] = useState<RaceDistance>(plan?.distance ?? 'half')
    const [time, setTime] = useState<TimeFields>(plan?.goal_seconds ? fromSeconds(plan.goal_seconds) : EMPTY_TIME)
    const [raceDate, setRaceDate] = useState<string | null>(plan?.race_date ?? null)
    const [result, setResult] = useState<ResultFields>(EMPTY_RESULT)
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null)
    const [isPending, startTransition] = useTransition()

    /** The result to send: only when it is required, and then it must be there. Undefined means refused. */
    function requiredResult(): ManualResult | null | undefined {
        if (!needsResult) return null
        const value = toResult(result)
        if (value === null) {
            setErrors({ 'result.seconds': NEEDS_RESULT_HINT })
            return undefined
        }
        return value
    }

    function finish(res: RunningActionResult, done: string) {
        setOutcome('error' in res ? { text: res.error, ok: false } : { text: res.warning ?? done, ok: true })
    }

    function saveGoal() {
        setOutcome(null)
        const resultValue = requiredResult()
        if (resultValue === undefined) return
        const parsed = goalSchema(today).safeParse({ distance, goal_seconds: toSeconds(time), race_date: raceDate ?? '', result: resultValue })
        if (!parsed.success) {
            setErrors(fieldErrors(parsed.error))
            return
        }
        setErrors({})
        startTransition(async () => finish(await onSaveGoalAction(parsed.data), 'Goal saved. Your plan is updated.'))
    }

    function startMaintenance() {
        setOutcome(null)
        const resultValue = requiredResult()
        if (resultValue === undefined) return
        const parsed = maintenanceSchema(today).safeParse({ result: resultValue })
        if (!parsed.success) {
            setErrors(fieldErrors(parsed.error))
            return
        }
        setErrors({})
        startTransition(async () => finish(await onStartMaintenanceAction(parsed.data), 'Maintenance plan started.'))
    }

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">Goal</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-1">
                    <p className="text-sm font-medium">Distance</p>
                    <SegmentedControl label="Race distance" options={DISTANCES} value={distance} onChange={setDistance} />
                </div>
                <TimeInputs label="Goal time" value={time} onChange={setTime} error={errors.goal_seconds} />
                <DateField
                    label="Race day"
                    value={raceDate}
                    onChange={setRaceDate}
                    min={addDays(today, 1)}
                    max={addDays(today, RACE_DAY_MAX_DAYS)}
                    openAt="start"
                    error={errors.race_date}
                />
                {needsResult && <ResultFieldset value={result} onChange={setResult} today={today} errors={errors} required />}
                <div className="grid gap-2 sm:grid-cols-2">
                    <Button type="button" className="h-11" onClick={saveGoal} disabled={isPending}>
                        {isPending ? 'Saving…' : 'Save goal'}
                    </Button>
                    {plan?.kind !== 'maintenance' && (
                        <Button type="button" variant="outline" className="h-11" onClick={startMaintenance} disabled={isPending}>
                            {plan ? 'No race' : 'Start maintenance plan'}
                        </Button>
                    )}
                </div>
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

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/app/plan/running/goal-bar.test.tsx`
Expected: PASS. "Save goal" keeps its accessible name while pending only between the click and
the mock's resolution; if a test catches it mid-transition, await the status first, as the tests
above do.

- [ ] **Step 4: Commit**

```bash
git add src/app/plan/running/goal-bar.tsx src/app/plan/running/goal-bar.test.tsx
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): the goal bar: distance, goal time, race day, Save goal and No race

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 15: The status card and the fitness inputs

**Files:**
- Create: `src/app/plan/running/status-card.tsx`, `src/app/plan/running/fitness-dialog.tsx`
- Test: `src/app/plan/running/status-card.test.tsx`

**Interfaces:**
- Consumes: `StatusView`, `FormView` (Task 11); Task 13's `ResultFieldset`, `fromResult`, `toResult`,
  `fromHr`, `toHr`; Task 7's `fitnessSchema`, `fieldErrors`, `FitnessPayload`.
- Produces:
  - `StatusCard({ status, form, today, onSaveFitnessAction })` — no hooks of its own, so it renders
    on the server; the dialog inside it is the client part.
  - `FitnessDialog({ today, form, onSaveFitnessAction })`.

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/status-card.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { FormView, StatusView } from '@/utils/running/tab/view'
import { StatusCard } from './status-card'

const TODAY = '2026-11-18'
const STATUS: StatusView = {
    title: 'Half marathon plan',
    goal: { status: 'stretch', label: 'Stretch', goal: '1:45:00', predicted_now: '1:47:30', predicted_race: '1:46:10' },
    fitness: 'VDOT 43.8 · Time trial, 4 Nov · high confidence',
    timeline: 'Build · 15 weeks to race day · Outdoor season until 29 Nov',
    warnings: ['No activity type in the Treadmill category: add one in Settings so the coach can schedule treadmill runs.'],
}
const FORM: FormView = {
    needsResult: false, result: null,
    hr: { max: 188, rest: null, lthr: null },
    placeholders: { max: null, rest: 49, lthr: 171 },
}

function renderCard(status: StatusView = STATUS) {
    const onSaveFitnessAction = vi.fn().mockResolvedValue({ ok: true })
    render(<StatusCard status={status} form={FORM} today={TODAY} onSaveFitnessAction={onSaveFitnessAction} />)
    return { onSaveFitnessAction }
}

describe('StatusCard (§9.2 item 2)', () => {
    it('shows the goal, both predicted finishes and the badge, the fitness, the timeline and every warning', () => {
        renderCard()
        expect(screen.getByText('Half marathon plan')).toBeInTheDocument()
        expect(screen.getByText('1:45:00')).toBeInTheDocument()
        expect(screen.getByText('1:47:30')).toBeInTheDocument()
        expect(screen.getByText('1:46:10')).toBeInTheDocument()
        expect(screen.getByText('Stretch')).toBeInTheDocument()
        expect(screen.getByText(STATUS.fitness)).toBeInTheDocument()
        expect(screen.getByText(STATUS.timeline)).toBeInTheDocument()
        expect(within(screen.getByRole('list', { name: 'Warnings' })).getByText(STATUS.warnings[0])).toBeInTheDocument()
    })

    it('has no goal block on a maintenance plan', () => {
        renderCard({ ...STATUS, title: 'Maintenance plan', goal: null, warnings: [] })
        expect(screen.queryByText('Predicted today')).not.toBeInTheDocument()
        expect(screen.queryByRole('list', { name: 'Warnings' })).not.toBeInTheDocument()
    })
})

describe('FitnessDialog', () => {
    it("opens with the owner's values, Garmin's and the resting median as placeholders", async () => {
        renderCard()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        const dialog = screen.getByRole('dialog', { name: 'Fitness inputs' })
        expect(within(dialog).getByLabelText('Max HR')).toHaveValue('188')
        expect(within(dialog).getByLabelText('Resting HR')).toHaveAttribute('placeholder', '49 (last 7 days)')
        expect(within(dialog).getByLabelText('LTHR')).toHaveAttribute('placeholder', '171 from Garmin')
    })

    it('saves the HR values, closes, and says the plan is updated', async () => {
        const { onSaveFitnessAction } = renderCard()
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.clear(screen.getByLabelText('Max HR'))
        await user.type(screen.getByLabelText('Max HR'), '190')
        await user.type(screen.getByLabelText('LTHR'), '172')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(onSaveFitnessAction).toHaveBeenCalledWith({ result: null, max_hr: 190, rest_hr: null, lthr: 172 })
        expect(await screen.findByRole('status')).toHaveTextContent('Fitness inputs saved. Your plan is updated.')
        expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    })

    it('refuses an LTHR above max HR without calling the action', async () => {
        const { onSaveFitnessAction } = renderCard()
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.type(screen.getByLabelText('LTHR'), '195')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(screen.getByText('LTHR must be below max HR.')).toBeInTheDocument()
        expect(onSaveFitnessAction).not.toHaveBeenCalled()
    })

    it("stays open and shows the action's error", async () => {
        const { onSaveFitnessAction } = renderCard()
        onSaveFitnessAction.mockResolvedValueOnce({ error: 'Could not update your running plan. Try again.' })
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByRole('alert')).toHaveTextContent('Could not update your running plan. Try again.')
        expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
})
```

Run: `npx vitest run src/app/plan/running/status-card.test.tsx`
Expected: FAIL (modules missing).

- [ ] **Step 2: Implement**

Create `src/app/plan/running/fitness-dialog.tsx`:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { FormView } from '@/utils/running/tab/view'
import type { RunningActionResult } from './action-types'
import { fromHr, fromResult, toHr, toResult, type HrFields, type ResultFields } from './form-values'
import { ResultFieldset } from './result-fieldset'
import { fieldErrors, fitnessSchema, type FitnessPayload } from './schemas'

const HR_ROWS = [
    { key: 'max', id: 'hr-max', label: 'Max HR', error: 'max_hr' },
    { key: 'rest', id: 'hr-rest', label: 'Resting HR', error: 'rest_hr' },
    { key: 'lthr', id: 'hr-lthr', label: 'LTHR', error: 'lthr' },
] as const

/**
 * Edit fitness inputs (running plan spec §9.2): a recent result and the three
 * HR values, Garmin's and the resting median as placeholders. A box left
 * empty hands that value back to Garmin (B9). Saving regenerates the plan.
 */
export function FitnessDialog({ today, form, onSaveFitnessAction }: {
    today: string
    form: FormView
    onSaveFitnessAction: (payload: FitnessPayload) => Promise<RunningActionResult>
}) {
    const [open, setOpen] = useState(false)
    const [result, setResult] = useState<ResultFields>(fromResult(form.result))
    const [hr, setHr] = useState<HrFields>({ max: fromHr(form.hr.max), rest: fromHr(form.hr.rest), lthr: fromHr(form.hr.lthr) })
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [failure, setFailure] = useState<string | null>(null)
    const [saved, setSaved] = useState(false)
    const [isPending, startTransition] = useTransition()

    function placeholder(key: keyof HrFields): string | undefined {
        const value = form.placeholders[key]
        if (value === null) return undefined
        return key === 'rest' ? `${value} (last 7 days)` : `${value} from Garmin`
    }

    function save() {
        setFailure(null)
        const parsed = fitnessSchema(today).safeParse({
            result: toResult(result), max_hr: toHr(hr.max), rest_hr: toHr(hr.rest), lthr: toHr(hr.lthr),
        })
        if (!parsed.success) {
            setErrors(fieldErrors(parsed.error))
            return
        }
        setErrors({})
        startTransition(async () => {
            const res = await onSaveFitnessAction(parsed.data)
            if ('error' in res) {
                setFailure(res.error)
                return
            }
            setSaved(true)
            setOpen(false)
        })
    }

    return (
        <>
            <Button type="button" variant="outline" className="h-11 w-full" onClick={() => { setSaved(false); setOpen(true) }}>
                Edit fitness inputs
            </Button>
            {saved && <p role="status" className="text-sm text-muted-foreground">Fitness inputs saved. Your plan is updated.</p>}
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogTitle>Fitness inputs</DialogTitle>
                    <DialogDescription>
                        A recent result sets your training paces. Heart-rate values steer easy runs and the 3×10 and 4×4 sessions.
                    </DialogDescription>
                    <div className="mt-4 space-y-4">
                        <ResultFieldset value={result} onChange={setResult} today={today} errors={errors} required={false} />
                        <p className="text-xs text-muted-foreground">
                            A result older than 8 weeks is kept, but the plan then starts from Garmin&apos;s race prediction.
                        </p>
                        {HR_ROWS.map(row => (
                            <div key={row.key} className="space-y-1">
                                <Label htmlFor={row.id}>{row.label}</Label>
                                <Input
                                    id={row.id}
                                    inputMode="numeric"
                                    value={hr[row.key]}
                                    placeholder={placeholder(row.key)}
                                    onChange={e => setHr({ ...hr, [row.key]: e.target.value })}
                                    aria-invalid={errors[row.error] ? true : undefined}
                                    className="h-11 text-base"
                                />
                                {errors[row.error] && <p className="text-sm text-destructive">{errors[row.error]}</p>}
                            </div>
                        ))}
                        <Button type="button" className="h-11 w-full" onClick={save} disabled={isPending}>
                            {isPending ? 'Saving…' : 'Save'}
                        </Button>
                        {failure && <p role="alert" className="text-sm font-medium text-destructive">{failure}</p>}
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}
```

Create `src/app/plan/running/status-card.tsx`:

```tsx
import { AlertTriangle, CheckCircle2, CircleAlert, TrendingUp, type LucideIcon } from 'lucide-react'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { GoalStatus } from '@/utils/running/plan/goal-check'
import type { FormView, StatusView } from '@/utils/running/tab/view'
import type { RunningActionResult } from './action-types'
import { FitnessDialog } from './fitness-dialog'
import type { FitnessPayload } from './schemas'

const BADGE_ICON: Record<GoalStatus, LucideIcon> = { on_track: CheckCircle2, stretch: TrendingUp, unrealistic: CircleAlert }

/**
 * The status card (running plan spec §9.2 item 2): the goal check with its
 * badge (a label and an icon, never colour alone), the fitness source, the
 * phase, weeks to race and season, the warnings, and Edit fitness inputs.
 */
export function StatusCard({ status, form, today, onSaveFitnessAction }: {
    status: StatusView
    form: FormView
    today: string
    onSaveFitnessAction: (payload: FitnessPayload) => Promise<RunningActionResult>
}) {
    const goal = status.goal
    const Icon = goal ? BADGE_ICON[goal.status] : null
    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">{status.title}</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {goal && Icon && (
                    <div className="flex flex-wrap items-start justify-between gap-3">
                        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                            <dt className="text-muted-foreground">Goal</dt>
                            <dd className="tabular-nums">{goal.goal}</dd>
                            <dt className="text-muted-foreground">Predicted today</dt>
                            <dd className="tabular-nums">{goal.predicted_now}</dd>
                            <dt className="text-muted-foreground">Predicted on race day</dt>
                            <dd className="tabular-nums">{goal.predicted_race}</dd>
                        </dl>
                        <span className="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-medium">
                            <Icon className="h-3.5 w-3.5" aria-hidden />
                            {goal.label}
                        </span>
                    </div>
                )}
                <p className="text-sm">{status.fitness}</p>
                <p className="text-sm text-muted-foreground">{status.timeline}</p>
                {status.warnings.length > 0 && (
                    <ul aria-label="Warnings" className="space-y-2">
                        {status.warnings.map(warning => (
                            <li key={warning} className="flex gap-2 text-sm">
                                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden />
                                <span>{warning}</span>
                            </li>
                        ))}
                    </ul>
                )}
                <FitnessDialog today={today} form={form} onSaveFitnessAction={onSaveFitnessAction} />
            </CardContent>
        </Card>
    )
}
```

- [ ] **Step 3: Run the tests**

Run: `npx vitest run src/app/plan/running/status-card.test.tsx`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add src/app/plan/running/status-card.tsx src/app/plan/running/fitness-dialog.tsx src/app/plan/running/status-card.test.tsx
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): the status card and Edit fitness inputs

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 16: This week, the weekly distance chart, and the plan overview

**Files:**
- Create: `src/app/plan/running/this-week.tsx`, `weekly-distance-chart.tsx`, `plan-overview.tsx`
- Test: `src/app/plan/running/this-week.test.tsx`, `weekly-distance-chart.test.tsx`, `plan-overview.test.tsx`

**Interfaces:**
- Consumes: `WorkoutView`, `WeekView` (Task 11); `WeekDistance`, `WeekMarker` (Task 10);
  `formatKm`, `weekLabel` (Task 10).
- Produces:
  - `ThisWeek({ workouts, startsOn })` — no hooks; rows are `<details>`.
  - `chartData(series): ChartDatum[]`, `winterRuns(series): { from: string; to: string }[]`,
    `WeeklyDistanceChart({ series, onSelectWeek })`.
  - `PlanOverview({ weeks, chart })`, `weekRowId(week): string`.

**Before Step 3, load the dataviz skill** (spec §9.3) and check the chart against its
`references/anti-patterns.md`. B17 records the colours and the validator's result; do not
change them without re-running `scripts/validate_palette.js` in both modes.

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/running/this-week.test.tsx`:

```tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { WorkoutView } from '@/utils/running/tab/view'
import { ThisWeek } from './this-week'

const row = (over: Partial<WorkoutView>): WorkoutView => ({
    id: 'w', slot: 1, title: '3×10 min', notes: '2 km easy. 3 × 10 min at 158–166 bpm.', distance: '9.5 km',
    target: '158–166 bpm (~4:41/km)', status: 'planned', actual: null, scheduled: null, ...over,
})

describe('ThisWeek (§9.2 item 4)', () => {
    it("shows each run's day, title, distance and target, what was done, and what was missed", () => {
        render(<ThisWeek startsOn={null} workouts={[
            row({ id: 'a', status: 'completed', actual: '9.6 km · 5:02/km · 158 bpm' }),
            row({ id: 'b', slot: 2, title: 'Long run 14 km', distance: '14 km', target: '≤ 152 bpm', scheduled: 'Sat 28 Nov' }),
            row({ id: 'c', slot: 3, title: 'Easy 6 km + strides', status: 'missed' }),
        ]} />)
        expect(screen.getAllByText('Not scheduled yet')).toHaveLength(2)
        expect(screen.getByText('Sat 28 Nov')).toBeInTheDocument()
        expect(screen.getByText('14 km · ≤ 152 bpm')).toBeInTheDocument()
        expect(screen.getByText('Done: 9.6 km · 5:02/km · 158 bpm')).toBeInTheDocument()
        expect(screen.getByText('Missed')).toBeInTheDocument()
    })

    it("keeps a run's notes behind a tap", () => {
        const { container } = render(<ThisWeek startsOn={null} workouts={[row({})]} />)
        expect(container.querySelector('details')).not.toHaveAttribute('open')
        expect(screen.getByText('2 km easy. 3 × 10 min at 158–166 bpm.')).toBeInTheDocument()
    })

    it('says when a plan that has not begun starts', () => {
        render(<ThisWeek startsOn="Mon 30 Nov" workouts={[]} />)
        expect(screen.getByText('Your plan starts Mon 30 Nov.')).toBeInTheDocument()
    })
})
```

Create `src/app/plan/running/weekly-distance-chart.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, within } from '@testing-library/react'
import type { WeekDistance } from '@/utils/running/tab/chart'
import { chartData, winterRuns, WeeklyDistanceChart } from './weekly-distance-chart'

vi.mock('recharts', async importOriginal => (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))

const week = (week_start: string, over: Partial<WeekDistance> = {}): WeekDistance => ({
    week_start, actual_km: null, planned_km: null, remaining_km: null, season: 'summer', phase: 'base', marker: null, ...over,
})
const SERIES = [
    week('2026-11-16', { actual_km: 18 }),
    week('2026-11-23', { actual_km: 7, planned_km: 24, remaining_km: 17 }),
    week('2026-11-30', { planned_km: 20.5, season: 'winter' }),
    week('2026-12-07', { planned_km: 22, season: 'winter' }),
    week('2026-12-14', { planned_km: 30, marker: 'race' }),
]

describe('chartData and winterRuns', () => {
    it('stacks done under ahead: past weeks all done, this week both, future weeks all ahead', () => {
        expect(chartData(SERIES).map(d => [d.done, d.ahead])).toEqual([[18, 0], [7, 17], [0, 20.5], [0, 22], [0, 30]])
    })

    it('joins consecutive winter weeks into one band', () => {
        expect(winterRuns(SERIES)).toEqual([{ from: '2026-11-30', to: '2026-12-07' }])
    })
})

describe('WeeklyDistanceChart (§9.3)', () => {
    it('carries every week in a table for screen readers, race week named, and a legend', () => {
        const { container } = render(<WeeklyDistanceChart series={SERIES} onSelectWeek={() => {}} />)
        const table = screen.getByRole('table', { name: 'Weekly running distance' })
        const rows = within(table).getAllByRole('row')
        expect(rows).toHaveLength(6)
        expect(within(rows[2]).getByRole('rowheader')).toHaveTextContent('23–29 Nov')
        expect(within(rows[2]).getAllByRole('cell').map(c => c.textContent)).toEqual(['7 km', '24 km'])
        expect(within(rows[5]).getByRole('rowheader')).toHaveTextContent('14–20 Dec (race week)')
        // The table's own headers also read Done and Planned, so the legend is checked where it lives.
        const legend = container.querySelector('figcaption')!
        expect(legend).toHaveTextContent('Done')
        expect(legend).toHaveTextContent('Planned')
        expect(legend).toHaveTextContent('Treadmill season')
    })

    it('draws nothing for an empty series', () => {
        const { container } = render(<WeeklyDistanceChart series={[]} onSelectWeek={() => {}} />)
        expect(container).toBeEmptyDOMElement()
    })
})
```

Create `src/app/plan/running/plan-overview.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { WeekView } from '@/utils/running/tab/view'
import { PlanOverview } from './plan-overview'

// The chart is covered on its own; here it is a button that picks a week, as a tap on a bar does.
vi.mock('./weekly-distance-chart', () => ({
    WeeklyDistanceChart: ({ onSelectWeek }: { onSelectWeek: (week: string) => void }) => (
        <button type="button" onClick={() => onSelectWeek('2026-11-02')}>bar of 2 Nov</button>
    ),
}))

const WEEKS: WeekView[] = [
    {
        week_start: '2026-11-02', label: '2–8 Nov', summary: 'Base · Outdoor · 22.5 km · long 10 km', markers: ['time_trial'], current: false,
        workouts: [{ id: 't1', title: 'Time trial 5K', distance: '8.5 km' }],
    },
    {
        week_start: '2026-11-23', label: '23–29 Nov', summary: 'Base · Outdoor · 21 km · long 9 km', markers: ['cutback'], current: true,
        workouts: [{ id: 'c1', title: '2×10 min', distance: '8 km' }],
    },
]

describe('PlanOverview (§9.2 item 5)', () => {
    it('lists every week with its markers, this week marked and open', () => {
        render(<PlanOverview weeks={WEEKS} chart={[]} />)
        expect(screen.getByRole('button', { name: /2–8 Nov/ })).toHaveAttribute('aria-expanded', 'false')
        expect(screen.getByRole('button', { name: /23–29 Nov · This week/ })).toHaveAttribute('aria-expanded', 'true')
        expect(screen.getByText('Time trial')).toBeInTheDocument()
        expect(screen.getByText('Cutback')).toBeInTheDocument()
        expect(screen.getByText('2×10 min')).toBeInTheDocument()
        expect(screen.queryByText('Time trial 5K')).not.toBeInTheDocument()
    })

    it('opens a week from its row, and from a tap on its bar', async () => {
        const user = userEvent.setup()
        render(<PlanOverview weeks={WEEKS} chart={[]} />)
        await user.click(screen.getByRole('button', { name: /2–8 Nov/ }))
        expect(screen.getByText('Time trial 5K')).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: /2–8 Nov/ }))
        expect(screen.queryByText('Time trial 5K')).not.toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'bar of 2 Nov' }))
        expect(screen.getByText('Time trial 5K')).toBeInTheDocument()
    })

    it('gives each week row a 44 px touch target', () => {
        render(<PlanOverview weeks={WEEKS} chart={[]} />)
        expect(screen.getByRole('button', { name: /2–8 Nov/ })).toHaveClass('min-h-11')
    })
})
```

Run: `npx vitest run src/app/plan/running/this-week.test.tsx src/app/plan/running/weekly-distance-chart.test.tsx src/app/plan/running/plan-overview.test.tsx`
Expected: FAIL (modules missing).

- [ ] **Step 2: Implement This week**

Create `src/app/plan/running/this-week.tsx`:

```tsx
import { Check, Circle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { WorkoutView } from '@/utils/running/tab/view'

const ICON = { completed: Check, missed: X, planned: Circle } as const

/**
 * This week (running plan spec §9.2 item 4): one row per workout with its
 * scheduled day, title, distance, key target and status; tapping a row shows
 * its notes. Until Wave 2c no run is scheduled, so each reads "Not scheduled yet".
 */
export function ThisWeek({ workouts, startsOn }: { workouts: WorkoutView[]; startsOn: string | null }) {
    return (
        <section aria-labelledby="this-week-heading" className="space-y-2">
            <h2 id="this-week-heading" className="text-lg font-semibold">This week</h2>
            {workouts.length === 0 ? (
                <p className="text-sm text-muted-foreground">{startsOn ? `Your plan starts ${startsOn}.` : 'No runs planned this week.'}</p>
            ) : (
                <ul className="divide-y rounded-lg border">
                    {workouts.map(w => {
                        const Icon = ICON[w.status]
                        return (
                            <li key={w.id}>
                                <details>
                                    <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 p-3 [&::-webkit-details-marker]:hidden">
                                        <Icon className={cn('mt-1 h-4 w-4 shrink-0', w.status === 'missed' ? 'text-destructive' : 'text-muted-foreground')} aria-hidden />
                                        <span className="min-w-0 flex-1 space-y-0.5">
                                            <span className="block text-xs text-muted-foreground">{w.scheduled ?? 'Not scheduled yet'}</span>
                                            <span className="block font-medium leading-snug">{w.title}</span>
                                            <span className="block text-sm text-muted-foreground">{[w.distance, w.target].filter(Boolean).join(' · ')}</span>
                                            {w.actual && <span className="block text-sm">Done: {w.actual}</span>}
                                            {w.status === 'missed' && <span className="block text-sm text-destructive">Missed</span>}
                                        </span>
                                    </summary>
                                    <p className="px-3 pb-3 pl-10 text-sm text-muted-foreground">{w.notes}</p>
                                </details>
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}
```

- [ ] **Step 3: Implement the chart**

Create `src/app/plan/running/weekly-distance-chart.tsx`:

```tsx
'use client'

import { format, parseISO } from 'date-fns'
import { Bar, BarChart, ReferenceArea, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import type { WeekDistance } from '@/utils/running/tab/chart'
import { formatKm, weekLabel } from '@/utils/running/tab/format'

/** B17: one series, one hue from the theme. Done is solid; planned is the same hue at 25%, outlined. */
const COLOR = 'var(--chart-2)'

export type ChartDatum = WeekDistance & { done: number; ahead: number }

/** Stacked: done (solid) under ahead (light). Past weeks are all done, future weeks all ahead, this week both. */
export function chartData(series: readonly WeekDistance[]): ChartDatum[] {
    return series.map(w => ({
        ...w,
        done: w.actual_km ?? 0,
        ahead: w.remaining_km ?? (w.actual_km === null ? w.planned_km ?? 0 : 0),
    }))
}

/** Consecutive winter weeks, for the background bands. */
export function winterRuns(series: readonly WeekDistance[]): { from: string; to: string }[] {
    const runs: { from: string; to: string }[] = []
    series.forEach((w, i) => {
        if (w.season !== 'winter') return
        if (i > 0 && series[i - 1].season === 'winter') runs[runs.length - 1].to = w.week_start
        else runs.push({ from: w.week_start, to: w.week_start })
    })
    return runs
}

function WeekTooltip({ week }: { week: ChartDatum }) {
    return (
        <div className="rounded-lg border bg-popover p-3 text-sm text-popover-foreground shadow-sm">
            <p className="mb-1 font-medium">{weekLabel(week.week_start)}</p>
            {week.actual_km !== null && <p>Done: {formatKm(week.actual_km)}</p>}
            {week.planned_km !== null && <p className="text-muted-foreground">Planned: {formatKm(week.planned_km)}</p>}
        </div>
    )
}

/**
 * Weekly distance (running plan spec §9.3; Wave 2b B17): done km solid,
 * planned km light and outlined, this week both stacked; winter weeks on a
 * muted band; race week marked. A tap anywhere in a week's column opens its
 * row. The table under it carries the same numbers for screen readers, so the
 * drawing itself is aria-hidden.
 */
export function WeeklyDistanceChart({ series, onSelectWeek }: { series: readonly WeekDistance[]; onSelectWeek: (week: string) => void }) {
    if (series.length === 0) return null
    const data = chartData(series)
    const winter = winterRuns(series)
    const race = series.find(w => w.marker === 'race')
    return (
        <figure className="space-y-2">
            <div className="h-48 w-full" aria-hidden="true">
                <ResponsiveContainer width="100%" height="100%">
                    <BarChart
                        data={data}
                        margin={{ top: 16, right: 4, left: -16, bottom: 0 }}
                        barCategoryGap={2}
                        onClick={state => {
                            if (typeof state?.activeLabel === 'string') onSelectWeek(state.activeLabel)
                        }}
                    >
                        {winter.map(r => (
                            <ReferenceArea key={r.from} x1={r.from} x2={r.to} fill="var(--muted)" fillOpacity={1} strokeOpacity={0} />
                        ))}
                        <XAxis dataKey="week_start" tickFormatter={(w: string) => format(parseISO(w), 'd MMM')} fontSize={11} tickLine={false} axisLine={false} minTickGap={16} />
                        <YAxis fontSize={11} tickLine={false} axisLine={false} width={44} allowDecimals={false} unit=" km" />
                        <Tooltip
                            cursor={{ fill: 'var(--accent)' }}
                            content={({ active, payload }) => (active && payload?.length ? <WeekTooltip week={payload[0].payload as ChartDatum} /> : null)}
                        />
                        <Bar dataKey="done" stackId="km" fill={COLOR} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        <Bar dataKey="ahead" stackId="km" fill={COLOR} fillOpacity={0.25} stroke={COLOR} strokeWidth={1.5} radius={[3, 3, 0, 0]} isAnimationActive={false} />
                        {race && (
                            <ReferenceLine
                                x={race.week_start}
                                stroke="var(--foreground)"
                                strokeDasharray="3 3"
                                label={{ value: 'Race', position: 'top', fontSize: 11, fill: 'var(--foreground)' }}
                            />
                        )}
                    </BarChart>
                </ResponsiveContainer>
            </div>
            <figcaption className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
                <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: COLOR }} />
                    Done
                </span>
                <span className="inline-flex items-center gap-1.5">
                    <span className="h-2.5 w-2.5 rounded-sm border-[1.5px]" style={{ borderColor: COLOR, background: 'color-mix(in oklab, var(--chart-2) 25%, transparent)' }} />
                    Planned
                </span>
                {winter.length > 0 && (
                    <span className="inline-flex items-center gap-1.5">
                        <span className="h-2.5 w-2.5 rounded-sm bg-muted" />
                        Treadmill season
                    </span>
                )}
            </figcaption>
            <table className="sr-only">
                <caption>Weekly running distance</caption>
                <thead>
                    <tr>
                        <th scope="col">Week</th>
                        <th scope="col">Done</th>
                        <th scope="col">Planned</th>
                    </tr>
                </thead>
                <tbody>
                    {series.map(w => (
                        <tr key={w.week_start}>
                            <th scope="row">{weekLabel(w.week_start)}{w.marker === 'race' ? ' (race week)' : ''}</th>
                            <td>{w.actual_km === null ? '–' : formatKm(w.actual_km)}</td>
                            <td>{w.planned_km === null ? '–' : formatKm(w.planned_km)}</td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </figure>
    )
}
```

- [ ] **Step 4: Implement the overview**

Create `src/app/plan/running/plan-overview.tsx`:

```tsx
'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'
import type { WeekDistance, WeekMarker } from '@/utils/running/tab/chart'
import type { WeekView } from '@/utils/running/tab/view'
import { WeeklyDistanceChart } from './weekly-distance-chart'

const MARKER_LABEL: Record<WeekMarker, string> = { cutback: 'Cutback', time_trial: 'Time trial', race: 'Race' }

export const weekRowId = (week: string) => `plan-week-${week}`

/**
 * The plan overview (running plan spec §9.2 item 5): the weekly distance
 * chart, then one collapsible row per week with its dates, phase, environment,
 * totals and markers. This week starts open and highlighted; a tap on a bar
 * opens that week's row and scrolls to it.
 */
export function PlanOverview({ weeks, chart }: { weeks: WeekView[]; chart: WeekDistance[] }) {
    const [open, setOpen] = useState<string | null>(weeks.find(w => w.current)?.week_start ?? null)

    function selectWeek(week: string) {
        if (!weeks.some(w => w.week_start === week)) return
        setOpen(week)
        requestAnimationFrame(() => document.getElementById(weekRowId(week))?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }))
    }

    return (
        <section aria-labelledby="plan-overview-heading" className="space-y-3">
            <h2 id="plan-overview-heading" className="text-lg font-semibold">Plan overview</h2>
            <WeeklyDistanceChart series={chart} onSelectWeek={selectWeek} />
            <ul className="space-y-2">
                {weeks.map(w => (
                    <li key={w.week_start} id={weekRowId(w.week_start)}>
                        <Collapsible open={open === w.week_start} onOpenChange={next => setOpen(next ? w.week_start : null)}>
                            <CollapsibleTrigger
                                className={cn('flex min-h-11 w-full items-center gap-2 rounded-lg border p-3 text-left', w.current && 'border-primary bg-accent')}
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-medium">{w.label}{w.current ? ' · This week' : ''}</span>
                                    <span className="block text-xs text-muted-foreground">{w.summary}</span>
                                </span>
                                {w.markers.map(m => (
                                    <span key={m} className="shrink-0 rounded-full border px-2 py-0.5 text-xs">{MARKER_LABEL[m]}</span>
                                ))}
                                <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', open === w.week_start && 'rotate-180')} aria-hidden />
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                                <ul className="space-y-1 px-3 py-2 text-sm">
                                    {w.workouts.map(x => (
                                        <li key={x.id} className="flex justify-between gap-3">
                                            <span className="min-w-0">{x.title}</span>
                                            <span className="shrink-0 text-muted-foreground">{x.distance}</span>
                                        </li>
                                    ))}
                                </ul>
                            </CollapsibleContent>
                        </Collapsible>
                    </li>
                ))}
            </ul>
        </section>
    )
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/app/plan/running/`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/app/plan/running/this-week.tsx src/app/plan/running/this-week.test.tsx src/app/plan/running/weekly-distance-chart.tsx src/app/plan/running/weekly-distance-chart.test.tsx src/app/plan/running/plan-overview.tsx src/app/plan/running/plan-overview.test.tsx
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(running): this week, the weekly distance chart and the plan overview

Wave 2b B17: done solid, planned light and outlined, winter weeks banded,
race week marked; a tap on a bar opens that week; a table carries the same
numbers for screen readers.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 17: The Running tab, wired into `/plan`

**Files:**
- Create: `src/app/plan/running/running-tab.tsx`
- Modify: `src/app/plan/page.tsx`
- Test: `src/app/plan/running/running-tab.test.tsx`

**Interfaces:**
- Consumes: everything above; `loadRunningView` (Task 11); the three actions (Task 9);
  `PlanTabs`, `parsePlanTab` (Task 12).
- Produces: `RunningTab({ view, onSaveGoalAction, onStartMaintenanceAction, onSaveFitnessAction })`,
  with `view: RunningView | null` (null: the load failed, B18).

- [ ] **Step 1: Write the failing test**

Create `src/app/plan/running/running-tab.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { RunningView } from '@/utils/running/tab/view'
import { RunningTab } from './running-tab'

vi.mock('recharts', async importOriginal => (await import('@/test/recharts')).withFixedSizeContainer(await importOriginal()))

const actions = {
    onSaveGoalAction: vi.fn().mockResolvedValue({ ok: true }),
    onStartMaintenanceAction: vi.fn().mockResolvedValue({ ok: true }),
    onSaveFitnessAction: vi.fn().mockResolvedValue({ ok: true }),
}
const FORM = { needsResult: false, result: null, hr: { max: null, rest: null, lthr: null }, placeholders: { max: null, rest: null, lthr: null } }
const EMPTY: RunningView = { today: '2026-11-25', plan: null, status: null, startsOn: null, thisWeek: [], weeks: [], chart: [], form: FORM }
const FULL: RunningView = {
    ...EMPTY,
    plan: { kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-03-14' },
    status: { title: 'Half marathon plan', goal: null, fitness: 'VDOT 43.8 · Time trial, 4 Nov · high confidence', timeline: 'Build', warnings: [] },
}

describe('RunningTab (§9.2)', () => {
    it('says the plan could not load, and nothing else, when the read failed', () => {
        render(<RunningTab view={null} {...actions} />)
        expect(screen.getByRole('alert')).toHaveTextContent('Could not load your running plan')
        expect(screen.queryByText('Goal')).not.toBeInTheDocument()
    })

    it('with no plan, offers the goal bar and Start maintenance plan, and explains', () => {
        render(<RunningTab view={EMPTY} {...actions} />)
        expect(screen.getByRole('button', { name: 'Start maintenance plan' })).toBeInTheDocument()
        expect(screen.getByText(/No running plan yet/)).toBeInTheDocument()
        expect(screen.queryByRole('heading', { name: 'This week' })).not.toBeInTheDocument()
    })

    it('with a plan, shows the status card, this week and the plan overview, in that order', () => {
        render(<RunningTab view={FULL} {...actions} />)
        const headings = screen.getAllByRole('heading').map(h => h.textContent)
        expect(headings).toEqual(['This week', 'Plan overview'])
        expect(screen.getByText('Half marathon plan')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: 'Edit fitness inputs' })).toBeInTheDocument()
    })
})
```

(`CardTitle` renders a `div`, not a heading, so the only headings are the two section titles.)

Run: `npx vitest run src/app/plan/running/running-tab.test.tsx`
Expected: FAIL (module missing).

- [ ] **Step 2: Implement the tab**

Create `src/app/plan/running/running-tab.tsx`:

```tsx
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import type { RunningView } from '@/utils/running/tab/view'
import type { RunningActionResult } from './action-types'
import { GoalBar } from './goal-bar'
import { PlanOverview } from './plan-overview'
import type { FitnessPayload, GoalPayload, MaintenancePayload } from './schemas'
import { StatusCard } from './status-card'
import { ThisWeek } from './this-week'

type RunningTabProps = {
    /** Null when the tab's data could not be read (B18). */
    view: RunningView | null
    onSaveGoalAction: (payload: GoalPayload) => Promise<RunningActionResult>
    onStartMaintenanceAction: (payload: MaintenancePayload) => Promise<RunningActionResult>
    onSaveFitnessAction: (payload: FitnessPayload) => Promise<RunningActionResult>
}

/**
 * The Running tab (running plan spec §9.2), top to bottom: the goal bar, the
 * status card, this week and the plan overview. The latest review card
 * (item 3) is Wave 3's.
 */
export function RunningTab({ view, onSaveGoalAction, onStartMaintenanceAction, onSaveFitnessAction }: RunningTabProps) {
    if (!view) {
        return (
            <Alert variant="destructive">
                <AlertTitle>Could not load your running plan</AlertTitle>
                <AlertDescription>Refresh the page to try again.</AlertDescription>
            </Alert>
        )
    }
    return (
        <div className="space-y-6">
            <GoalBar
                today={view.today}
                plan={view.plan}
                needsResult={view.form.needsResult}
                onSaveGoalAction={onSaveGoalAction}
                onStartMaintenanceAction={onStartMaintenanceAction}
            />
            {view.plan && view.status ? (
                <>
                    <StatusCard status={view.status} form={view.form} today={view.today} onSaveFitnessAction={onSaveFitnessAction} />
                    <ThisWeek workouts={view.thisWeek} startsOn={view.startsOn} />
                    <PlanOverview weeks={view.weeks} chart={view.chart} />
                </>
            ) : (
                <p className="text-sm text-muted-foreground">
                    No running plan yet. Save a goal for a 5K, 10K or half marathon, or start a maintenance plan to keep your base and build on it.
                </p>
            )}
        </div>
    )
}
```

If the shadcn `Alert` does not render `role="alert"`, the first test fails on `getByRole('alert')`:
then pass `role="alert"` on the `Alert` element rather than editing `ui/alert.tsx`.

- [ ] **Step 3: Wire the page**

In `src/app/plan/page.tsx`:

1. Add the imports:

```tsx
import { PlanTabs } from './plan-tabs'
import { parsePlanTab } from './plan-tab'
import { RunningTab } from './running/running-tab'
import { saveFitnessInputs, saveRunningGoal, startMaintenance } from './running/actions'
import { loadRunningView } from '@/utils/running/tab/load'
import type { RunningView } from '@/utils/running/tab/view'
```

2. Take the search params:

```tsx
export default async function PlanPage({ searchParams }: { searchParams: Promise<{ tab?: string | string[] }> }) {
```

3. After `const planKey = coachPlanKey(...)`, load the Running tab's view (B18):

```tsx
    // Both tabs' data load on every render (§9.1). A failed read leaves Overall working and the Running tab saying so.
    const { tab } = await searchParams
    let runningView: RunningView | null = null
    try {
        runningView = await loadRunningView(supabase, userId, todayStr, timezone)
    } catch (err) {
        const code = err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z_]+$/.test(err.message) ? err.message : 'unexpected'
        console.error('Running tab load failed:', code)
    }
```

4. Replace the two children after the header (`{showCoach && <CoachCard …/>}` and `<WeeklyPlanner …/>`)
   with:

```tsx
            <PlanTabs
                initialTab={parsePlanTab(tab)}
                overall={
                    <>
                        {showCoach && <CoachCard summary={summary} onReplanAction={replanNow} />}
                        <WeeklyPlanner
                            key={planKey}
                            activityTypes={activityTypes || []}
                            existingPlan={plan}
                            onClearAction={clearPlan}
                            googleConnected={Boolean(credentials)}
                            onSyncCalendarAction={syncPlanWithGoogle}
                        />
                    </>
                }
                running={
                    <RunningTab
                        view={runningView}
                        onSaveGoalAction={saveRunningGoal}
                        onStartMaintenanceAction={startMaintenance}
                        onSaveFitnessAction={saveFitnessInputs}
                    />
                }
            />
```

The `Overall` content is today's page, unchanged (§9.1).

- [ ] **Step 4: Run the tests, the lint and a real build**

Run: `npx vitest run src/app/plan/`
Expected: PASS (the CoachCard and WeeklyPlanner suites are unchanged; rerun `coach-card` alone
if its known flaky test fails under load).

Run: `npm run lint && npm run build`
Expected: both succeed. The build is the proof that every prop crossing into a client component
is serialisable (spec §9; memory: vitest cannot catch it).

- [ ] **Step 5: Commit**

```bash
git add src/app/plan/running/running-tab.tsx src/app/plan/running/running-tab.test.tsx src/app/plan/page.tsx
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
feat(plan): the Running tab on /plan, beside an unchanged Overall

Both tabs' data load on every render; a failed running read shows an alert
in its tab and leaves Overall untouched.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---
### Task 18: Seed data — Ada's half-marathon plan

**Files:**
- Modify: `supabase/seed.sql` (append a section at the end)

**Interfaces:**
- Produces, for `ada@arena.test` after a local reset (B16):
  - a `Treadmill` activity type (`a0000000-0000-4000-8000-000000000005`, category `TREADMILL`);
  - a `running_plans` row (`e1000000-0000-4000-8000-000000000001`): half marathon, goal 1:45:00,
    started six weeks ago, race on the Saturday ten weeks after this week;
  - 18 weeks of `running_workouts` (week 0 six weeks ago, week 6 this week, week 16 race week,
    week 17 recovery): weeks 0–5 completed except week 4's quality run (missed), this week's
    quality run completed, the rest planned; a time trial in week 0, cutbacks in weeks 3 and 7;
  - a `garmin_activities` row for every completed workout and three runs a week for the eight
    weeks before the plan, all lap-synced and reviewed.

- [ ] **Step 1: Append the section**

Append to `supabase/seed.sql`:

```sql

-- ---------------------------------------------------------------------------
-- Running plan (Wave 2b): a half-marathon plan for Ada, so /plan?tab=running
-- has a goal, a status, a week in progress, finished weeks with one missed
-- session, a time trial, two cutbacks, a race ten weeks out and, whenever the
-- plan crosses December to February, treadmill weeks.
--
-- Everything is relative to the current week, and each week's season follows
-- the plan's own rule (the month its Thursday falls in), so the rows always
-- satisfy what the generator checks on rows it keeps: every week has its
-- season's slots, and there is one race, in race week, in slot 1. A local
-- regeneration (a goal or fitness save) can therefore run over them.
--
-- The rows are hand-shaped, not the generator's output (Wave 2b plan, B16).
-- Every run is lap-synced and reviewed, so a local stage run has nothing old
-- to match. No laps and no review row: the review card is Wave 3's.
-- ---------------------------------------------------------------------------

INSERT INTO public.activity_types (id, user_id, name, has_distance, category, scores_points)
VALUES ('a0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'Treadmill', true, 'TREADMILL', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.running_plans (id, user_id, kind, distance, goal_seconds, race_date, start_week, fitness, manual_result, hr, generated_at)
VALUES (
    'e1000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    'race', 'half', 6300,
    date_trunc('week', CURRENT_DATE)::date + 75,  -- the Saturday of the week ten weeks after this one
    date_trunc('week', CURRENT_DATE)::date - 42,  -- six weeks ago
    -- The week-0 time trial (Tuesday), re-anchored the morning after. VDOT 43.8 is 5 km in 22:20.
    jsonb_build_object(
        'vdot', 43.8, 'source', 'time_trial', 'distance_m', 5000, 'seconds', 1340,
        'date', to_char(date_trunc('week', CURRENT_DATE)::date - 41, 'YYYY-MM-DD'), 'confidence', 'high',
        'last_raise_on', NULL,
        'last_reanchor_on', to_char(date_trunc('week', CURRENT_DATE)::date - 40, 'YYYY-MM-DD'),
        'last_detrain_on', NULL
    ),
    NULL,
    '{"max": {"value": 188, "source": "manual"}, "lthr": {"value": 171, "source": "garmin"}}'::jsonb,
    now()
)
ON CONFLICT (user_id) DO NOTHING;

-- Week i of the plan: 0 is six weeks ago, 6 this week, 16 race week, 17 the recovery week.
CREATE TEMP TABLE seed_running_week AS
WITH weeks AS (
    SELECT i,
           date_trunc('week', CURRENT_DATE)::date - 42 + 7 * i AS week_start,
           EXTRACT(MONTH FROM date_trunc('week', CURRENT_DATE)::date - 42 + 7 * i + 3) IN (12, 1, 2) AS winter
    FROM generate_series(0, 17) AS i
), shaped AS (
    SELECT w.i, w.week_start, w.winter, s.slot,
        CASE WHEN w.i <= 4 THEN 'base' WHEN w.i <= 10 THEN 'build' WHEN w.i <= 14 THEN 'peak'
             WHEN w.i <= 16 THEN 'taper' ELSE 'recovery' END AS phase,
        CASE
            WHEN w.i = 17 THEN 'recovery'
            WHEN w.i = 16 THEN (ARRAY['race', 'easy_strides', 'easy'])[s.slot]
            WHEN s.slot = 1 AND w.i = 0 THEN 'time_trial'
            WHEN s.slot = 1 AND w.i = 15 THEN 'race_pace'
            WHEN s.slot = 1 AND w.i >= 11 THEN (ARRAY['race_pace', 'tempo'])[1 + (w.i - 11) % 2]
            WHEN s.slot = 1 THEN (ARRAY['tempo', 'intervals'])[1 + w.i % 2]
            WHEN s.slot = 2 AND w.i BETWEEN 11 AND 14 AND w.i % 2 = 0 THEN 'long_finish'
            WHEN s.slot = 2 THEN 'long'
            ELSE 'easy_strides'
        END AS kind
    FROM weeks w
    CROSS JOIN generate_series(1, 3) AS s(slot)
    WHERE s.slot <= CASE WHEN w.winter THEN 2 ELSE 3 END
), sized AS (
    SELECT *,
        CASE WHEN kind = 'race' OR NOT winter THEN 'outdoor' ELSE 'treadmill' END AS environment,
        CASE
            WHEN kind = 'race' THEN 21.10
            WHEN kind = 'recovery' THEN CASE WHEN slot = 2 THEN 6.5 ELSE 5.0 END
            WHEN kind = 'time_trial' THEN 8.5
            WHEN kind = 'tempo' THEN 9.5
            WHEN kind = 'intervals' THEN 8.5
            WHEN kind = 'race_pace' THEN CASE WHEN i = 15 THEN 6.5 ELSE 12.5 END
            WHEN kind IN ('long', 'long_finish') THEN CASE
                WHEN i IN (3, 7) THEN 9.0
                WHEN i = 15 THEN 12.0
                WHEN i >= 11 THEN 15.0 + (i - 11)
                ELSE LEAST(14.0, 9.0 + i * 0.5)
            END
            WHEN kind = 'easy' THEN 4.0
            WHEN i = 16 THEN 4.5
            WHEN i IN (3, 7) THEN 5.0
            ELSE 6.0
        END::numeric(5, 2) AS distance_km
    FROM shaped
)
SELECT *,
    CASE WHEN kind = 'race' THEN 105 ELSE round(distance_km * 6.2)::int END AS est_minutes,
    CASE WHEN kind IN ('intervals', 'time_trial', 'race') THEN 'hard'
         WHEN kind IN ('tempo', 'race_pace', 'long_finish') THEN 'moderate'
         ELSE 'easy' END AS intensity,
    CASE WHEN i = 4 AND slot = 1 THEN 'missed'
         WHEN i < 6 OR (i = 6 AND slot = 1) THEN 'completed'
         ELSE 'planned' END AS status
FROM sized;

-- The completed workouts' runs: quality on Tuesday (this week's on Monday, so it is already done),
-- the easy run on Thursday, the long run on Saturday.
INSERT INTO public.garmin_activities
    (user_id, garmin_activity_id, started_at, sport, name, duration_minutes, distance_km, avg_hr, laps_synced_at, reviewed_at)
SELECT '11111111-1111-4111-8111-111111111111',
       9200000000 + i * 10 + slot,
       ((week_start + CASE slot WHEN 1 THEN CASE WHEN i = 6 THEN 0 ELSE 1 END WHEN 2 THEN 5 ELSE 3 END)::timestamp
           + interval '6 hours') AT TIME ZONE 'UTC',
       CASE environment WHEN 'treadmill' THEN 'treadmill_running' ELSE 'running' END,
       'Run',
       est_minutes,
       round(distance_km * 1.02, 2),
       CASE WHEN intensity = 'easy' THEN 146 ELSE 161 END,
       now(), now()
FROM seed_running_week
WHERE status = 'completed'
ON CONFLICT (user_id, garmin_activity_id) DO NOTHING;

-- Eight weeks of running before the plan, about 20 km a week, for the chart's left side.
INSERT INTO public.garmin_activities
    (user_id, garmin_activity_id, started_at, sport, name, duration_minutes, distance_km, avg_hr, laps_synced_at, reviewed_at)
SELECT '11111111-1111-4111-8111-111111111111',
       9300000000 + w * 10 + r,
       ((date_trunc('week', CURRENT_DATE)::date - 42 - 7 * (w + 1) + (ARRAY[1, 3, 5])[r])::timestamp + interval '6 hours') AT TIME ZONE 'UTC',
       'running', 'Run',
       round(((ARRAY[6.0, 5.0, 9.0])[r] + (w % 3) * 0.5) * 6.3)::int,
       (ARRAY[6.0, 5.0, 9.0])[r] + (w % 3) * 0.5,
       145, now(), now()
FROM generate_series(0, 7) AS w, generate_series(1, 3) AS r
ON CONFLICT (user_id, garmin_activity_id) DO NOTHING;

WITH q AS (
    SELECT *,
        environment = 'treadmill' AS tm,
        CASE kind WHEN 'tempo' THEN 600 WHEN 'intervals' THEN 240 END AS work_s,
        CASE kind WHEN 'race_pace' THEN CASE WHEN i = 15 THEN 1000 ELSE 3000 END
                  WHEN 'time_trial' THEN 5000 WHEN 'race' THEN 21097.5 END AS work_m,
        CASE kind WHEN 'tempo' THEN jsonb_build_array(158, 166) WHEN 'intervals' THEN jsonb_build_array(170, 179) END AS hr_range,
        CASE kind WHEN 'tempo' THEN 281 WHEN 'intervals' THEN 263 WHEN 'time_trial' THEN 268 ELSE 299 END AS pace,
        CASE kind WHEN 'tempo' THEN 12.8 WHEN 'intervals' THEN 13.7 WHEN 'time_trial' THEN 13.4 ELSE 12.0 END AS speed,
        CASE kind WHEN 'tempo' THEN 3 WHEN 'intervals' THEN 4 WHEN 'race_pace' THEN 3 END AS reps,
        CASE kind WHEN 'tempo' THEN 120 WHEN 'intervals' THEN 180
                  WHEN 'race_pace' THEN CASE WHEN i = 15 THEN 120 ELSE 180 END END AS recover_s
    FROM seed_running_week
), built AS (
    SELECT *,
        jsonb_build_object('kind', 'work', 'seconds', work_s, 'distance_m', work_m, 'hr_range', hr_range,
            'pace_s_per_km', CASE WHEN NOT tm THEN jsonb_build_array(pace, pace) END,
            'speed_kmh', CASE WHEN tm THEN speed END, 'incline_pct', CASE WHEN tm THEN 1 END) AS work_step,
        jsonb_build_object('kind', 'steady',
            'distance_m', round((distance_km - CASE WHEN kind = 'long_finish' THEN 3 ELSE 0 END) * 1000)::int,
            'hr_max', 152,
            'pace_s_per_km', CASE WHEN NOT tm THEN jsonb_build_array(330, 372) END,
            'incline_pct', CASE WHEN tm THEN 1 END) AS steady_step,
        jsonb_build_object('kind', 'work', 'distance_m', 3000,
            'pace_s_per_km', CASE WHEN NOT tm THEN jsonb_build_array(299, 299) END,
            'speed_kmh', CASE WHEN tm THEN 12.0 END, 'incline_pct', CASE WHEN tm THEN 1 END) AS finish_step,
        jsonb_build_object('label', 'Warm-up', 'steps', jsonb_build_array(jsonb_build_object('kind', 'warmup', 'distance_m', 2000, 'hr_max', 152))) AS warm_up,
        jsonb_build_object('label', 'Cool-down', 'steps', jsonb_build_array(jsonb_build_object('kind', 'cooldown', 'distance_m', 1500, 'hr_max', 152))) AS cool_down,
        jsonb_build_object('label', 'Strides', 'repeat', 6, 'steps', jsonb_build_array(
            jsonb_build_object('kind', 'work', 'seconds', 20), jsonb_build_object('kind', 'recover', 'seconds', 40))) AS strides
    FROM q
)
INSERT INTO public.running_workouts
    (user_id, plan_id, week_start, slot, phase, environment, kind, intensity, distance_km, est_minutes,
     structure, title, notes, status, garmin_activity_id, actual, source)
SELECT
    '11111111-1111-4111-8111-111111111111', 'e1000000-0000-4000-8000-000000000001',
    week_start, slot, phase, environment, kind, intensity, distance_km, est_minutes,
    -- jsonb_strip_nulls drops every key a CASE above left NULL (no pace on the treadmill, no HR band on a race).
    jsonb_strip_nulls(jsonb_build_object('segments', CASE
        WHEN kind IN ('tempo', 'intervals', 'race_pace') THEN jsonb_build_array(
            warm_up,
            jsonb_build_object('label', 'Main', 'repeat', reps, 'steps', jsonb_build_array(work_step, jsonb_build_object('kind', 'recover', 'seconds', recover_s))),
            cool_down)
        WHEN kind = 'time_trial' THEN jsonb_build_array(warm_up, jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(work_step)), cool_down)
        WHEN kind = 'race' THEN jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(work_step)))
        WHEN kind = 'long_finish' THEN jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(steady_step, finish_step)))
        WHEN kind = 'easy_strides' THEN jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(steady_step)), strides)
        ELSE jsonb_build_array(jsonb_build_object('label', 'Main', 'steps', jsonb_build_array(steady_step)))
    END)),
    CASE kind
        WHEN 'time_trial' THEN 'Time trial 5K'
        WHEN 'tempo' THEN '3×10 min'
        WHEN 'intervals' THEN '4×4 min'
        WHEN 'race_pace' THEN CASE WHEN i = 15 THEN '3×1 km at goal pace' ELSE '3×3 km at goal pace' END
        WHEN 'race' THEN 'Half marathon'
        WHEN 'long' THEN 'Long run ' || trim_scale(distance_km) || ' km'
        WHEN 'long_finish' THEN 'Long run ' || trim_scale(distance_km) || ' km, last 3 km at goal pace'
        WHEN 'easy_strides' THEN 'Easy ' || trim_scale(distance_km) || ' km + strides'
        WHEN 'easy' THEN 'Easy ' || trim_scale(distance_km) || ' km'
        ELSE CASE WHEN slot = 2 THEN 'Recovery 40 min' ELSE 'Recovery 30 min' END
    END,
    CASE WHEN tm THEN 'Treadmill, 1% incline. ' ELSE '' END || CASE kind
        WHEN 'time_trial' THEN '2 km easy. 5 km all-out, aiming for 4:28/km. 1.5 km easy.'
        WHEN 'tempo' THEN '2 km easy (≤ 152 bpm). 3 × 10 min at 158–166 bpm, 2 min easy jog. 1.5 km easy.'
        WHEN 'intervals' THEN '2 km easy (≤ 152 bpm). 4 × 4 min at 170–179 bpm, 3 min easy jog. 1.5 km easy.'
        WHEN 'race_pace' THEN CASE WHEN i = 15
            THEN '2 km easy. 3 × 1 km at 4:59/km, 2 min easy jog. 1.5 km easy.'
            ELSE '2 km easy. 3 × 3 km at 4:59/km, 3 min easy jog. 1.5 km easy.' END
        WHEN 'race' THEN 'Race day: 21.1 km, goal 1:45:00 (4:59/km).'
        WHEN 'long_finish' THEN 'Easy (≤ 152 bpm), then the last 3 km at 4:59/km.'
        WHEN 'easy_strides' THEN 'Easy (≤ 152 bpm). Then 6 × 20 s strides, 40 s easy between.'
        WHEN 'recovery' THEN 'Very easy (≤ 152 bpm).'
        ELSE 'Easy (≤ 152 bpm).'
    END,
    status,
    CASE WHEN status = 'completed' THEN 9200000000 + i * 10 + slot END,
    CASE WHEN status = 'completed' THEN jsonb_build_object(
        'distance_km', round(distance_km * 1.02, 2),
        'moving_seconds', round(distance_km * 1.02 * CASE WHEN intensity = 'easy' THEN 345 ELSE 305 END)::int,
        'pace_s_per_km', CASE WHEN intensity = 'easy' THEN 345 ELSE 305 END,
        'avg_hr', CASE WHEN intensity = 'easy' THEN 146 ELSE 161 END,
        'flags', '[]'::jsonb) END,
    'generator'
FROM built
ON CONFLICT (user_id, week_start, slot) DO NOTHING;

DROP TABLE seed_running_week;
```

Also add Ada's plan to the header comment's list at the top of the file, under "SIGN IN AS":

```sql
-- Ada also has a half-marathon running plan (/plan?tab=running): see the
-- "Running plan" section at the end of this file.
```

- [ ] **Step 2: Replay and inspect**

Run: `npx supabase db reset`
Expected: no error.

Run:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "select status, count(*) from public.running_workouts where user_id = '11111111-1111-4111-8111-111111111111' group by status order by status;"
docker exec supabase_db_Sport-tracker psql -U postgres -c "select week_start, slot, kind, environment, distance_km, title from public.running_workouts where user_id = '11111111-1111-4111-8111-111111111111' and kind in ('race', 'time_trial') order by week_start;"
```

Expected: one `missed`; `completed` is every slot of weeks 0–5 but the missed one, plus this
week's quality run (18 when those six weeks are all outdoor, as on 2026-11-20, when the planner
dry-ran this SQL against the local stack; 12 when they are all treadmill); the rest `planned`.
Exactly one race, outdoor, in slot 1 of the week holding `race_date`; one time trial, in the
start week.

- [ ] **Step 3: Prove the generator accepts the seeded rows**

Sign in as Ada at `npm run dev:local` (Task 19's browser check does this too), open
`/plan?tab=running`, Edit fitness inputs, change resting HR, and Save. Expected: "Fitness inputs
saved. Your plan is updated." and no server error. That save regenerates from next Monday over
the seeded history, so a seed that broke invariant 1 or 4 would fail here. If the browser check
is not possible yet, run instead:

```bash
npx vitest run src/utils/running/
```

and defer the save to Task 19.

- [ ] **Step 4: Commit**

```bash
git add supabase/seed.sql
cat > "${TMPDIR:-/tmp}/msg.txt" <<'EOF'
chore(seed): a half-marathon running plan for Ada, relative to the current week

Wave 2b B16: six finished weeks with one missed session, a time trial,
two cutbacks, this week in progress, a race ten weeks out, treadmill weeks
whenever the plan crosses winter, and the runs behind them.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 19: Documentation, verification, browser check and hand-over

**Files:**
- Modify: `AGENTS.md`, `README.md`

- [ ] **Step 1: Documentation**

In `AGENTS.md`'s project-structure tree, replace:

```
    ├── running/plan/           # Running plan model: VDOT, zones, phases, volume, generator, invariants
```

with:

```
    ├── running/plan/           # Running plan model: VDOT, zones, phases, volume, generator, invariants, saves
    ├── running/tab/            # Running tab view model: status, this week, week list, chart series, loader
```

In `README.md`'s "Features" list, after the Morning Coach bullet, add:

```
- **Running plan (owner):** a 5K, 10K or half-marathon plan built from a goal time, a race day and current fitness, or a maintenance plan between races. The Running tab on `/plan` shows the goal check, this week's runs and a weekly-distance chart. Treadmill runs from December to February, outdoor runs the rest of the year.
```

Commit:

```bash
git add AGENTS.md README.md
printf 'docs(running): the Running tab in the project structure and the feature list\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

- [ ] **Step 2: Full verification**

```bash
docker ps --format '{{.Names}}' | grep -c Sport-tracker
npx supabase db reset
npm run lint
npm run build
npm run test
```

Expected:
- A non-zero container count.
- The reset replays every migration, `20261120000000` included, and the seed loads.
- Lint is clean.
- The build succeeds: a real `next build`, the proof that every server-to-client prop is plain
  JSON or a Server Action.
- Every test passes, and the stack-backed suites (`keep-outcome`, `save`, `load`, `laps`,
  `running/coach/run`, `apply-reconcile`, `persist`, `ownership-rls`) show as run, not skipped.

- [ ] **Step 3: Browser check, mobile first** (spec §13; memory: Chrome DevTools MCP)

Start the app against the local stack, never production: `npm run dev:local`. Then, with the
Chrome DevTools MCP tools:
1. `emulate` a 360 × 740 viewport with touch (not `resize_page`, which does not change
   `innerWidth`). If the MCP cannot start because an orphaned `chrome-devtools-mcp` holds the
   profile lock, end that process first.
2. Sign in as `ada@arena.test` / `password123!`, open `/plan`.
3. Check, and take a screenshot of each:
   - The Overall tab is today's page: Coach card, Weekly Planner. Switching to Running and back
     keeps an unsaved Weekly Planner edit, and the URL reads `?tab=running`, then `?tab=overall`.
   - `/plan?tab=running` opens on Running. The goal bar shows Half, 1:45:00 and the race day.
   - The status card: goal, both predictions and the badge; "VDOT 43.8 · Time trial, …"; the
     phase, weeks to race day and season line; no warnings (Ada has both activity types).
   - This week: the quality run done with its actual line, the others "Not scheduled yet";
     tapping a row shows its notes.
   - The chart: solid bars behind, outlined bars ahead, this week stacked, a muted band over any
     winter weeks, "Race" over race week, a legend. Tapping a bar of a plan week opens that week's
     row and scrolls to it.
   - The week list: this week highlighted and open; Time trial, Cutback and Race markers where
     the seed put them.
   - `document.documentElement.scrollWidth <= window.innerWidth` (no horizontal overflow), and
     every button, tab and row at least 44 px tall.
4. Edit fitness inputs: the sheet opens from the bottom; Max HR shows 188, LTHR's placeholder
   "171 from Garmin". Change resting HR to 50, Save: the success line shows and the page refreshes.
5. Save goal with 1:40:00: success. "No race": the plan becomes a maintenance plan starting next
   Monday; the status card reads "Maintenance plan". (Reset the database afterwards to get the
   seed back: `npx supabase db reset`.)
6. Repeat step 3's visual checks in dark mode (`emulate` with `prefers-color-scheme: dark`): the
   bars, the band, the legend and the selected tab pill are all legible.

Report anything that fails as a finding; fix it in this task with its own commit, re-running
`npm run test` and `npm run build` after.

- [ ] **Step 4: Check roborev**

```bash
node .claude/hooks/roborev-open-findings.mjs </dev/null
```

Expected: no open failing review for this repository. If any are listed, stop and report them
to the owner, who runs `/roborev-fix`. Never open a PR over open findings.

- [ ] **Step 5: Hand-over to the owner**

Report these points:

1. **The migration to apply:** `20261120000000_running_workouts_keep_outcome.sql`.
   - **Order: migration first, then merge.** The trigger changes nothing the current code does,
     so applying it early is harmless; merging first would let the Running tab's saves run
     without B10's guard until the migration lands.
   - Follow AGENTS.md's sequence: show the SQL, run `npx supabase migration list --linked` and
     the dry run, ask, and apply only on an explicit yes.
2. **What production does after the merge.** Nothing until the owner saves a goal or starts a
   maintenance plan on the Running tab. That first save stamps every older run reviewed (B11),
   so the next morning's stage reconciles against a real plan for the first time and records
   `done` or `nothing_to_review` instead of `no_plan`.
3. **Until Wave 2c, the Morning Coach does not schedule the plan's runs.** It keeps planning
   runs from the Run and Treadmill weekly targets, the tab's rows read "Not scheduled yet", and
   the reconcile matches each run to the closest planned workout of its week. A workout nothing
   matched is marked missed two days after its week ends. The owner may prefer to create the
   first plan only once 2c ships.
4. **Carry-forward for later waves** (record these in the project memory as the Wave 2b
   carry-forward, like 2a's):
   - **Wave 2c:** `buildRunningView` already reads `planned_sessions.running_workout_id` for the
     scheduled day; nothing on the tab changes when 2c lands. Matching ruling 3a (2a
     carry-forward) still stands.
   - **Wave 3:** the review card goes between the status card and This week (§9.2 order). The
     seed needs laps and a `done` review. `applied` now holds `held` steps (B2), which the card
     must word ("Waiting for the day after the race"). A Running-tab save regenerates from the
     first open week and **overwrites a `source: 'review'` (eased) row** like any planned row:
     Wave 3 decides whether saves keep eases. B9's residual race (a fitness save racing the
     stage's fitness write) is still open.
   - **Wave 4:** the "Send runs to my watch" switch goes in the status card, under Edit fitness
     inputs.
   - **Decisions the owner may overrule:** B4 (no VDOT ceiling on a trial), B6 (a goal change
     keeps the start week), B7 (saves regenerate from the first open week, not the start week),
     B13 (component state instead of React Hook Form), B16 (no laps or review in the seed).

---

## Self-review notes (already applied)

- **Spec coverage, §9:**
  - §9.1: `PlanTabs` on Radix (Task 12), `?tab=` read on the server and written with
    `replaceState` keeping other parameters, both tabs' data fetched (Task 17), Overall unchanged.
  - §9.2 item 1, the goal bar: the moved `SegmentedControl`, three `inputMode="numeric"` boxes,
    the popover calendar from tomorrow to 52 weeks (Tasks 12–14); `saveRunningGoal` with Zod
    (distance enum, 600–14,400 s, race date), upsert, regenerate, `{ ok, warning? }`; No race →
    `startMaintenance` (Tasks 7–9).
  - Item 2, the status card: both predictions and the badge, the fitness source and confidence,
    phase, weeks to race and season, the three warnings, Edit fitness inputs with the result and
    the three HR ranges, Garmin's values as placeholders, a regeneration on save (Tasks 11, 15).
  - Item 3, the latest review: Wave 3 (B1, §14 "without the review card").
  - Item 4, this week: the scheduled day or "Not scheduled yet", title, distance, key target,
    done with distance, pace and HR, or missed, notes behind a tap (Tasks 10, 11, 16).
  - Item 5, the plan overview: the chart, then a collapsible row per week with dates, phase,
    environment, total and long-run km, markers, this week highlighted (Tasks 11, 16).
  - Empty states: no plan → goal bar and Start maintenance plan; no anchor → the result fields
    required; no activity type → a warning naming Settings (Tasks 11, 14, 17).
  - §9.3: `weeklyDistanceSeries` (signature adapted, Task 10), the range, done / planned /
    stacked bars, the winter band, the race marker, tap to open, the screen-reader table, theme
    tokens checked with the dataviz validator (B17, Task 16).
- **Spec coverage, elsewhere:** §12.2 (`auth.getUser()` in every action, Task 9), §12.3 (every
  update and delete filters `user_id`, Task 8), §12.8 (logs carry codes only, Tasks 9, 17), §13
  (component tests, seed, browser check, build), §15 (AGENTS.md and README, Task 19).
- **The Wave 2a carry-forward's "Wave 2b must" list:** history stamped on creation (B11, Task 8);
  manual results validated (B12, Task 7); no regeneration from a locked week (B7, Tasks 6, 8);
  the second HR writer (B9, Task 5); the unconditional upsert (B10, Task 4); Ada's seed (B16,
  Task 18); the race-day warm-up HARD GATE (B2, Task 1); pending bounded (B3, Task 3); a trial
  bounded (B4, Task 1); `eligible` required and a null distance never the race (Task 1);
  `raceWeeks` guarded (Task 2). Found while planning and fixed with them: an earlier goal's race
  row turning a new plan into maintenance, and invariant 4 refusing a second race (B5).
- **Checked against the generator before writing Task 8's tests:** a throwaway run of
  `generatePlan` on each save scenario passed, except "a second race after a completed one",
  which failed with exactly invariant 4's message — the bug B5 fixes, so that test proves it.
- **Placeholders:** none; every code step carries its code.
- **Names across tasks:** `firstOpenWeek`, `startWeekFor`, `raceDateProblem`, `resolveFitness`,
  `applyManualHr` (Task 6) are what Task 8 calls; `GoalPayload`, `MaintenancePayload`,
  `FitnessPayload` (Task 7) match `GoalInput`, `MaintenanceInput`, `FitnessInput` (Task 8)
  field for field; `RunningView` and its parts (Task 11) are what Tasks 14–17 render;
  `RunningActionResult` (Task 9) is what every form awaits.
