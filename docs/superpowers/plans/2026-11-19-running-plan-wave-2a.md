# Running Plan — Wave 2a: the plan engine — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the running plan's engine with no UI. Wave 2a delivers:
- the `running_plans` and `running_workouts` tables, and `planned_sessions.running_workout_id`;
- Garmin's max HR and LTHR, fetched each morning into `running_plans.hr`;
- the plan model as pure, heavily tested functions: calendar and season, VDOT and the anchor,
  the goal check, HR bands, phases, the quality catalogue, volume, structure and rendering,
  maintenance, and the invariants;
- the generator, which builds and regenerates a plan's workouts and never rewrites a past or
  completed one;
- the Running Coach stage's code steps (§7.2): match, missed, re-anchor on a time trial or race,
  detraining and the maintenance extension, with the status vocabulary that goes with them.

No production user has a `running_plans` row after this wave deploys, so the stage keeps
recording `no_plan` in production. Everything here is proven by unit tests and by tests
against the local database, not through a UI.

**Architecture:**
- `src/utils/running/plan/` is the model. Every file is pure except `persist.ts`, the one
  entry point that reads the generator's inputs, runs it and writes the rows. Wave 2b's
  actions and Wave 3's operations will call the same `regeneratePlan`.
- `src/utils/running/coach/reconcile.ts` holds the code steps as pure functions over rows;
  `apply-reconcile.ts` reads those rows, writes the outcome, regenerates once, extends a
  maintenance plan and stamps `reviewed_at`.
- `runRunningCoach` (Wave 1's stage) gains the plan read, the HR fetch and the reconcile. It
  now owns Garmin token persistence: one save in a `finally` after every Garmin call it makes.
- Every write runs under the owner's own session and RLS. There is no Claude call in this
  wave; that is Wave 3.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), vitest, `garmin-auth` 0.7.x, `date-fns` and `date-fns-tz` (all
already installed).

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §2, the decisions, and §3, the architecture;
- §4.4, heart-rate inputs, and the spike note's §5 and §8
  (`docs/superpowers/spikes/2026-11-19-running-plan-garmin.md`);
- §5, the data model;
- §6, all of it: this wave implements it;
- §7.1–§7.2, §11, §12 and §13.

This plan implements the part of §14 step 2 ("Wave 2") listed in the Goal. The controller split
Wave 2 into three plans: **2b** (the plan tabs, the Running tab, the chart, the goal-bar Server
Actions and the seed data) and **2c** (the Morning Coach integration, §8) have their own.
Wave 3 (signals, brief, prompt, the call, operations, the review card) and Wave 4 (the watch)
are out of scope.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan.
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs`.
3. **Stop and report the findings to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start.

## Decisions this plan makes

The spec is binding; where it is silent or ambiguous, this plan decides. Code comments cite
these numbers.

- **D1 — Status vocabulary in 2a** (§7.1, §11). No plan: `no_plan`. A plan and something new
  (an unreviewed run with laps, or a workout newly marked missed): `done`, and the processed
  runs get `reviewed_at`. A plan and nothing new: `nothing_to_review`. A thrown step:
  `failed_retryable`. `skipped_budget` and `failed_final` stay unused until Wave 3 adds the
  review they describe. Why: `done` is the only status whose stamp stops the same runs from
  coming back every morning; Wave 3 puts its Claude call before that stamp.
- **D2 — `running_plans.start_week`** (a Monday, NOT NULL) is added (§5.1, §6.5, §6.7, §6.9).
  Why: phases, the cutback rhythm ("every fourth week, counted from the plan's start") and the
  maintenance blocks all count from the plan's start, and the spec's column list stores none.
- **D3 — Composite foreign keys** for `running_workouts.plan_id` → `running_plans (user_id, id)`
  and `planned_sessions.running_workout_id` → `running_workouts (user_id, id)`, with
  `UNIQUE (user_id, id)` on both parents, and NOT NULL plus a CHECK on every enumerated column
  (§5.1, §5.2, §12.1). Why: with a plain key one user could attach rows to another's plan (and
  that plan's deletion would cascade them), or occupy another user's slot in the partial unique
  index. `running_reviews.planner_run_id` stays the one accepted plain key.
- **D4 — HR inputs** (§4.4, §9.2, spike §5). Max HR comes from the RUNNING zones entry, then
  DEFAULT. LTHR comes from the RUNNING entry, then `latestLactateThreshold`'s `hearRate`, then
  `user-settings`' `userData.lactateThresholdHeartRate`, and nothing else of that payload is read.
  A value outside the tab's own input ranges (max 100–230, LTHR 100–220) maps to null. Only max
  and LTHR are stored with `source: 'garmin'`; resting HR is the 7-day median, computed at
  generation unless a manual value is stored. The fetch runs only when a plan exists, within a
  5 s slice after the lap sync's 20 s.
- **D5 — HR bands** (§6.4). Every bound is `Math.round`ed, which reproduces §6.4's worked example
  exactly. The 4×4 band looks at the rows that use max HR first, Karvonen then max only, then
  LTHR, so every cell of the table is reachable. The guide paces until a session exists are
  Daniels' T pace (the T zone's fast end, 0.88) and I pace (the I zone's fast end, 1.00).
- **D6 — Fitness** (§6.2, §7.2). VDOT is stored to one decimal. A manual result wins a
  same-date tie. `fitness.last_detrain_on` is added: a gap counts from the latest of the
  previous run, the anchor's date and `last_detrain_on`, so "once per gap" survives a stage that
  dies between writing the fitness and stamping the runs. A run that re-anchors is not detrained:
  its result already measures the gap.
- **D7 — Sizes** (§6.6–§6.8). Long and easy runs are sized in half kilometres, rounded down, so a
  rounded size never passes a cap. Timed easy running converts to kilometres at the middle of E;
  work steps convert at their own pace. Strides are 6 × 20 s with 40 s easy between (4 in race
  week); they add time, not distance.
- **D8 — Sessions** (§6.6). Main sets alternate within each phase: tempo first in base and build,
  race pace first in peak. A ramp grows only on non-cutback occurrences. A cutback falls back
  3×10→2×10, 4×4→3×4, 3×8→3×6, and the first steps are floors. A time trial takes its week's
  turn. Peak long runs (half only) alternate `long` then `long_finish`, so each peak week holds one
  goal-pace session. Every taper week before race week runs the half's 3×1 km at goal pace.
- **D9 — Minimum sizes override volume ceilings** (§6.7, §6.10). A week whose trimmable runs are
  at their minimums is exempt from the ramp, the taper's 70% and race week's 50%: easy at 4 km and
  the long run at its reference (ramp), easy at 4 km and the long run at 5 km (taper), 25 and
  20 minutes (race week). Why: §6.7 already says so of the first week; without it a short or
  low-volume plan cannot be generated. A plan with no peak week (three weeks or fewer) measures
  its taper against `recent_weekly_km` and `longest_30d_km`.
- **D10 — The volume chain** (§6.7). The first generated week re-anchors on actual runs: its
  long-run reference is `longest_30d_km` and its ramp base `recent_weekly_km`. After that the
  reference long run and the ramp base are the last non-cutback week's, so returning from a
  cutback is not a ramp. A cutback's long run is 75% of the previous one, at least 5 km. Race week
  starts its easy runs at 30 minutes and takes a minute at a time to fit; recovery runs are 30,
  40 (the long-run slot) and 30 minutes.
- **D11 — Time trials** (§6.6, §7.2). The trial rule applies to race plans; maintenance has its
  own (§6.9). "After winter" means the previous calendar week is winter. A placed trial counts as
  the anchor for the weeks after it. Results use elapsed lap time; an outdoor structured trial's
  work step is its ACTIVE or INTERVAL laps that carry a step index (the 1–4 s stop lap carries
  none, spike §8). A trial without 5 km of laps is skipped, with an `applied` note.
- **D12 — A race plan becomes a maintenance plan** when its race is completed or missed (§6.9,
  §7.2): kind `maintenance`, `start_week` the later of next Monday and race week + 2 (the
  recovery week the race plan wrote stays), the first block a distance block whose long run is
  the smaller of 70% of the peak long run and §6.7's cap.
- **D13 — The maintenance horizon** (§6.9). Generation runs to the end of the last block (at
  least the block holding `fromWeek`); an extension is one block. "Fewer than two weeks remain"
  counts distinct weeks with planned workouts from this Monday on. The ceiling check reads the
  reference long run at `fromWeek`.
- **D14 — The stage** (§3.2, §7.2, Wave 1 carry-forward). `syncLaps` gains
  `persistTokens?: boolean`; the stage passes `false` and saves the tokens once, in a `finally`
  after the HR fetch, and a failed save is a warning. A re-anchor, a detraining or a changed Garmin
  HR value regenerates from next Monday; a transition regenerates from its start week. Runs are
  matched oldest first, and a planned session's link beats a closer distance.

## Global Constraints

**Branch and order**
- Branch `running-plan-wave-2`, cut from `main` after PR #38.
- Tasks run serially, one implementation agent, in order: each task builds on the ones before
  it. roborev's per-commit workers run alongside; check `roborev status` before starting.

**UI rules.** This wave has no UI.

**Code rules**
- TypeScript strict. No `any`.
- **No new dependencies.** `date-fns-tz` (`formatInTimeZone`) and `garmin-auth` are installed.
- Every number of §6 lives in `src/utils/running/plan/constants.ts` exactly as the spec states it.
  A value the spec does not give is marked "plan decision" there.
- Pure modules take dates as `yyyy-MM-dd` strings and never read the clock.

**Migrations**
- Idempotent: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT
  EXISTS`, `DROP POLICY IF EXISTS` before every `CREATE POLICY`, `DROP CONSTRAINT IF EXISTS`
  before every `ADD CONSTRAINT`.
- They go in `supabase/migrations/`. **Never edit an applied migration.**
- Every new table has: RLS enabled; four ownership policies on `auth.uid() = user_id`, UPDATE
  with USING and WITH CHECK; `GRANT` to `authenticated` and `service_role`; `REVOKE ALL FROM
  anon`; a header comment stating its RLS intent; and rows in `src/utils/ownership-rls.test.ts`.
- `ON DELETE SET NULL (column)` needs Postgres 15 or later; the spec's own
  `running_workouts.garmin_activity_id` key already requires it.

**Data access**
- Every write takes `user_id` from the session, never from a body. Every update or delete by id
  also filters on `user_id`.
- **Nothing logged contains a token, an email, a Garmin payload, laps, HR or a plan.** Log a
  step name and a status code. A thrown database step carries `'<table> <step>: <code>'`.

**Local stack**
- Ports are remapped: API `55321`, database `55322`. Start it with
  `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`.
- Docker Desktop must be running: check `docker ps` first. Every stack-backed suite
  **self-skips** while it is down, so a green run without Docker proves nothing.
- `psql` is not on PATH: `docker exec supabase_db_Sport-tracker psql -U postgres -c "..."`.

**Production**
- **Never deploy to production.** Task 17 lists the migrations the owner applies with explicit
  approval (AGENTS.md, "Migrations: deploying to production").
- `.env.local` points at the **production** project: tests and checks use the local stack only.

**Commits and review**
- Commit after every task with a message file: `git commit -F "${TMPDIR:-/tmp}/msg.txt"`. A
  message file also keeps the deploy guard's trigger phrases out of the command line.
- roborev reviews every commit. Check `node .claude/hooks/roborev-open-findings.mjs` before the PR.
- `.gitattributes` normalises line endings to LF on commit.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `supabase/migrations/20261119000400_running_plans.sql` (new) | One plan per user; `start_week`; the kind CHECK | 1 |
| `supabase/migrations/20261119000500_running_workouts.sql` (new) | The prescription; composite keys to the plan and the activity | 1 |
| `supabase/migrations/20261119000600_planned_sessions_running_workout.sql` (new) | `running_workout_id`, its composite key and the one-live-session index | 1 |
| `src/utils/ownership-rls.test.ts` | Both tables in the matrix; six constraint tests | 2 |
| `src/utils/garmin/mapping.ts`, `mapping.test.ts` | `mapHrSettings` and its golden tests | 3 |
| `src/utils/garmin/hr.ts`, `hr.test.ts` (new) | `fetchHrInputs`: zones, then lactate threshold, then user-settings | 3 |
| `src/utils/running/plan/types.ts` (new) | The model's types and row shapes | 4 |
| `src/utils/running/plan/constants.ts` (new) | Every number of §6 | 4 |
| `src/utils/running/plan/season.ts`, `season.test.ts` (new) | Weeks, the Thursday rule, the start-week rule | 4 |
| `src/utils/running/plan/phases.ts`, `phases.test.ts` (new) | Phase layout, cutbacks, maintenance positions, the short-plan warning | 4 |
| `src/utils/running/plan/vdot.ts`, `vdot.test.ts` (new) | VDOT, paces, predictions, detraining | 5 |
| `src/utils/running/plan/anchor.ts`, `anchor.test.ts` (new) | The fitness anchor | 5 |
| `src/utils/running/plan/goal-check.ts`, `goal-check.test.ts` (new) | On track, stretch, unrealistic | 5 |
| `src/utils/running/plan/zones.ts`, `zones.test.ts` (new) | HR bands, guide paces, belt speed | 6 |
| `src/utils/running/plan/hr-inputs.ts`, `hr-inputs.test.ts` (new) | Merging Garmin's HR values into `running_plans.hr` | 6 |
| `src/utils/running/plan/catalogue.ts`, `catalogue.test.ts` (new) | Main sets, caps, the weekly choice of sessions | 7 |
| `src/utils/running/plan/structure.ts`, `structure.test.ts` (new) | Workout structures and their size estimates | 7 |
| `src/utils/running/plan/render.ts`, `render.test.ts` (new) | Titles and notes | 8 |
| `src/utils/running/plan/volume.ts`, `volume.test.ts` (new) | Long run, easy run, ramp, cutback, taper, race week, volume inputs | 9 |
| `src/utils/running/plan/maintenance.ts`, `maintenance.test.ts` (new) | Blocks, ceilings, progression, the extension check | 10 |
| `src/utils/running/plan/invariants.ts`, `invariants.test.ts` (new) | `checkPlanInvariants` | 11 |
| `src/utils/running/plan/generate.ts`, `generate.test.ts` (new) | `generatePlan` | 12 |
| `src/utils/running/plan/persist.ts`, `persist.test.ts` (new) | `regeneratePlan` against the database | 13 |
| `src/utils/running/coach/reconcile.ts`, `reconcile.test.ts` (new) | The §7.2 code steps, pure | 14 |
| `src/utils/running/coach/apply-reconcile.ts`, `apply-reconcile.test.ts` (new) | The code steps against the database | 15 |
| `src/utils/garmin/laps.ts`, `laps.test.ts` | `persistTokens` | 16 |
| `src/utils/running/coach/run.ts`, `run.test.ts` | The stage: plan, HR, reconcile, tokens, statuses | 16 |
| `src/utils/planner/agent/run.ts`, `run.test.ts` | The stage receives the planner's timezone | 16 |
| `AGENTS.md` | The project-structure tree gains `running/plan/` | 17 |

---

### Task 1: Migrations — `running_plans`, `running_workouts`, `planned_sessions.running_workout_id`

**Files:**
- Create: `supabase/migrations/20261119000400_running_plans.sql`
- Create: `supabase/migrations/20261119000500_running_workouts.sql`
- Create: `supabase/migrations/20261119000600_planned_sessions_running_workout.sql`

**Interfaces:**
- Produces, for every later task:
  - `running_plans`, with the spec's columns plus `start_week` (D2), `UNIQUE (user_id)`,
    `UNIQUE (user_id, id)` and the `running_plans_kind_fields` CHECK;
  - `running_workouts`, with the spec's columns, `UNIQUE (user_id, week_start, slot)`,
    `UNIQUE (user_id, id)`, and the composite keys `running_workouts_plan_fkey` and
    `running_workouts_activity_fkey`;
  - `planned_sessions.running_workout_id`, `planned_sessions_running_workout_fkey` and the
    partial unique index `planned_sessions_one_live_per_workout`.

- [ ] **Step 1: Write `20261119000400_running_plans.sql`**

```sql
-- running_plans: one running plan per user, race or maintenance
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.1, §6).
-- Changing the goal updates this row, so the manual inputs survive.
--
--   start_week  the Monday the plan's phases and cutback rhythm count from
--               (Wave 2a plan decision D2; not in the spec's column list)
--   fitness     { vdot, source, distance_m, seconds, date, confidence,
--                 last_raise_on, last_reanchor_on, last_detrain_on }
--   hr          { max, rest, lthr }, each { value, source: garmin | manual }
--
-- RLS intent: ownership-based; written by the Running tab's actions and the
-- Running Coach stage under the user's own session, read by both under the
-- same. Fitness and HR are health data and live here under RLS only.
-- UNIQUE (user_id, id) exists for running_workouts' composite foreign key.

CREATE TABLE IF NOT EXISTS public.running_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('race', 'maintenance')),
    distance TEXT CHECK (distance IN ('5k', '10k', 'half')),
    goal_seconds INTEGER CHECK (goal_seconds > 0),
    race_date DATE,
    start_week DATE NOT NULL CHECK (extract(isodow FROM start_week) = 1),
    fitness JSONB NOT NULL,
    manual_result JSONB,
    hr JSONB NOT NULL DEFAULT '{}'::jsonb,
    send_to_watch BOOLEAN NOT NULL DEFAULT false,
    generated_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT running_plans_user_id_id_key UNIQUE (user_id, id),
    CONSTRAINT running_plans_kind_fields CHECK (
        (kind = 'race' AND distance IS NOT NULL AND goal_seconds IS NOT NULL AND race_date IS NOT NULL)
        OR (kind = 'maintenance' AND distance IS NULL AND goal_seconds IS NULL AND race_date IS NULL)
    )
);

ALTER TABLE public.running_plans ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_plans TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_plans TO service_role;
REVOKE ALL ON public.running_plans FROM anon;

DROP POLICY IF EXISTS "Users can view their own running plan" ON public.running_plans;
CREATE POLICY "Users can view their own running plan"
    ON public.running_plans FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own running plan" ON public.running_plans;
CREATE POLICY "Users can insert their own running plan"
    ON public.running_plans FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own running plan" ON public.running_plans;
CREATE POLICY "Users can update their own running plan"
    ON public.running_plans FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own running plan" ON public.running_plans;
CREATE POLICY "Users can delete their own running plan"
    ON public.running_plans FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 2: Write `20261119000500_running_workouts.sql`**

```sql
-- running_workouts: the plan's prescription, one row per week and slot
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.1, §6.8).
-- The generator upserts on (user_id, week_start, slot), which keeps ids
-- stable so planned_sessions links survive a regeneration; it never alters a
-- completed or missed row.
--
-- RLS intent: ownership-based; written by the generator and the Running
-- Coach stage under the user's own session. Both foreign keys are composite
-- on user_id, so a workout can only belong to its owner's plan and only point
-- at its owner's activity (Wave 2a plan decision D3). Deleting the activity
-- clears garmin_activity_id and nothing else (Postgres 15+ column list).

CREATE TABLE IF NOT EXISTS public.running_workouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    week_start DATE NOT NULL CHECK (extract(isodow FROM week_start) = 1),
    slot SMALLINT NOT NULL CHECK (slot BETWEEN 1 AND 3),
    phase TEXT NOT NULL CHECK (phase IN (
        'base', 'build', 'peak', 'taper', 'recovery', 'maintenance_distance', 'maintenance_pace'
    )),
    environment TEXT NOT NULL CHECK (environment IN ('outdoor', 'treadmill')),
    kind TEXT NOT NULL CHECK (kind IN (
        'easy', 'easy_strides', 'long', 'long_finish', 'tempo', 'intervals',
        'race_pace', 'time_trial', 'race', 'recovery'
    )),
    intensity TEXT NOT NULL CHECK (intensity IN ('easy', 'moderate', 'hard')),
    distance_km NUMERIC(5, 2) NOT NULL,
    est_minutes INTEGER NOT NULL,
    structure JSONB NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'missed')),
    garmin_activity_id BIGINT,
    actual JSONB,
    source TEXT NOT NULL DEFAULT 'generator' CHECK (source IN ('generator', 'review')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT running_workouts_week_slot_key UNIQUE (user_id, week_start, slot),
    CONSTRAINT running_workouts_user_id_id_key UNIQUE (user_id, id),
    CONSTRAINT running_workouts_plan_fkey
        FOREIGN KEY (user_id, plan_id)
        REFERENCES public.running_plans (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT running_workouts_activity_fkey
        FOREIGN KEY (user_id, garmin_activity_id)
        REFERENCES public.garmin_activities (user_id, garmin_activity_id)
        ON DELETE SET NULL (garmin_activity_id)
);

-- The plan's rows in week order, and the reconcile's lookup by activity.
CREATE INDEX IF NOT EXISTS running_workouts_plan_week_idx
    ON public.running_workouts (plan_id, week_start);
CREATE INDEX IF NOT EXISTS running_workouts_activity_idx
    ON public.running_workouts (user_id, garmin_activity_id)
    WHERE garmin_activity_id IS NOT NULL;

ALTER TABLE public.running_workouts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_workouts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_workouts TO service_role;
REVOKE ALL ON public.running_workouts FROM anon;

DROP POLICY IF EXISTS "Users can view their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can view their own running workouts"
    ON public.running_workouts FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can insert their own running workouts"
    ON public.running_workouts FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can update their own running workouts"
    ON public.running_workouts FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can delete their own running workouts"
    ON public.running_workouts FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 3: Write `20261119000600_planned_sessions_running_workout.sql`**

```sql
-- planned_sessions gains running_workout_id: the running workout a session
-- places on a day (docs/superpowers/specs/2026-11-19-running-plan-design.md
-- §5.2, §8). Wave 2a adds the column; the Morning Coach starts writing it in
-- Wave 2c, so until then every row keeps NULL.
--
-- The foreign key is composite on user_id (Wave 2a plan decision D3): with a
-- plain key, one user could point a session at another user's workout id and
-- so occupy the partial unique index below for it. A deleted workout clears
-- running_workout_id and nothing else (Postgres 15+ column list); that UPDATE
-- bumps updated_at through the existing trigger, which is what makes the
-- calendar reconcile notice it.
--
-- RLS intent: unchanged. planned_sessions' four ownership policies and its
-- table-wide grants cover the new column; nothing here adds a grant or a policy.

ALTER TABLE public.planned_sessions ADD COLUMN IF NOT EXISTS running_workout_id UUID;

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_running_workout_fkey;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_running_workout_fkey
    FOREIGN KEY (user_id, running_workout_id)
    REFERENCES public.running_workouts (user_id, id)
    ON DELETE SET NULL (running_workout_id);

-- A workout has at most one live session.
CREATE UNIQUE INDEX IF NOT EXISTS planned_sessions_one_live_per_workout
    ON public.planned_sessions (running_workout_id)
    WHERE status = 'planned' AND running_workout_id IS NOT NULL;
```

- [ ] **Step 4: Replay every migration from scratch**

```bash
docker ps --format '{{.Names}}' | grep -c Sport-tracker
npx supabase db reset
```

Expected:
- The first command prints a non-zero count. If it prints 0, start Docker Desktop and the stack.
- The reset finishes with no error and lists the three new files.

- [ ] **Step 5: Prove the schema and the idempotence**

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -Atc "select conname, pg_get_constraintdef(oid) from pg_constraint where conrelid = 'public.running_workouts'::regclass and contype = 'f' order by 1"
docker exec supabase_db_Sport-tracker psql -U postgres -Atc "select indexdef from pg_indexes where indexname = 'planned_sessions_one_live_per_workout'"
for f in supabase/migrations/20261119000[456]00_*.sql; do docker exec -i supabase_db_Sport-tracker psql -U postgres -v ON_ERROR_STOP=1 -q < "$f" || echo "NOT IDEMPOTENT: $f"; done
```

Expected:
- The first command prints three keys:
  `running_workouts_activity_fkey|FOREIGN KEY (user_id, garmin_activity_id) REFERENCES garmin_activities(user_id, garmin_activity_id) ON DELETE SET NULL (garmin_activity_id)`,
  `running_workouts_plan_fkey|FOREIGN KEY (user_id, plan_id) REFERENCES running_plans(user_id, id) ON DELETE CASCADE`
  and `running_workouts_user_id_fkey|FOREIGN KEY (user_id) REFERENCES auth.users(id) ON DELETE CASCADE`.
- The second prints the partial unique index on `(running_workout_id)` with
  `WHERE ((status = 'planned'::text) AND (running_workout_id IS NOT NULL))`.
- The loop prints NOTICE lines ("already exists, skipping") and no `NOT IDEMPOTENT` line.

- [ ] **Step 6: Commit**

```bash
git add supabase/migrations/20261119000400_running_plans.sql supabase/migrations/20261119000500_running_workouts.sql supabase/migrations/20261119000600_planned_sessions_running_workout.sql
printf 'feat(running): running_plans, running_workouts and planned_sessions.running_workout_id\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 2: The ownership RLS suite covers both new tables

**Files:**
- Modify: `src/utils/ownership-rls.test.ts`

**Interfaces:**
- Consumes: Task 1's tables.
- Produces: `running_plans` and `running_workouts` in `OWNED_TABLES` (AGENTS.md multi-user
  rule 1), and six constraint tests for the composite keys, the one-live-session index and the
  kind CHECK.

`running_plans` is one row per user. User B's plan for its owner-write workout therefore cannot
be a `beforeAll` fixture: it would break the `running_plans` owner-write test, which inserts B's
own plan. The `running_workouts` owner-write test makes B's plan itself, as the service role,
and removes it at the end, and `running_workouts` stays after `running_plans` in the list.

- [ ] **Step 1: Add the two tables to the matrix**

In `src/utils/ownership-rls.test.ts`:

1. Replace each of the three occurrences of `seventeen` with `nineteen` (lines 42, 46 and 58).
2. Replace the `OWNED_TABLES` declaration and the comment line above it with:

```ts
// garmin_activity_laps and running_reviews arrived with the running plan's Wave 1.
// running_plans and running_workouts arrived with its Wave 2a; running_workouts
// must stay after running_plans (its owner-write test makes B a plan first).
const OWNED_TABLES = [
    'sessions', 'activity_types', 'weekly_goals', 'weight_logs', 'gym_logs',
    'home_logs', 'planned_sessions', 'google_calendar_credentials',
    'planner_settings', 'profiles', 'push_subscriptions',
    'garmin_credentials', 'garmin_daily_metrics', 'garmin_activities', 'planner_runs',
    'garmin_activity_laps', 'running_reviews',
    'running_plans', 'running_workouts',
] as const
```

3. Add to `TOUCH`, after `running_reviews`:

```ts
    running_plans: { send_to_watch: true },
    running_workouts: { notes: 'HACKED' },
```

4. Directly after `const PG_FOREIGN_KEY_VIOLATION = '23503'`, add:

```ts
const PG_UNIQUE_VIOLATION = '23505'
const PG_CHECK_VIOLATION = '23514'

/** A minimal valid running_plans.fitness, and a running_workouts row's required columns. */
const FITNESS = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-01-01',
    confidence: 'high', last_raise_on: null, last_reanchor_on: null,
}
const WORKOUT = {
    phase: 'maintenance_distance', environment: 'outdoor', kind: 'easy', intensity: 'easy',
    distance_km: 5, est_minutes: 30, structure: { segments: [] }, title: 'Easy 5 km', notes: '',
}
```

5. After `let homeExerciseId: string | undefined`, add:

```ts
    const bPlanId = crypto.randomUUID()
```

- [ ] **Step 2: Build the fixture rows**

In `beforeAll`, directly after `await insertOwnedRow('running_reviews', { … })`, add user A's rows:

```ts
        await insertOwnedRow('running_plans', {
            user_id: userAId,
            kind: 'maintenance',
            start_week: '2026-01-05',
            fitness: FITNESS,
        })
        // The workout belongs to A's plan, which the running_plans fixture just created.
        await insertOwnedRow('running_workouts', {
            user_id: userAId,
            plan_id: aRowId.running_plans,
            week_start: '2026-01-05',
            slot: 1,
            ...WORKOUT,
        })
```

After `bWrite.running_reviews = …`, add:

```ts
        // running_plans is one row per user, so B's plan for its workout is made
        // inside the owner-write test, after the running_plans block has deleted its own.
        bWrite.running_plans = { id: bPlanId, user_id: userBId, kind: 'maintenance', start_week: '2026-02-02', fitness: FITNESS }
        bWrite.running_workouts = { user_id: userBId, plan_id: bPlanId, week_start: '2026-02-02', slot: 1, ...WORKOUT }
```

After `anonWrite.running_reviews = …`, add:

```ts
        anonWrite.running_plans = { user_id: userBId, kind: 'maintenance', start_week: '2026-03-02', fitness: FITNESS }
        anonWrite.running_workouts = { user_id: userAId, plan_id: aRowId.running_plans, week_start: '2026-03-02', slot: 1, ...WORKOUT }
```

- [ ] **Step 3: Give B's workout a plan in the owner-write test**

In `it('the owner CAN INSERT, UPDATE and DELETE their own rows', …)`, replace:

```ts
            requireFixture(table)

            const inserted = await userB.from(table).insert(bWrite[table]).select('*').single()
```

with:

```ts
            requireFixture(table)
            if (table === 'running_workouts') {
                const plan = await admin.from('running_plans').insert(bWrite.running_plans).select('id').single()
                expect(plan.error, 'B\'s plan for its workout').toBeNull()
            }

            const inserted = await userB.from(table).insert(bWrite[table]).select('*').single()
```

and, in the same test, replace:

```ts
            expect(after, `${table}: owner DELETE left the row behind`).toEqual([])
        })
```

with:

```ts
            expect(after, `${table}: owner DELETE left the row behind`).toEqual([])
            if (table === 'running_workouts') await admin.from('running_plans').delete().eq('id', bPlanId)
        })
```

- [ ] **Step 4: Add the constraint tests**

Directly before the `// ─── 20260820010000: the sessions_own_activity_type trigger` comment,
add:

```ts
    // ─── 20261119000400–600: the running plan's composite foreign keys ────
    //
    // running_workouts keys its plan and its activity on (user_id, …), and
    // planned_sessions keys its workout the same way, so no row can point at
    // another user's plan, activity or workout. RLS cannot make that check:
    // the row's own user_id is the caller's. Each test that needs B's plan
    // makes it and removes it, because running_plans is one row per user.

    describe('running plan constraints', () => {
        async function withBPlan(run: (planId: string) => Promise<void>): Promise<void> {
            const plan = await admin.from('running_plans')
                .insert({ user_id: userBId, kind: 'maintenance', start_week: '2026-04-06', fitness: FITNESS })
                .select('id').single()
            expect(plan.error).toBeNull()
            try {
                await run(plan.data!.id as string)
            } finally {
                await admin.from('running_plans').delete().eq('id', plan.data!.id)
            }
        }

        it('rejects a workout that points at another user\'s plan', async () => {
            requireFixture('running_plans')
            const { error } = await userB.from('running_workouts').insert({
                user_id: userBId, plan_id: aRowId.running_plans, week_start: '2026-04-06', slot: 1, ...WORKOUT,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('rejects a workout that points at another user\'s activity', async () => {
            requireFixture('garmin_activities')
            await withBPlan(async planId => {
                const { error } = await userB.from('running_workouts').insert({
                    user_id: userBId, plan_id: planId, week_start: '2026-04-06', slot: 1, ...WORKOUT,
                    status: 'completed', garmin_activity_id: stamp,
                })
                expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
            })
        })

        it('clears only garmin_activity_id when the matched activity is deleted', async () => {
            await withBPlan(async planId => {
                const parent = await admin.from('garmin_activities').insert({
                    user_id: userBId, garmin_activity_id: stamp + 5, started_at: '2026-04-07T07:00:00Z',
                })
                expect(parent.error).toBeNull()
                const workout = await userB.from('running_workouts').insert({
                    user_id: userBId, plan_id: planId, week_start: '2026-04-06', slot: 1, ...WORKOUT,
                    status: 'completed', garmin_activity_id: stamp + 5,
                }).select('id').single()
                expect(workout.error).toBeNull()

                const deleted = await userB.from('garmin_activities').delete()
                    .eq('user_id', userBId).eq('garmin_activity_id', stamp + 5)
                expect(deleted.error).toBeNull()

                const after = await admin.from('running_workouts').select('status, garmin_activity_id').eq('id', workout.data!.id).single()
                expect(after.data).toEqual({ status: 'completed', garmin_activity_id: null })
            })
        })

        it('rejects a planned session that points at another user\'s workout', async () => {
            requireFixture('running_workouts')
            const { error } = await userB.from('planned_sessions').insert({
                user_id: userBId, activity_type_id: bActivityTypeId, planned_date: '2026-04-08',
                running_workout_id: aRowId.running_workouts,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('holds a workout to one live session, and frees the session when the workout goes', async () => {
            await withBPlan(async planId => {
                const workout = await userB.from('running_workouts')
                    .insert({ user_id: userBId, plan_id: planId, week_start: '2026-04-13', slot: 2, ...WORKOUT })
                    .select('id').single()
                expect(workout.error).toBeNull()
                const session = { user_id: userBId, activity_type_id: bActivityTypeId, running_workout_id: workout.data!.id }
                const first = await userB.from('planned_sessions').insert({ ...session, planned_date: '2026-04-14' }).select('id').single()
                expect(first.error).toBeNull()
                const second = await userB.from('planned_sessions').insert({ ...session, planned_date: '2026-04-15' })
                expect(second.error?.code, JSON.stringify(second.error)).toBe(PG_UNIQUE_VIOLATION)

                const gone = await userB.from('running_workouts').delete().eq('user_id', userBId).eq('id', workout.data!.id)
                expect(gone.error).toBeNull()
                const after = await admin.from('planned_sessions').select('running_workout_id').eq('id', first.data!.id).single()
                expect(after.data).toEqual({ running_workout_id: null })
                await admin.from('planned_sessions').delete().eq('id', first.data!.id)
            })
        })

        it('ties distance, goal and race date to the plan\'s kind', async () => {
            const { error } = await userB.from('running_plans').insert({
                user_id: userBId, kind: 'maintenance', distance: 'half', start_week: '2026-04-06', fitness: FITNESS,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_CHECK_VIOLATION)
        })
    })
```

- [ ] **Step 5: Run the suite**

```bash
docker ps --format '{{.Names}}' | grep -c Sport-tracker
npx vitest run src/utils/ownership-rls.test.ts
```

Expected:
- A non-zero container count.
- Every test passes: 157, which is 20 more than before (14 from the two new tables' generated
  blocks, 6 constraint tests).
- **No test is skipped.** A skipped suite means the stack is down.

- [ ] **Step 6: Commit**

```bash
git add src/utils/ownership-rls.test.ts
printf 'test(running): ownership matrix covers running_plans and running_workouts\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 3: Garmin HR inputs — mapper and fetch

**Files:**
- Modify: `src/utils/garmin/mapping.ts`, `src/utils/garmin/mapping.test.ts`
- Create: `src/utils/garmin/hr.ts`, `src/utils/garmin/hr.test.ts`

**Interfaces:**
- Consumes: the fixture `src/utils/garmin/__fixtures__/hr-settings.json` (top-level keys
  `heartRateZones`, `latestLactateThreshold`, `user-settings`; max 190, resting 50, LTHR 172).
- Produces:
  - `type HrSettingsPayloads = { heartRateZones?: unknown; latestLactateThreshold?: unknown; userSettings?: unknown }`
  - `type GarminHrValues = { max: number | null; lthr: number | null }`
  - `mapHrSettings(payloads: HrSettingsPayloads): GarminHrValues`
  - `HR_ZONES_PATH`, `LACTATE_THRESHOLD_PATH`, `USER_SETTINGS_PATH`
  - `type HrFetchResult = { values: GarminHrValues; warnings: string[] }`
  - `fetchHrInputs(client: GarminClient, opts: { deadline: number; now?: () => Date }): Promise<HrFetchResult>`

  `mapHrSettings` guards every value with `fitsInteger` (mapping.ts's own guard, as every Garmin
  mapper does) and with the Running tab's input ranges (D4). `fetchHrInputs` never throws and
  never saves tokens: the stage does (Task 16).

- [ ] **Step 1: Write the failing tests**

In `src/utils/garmin/mapping.test.ts`:

1. After `import racePredictions from './__fixtures__/race-predictions.json'`, add:

```ts
import hrSettings from './__fixtures__/hr-settings.json'
```

2. Replace the `./mapping` import with:

```ts
import { mapActivities, mapDailyMetrics, mapHrSettings, mapLaps, mapRacePredictions, withoutFailedEndpoints, type DailyPayloads } from './mapping'
```

3. Append at the end of the file:

```ts
describe('mapHrSettings', () => {
    const payloads = {
        heartRateZones: hrSettings.heartRateZones,
        latestLactateThreshold: hrSettings.latestLactateThreshold,
        userSettings: hrSettings['user-settings'],
    }

    it('reads max HR and LTHR from the RUNNING zones entry', () => {
        expect(mapHrSettings(payloads)).toEqual({ max: 190, lthr: 172 })
    })

    it('falls back to DEFAULT for max HR', () => {
        const zones = hrSettings.heartRateZones.map(z => (z.sport === 'RUNNING' ? { ...z, maxHeartRateUsed: null } : z))
        expect(mapHrSettings({ heartRateZones: zones })).toEqual({ max: 190, lthr: 172 })
    })

    it('falls back to the latest lactate threshold, then to user-settings, for LTHR', () => {
        expect(mapHrSettings({ latestLactateThreshold: hrSettings.latestLactateThreshold })).toEqual({ max: null, lthr: 172 })
        expect(mapHrSettings({ userSettings: hrSettings['user-settings'] })).toEqual({ max: null, lthr: 172 })
    })

    it('maps a value outside the tab\'s input range, or one INTEGER cannot hold, to null', () => {
        const zones = [{ sport: 'RUNNING', maxHeartRateUsed: 2 ** 31, lactateThresholdHeartRateUsed: 260 }]
        expect(mapHrSettings({ heartRateZones: zones })).toEqual({ max: null, lthr: null })
        expect(mapHrSettings({ heartRateZones: [{ sport: 'RUNNING', maxHeartRateUsed: 99, lactateThresholdHeartRateUsed: 99 }] })).toEqual({ max: null, lthr: null })
    })

    it('reads nothing from user-settings but the threshold', () => {
        const withPii = { userData: { lactateThresholdHeartRate: 168, birthDate: '1990-01-01', weight: 70000 } }
        expect(mapHrSettings({ userSettings: withPii })).toEqual({ max: null, lthr: 168 })
    })

    it('returns nulls for missing or malformed payloads', () => {
        expect(mapHrSettings({})).toEqual({ max: null, lthr: null })
        expect(mapHrSettings({ heartRateZones: 'nope', latestLactateThreshold: {}, userSettings: [] })).toEqual({ max: null, lthr: null })
    })
})
```

Create `src/utils/garmin/hr.test.ts`:

```ts
import { describe, it, expect, afterEach, vi } from 'vitest'
import { GarminClient } from 'garmin-auth/client'
import hrSettings from './__fixtures__/hr-settings.json'
import { fetchHrInputs, HR_ZONES_PATH, LACTATE_THRESHOLD_PATH, USER_SETTINGS_PATH } from './hr'

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Garmin answers each HR path from `routes`; records the paths asked for. */
function stubGarmin(routes: Record<string, () => Response>): string[] {
    const asked: string[] = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        asked.push(url.pathname)
        const route = routes[url.pathname]
        return Promise.resolve(route ? route() : json({ error: 'unrouted' }, 500))
    })
    return asked
}

function client(): GarminClient {
    const c = new GarminClient()
    c.loads(JSON.stringify({ di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }))
    return c
}

const later = () => Date.now() + 60_000
const zonesWithoutLthr = hrSettings.heartRateZones.map(z => ({ ...z, lactateThresholdHeartRateUsed: null }))

describe('fetchHrInputs', () => {
    afterEach(() => {
        vi.unstubAllGlobals()
    })

    it('reads both values from the zones endpoint in one request', async () => {
        const asked = stubGarmin({ [HR_ZONES_PATH]: () => json(hrSettings.heartRateZones) })
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({ values: { max: 190, lthr: 172 }, warnings: [] })
        expect(asked).toEqual([HR_ZONES_PATH])
    })

    it('asks the lactate threshold endpoint only when the zones carry no LTHR', async () => {
        const asked = stubGarmin({
            [HR_ZONES_PATH]: () => json(zonesWithoutLthr),
            [LACTATE_THRESHOLD_PATH]: () => json(hrSettings.latestLactateThreshold),
        })
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({ values: { max: 190, lthr: 172 }, warnings: [] })
        expect(asked).toEqual([HR_ZONES_PATH, LACTATE_THRESHOLD_PATH])
    })

    it('falls through to user-settings and turns each failure into a warning', async () => {
        const asked = stubGarmin({
            [HR_ZONES_PATH]: () => json({ error: 'down' }, 503),
            [LACTATE_THRESHOLD_PATH]: () => json({ error: 'down' }, 500),
            [USER_SETTINGS_PATH]: () => json(hrSettings['user-settings']),
        })
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({
            values: { max: null, lthr: 172 },
            warnings: ['hr zones: 503', 'hr lactate: 500'],
        })
        expect(asked).toEqual([HR_ZONES_PATH, LACTATE_THRESHOLD_PATH, USER_SETTINGS_PATH])
    })

    it('returns nulls with a warning per endpoint when all three fail', async () => {
        stubGarmin({})
        expect(await fetchHrInputs(client(), { deadline: later() })).toEqual({
            values: { max: null, lthr: null },
            warnings: ['hr zones: 500', 'hr lactate: 500', 'hr settings: 500'],
        })
    })

    it('asks nothing past its deadline', async () => {
        const asked = stubGarmin({ [HR_ZONES_PATH]: () => json(hrSettings.heartRateZones) })
        expect(await fetchHrInputs(client(), { deadline: Date.now() - 1 })).toEqual({ values: { max: null, lthr: null }, warnings: ['hr: out of time'] })
        expect(asked).toEqual([])
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/garmin/mapping.test.ts src/utils/garmin/hr.test.ts`
Expected: FAIL. `mapping.test.ts` fails because `mapHrSettings` is not exported; `hr.test.ts`
fails because `./hr` cannot be resolved.

- [ ] **Step 3: Write the mapper**

In `src/utils/garmin/mapping.ts`, directly before the comment
``/** Which `garmin_daily_metrics` columns only a given endpoint's payload feeds. */``, add:

```ts
/** The three HR settings payloads (running plan spec §4.4); any of them may be missing. */
export type HrSettingsPayloads = { heartRateZones?: unknown; latestLactateThreshold?: unknown; userSettings?: unknown }
export type GarminHrValues = { max: number | null; lthr: number | null }

/** The Running tab's own input ranges (spec §9.2); a Garmin value outside them is a glitch, not a setting. */
const HR_MAX_RANGE = [100, 230] as const
const LTHR_RANGE = [100, 220] as const

function inRange(value: number | null, [low, high]: readonly [number, number]): number | null {
    return value !== null && value >= low && value <= high ? value : null
}

/**
 * Max HR and LTHR from Garmin's HR settings (running plan spec §4.4; spike
 * note §5). Max HR comes from the RUNNING zones entry, falling back to
 * DEFAULT. LTHR comes from the RUNNING entry, then `latestLactateThreshold`'s
 * `hearRate` (Garmin's spelling), then `user-settings`. That last payload
 * holds profile PII: only `userData.lactateThresholdHeartRate` is read, and
 * nothing of it is kept or logged. Every value passes `fitsInteger` and the
 * tab's input range, or maps to null.
 */
export function mapHrSettings(payloads: HrSettingsPayloads): GarminHrValues {
    const zones = Array.isArray(payloads.heartRateZones) ? payloads.heartRateZones : []
    const running = zones.find(z => get(z, ['sport']) === 'RUNNING')
    const fallback = zones.find(z => get(z, ['sport']) === 'DEFAULT')
    const bpm = (source: unknown, path: readonly string[]) => fitsInteger(int(get(source, path)))

    const max = inRange(bpm(running, ['maxHeartRateUsed']), HR_MAX_RANGE)
        ?? inRange(bpm(fallback, ['maxHeartRateUsed']), HR_MAX_RANGE)
    const lactate = Array.isArray(payloads.latestLactateThreshold)
        ? payloads.latestLactateThreshold.map(entry => inRange(bpm(entry, ['hearRate']), LTHR_RANGE)).find(v => v !== null) ?? null
        : null
    const lthr = inRange(bpm(running, ['lactateThresholdHeartRateUsed']), LTHR_RANGE)
        ?? lactate
        ?? inRange(bpm(payloads.userSettings, ['userData', 'lactateThresholdHeartRate']), LTHR_RANGE)
    return { max, lthr }
}
```

- [ ] **Step 4: Write the fetch**

`src/utils/garmin/hr.ts`:

```ts
import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import { mapHrSettings, type GarminHrValues, type HrSettingsPayloads } from './mapping'

/**
 * Max HR and LTHR from Garmin (running plan spec §4.4; spike note §5).
 *
 * - Sequential, like every Garmin fetch in this app: a refresh on 401 has no lock.
 * - The zones endpoint always goes first; the other two are asked only
 *   while LTHR is still unknown, so one request is the normal case.
 * - Never throws. A failed request is a warning naming the endpoint and a
 *   status, never a payload. `user-settings` is passed straight to the mapper,
 *   which reads one field of it; nothing else of it is kept.
 * - Tokens are not saved here: the Running Coach stage owns that, in a
 *   `finally` that covers every Garmin call it makes.
 */

export const HR_ZONES_PATH = '/biometric-service/heartRateZones'
export const LACTATE_THRESHOLD_PATH = '/biometric-service/biometric/latestLactateThreshold'
export const USER_SETTINGS_PATH = '/userprofile-service/userprofile/user-settings'

export type HrFetchResult = { values: GarminHrValues; warnings: string[] }

const STEPS: readonly { name: string; path: string; key: keyof HrSettingsPayloads }[] = [
    { name: 'zones', path: HR_ZONES_PATH, key: 'heartRateZones' },
    { name: 'lactate', path: LACTATE_THRESHOLD_PATH, key: 'latestLactateThreshold' },
    { name: 'settings', path: USER_SETTINGS_PATH, key: 'userSettings' },
]

export async function fetchHrInputs(client: GarminClient, opts: { deadline: number; now?: () => Date }): Promise<HrFetchResult> {
    const now = opts.now ?? (() => new Date())
    const payloads: HrSettingsPayloads = {}
    const warnings: string[] = []
    let values: GarminHrValues = { max: null, lthr: null }
    for (const step of STEPS) {
        // Only the zones endpoint carries max HR; the other two are there for LTHR alone.
        if (step.key !== 'heartRateZones' && values.lthr !== null) break
        if (now().getTime() >= opts.deadline) {
            warnings.push('hr: out of time')
            break
        }
        try {
            payloads[step.key] = await client.connectapi<unknown>(step.path)
        } catch (err) {
            warnings.push(`hr ${step.name}: ${errorStatus(err)}`)
            continue
        }
        values = mapHrSettings(payloads)
    }
    return { values, warnings }
}
```

- [ ] **Step 5: Run the tests**

Run: `npx vitest run src/utils/garmin/mapping.test.ts src/utils/garmin/hr.test.ts`
Expected: PASS, 41 tests (36 in `mapping.test.ts`, 6 of them new; 5 in `hr.test.ts`).

- [ ] **Step 6: Commit**

```bash
git add src/utils/garmin/mapping.ts src/utils/garmin/mapping.test.ts src/utils/garmin/hr.ts src/utils/garmin/hr.test.ts
printf 'feat(garmin): max HR and LTHR from the HR settings endpoints, value-guarded\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 4: Plan foundations — types, constants, season, phases

**Files:**
- Create: `src/utils/running/plan/types.ts`, `src/utils/running/plan/constants.ts`
- Create: `src/utils/running/plan/season.ts`, `src/utils/running/plan/season.test.ts`
- Create: `src/utils/running/plan/phases.ts`, `src/utils/running/plan/phases.test.ts`

**Interfaces:**
- Produces, for every later task:
  - the types `RaceDistance`, `PlanKind`, `Season`, `Environment`, `Phase`, `WorkoutKind`,
    `Intensity`, `WorkoutStatus`, `WorkoutSource`, `Slot`, `StepKind`, `Step`, `SegmentLabel`,
    `Segment`, `Structure`, `FitnessSource`, `Confidence`, `Fitness`, `HrSource`, `HrValue`,
    `HrInputs`, `EffectiveHr`, `ManualResult`, `RunningPlanRow`, `WorkoutDraft`,
    `WorkoutActual`, `PlanWorkout`, `RunningWorkoutRow`, `VolumeInputs`, `PlanWeek`;
  - every constant of §6;
  - `addDays(date: string, days: number): string`, `addWeeks(weekStart: string, weeks: number): string`,
    `daysBetween(from: string, to: string): number`, `weeksBetween(fromWeek: string, toWeek: string): number`,
    `weekStartOf(date: string): string`, `nextMonday(date: string): string`,
    `seasonOf(weekStart: string): Season`, `slotsOf(season: Season): readonly Slot[]`,
    `environmentOf(season: Season): Environment`, `planStartWeek(today: string): string`,
    `isSlot3Return(weekStart: string): boolean`;
  - `racePhases(distance: RaceDistance, totalWeeks: number): Phase[]`,
    `isCutbackWeek(index: number, phase: Phase): boolean`,
    `raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string): PlanWeek[]`,
    `maintenancePosition(startWeek: string, weekStart: string): { block: number; position: number }`,
    `shortPlanWarning(distance: RaceDistance, totalWeeks: number): string | null`.

  `raceWeeks` returns the start week through race week, then the recovery week after it.

- [ ] **Step 1: Write the types and the constants**

`src/utils/running/plan/types.ts`:

```ts
/**
 * The running plan's shared vocabulary (running plan spec §5.1, §6). Rows keep
 * their snake_case column names, as everywhere else in the app.
 */

export type RaceDistance = '5k' | '10k' | 'half'
export type PlanKind = 'race' | 'maintenance'
export type Season = 'winter' | 'summer'
export type Environment = 'outdoor' | 'treadmill'
export type Phase = 'base' | 'build' | 'peak' | 'taper' | 'recovery' | 'maintenance_distance' | 'maintenance_pace'
export type WorkoutKind =
    | 'easy' | 'easy_strides' | 'long' | 'long_finish' | 'tempo'
    | 'intervals' | 'race_pace' | 'time_trial' | 'race' | 'recovery'
export type Intensity = 'easy' | 'moderate' | 'hard'
export type WorkoutStatus = 'planned' | 'completed' | 'missed'
export type WorkoutSource = 'generator' | 'review'
export type Slot = 1 | 2 | 3

/** §6.8. Paces are whole seconds per km, [fast, slow]; HR is whole bpm. */
export type StepKind = 'warmup' | 'work' | 'recover' | 'cooldown' | 'steady'
export type Step = {
    kind: StepKind
    distance_m?: number
    seconds?: number
    pace_s_per_km?: [number, number]
    hr_max?: number
    hr_range?: [number, number]
    speed_kmh?: number
    incline_pct?: number
}
export type SegmentLabel = 'Warm-up' | 'Main' | 'Cool-down' | 'Strides'
export type Segment = { label: SegmentLabel; repeat?: number; steps: Step[] }
export type Structure = { segments: Segment[] }

/** §6.2 */
export type FitnessSource = 'manual' | 'time_trial' | 'race' | 'race_predictor'
export type Confidence = 'high' | 'medium' | 'low'
export type Fitness = {
    vdot: number
    source: FitnessSource
    distance_m: number
    seconds: number
    /** The local date of the result the VDOT came from, yyyy-MM-dd. */
    date: string
    confidence: Confidence
    last_raise_on: string | null
    last_reanchor_on: string | null
    /** The local date of the run that last applied a detraining factor (plan decision D6). */
    last_detrain_on?: string | null
}

/** §5.1 `running_plans.hr`: each value `{ value, source }`; '{}' when nothing is known. */
export type HrSource = 'garmin' | 'manual'
export type HrValue = { value: number; source: HrSource }
export type HrInputs = { max?: HrValue; rest?: HrValue; lthr?: HrValue }

/** The three HR numbers the zones are computed from, after the resting-HR fallback. */
export type EffectiveHr = { max: number | null; rest: number | null; lthr: number | null }

export type ManualResult = { distance_m: number; seconds: number; date: string }

/** One `running_plans` row as the app reads it. */
export type RunningPlanRow = {
    id: string
    user_id: string
    kind: PlanKind
    distance: RaceDistance | null
    goal_seconds: number | null
    race_date: string | null
    start_week: string
    fitness: Fitness
    manual_result: ManualResult | null
    hr: HrInputs
    send_to_watch: boolean
    generated_at: string | null
}

/** What the generator decides for one slot of one week, before the row has an id. */
export type WorkoutDraft = {
    week_start: string
    slot: Slot
    phase: Phase
    environment: Environment
    kind: WorkoutKind
    intensity: Intensity
    distance_km: number
    est_minutes: number
    structure: Structure
    title: string
    notes: string
}

/** `running_workouts.actual`: the matched run (§5.1). Wave 3 fills `flags`. */
export type WorkoutActual = {
    distance_km: number | null
    moving_seconds: number | null
    pace_s_per_km: number | null
    avg_hr: number | null
    flags: string[]
}

/** A workout as the invariants and the reconcile see it: a draft plus its row state. */
export type PlanWorkout = WorkoutDraft & {
    id?: string
    status: WorkoutStatus
    garmin_activity_id?: number | null
    actual?: WorkoutActual | null
}

/** One `running_workouts` row. */
export type RunningWorkoutRow = WorkoutDraft & {
    id: string
    user_id: string
    plan_id: string
    status: WorkoutStatus
    garmin_activity_id: number | null
    actual: WorkoutActual | null
    source: WorkoutSource
}

/** §6.7 inputs. */
export type VolumeInputs = { recent_weekly_km: number; longest_30d_km: number }

/** One week of the plan's calendar. */
export type PlanWeek = {
    week_start: string
    /** 0 for the plan's start week. */
    index: number
    season: Season
    phase: Phase
    cutback: boolean
}
```

`src/utils/running/plan/constants.ts`:

```ts
import type { Environment, Intensity, RaceDistance, Season, Slot, WorkoutKind } from './types'

/**
 * Every number of the running plan model (running plan spec §6), in one
 * place: the generator, the validators and both prompts read these. A value
 * marked "plan decision" is not in the spec; the Wave 2a plan's "Decisions
 * this plan makes" section records why.
 */

// ── §6.1 Calendar and season ─────────────────────────────────────────────
/** Months (1–12) whose weeks are winter: two treadmill runs. */
export const WINTER_MONTHS: readonly number[] = [12, 1, 2]
export const SLOTS_BY_SEASON: Record<Season, readonly Slot[]> = { winter: [1, 2], summer: [1, 2, 3] }
export const ENVIRONMENT_BY_SEASON: Record<Season, Environment> = { winter: 'treadmill', summer: 'outdoor' }
/** The plan starts this week when today is Monday (1) to Wednesday (3), ISO day numbers. */
export const START_THIS_WEEK_LAST_ISO_DAY = 3

// ── §6.2 Fitness anchor and VDOT ─────────────────────────────────────────
export const ANCHOR_MAX_AGE_DAYS = 56
export const RACE_PREDICTOR_FACTOR = 1.02
export const RACE_DISTANCE_M: Record<RaceDistance, number> = { '5k': 5000, '10k': 10000, half: 21097.5 }
/** Daniels–Gilbert: VO2 = −4.60 + 0.182258·v + 0.000104·v² (v in m/min). */
export const VO2_INTERCEPT = -4.6
export const VO2_LINEAR = 0.182258
export const VO2_QUADRATIC = 0.000104
/** pct = 0.8 + 0.1894393·e^(−0.012778·t) + 0.2989558·e^(−0.1932605·t) (t in minutes). */
export const PCT_BASE = 0.8
export const PCT_FAST_WEIGHT = 0.1894393
export const PCT_FAST_RATE = 0.012778
export const PCT_SLOW_WEIGHT = 0.2989558
export const PCT_SLOW_RATE = 0.1932605
/** Zones as fractions of VDOT, [low, high]. */
export const ZONE_FRACTIONS = {
    E: [0.59, 0.74],
    T: [0.83, 0.88],
    I: [0.97, 1.0],
} as const
/** Predicted times are solved to within this many seconds. */
export const PREDICT_TOLERANCE_S = 1
/** Detraining starts at a gap of this many days. */
export const DETRAINING_MIN_GAP_DAYS = 10
/** Daniels' factor by gap length in days; linear between points, flat outside. */
export const DETRAINING_POINTS: readonly (readonly [number, number])[] = [
    [5, 1.0],
    [14, 0.973],
    [28, 0.931],
    [72, 0.8],
]

// ── §6.3 Goal check ──────────────────────────────────────────────────────
export const GOAL_GAIN_CAP = 4
export const OUTDOOR_WEEK_GAIN = 0.25
export const TREADMILL_WEEK_GAIN = 0.125
export const STRETCH_FACTOR = 0.97

// ── §6.4 Heart rate ──────────────────────────────────────────────────────
export const LTHR_EASY_CAP = 0.89
export const LTHR_SUB_THRESHOLD = [0.92, 0.97] as const
export const LTHR_FOUR_BY_FOUR = [1.0, 1.05] as const
export const KARVONEN_EASY_CAP = 0.75
export const KARVONEN_SUB_THRESHOLD = [0.78, 0.84] as const
export const KARVONEN_FOUR_BY_FOUR = [0.86, 0.93] as const
export const MAX_EASY_CAP = 0.79
export const MAX_SUB_THRESHOLD = [0.84, 0.88] as const
export const MAX_FOUR_BY_FOUR = [0.9, 0.95] as const
export const TREADMILL_INCLINE_PCT = 1
/** Days of garmin_daily_metrics.resting_hr the resting-HR median reads (§4.4). */
export const RESTING_HR_DAYS = 7

// ── §6.5 Phases ──────────────────────────────────────────────────────────
export const TAPER_WEEKS: Record<RaceDistance, number> = { half: 2, '10k': 1, '5k': 1 }
export const PEAK_WEEKS = 4
export const BUILD_WEEKS = 6
export const PEAK_LONG_KM: Record<RaceDistance, number> = { half: 18, '10k': 14, '5k': 11 }
export const SHORT_PLAN_WEEKS: Record<RaceDistance, number> = { half: 10, '10k': 8, '5k': 6 }
export const ALL_TAPER_MAX_WEEKS = 3

// ── §6.6 Weekly shape and the quality catalogue ──────────────────────────
export const WARMUP_M = 2000
export const COOLDOWN_M = 1500
export const TEMPO_RECOVER_S = 120
export const INTERVALS_RECOVER_S = 180
export const STRIDE_S = 20
/** Plan decision D7: 6 strides (the top of 4–6), 4 in race week; 40 s easy between. */
export const STRIDE_COUNT = 6
export const RACE_WEEK_STRIDE_COUNT = 4
export const STRIDE_RECOVER_S = 40
export const TIME_TRIAL_M = 5000
/** A time trial is due once the anchor is more than 8 weeks old. */
export const TIME_TRIAL_ANCHOR_AGE_DAYS = 56
/** Caps per session. */
export const SUB_THRESHOLD_MAX_S = 30 * 60
export const FOUR_BY_FOUR_BAND_MAX_S = 18 * 60
export const GOAL_PACE_MAX_M: Record<RaceDistance, number> = { half: 10000, '10k': 8000, '5k': 5000 }
/** Race week, in minutes, [low, high]. */
export const RACE_WEEK_EASY_STRIDES_MIN = [25, 30] as const
export const RACE_WEEK_EASY_MIN = [20, 30] as const
export const INTENSITY_BY_KIND: Record<WorkoutKind, Intensity> = {
    easy: 'easy',
    easy_strides: 'easy',
    long: 'easy',
    recovery: 'easy',
    long_finish: 'moderate',
    tempo: 'moderate',
    race_pace: 'moderate',
    intervals: 'hard',
    time_trial: 'hard',
    race: 'hard',
}

// ── §6.7 Volume ──────────────────────────────────────────────────────────
export const RECENT_WEEKS = 4
export const LONGEST_DAYS = 30
export const LONGEST_FLOOR_KM = 5
export const LONG_STEP_KM = 1
export const LONG_RAMP = 1.1
export const TREADMILL_LONG_MAX_MIN = 90
export const EASY_MIN_KM = 4
export const EASY_MAX_KM = 10
export const WEEKLY_RAMP = 1.1
export const WEEKLY_RAMP_SLOT3_RETURN = 1.2
export const CUTBACK_EVERY_WEEKS = 4
export const CUTBACK_FACTOR = 0.75
export const TAPER_WEEK_FACTOR = 0.7
export const RACE_WEEK_FACTOR = 0.5
/** Recovery runs are 30–40 minutes; plan decision D10 gives the long-run slot the 40. */
export const RECOVERY_MINUTES: Record<Slot, number> = { 1: 30, 2: 40, 3: 30 }
/** Plan decision D7: long and easy runs are sized in half kilometres, rounded down. */
export const DISTANCE_STEP_KM = 0.5

// ── §6.9 Maintenance ─────────────────────────────────────────────────────
export const MAINTENANCE_BLOCK_WEEKS = 4
export const MAINTENANCE_LONG_MAX_OUTDOOR_KM = 16
export const MAINTENANCE_LONG_MAX_TREADMILL_MIN = 90
export const MAINTENANCE_LONG_STEP_KM = 1
export const MAINTENANCE_EASY_STEP_KM = 0.5
export const MAINTENANCE_EASY_MAX_KM = 10
export const AFTER_RACE_LONG_FACTOR = 0.7
export const MAINTENANCE_HORIZON_WEEKS = 4
export const MAINTENANCE_EXTEND_BELOW_WEEKS = 2
```

- [ ] **Step 2: Write the failing tests**

`src/utils/running/plan/season.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    addDays, addWeeks, daysBetween, environmentOf, isSlot3Return, nextMonday,
    planStartWeek, seasonOf, slotsOf, weekStartOf, weeksBetween,
} from './season'

describe('calendar arithmetic', () => {
    it('adds days and weeks across a month end', () => {
        expect(addDays('2026-11-29', 3)).toBe('2026-12-02')
        expect(addWeeks('2026-11-23', 2)).toBe('2026-12-07')
        expect(addWeeks('2026-11-23', -1)).toBe('2026-11-16')
    })

    it('counts days and weeks between dates', () => {
        expect(daysBetween('2026-11-16', '2026-11-19')).toBe(3)
        expect(daysBetween('2026-11-19', '2026-11-16')).toBe(-3)
        expect(weeksBetween('2026-11-16', '2027-01-04')).toBe(7)
    })

    it('names a week by its Monday', () => {
        expect(weekStartOf('2026-11-19')).toBe('2026-11-16')
        expect(weekStartOf('2026-11-16')).toBe('2026-11-16')
        expect(weekStartOf('2026-11-22')).toBe('2026-11-16')
        expect(nextMonday('2026-11-22')).toBe('2026-11-23')
        expect(nextMonday('2026-11-16')).toBe('2026-11-23')
    })
})

describe('seasonOf: the Thursday rule', () => {
    it('puts the week holding 1 December in winter when its Thursday is in December', () => {
        // Monday 30 Nov 2026, Thursday 3 Dec.
        expect(seasonOf('2026-11-30')).toBe('winter')
    })

    it('keeps a week in November when its Thursday is in November', () => {
        // Monday 23 Nov 2026, Thursday 26 Nov.
        expect(seasonOf('2026-11-23')).toBe('summer')
        // Monday 27 Nov 2028, Thursday 30 Nov, though Friday is 1 December.
        expect(seasonOf('2028-11-27')).toBe('summer')
    })

    it('puts the week holding 1 March in summer only when its Thursday is in March', () => {
        // Monday 1 Mar 2027, Thursday 4 Mar.
        expect(seasonOf('2027-03-01')).toBe('summer')
        // Monday 26 Feb 2029, Thursday 1 Mar.
        expect(seasonOf('2029-02-26')).toBe('summer')
        // Monday 22 Feb 2027, Thursday 25 Feb.
        expect(seasonOf('2027-02-22')).toBe('winter')
    })

    it('gives winter two treadmill slots and summer three outdoor slots', () => {
        expect(slotsOf('winter')).toEqual([1, 2])
        expect(slotsOf('summer')).toEqual([1, 2, 3])
        expect(environmentOf('winter')).toBe('treadmill')
        expect(environmentOf('summer')).toBe('outdoor')
    })

    it('marks the first summer week after winter as the week slot 3 returns', () => {
        expect(isSlot3Return('2027-03-01')).toBe(true)
        expect(isSlot3Return('2027-03-08')).toBe(false)
        expect(isSlot3Return('2027-02-22')).toBe(false)
    })
})

describe('planStartWeek: the start-week rule', () => {
    it('starts this week from Monday to Wednesday', () => {
        expect(planStartWeek('2026-11-16')).toBe('2026-11-16')
        expect(planStartWeek('2026-11-18')).toBe('2026-11-16')
    })

    it('starts next Monday from Thursday to Sunday', () => {
        expect(planStartWeek('2026-11-19')).toBe('2026-11-23')
        expect(planStartWeek('2026-11-22')).toBe('2026-11-23')
    })
})
```

`src/utils/running/plan/phases.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { isCutbackWeek, maintenancePosition, racePhases, raceWeeks, shortPlanWarning } from './phases'

const count = (phases: string[]) =>
    phases.reduce<Record<string, number>>((acc, p) => ({ ...acc, [p]: (acc[p] ?? 0) + 1 }), {})

describe('racePhases', () => {
    it('lays out a full half plan: base, then 6 build, 4 peak, 2 taper', () => {
        expect(count(racePhases('half', 20))).toEqual({ base: 8, build: 6, peak: 4, taper: 2 })
        expect(racePhases('half', 20).slice(-3)).toEqual(['peak', 'taper', 'taper'])
    })

    it('gives the 10K and the 5K a single taper week', () => {
        expect(count(racePhases('10k', 20))).toEqual({ base: 9, build: 6, peak: 4, taper: 1 })
        expect(count(racePhases('5k', 12))).toEqual({ base: 1, build: 6, peak: 4, taper: 1 })
    })

    it('shrinks base first, then build, then peak', () => {
        expect(count(racePhases('half', 9))).toEqual({ build: 3, peak: 4, taper: 2 })
        expect(count(racePhases('half', 6))).toEqual({ peak: 4, taper: 2 })
        expect(count(racePhases('half', 5))).toEqual({ peak: 3, taper: 2 })
        expect(count(racePhases('10k', 4))).toEqual({ peak: 3, taper: 1 })
    })

    it('makes a plan of three weeks or fewer all taper', () => {
        expect(racePhases('half', 3)).toEqual(['taper', 'taper', 'taper'])
        expect(racePhases('5k', 1)).toEqual(['taper'])
    })
})

describe('raceWeeks', () => {
    const weeks = raceWeeks('half', '2026-11-23', '2027-04-11')

    it('runs from the start week to race week, then a recovery week', () => {
        expect(weeks).toHaveLength(21)
        expect(weeks[0]).toEqual({ week_start: '2026-11-23', index: 0, season: 'summer', phase: 'base', cutback: false })
        expect(weeks[19]).toEqual({ week_start: '2027-04-05', index: 19, season: 'summer', phase: 'taper', cutback: false })
        expect(weeks[20]).toEqual({ week_start: '2027-04-12', index: 20, season: 'summer', phase: 'recovery', cutback: false })
    })

    it('keeps each winter week\'s phase', () => {
        expect(weeks[1]).toMatchObject({ week_start: '2026-11-30', season: 'winter', phase: 'base' })
        expect(weeks[13]).toMatchObject({ week_start: '2027-02-22', season: 'winter', phase: 'build' })
        expect(weeks[14]).toMatchObject({ week_start: '2027-03-01', season: 'summer', phase: 'peak' })
    })

    it('cuts back every fourth week in base and build only', () => {
        expect(weeks.filter(w => w.cutback).map(w => w.index)).toEqual([3, 7, 11])
        expect(weeks[15]).toMatchObject({ phase: 'peak', cutback: false })
    })
})

describe('cutbacks and maintenance blocks', () => {
    it('never cuts back in peak, taper or recovery', () => {
        expect(isCutbackWeek(3, 'base')).toBe(true)
        expect(isCutbackWeek(7, 'maintenance_pace')).toBe(true)
        expect(isCutbackWeek(3, 'peak')).toBe(false)
        expect(isCutbackWeek(3, 'taper')).toBe(false)
        expect(isCutbackWeek(3, 'recovery')).toBe(false)
        expect(isCutbackWeek(4, 'build')).toBe(false)
    })

    it('places a maintenance week in its four-week block', () => {
        expect(maintenancePosition('2026-11-23', '2026-11-23')).toEqual({ block: 0, position: 0 })
        expect(maintenancePosition('2026-11-23', '2026-12-14')).toEqual({ block: 0, position: 3 })
        expect(maintenancePosition('2026-11-23', '2026-12-21')).toEqual({ block: 1, position: 0 })
    })
})

describe('shortPlanWarning', () => {
    it('warns below 10, 8 and 6 weeks', () => {
        expect(shortPlanWarning('half', 9)).toBe('Only 9 weeks to race day: a half-marathon plan wants at least 10. The base phase is shortened first.')
        expect(shortPlanWarning('half', 10)).toBeNull()
        expect(shortPlanWarning('10k', 7)).toBe('Only 7 weeks to race day: a 10K plan wants at least 8. The base phase is shortened first.')
        expect(shortPlanWarning('5k', 6)).toBeNull()
    })
})
```

- [ ] **Step 3: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan`
Expected: FAIL, because `./season` and `./phases` cannot be resolved.

- [ ] **Step 4: Write `season.ts` and `phases.ts`**

`src/utils/running/plan/season.ts`:

```ts
import { addDays as addDaysFns, differenceInCalendarDays, format, getISODay, parseISO, startOfISOWeek } from 'date-fns'
import { ENVIRONMENT_BY_SEASON, SLOTS_BY_SEASON, START_THIS_WEEK_LAST_ISO_DAY, WINTER_MONTHS } from './constants'
import type { Environment, Season, Slot } from './types'

/**
 * Calendar arithmetic on local dates, `yyyy-MM-dd` strings in and out (running
 * plan spec §6.1). Weeks run Monday to Sunday; a week is named by its Monday.
 */

export function addDays(date: string, days: number): string {
    return format(addDaysFns(parseISO(date), days), 'yyyy-MM-dd')
}

export function addWeeks(weekStart: string, weeks: number): string {
    return addDays(weekStart, weeks * 7)
}

export function daysBetween(from: string, to: string): number {
    return differenceInCalendarDays(parseISO(to), parseISO(from))
}

export function weeksBetween(fromWeek: string, toWeek: string): number {
    return Math.round(daysBetween(fromWeek, toWeek) / 7)
}

/** The Monday of the week holding `date`. */
export function weekStartOf(date: string): string {
    return format(startOfISOWeek(parseISO(date)), 'yyyy-MM-dd')
}

/** The Monday after the week holding `date`. */
export function nextMonday(date: string): string {
    return addWeeks(weekStartOf(date), 1)
}

/** A week's season is the month its Thursday falls in (spec decision 10). */
export function seasonOf(weekStart: string): Season {
    const thursday = addDaysFns(parseISO(weekStart), 3)
    return WINTER_MONTHS.includes(thursday.getMonth() + 1) ? 'winter' : 'summer'
}

export function slotsOf(season: Season): readonly Slot[] {
    return SLOTS_BY_SEASON[season]
}

export function environmentOf(season: Season): Environment {
    return ENVIRONMENT_BY_SEASON[season]
}

/** This week if today is Monday to Wednesday, otherwise next Monday (§6.1). */
export function planStartWeek(today: string): string {
    return getISODay(parseISO(today)) <= START_THIS_WEEK_LAST_ISO_DAY ? weekStartOf(today) : nextMonday(today)
}

/** True for the first summer week after a winter week: the week slot 3 is added back. */
export function isSlot3Return(weekStart: string): boolean {
    return seasonOf(weekStart) === 'summer' && seasonOf(addWeeks(weekStart, -1)) === 'winter'
}
```

`src/utils/running/plan/phases.ts`:

```ts
import { ALL_TAPER_MAX_WEEKS, BUILD_WEEKS, CUTBACK_EVERY_WEEKS, MAINTENANCE_BLOCK_WEEKS, PEAK_WEEKS, SHORT_PLAN_WEEKS, TAPER_WEEKS } from './constants'
import { addWeeks, seasonOf, weekStartOf, weeksBetween } from './season'
import type { Phase, PlanWeek, RaceDistance } from './types'

/**
 * The phase layout (running plan spec §6.5) and the cutback rhythm (§6.7).
 * Pure. Phases are counted back from race week, the last taper week.
 */

const DISTANCE_LABEL: Record<RaceDistance, string> = { '5k': '5K', '10k': '10K', half: 'half-marathon' }

/** One phase per week, start week first and race week last. */
export function racePhases(distance: RaceDistance, totalWeeks: number): Phase[] {
    if (totalWeeks <= ALL_TAPER_MAX_WEEKS) return Array<Phase>(Math.max(totalWeeks, 0)).fill('taper')
    const taper = TAPER_WEEKS[distance]
    let remaining = totalWeeks - taper
    const peak = Math.min(PEAK_WEEKS, remaining)
    remaining -= peak
    const build = Math.min(BUILD_WEEKS, remaining)
    const base = remaining - build
    return [
        ...Array<Phase>(base).fill('base'),
        ...Array<Phase>(build).fill('build'),
        ...Array<Phase>(peak).fill('peak'),
        ...Array<Phase>(taper).fill('taper'),
    ]
}

/** Every fourth week from the plan's start, in base, build and maintenance; never in peak, taper or recovery. */
export function isCutbackWeek(index: number, phase: Phase): boolean {
    const eligible = phase === 'base' || phase === 'build' || phase === 'maintenance_distance' || phase === 'maintenance_pace'
    return eligible && (index + 1) % CUTBACK_EVERY_WEEKS === 0
}

/** The race plan's weeks: start week to race week, then the recovery week after the race. */
export function raceWeeks(distance: RaceDistance, startWeek: string, raceDate: string): PlanWeek[] {
    const raceWeek = weekStartOf(raceDate)
    const total = weeksBetween(startWeek, raceWeek) + 1
    const weeks: PlanWeek[] = racePhases(distance, total).map((phase, index) => {
        const week_start = addWeeks(startWeek, index)
        return { week_start, index, season: seasonOf(week_start), phase, cutback: isCutbackWeek(index, phase) }
    })
    const recovery = addWeeks(raceWeek, 1)
    weeks.push({ week_start: recovery, index: total, season: seasonOf(recovery), phase: 'recovery', cutback: false })
    return weeks
}

/** A maintenance week's place in its four-week block, counted from the plan's start week. */
export function maintenancePosition(startWeek: string, weekStart: string): { block: number; position: number } {
    const index = weeksBetween(startWeek, weekStart)
    return { block: Math.floor(index / MAINTENANCE_BLOCK_WEEKS), position: index % MAINTENANCE_BLOCK_WEEKS }
}

export function shortPlanWarning(distance: RaceDistance, totalWeeks: number): string | null {
    const minimum = SHORT_PLAN_WEEKS[distance]
    if (totalWeeks >= minimum) return null
    return `Only ${totalWeeks} weeks to race day: a ${DISTANCE_LABEL[distance]} plan wants at least ${minimum}. The base phase is shortened first.`
}
```

- [ ] **Step 5: Run the tests and type-check**

```bash
npx vitest run src/utils/running/plan
npx tsc --noEmit -p tsconfig.json
```

Expected: PASS, 20 tests (10 in each file); `tsc` is clean.

- [ ] **Step 6: Commit**

```bash
git add src/utils/running/plan/types.ts src/utils/running/plan/constants.ts src/utils/running/plan/season.ts src/utils/running/plan/season.test.ts src/utils/running/plan/phases.ts src/utils/running/plan/phases.test.ts
printf 'feat(running): plan types and constants, the season rule and the phase layout\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 5: VDOT, the fitness anchor and the goal check

**Files:**
- Create: `src/utils/running/plan/vdot.ts`, `vdot.test.ts`
- Create: `src/utils/running/plan/anchor.ts`, `anchor.test.ts`
- Create: `src/utils/running/plan/goal-check.ts`, `goal-check.test.ts`

**Interfaces:**
- Consumes: Task 4's constants, `daysBetween` and `raceWeeks` (the goal-check test).
- Produces:
  - `type PaceRange = [number, number]`, `type PaceZones = { E: PaceRange; T: PaceRange; I: PaceRange }` (each `[fast, slow]`)
  - `roundVdot(vdot: number): number`, `vdotFromResult(distanceM: number, seconds: number): number`,
    `velocityAt(vdot: number, f: number): number`, `paceAt(vdot: number, f: number): number`,
    `paceZones(vdot: number): PaceZones`, `easyMidPace(zones: PaceZones): number`,
    `predictSeconds(vdot: number, distanceM: number): number`,
    `detrainingFactor(gapDays: number): number`, `isDetrainingGap(gapDays: number): boolean`
  - `type ResultCandidate`, `type PredictorRow`, `type Anchor`,
    `anchorFromResult(result: ResultCandidate): Anchor`,
    `chooseAnchor(input: { today; distance; results; predictor }): Anchor | null`,
    `fitnessFromAnchor(anchor: Anchor, prior: Fitness | null): Fitness`
  - `type GoalStatus = 'on_track' | 'stretch' | 'unrealistic'`, `type GoalCheck`,
    `type GoalCheckInput`, `goalCheck(input: GoalCheckInput): GoalCheck`

  The tests pin T and I paces to Daniels' published tables within 3 s/km, and race times within
  5 s. E is a range §6.2 defines by fraction, so it is pinned to the formula's own values.
  `chooseAnchor` has no caller until Wave 2b's actions.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/vdot.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    detrainingFactor, easyMidPace, isDetrainingGap, paceAt, paceZones, predictSeconds, roundVdot, vdotFromResult,
} from './vdot'

/** Daniels' published race times (Running Formula, VDOT table) for VDOT 40, 50 and 60. */
const DANIELS_RACES = [
    { vdot: 40, d5k: 1448, d10k: 3003, half: 6659 },
    { vdot: 50, d5k: 1197, d10k: 2481, half: 5495 },
    { vdot: 60, d5k: 1023, d10k: 2122, half: 4689 },
]

/** Daniels' published T and I paces, seconds per km. */
const DANIELS_PACES = [
    { vdot: 40, T: 306, I: 275 },
    { vdot: 50, T: 255, I: 230 },
    { vdot: 60, T: 220, I: 200 },
]

describe('vdotFromResult', () => {
    it.each(DANIELS_RACES)('gives VDOT $vdot for Daniels\' race times at that VDOT', ({ vdot, d5k, d10k, half }) => {
        expect(roundVdot(vdotFromResult(5000, d5k))).toBeCloseTo(vdot, 0)
        expect(roundVdot(vdotFromResult(10000, d10k))).toBeCloseTo(vdot, 0)
        expect(roundVdot(vdotFromResult(21097.5, half))).toBeCloseTo(vdot, 0)
    })

    it('rounds to one decimal', () => {
        expect(roundVdot(vdotFromResult(5000, 1350))).toBe(43.4)
        expect(roundVdot(vdotFromResult(5000, 1197))).toBe(50)
    })
})

describe('paces', () => {
    it.each(DANIELS_PACES)('matches Daniels\' T and I paces for VDOT $vdot within 3 s/km', ({ vdot, T, I }) => {
        const zones = paceZones(vdot)
        expect(Math.abs(zones.T[0] - T)).toBeLessThanOrEqual(3)
        expect(Math.abs(zones.I[0] - I)).toBeLessThanOrEqual(3)
    })

    it('gives each zone as [fast, slow] from its fractions of VDOT', () => {
        expect(paceZones(50)).toEqual({ E: [294, 352], T: [255, 268], I: [230, 236] })
        expect(paceZones(40)).toEqual({ E: [351, 419], T: [306, 320], I: [276, 283] })
    })

    it('is faster at a higher fraction', () => {
        expect(paceAt(50, 0.88)).toBeLessThan(paceAt(50, 0.83))
    })

    it('takes the middle of E as the easy pace for estimates', () => {
        expect(easyMidPace(paceZones(50))).toBe(323)
        expect(easyMidPace(paceZones(40))).toBe(385)
    })
})

describe('predictSeconds', () => {
    it.each(DANIELS_RACES)('predicts Daniels\' times at VDOT $vdot within 5 s', ({ vdot, d5k, d10k, half }) => {
        expect(Math.abs(predictSeconds(vdot, 5000) - d5k)).toBeLessThanOrEqual(5)
        expect(Math.abs(predictSeconds(vdot, 10000) - d10k)).toBeLessThanOrEqual(5)
        expect(Math.abs(predictSeconds(vdot, 21097.5) - half)).toBeLessThanOrEqual(5)
    })

    it('solves to within 1 s of the VDOT it was asked for', () => {
        const t = predictSeconds(45, 10000)
        expect(t).toBe(2713)
        expect(vdotFromResult(10000, t + 1)).toBeLessThan(45)
        expect(vdotFromResult(10000, t - 1)).toBeGreaterThan(45)
    })
})

describe('detraining', () => {
    it('uses Daniels\' factors at the table\'s points', () => {
        expect(detrainingFactor(5)).toBe(1)
        expect(detrainingFactor(14)).toBe(0.973)
        expect(detrainingFactor(28)).toBe(0.931)
        expect(detrainingFactor(72)).toBe(0.8)
    })

    it('interpolates linearly between points and is flat outside them', () => {
        expect(detrainingFactor(3)).toBe(1)
        expect(detrainingFactor(10)).toBeCloseTo(0.985, 10)
        expect(detrainingFactor(20)).toBeCloseTo(0.955, 10)
        expect(detrainingFactor(50)).toBeCloseTo(0.8655, 10)
        expect(detrainingFactor(100)).toBe(0.8)
    })

    it('starts at a gap of 10 days', () => {
        expect(isDetrainingGap(9)).toBe(false)
        expect(isDetrainingGap(10)).toBe(true)
    })
})
```

`src/utils/running/plan/anchor.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { anchorFromResult, chooseAnchor, fitnessFromAnchor, type PredictorRow, type ResultCandidate } from './anchor'

const PREDICTOR: PredictorRow = {
    date: '2026-11-18', race_pred_5k_seconds: 1500, race_pred_10k_seconds: 3120, race_pred_half_seconds: 6900,
}
const manual: ResultCandidate = { source: 'manual', distance_m: 5000, seconds: 1350, date: '2026-10-01', environment: 'outdoor' }
const treadmillTrial: ResultCandidate = { source: 'time_trial', distance_m: 5000, seconds: 1380, date: '2026-11-02', environment: 'treadmill' }

describe('chooseAnchor', () => {
    it('takes the most recent result within 56 days, at medium confidence on the treadmill', () => {
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [manual, treadmillTrial], predictor: PREDICTOR })).toEqual({
            vdot: 42.3, source: 'time_trial', distance_m: 5000, seconds: 1380, date: '2026-11-02', confidence: 'medium',
        })
    })

    it('gives a manual result and an outdoor result high confidence', () => {
        expect(anchorFromResult(manual)).toMatchObject({ vdot: 43.4, confidence: 'high' })
        expect(anchorFromResult({ ...treadmillTrial, environment: 'outdoor' }).confidence).toBe('high')
    })

    it('lets a manual result win a tie on the same date', () => {
        const sameDay = { ...manual, date: '2026-11-02' }
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [treadmillTrial, sameDay], predictor: null })?.source).toBe('manual')
    })

    it('ignores results older than 56 days and falls back to the race predictor times 1.02', () => {
        const old = { ...manual, date: '2026-09-23' }
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [old], predictor: PREDICTOR })).toEqual({
            vdot: 37.3, source: 'race_predictor', distance_m: 10000, seconds: 3182, date: '2026-11-18', confidence: 'low',
        })
    })

    it('uses the half\'s prediction for a maintenance plan', () => {
        expect(chooseAnchor({ today: '2026-11-19', distance: null, results: [], predictor: PREDICTOR })).toMatchObject({
            vdot: 37.5, distance_m: 21097.5, seconds: 7038,
        })
    })

    it('returns null with no recent result and no prediction', () => {
        expect(chooseAnchor({ today: '2026-11-19', distance: 'half', results: [], predictor: null })).toBeNull()
        expect(chooseAnchor({
            today: '2026-11-19', distance: 'half', results: [],
            predictor: { ...PREDICTOR, race_pred_half_seconds: null },
        })).toBeNull()
    })
})

describe('fitnessFromAnchor', () => {
    it('keeps the earlier fitness\'s stamps', () => {
        const prior = {
            vdot: 40, source: 'manual' as const, distance_m: 5000, seconds: 1450, date: '2026-09-01', confidence: 'high' as const,
            last_raise_on: '2026-10-01', last_reanchor_on: '2026-09-01', last_detrain_on: null,
        }
        expect(fitnessFromAnchor(anchorFromResult(manual), prior)).toEqual({
            vdot: 43.4, source: 'manual', distance_m: 5000, seconds: 1350, date: '2026-10-01', confidence: 'high',
            last_raise_on: '2026-10-01', last_reanchor_on: '2026-09-01', last_detrain_on: null,
        })
        expect(fitnessFromAnchor(anchorFromResult(manual), null)).toMatchObject({ last_raise_on: null, last_reanchor_on: null })
    })
})
```

`src/utils/running/plan/goal-check.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { goalCheck } from './goal-check'
import { raceWeeks } from './phases'

describe('goalCheck', () => {
    // 20 weeks to Sunday 11 April 2027: 15 training weeks once 3 cutbacks and 2 taper weeks are out,
    // 5 of them outdoor (23 Nov and the four March peak weeks) and 10 on the treadmill.
    const half = raceWeeks('half', '2026-11-23', '2027-04-11')

    it('adds 0.25 per outdoor and 0.125 per treadmill training week', () => {
        expect(goalCheck({ vdot: 45, distance: 'half', goal_seconds: 5700, weeks: half, fromWeek: '2026-11-23' })).toEqual({
            status: 'stretch',
            expected_vdot: 47.5,
            predicted_seconds: 5740,
            predicted_now_seconds: 6014,
            outdoor_weeks: 5,
            treadmill_weeks: 10,
        })
    })

    it('is on track at or above the prediction, a stretch within 3%, unrealistic beyond', () => {
        const status = (goal: number) => goalCheck({ vdot: 45, distance: 'half', goal_seconds: goal, weeks: half, fromWeek: '2026-11-23' }).status
        expect(status(5740)).toBe('on_track')
        expect(status(5739)).toBe('stretch')
        expect(status(5568)).toBe('stretch')
        expect(status(5567)).toBe('unrealistic')
    })

    it('counts only the weeks from fromWeek on', () => {
        const later = goalCheck({ vdot: 45, distance: 'half', goal_seconds: 5700, weeks: half, fromWeek: '2027-03-01' })
        expect(later).toMatchObject({ outdoor_weeks: 4, treadmill_weeks: 0, expected_vdot: 46 })
    })

    it('caps the expected gain at 4', () => {
        const long5k = raceWeeks('5k', '2027-01-04', '2027-10-03')
        expect(goalCheck({ vdot: 40, distance: '5k', goal_seconds: 1300, weeks: long5k, fromWeek: '2027-01-04' }))
            .toMatchObject({ expected_vdot: 44, outdoor_weeks: 24, treadmill_weeks: 6, predicted_seconds: 1334 })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/vdot.test.ts src/utils/running/plan/anchor.test.ts src/utils/running/plan/goal-check.test.ts`
Expected: FAIL, because `./vdot`, `./anchor` and `./goal-check` cannot be resolved.

- [ ] **Step 3: Write the three modules**

`src/utils/running/plan/vdot.ts`:

```ts
import {
    DETRAINING_MIN_GAP_DAYS, DETRAINING_POINTS, PCT_BASE, PCT_FAST_RATE, PCT_FAST_WEIGHT, PCT_SLOW_RATE,
    PCT_SLOW_WEIGHT, PREDICT_TOLERANCE_S, VO2_INTERCEPT, VO2_LINEAR, VO2_QUADRATIC, ZONE_FRACTIONS,
} from './constants'

/**
 * Daniels–Gilbert VDOT and the paces it implies (running plan spec §6.2).
 * Pure. Distances in metres, times in seconds, paces in whole seconds per km.
 */

export type PaceRange = [number, number]
/** Each zone as [fast, slow] seconds per km. */
export type PaceZones = { E: PaceRange; T: PaceRange; I: PaceRange }

/** VDOT is stored to one decimal (plan decision D6). */
export function roundVdot(vdot: number): number {
    return Math.round(vdot * 10) / 10
}

/** VDOT for a race of `distanceM` metres in `seconds`, unrounded. */
export function vdotFromResult(distanceM: number, seconds: number): number {
    const t = seconds / 60
    const v = distanceM / t
    const vo2 = VO2_INTERCEPT + VO2_LINEAR * v + VO2_QUADRATIC * v * v
    const pct = PCT_BASE + PCT_FAST_WEIGHT * Math.exp(-PCT_FAST_RATE * t) + PCT_SLOW_WEIGHT * Math.exp(-PCT_SLOW_RATE * t)
    return vo2 / pct
}

/** Velocity in m/min at fraction `f` of `vdot`. */
export function velocityAt(vdot: number, f: number): number {
    const disc = VO2_LINEAR * VO2_LINEAR + 4 * VO2_QUADRATIC * (-VO2_INTERCEPT + f * vdot)
    return (-VO2_LINEAR + Math.sqrt(disc)) / (2 * VO2_QUADRATIC)
}

/** Pace in whole seconds per km at fraction `f` of `vdot`. */
export function paceAt(vdot: number, f: number): number {
    return Math.round(60_000 / velocityAt(vdot, f))
}

export function paceZones(vdot: number): PaceZones {
    const zone = ([low, high]: readonly [number, number]): PaceRange => [paceAt(vdot, high), paceAt(vdot, low)]
    return { E: zone(ZONE_FRACTIONS.E), T: zone(ZONE_FRACTIONS.T), I: zone(ZONE_FRACTIONS.I) }
}

/** The pace used to turn easy minutes into kilometres and back: the middle of E (plan decision D7). */
export function easyMidPace(zones: PaceZones): number {
    return Math.round((zones.E[0] + zones.E[1]) / 2)
}

/** Finish time in whole seconds for `distanceM` at `vdot`, by bisection to within 1 s. */
export function predictSeconds(vdot: number, distanceM: number): number {
    let fast = 1
    let slow = 24 * 3600
    while (slow - fast > PREDICT_TOLERANCE_S) {
        const mid = (fast + slow) / 2
        if (vdotFromResult(distanceM, mid) > vdot) fast = mid
        else slow = mid
    }
    return Math.round((fast + slow) / 2)
}

/** Daniels' detraining factor for a gap of `gapDays` without running. */
export function detrainingFactor(gapDays: number): number {
    const points = DETRAINING_POINTS
    if (gapDays <= points[0][0]) return points[0][1]
    for (let i = 1; i < points.length; i++) {
        const [d1, f1] = points[i]
        if (gapDays <= d1) {
            const [d0, f0] = points[i - 1]
            return f0 + ((gapDays - d0) / (d1 - d0)) * (f1 - f0)
        }
    }
    return points[points.length - 1][1]
}

/** True when a gap this long lowers VDOT (§6.2: 10 days or more). */
export function isDetrainingGap(gapDays: number): boolean {
    return gapDays >= DETRAINING_MIN_GAP_DAYS
}
```

`src/utils/running/plan/anchor.ts`:

```ts
import { ANCHOR_MAX_AGE_DAYS, RACE_DISTANCE_M, RACE_PREDICTOR_FACTOR } from './constants'
import { daysBetween } from './season'
import type { Confidence, Environment, Fitness, FitnessSource, RaceDistance } from './types'
import { roundVdot, vdotFromResult } from './vdot'

/**
 * The fitness anchor (running plan spec §6.2). Pure. The Running tab's save
 * actions (Wave 2b) call `chooseAnchor`; the reconcile re-anchors on a time
 * trial or race through `anchorFromResult`.
 */

export type ResultCandidate = {
    source: 'manual' | 'time_trial' | 'race'
    distance_m: number
    seconds: number
    /** Local date, yyyy-MM-dd. */
    date: string
    environment: Environment
}

/** The latest garmin_daily_metrics row that carries a prediction. */
export type PredictorRow = {
    date: string
    race_pred_5k_seconds: number | null
    race_pred_10k_seconds: number | null
    race_pred_half_seconds: number | null
}

export type Anchor = {
    vdot: number
    source: FitnessSource
    distance_m: number
    seconds: number
    date: string
    confidence: Confidence
}

const PREDICTOR_COLUMN = {
    '5k': 'race_pred_5k_seconds',
    '10k': 'race_pred_10k_seconds',
    half: 'race_pred_half_seconds',
} as const

/** High for a manual result and an outdoor result, medium on the treadmill. */
export function anchorFromResult(result: ResultCandidate): Anchor {
    const confidence: Confidence = result.source === 'manual' || result.environment === 'outdoor' ? 'high' : 'medium'
    return {
        vdot: roundVdot(vdotFromResult(result.distance_m, result.seconds)),
        source: result.source,
        distance_m: result.distance_m,
        seconds: result.seconds,
        date: result.date,
        confidence,
    }
}

/**
 * 1. The most recent result dated within the last 56 days; a manual result
 *    wins a tie (plan decision D6).
 * 2. Garmin's race predictor for the goal distance (the half for a
 *    maintenance plan), times 1.02, confidence low.
 * 3. Otherwise null: the tab asks for a manual result.
 */
export function chooseAnchor(input: {
    today: string
    distance: RaceDistance | null
    results: readonly ResultCandidate[]
    predictor: PredictorRow | null
}): Anchor | null {
    const recent = input.results
        .filter(r => {
            const age = daysBetween(r.date, input.today)
            return age >= 0 && age <= ANCHOR_MAX_AGE_DAYS
        })
        .sort((a, b) => (a.date === b.date ? (a.source === 'manual' ? -1 : b.source === 'manual' ? 1 : 0) : a.date < b.date ? 1 : -1))
    if (recent.length > 0) return anchorFromResult(recent[0])

    const distance = input.distance ?? 'half'
    const predicted = input.predictor?.[PREDICTOR_COLUMN[distance]] ?? null
    if (input.predictor && predicted !== null) {
        const seconds = Math.round(predicted * RACE_PREDICTOR_FACTOR)
        const distanceM = RACE_DISTANCE_M[distance]
        return {
            vdot: roundVdot(vdotFromResult(distanceM, seconds)),
            source: 'race_predictor',
            distance_m: distanceM,
            seconds,
            date: input.predictor.date,
            confidence: 'low',
        }
    }
    return null
}

/** A new anchor as the plan's fitness, keeping the earlier fitness's stamps. */
export function fitnessFromAnchor(anchor: Anchor, prior: Fitness | null): Fitness {
    return {
        ...anchor,
        last_raise_on: prior?.last_raise_on ?? null,
        last_reanchor_on: prior?.last_reanchor_on ?? null,
        last_detrain_on: prior?.last_detrain_on ?? null,
    }
}
```

`src/utils/running/plan/goal-check.ts`:

```ts
import { GOAL_GAIN_CAP, OUTDOOR_WEEK_GAIN, RACE_DISTANCE_M, STRETCH_FACTOR, TREADMILL_WEEK_GAIN } from './constants'
import type { PlanWeek, RaceDistance } from './types'
import { predictSeconds, roundVdot } from './vdot'

/**
 * The goal check (running plan spec §6.3). Pure. The goal is checked, not
 * trusted (spec decision 5): training paces never come from it.
 */

export type GoalStatus = 'on_track' | 'stretch' | 'unrealistic'
export type GoalCheck = {
    status: GoalStatus
    expected_vdot: number
    predicted_seconds: number
    predicted_now_seconds: number
    outdoor_weeks: number
    treadmill_weeks: number
}

export type GoalCheckInput = {
    vdot: number
    distance: RaceDistance
    goal_seconds: number
    weeks: readonly PlanWeek[]
    /** Count training weeks from this Monday on (the start week at save time, this week on the tab). */
    fromWeek: string
}

/** Training weeks are the base, build and peak weeks still ahead, cutbacks excluded. */
export function goalCheck(input: GoalCheckInput): GoalCheck {
    const training = input.weeks.filter(w =>
        w.week_start >= input.fromWeek && !w.cutback && (w.phase === 'base' || w.phase === 'build' || w.phase === 'peak'))
    const outdoor = training.filter(w => w.season === 'summer').length
    const treadmill = training.length - outdoor
    const expected = input.vdot + Math.min(GOAL_GAIN_CAP, OUTDOOR_WEEK_GAIN * outdoor + TREADMILL_WEEK_GAIN * treadmill)
    const distanceM = RACE_DISTANCE_M[input.distance]
    const predicted = predictSeconds(expected, distanceM)
    const status: GoalStatus = input.goal_seconds >= predicted ? 'on_track'
        : input.goal_seconds >= predicted * STRETCH_FACTOR ? 'stretch'
        : 'unrealistic'
    return {
        status,
        expected_vdot: roundVdot(expected),
        predicted_seconds: predicted,
        predicted_now_seconds: predictSeconds(input.vdot, distanceM),
        outdoor_weeks: outdoor,
        treadmill_weeks: treadmill,
    }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/vdot.test.ts src/utils/running/plan/anchor.test.ts src/utils/running/plan/goal-check.test.ts`
Expected: PASS, 28 tests (17, 7 and 4).

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/vdot.ts src/utils/running/plan/vdot.test.ts src/utils/running/plan/anchor.ts src/utils/running/plan/anchor.test.ts src/utils/running/plan/goal-check.ts src/utils/running/plan/goal-check.test.ts
printf 'feat(running): VDOT, paces and predictions, the fitness anchor, the goal check\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 6: HR bands and HR inputs

**Files:**
- Create: `src/utils/running/plan/zones.ts`, `zones.test.ts`
- Create: `src/utils/running/plan/hr-inputs.ts`, `hr-inputs.test.ts`

**Interfaces:**
- Consumes: `paceZones` (Task 5); `GarminHrValues` (Task 3).
- Produces:
  - `type HrSourceUsed = 'lthr' | 'karvonen' | 'max' | 'none'`, `type HrBand = [number, number]`,
    `type HrZones = { easy_cap; tempo; intervals; source; intervals_source }`
  - `type GuideSource = 'daniels' | 'last_time'`, `type Guide = { pace: number; source: GuideSource }`,
    `type GuidePaces`, `type LastTimePaces`, `type Zones = { hr: HrZones; paces: PaceZones; guides: GuidePaces }`
  - `hrZones(hr: EffectiveHr): HrZones`, `effectiveHr(hr: HrInputs, restingMedian: number | null): EffectiveHr`,
    `medianRestingHr(values: readonly (number | null)[]): number | null`,
    `guidePaces(paces: PaceZones, lastTime: LastTimePaces): GuidePaces`,
    `buildZones(vdot: number, hr: EffectiveHr, lastTime?: LastTimePaces): Zones`,
    `beltSpeed(paceSPerKm: number): number`
  - `mergeGarminHr(stored: HrInputs, fetched: GarminHrValues): { hr: HrInputs; changed: boolean }`

  `HrZones.tempo` is the sub-threshold band and `intervals` the 4×4 band: the names Wave 3's
  brief (§7.4, `zones: { easy_cap, tempo, intervals, source }`) uses. `LastTimePaces` is the hook
  for Wave 3's `pace_at_hr`; nothing supplies it in this wave.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/zones.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { beltSpeed, buildZones, effectiveHr, guidePaces, hrZones, medianRestingHr } from './zones'
import { paceZones } from './vdot'

const ALL = { max: 190, rest: 50, lthr: 172 }

describe('hrZones', () => {
    it('reproduces §6.4\'s worked example for each row of the sub-threshold band', () => {
        expect(hrZones(ALL).tempo).toEqual([158, 167])
        expect(hrZones({ max: 190, rest: 50, lthr: null }).tempo).toEqual([159, 168])
        expect(hrZones({ max: 190, rest: null, lthr: null }).tempo).toEqual([160, 167])
    })

    it('takes the easy cap and the tempo band from LTHR first', () => {
        expect(hrZones(ALL)).toMatchObject({ easy_cap: 153, tempo: [158, 167], source: 'lthr' })
    })

    it('falls back to Karvonen, then max HR only, for the easy cap', () => {
        expect(hrZones({ max: 190, rest: 50, lthr: null })).toMatchObject({ easy_cap: 155, source: 'karvonen' })
        expect(hrZones({ max: 190, rest: null, lthr: null })).toMatchObject({ easy_cap: 150, source: 'max' })
    })

    it('takes the 4×4 band from the max-HR rows first, even when LTHR is known', () => {
        expect(hrZones(ALL)).toMatchObject({ intervals: [170, 180], intervals_source: 'karvonen' })
        expect(hrZones({ max: 190, rest: null, lthr: 172 })).toMatchObject({ intervals: [171, 181], intervals_source: 'max' })
        expect(hrZones({ max: null, rest: 50, lthr: 172 })).toMatchObject({ intervals: [172, 181], intervals_source: 'lthr' })
    })

    it('has no HR targets without max HR or LTHR', () => {
        expect(hrZones({ max: null, rest: 50, lthr: null })).toEqual({
            easy_cap: null, tempo: null, intervals: null, source: 'none', intervals_source: 'none',
        })
    })
})

describe('effectiveHr and the resting-HR median', () => {
    it('prefers a stored resting HR and otherwise uses the 7-day median', () => {
        expect(effectiveHr({ rest: { value: 48, source: 'manual' } }, 52)).toEqual({ max: null, rest: 48, lthr: null })
        expect(effectiveHr({ max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } }, 52))
            .toEqual({ max: 190, rest: 52, lthr: 172 })
        expect(effectiveHr({}, null)).toEqual({ max: null, rest: null, lthr: null })
    })

    it('takes the median of the days that have a value', () => {
        expect(medianRestingHr([52, null, 49, 55, 50, 51, null])).toBe(51)
        expect(medianRestingHr([52, 49, 55, 50])).toBe(51)
        expect(medianRestingHr([null, null])).toBeNull()
    })
})

describe('guide paces and belt speed', () => {
    it('uses Daniels\' T pace for 3×10 and I pace for 4×4 until a session exists', () => {
        expect(guidePaces(paceZones(50), {})).toEqual({
            tempo: { outdoor: { pace: 255, source: 'daniels' }, treadmill: { pace: 255, source: 'daniels' } },
            intervals: { outdoor: { pace: 230, source: 'daniels' }, treadmill: { pace: 230, source: 'daniels' } },
        })
    })

    it('uses last time\'s pace at HR per kind and environment once one exists', () => {
        const guides = guidePaces(paceZones(50), { intervals: { outdoor: 265 } })
        expect(guides.intervals.outdoor).toEqual({ pace: 265, source: 'last_time' })
        expect(guides.intervals.treadmill).toEqual({ pace: 230, source: 'daniels' })
    })

    it('converts a pace to km/h rounded to 0.1', () => {
        expect(beltSpeed(265)).toBe(13.6)
        expect(beltSpeed(450)).toBe(8)
        expect(beltSpeed(323)).toBe(11.1)
    })

    it('builds all three together', () => {
        const zones = buildZones(50, ALL)
        expect(zones.paces.T).toEqual([255, 268])
        expect(zones.hr.easy_cap).toBe(153)
        expect(zones.guides.tempo.outdoor.pace).toBe(255)
    })
})
```

`src/utils/running/plan/hr-inputs.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { mergeGarminHr } from './hr-inputs'

describe('mergeGarminHr', () => {
    it('stores Garmin\'s values with source garmin', () => {
        expect(mergeGarminHr({}, { max: 190, lthr: 172 })).toEqual({
            hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } },
            changed: true,
        })
    })

    it('never overwrites a manual value', () => {
        const stored = { max: { value: 186, source: 'manual' as const }, rest: { value: 48, source: 'manual' as const } }
        expect(mergeGarminHr(stored, { max: 190, lthr: 172 })).toEqual({
            hr: { max: { value: 186, source: 'manual' }, rest: { value: 48, source: 'manual' }, lthr: { value: 172, source: 'garmin' } },
            changed: true,
        })
    })

    it('reports no change when Garmin agrees or returns nothing', () => {
        const stored = { max: { value: 190, source: 'garmin' as const }, lthr: { value: 172, source: 'garmin' as const } }
        expect(mergeGarminHr(stored, { max: 190, lthr: 172 })).toEqual({ hr: stored, changed: false })
        expect(mergeGarminHr(stored, { max: null, lthr: null })).toEqual({ hr: stored, changed: false })
    })

    it('updates a Garmin value that changed', () => {
        const stored = { lthr: { value: 170, source: 'garmin' as const } }
        expect(mergeGarminHr(stored, { max: null, lthr: 172 })).toEqual({ hr: { lthr: { value: 172, source: 'garmin' } }, changed: true })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/zones.test.ts src/utils/running/plan/hr-inputs.test.ts`
Expected: FAIL, because `./zones` and `./hr-inputs` cannot be resolved.

- [ ] **Step 3: Write both modules**

`src/utils/running/plan/zones.ts`:

```ts
import {
    KARVONEN_EASY_CAP, KARVONEN_FOUR_BY_FOUR, KARVONEN_SUB_THRESHOLD, LTHR_EASY_CAP, LTHR_FOUR_BY_FOUR,
    LTHR_SUB_THRESHOLD, MAX_EASY_CAP, MAX_FOUR_BY_FOUR, MAX_SUB_THRESHOLD,
} from './constants'
import type { EffectiveHr, Environment, HrInputs } from './types'
import { paceZones, type PaceZones } from './vdot'

/**
 * The plan's three HR targets and its pace zones (running plan spec §6.2,
 * §6.4). Pure. Every bound is rounded to a whole bpm with Math.round, which is
 * what §6.4's worked example (158–167, 159–168, 160–167) pins.
 */

export type HrSourceUsed = 'lthr' | 'karvonen' | 'max' | 'none'
export type HrBand = [number, number]
export type HrZones = {
    easy_cap: number | null
    /** The sub-threshold band, for the 3×10 family. */
    tempo: HrBand | null
    /** The 4×4 band. */
    intervals: HrBand | null
    /** Where the easy cap and the tempo band came from; they share one search order. */
    source: HrSourceUsed
    intervals_source: HrSourceUsed
}

export type GuideSource = 'daniels' | 'last_time'
export type Guide = { pace: number; source: GuideSource }
export type GuidePaces = { tempo: Record<Environment, Guide>; intervals: Record<Environment, Guide> }
/** `pace_at_hr` from the most recent completed session of each kind and environment (Wave 3 fills it). */
export type LastTimePaces = {
    tempo?: Partial<Record<Environment, number>>
    intervals?: Partial<Record<Environment, number>>
}

export type Zones = { hr: HrZones; paces: PaceZones; guides: GuidePaces }

const band = (low: number, high: number): HrBand => [Math.round(low), Math.round(high)]

function lthrRow(lthr: number) {
    return {
        easy: Math.round(LTHR_EASY_CAP * lthr),
        tempo: band(LTHR_SUB_THRESHOLD[0] * lthr, LTHR_SUB_THRESHOLD[1] * lthr),
        intervals: band(LTHR_FOUR_BY_FOUR[0] * lthr, LTHR_FOUR_BY_FOUR[1] * lthr),
    }
}

function karvonenRow(max: number, rest: number) {
    const reserve = max - rest
    return {
        easy: Math.round(rest + KARVONEN_EASY_CAP * reserve),
        tempo: band(rest + KARVONEN_SUB_THRESHOLD[0] * reserve, rest + KARVONEN_SUB_THRESHOLD[1] * reserve),
        intervals: band(rest + KARVONEN_FOUR_BY_FOUR[0] * reserve, rest + KARVONEN_FOUR_BY_FOUR[1] * reserve),
    }
}

function maxRow(max: number) {
    return {
        easy: Math.round(MAX_EASY_CAP * max),
        tempo: band(MAX_SUB_THRESHOLD[0] * max, MAX_SUB_THRESHOLD[1] * max),
        intervals: band(MAX_FOUR_BY_FOUR[0] * max, MAX_FOUR_BY_FOUR[1] * max),
    }
}

/**
 * The easy cap and the tempo band look at LTHR, then Karvonen, then max only.
 * The 4×4 band looks at the rows that use max HR first (Karvonen, then max
 * only), then LTHR (plan decision D5).
 */
export function hrZones(hr: EffectiveHr): HrZones {
    const lthr = hr.lthr !== null ? lthrRow(hr.lthr) : null
    const karvonen = hr.max !== null && hr.rest !== null ? karvonenRow(hr.max, hr.rest) : null
    const max = hr.max !== null ? maxRow(hr.max) : null

    const easyAndTempo = lthr ? { row: lthr, source: 'lthr' as const }
        : karvonen ? { row: karvonen, source: 'karvonen' as const }
        : max ? { row: max, source: 'max' as const }
        : null
    const intervals = karvonen ? { row: karvonen, source: 'karvonen' as const }
        : max ? { row: max, source: 'max' as const }
        : lthr ? { row: lthr, source: 'lthr' as const }
        : null

    return {
        easy_cap: easyAndTempo?.row.easy ?? null,
        tempo: easyAndTempo?.row.tempo ?? null,
        intervals: intervals?.row.intervals ?? null,
        source: easyAndTempo?.source ?? 'none',
        intervals_source: intervals?.source ?? 'none',
    }
}

/** The stored HR inputs, with resting HR falling back to the 7-day median (§4.4). */
export function effectiveHr(hr: HrInputs, restingMedian: number | null): EffectiveHr {
    return {
        max: hr.max?.value ?? null,
        rest: hr.rest?.value ?? restingMedian,
        lthr: hr.lthr?.value ?? null,
    }
}

/** Median of the non-null values, a mean of the middle two rounded for an even count. */
export function medianRestingHr(values: readonly (number | null)[]): number | null {
    const sorted = values.filter((v): v is number => v !== null).sort((a, b) => a - b)
    if (sorted.length === 0) return null
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 === 1 ? sorted[mid] : Math.round((sorted[mid - 1] + sorted[mid]) / 2)
}

/** Guide paces: last time's `pace_at_hr` where one exists, else Daniels' T (3×10) and I (4×4) pace. */
export function guidePaces(paces: PaceZones, lastTime: LastTimePaces): GuidePaces {
    const guide = (last: number | undefined, daniels: number): Guide =>
        last !== undefined ? { pace: last, source: 'last_time' } : { pace: daniels, source: 'daniels' }
    return {
        tempo: { outdoor: guide(lastTime.tempo?.outdoor, paces.T[0]), treadmill: guide(lastTime.tempo?.treadmill, paces.T[0]) },
        intervals: { outdoor: guide(lastTime.intervals?.outdoor, paces.I[0]), treadmill: guide(lastTime.intervals?.treadmill, paces.I[0]) },
    }
}

export function buildZones(vdot: number, hr: EffectiveHr, lastTime: LastTimePaces = {}): Zones {
    const paces = paceZones(vdot)
    return { hr: hrZones(hr), paces, guides: guidePaces(paces, lastTime) }
}

/** km/h for a pace, rounded to 0.1 (§6.4). */
export function beltSpeed(paceSPerKm: number): number {
    return Math.round((3600 / paceSPerKm) * 10) / 10
}
```

`src/utils/running/plan/hr-inputs.ts`:

```ts
import type { GarminHrValues } from '@/utils/garmin/mapping'
import type { HrInputs } from './types'

/**
 * Merges Garmin's max HR and LTHR into `running_plans.hr` (running plan spec
 * §4.4). Pure. A value the owner entered (`source: 'manual'`) is never
 * overwritten; a value Garmin did not return leaves the stored one alone.
 */
export function mergeGarminHr(stored: HrInputs, fetched: GarminHrValues): { hr: HrInputs; changed: boolean } {
    const hr: HrInputs = { ...stored }
    let changed = false
    for (const key of ['max', 'lthr'] as const) {
        const value = fetched[key]
        if (value === null || stored[key]?.source === 'manual' || stored[key]?.value === value) continue
        hr[key] = { value, source: 'garmin' }
        changed = true
    }
    return { hr, changed }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/zones.test.ts src/utils/running/plan/hr-inputs.test.ts`
Expected: PASS, 15 tests (11 and 4).

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/zones.ts src/utils/running/plan/zones.test.ts src/utils/running/plan/hr-inputs.ts src/utils/running/plan/hr-inputs.test.ts
printf 'feat(running): HR bands with their fallbacks, guide paces, Garmin HR merge\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 7: The quality catalogue, the weekly choice of sessions, and workout structures

**Files:**
- Create: `src/utils/running/plan/catalogue.ts`, `catalogue.test.ts`
- Create: `src/utils/running/plan/structure.ts`, `structure.test.ts`

**Interfaces:**
- Consumes: Task 4's constants, `daysBetween`, `isSlot3Return`, `raceWeeks`; Task 5's
  `easyMidPace`, `predictSeconds`; Task 6's `Zones`, `beltSpeed`, `buildZones`.
- Produces:
  - `type MainSetId`, `type MainSet = { kind; reps; work_s?; work_m?; recover_s }`, `MAIN_SETS`,
    `BASE_TEMPO_STEPS`, `BASE_INTERVALS_STEPS`, `PEAK_RACE_PACE_STEPS`, `PEAK_ALTERNATE`,
    `CUTBACK_FALLBACK`, `MAINTENANCE_SETS`, `LONG_FINISH_KM`
  - `type QualityChoice`, `type LongChoice`, `type WeekChoice = { quality: QualityChoice | null; long: LongChoice }`
  - `raceWeekChoices(weeks: readonly PlanWeek[], distance: RaceDistance, anchorDate: string): WeekChoice[]`
  - `maintenanceChoice(block: 'distance' | 'pace', position: number): QualityChoice`
  - `type StructureContext = { zones: Zones; environment: Environment; vdot: number; goalPace: number | null }`
  - `qualityStructure(set: MainSetId, ctx: StructureContext): Structure`,
    `timeTrialStructure(ctx: StructureContext): Structure`,
    `easyStructure(amount: { km: number } | { minutes: number }, strides: number, ctx: StructureContext): Structure`,
    `longStructure(km: number, finishKm: number, ctx: StructureContext): Structure`,
    `raceStructure(distance: RaceDistance, goalPace: number): Structure`,
    `goalPaceOf(distance: RaceDistance, goalSeconds: number): number`,
    `estimate(structure: Structure, zones: Zones): { distance_km: number; est_minutes: number }`

  Structures follow §6.4's steering table: easy running by the HR cap (plus the E range
  outdoors); the 3×10 family and 4×4 by their HR band, with a guide pace outdoors or a starting
  belt speed on the treadmill; race pace, long finish and the time trial by pace (belt speed on
  the treadmill). With no HR known, every target falls back to pace. Each repeat ends with its
  recovery, as the owner's own structured workouts do (spike §8: a RECOVERY lap follows every
  rep, the last one included). Work reps of a repeat all share one step: Garmin gives them one
  `wktStepIndex` (spike §8), which Wave 3's shape detection relies on.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/catalogue.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    LONG_FINISH_KM, MAIN_SETS, MAINTENANCE_SETS, PEAK_RACE_PACE_STEPS, maintenanceChoice, raceWeekChoices,
    type MainSetId, type WeekChoice,
} from './catalogue'
import { FOUR_BY_FOUR_BAND_MAX_S, GOAL_PACE_MAX_M, SUB_THRESHOLD_MAX_S } from './constants'
import { raceWeeks } from './phases'

const label = (c: WeekChoice) => (c.quality === null ? null : 'set' in c.quality ? c.quality.set : c.quality.kind)

describe('the catalogue respects the caps per session', () => {
    it('holds sub-threshold time to 30 minutes, which 3×10 reaches exactly', () => {
        for (const set of Object.values(MAIN_SETS).filter(s => s.kind === 'tempo')) {
            expect(set.reps * set.work_s!).toBeLessThanOrEqual(SUB_THRESHOLD_MAX_S)
        }
        expect(MAIN_SETS.tempo_3x10.reps * MAIN_SETS.tempo_3x10.work_s!).toBe(SUB_THRESHOLD_MAX_S)
    })

    it('holds 4×4-band time to 18 minutes; 4×4 is 16', () => {
        for (const set of Object.values(MAIN_SETS).filter(s => s.kind === 'intervals')) {
            expect(set.reps * set.work_s!).toBeLessThanOrEqual(FOUR_BY_FOUR_BAND_MAX_S)
        }
        expect(MAIN_SETS.intervals_4x4.reps * MAIN_SETS.intervals_4x4.work_s!).toBe(16 * 60)
    })

    it('makes each distance\'s last race-pace step its goal-pace cap', () => {
        for (const distance of ['half', '10k', '5k'] as const) {
            const steps = PEAK_RACE_PACE_STEPS[distance]
            for (const id of steps) expect(MAIN_SETS[id].reps * MAIN_SETS[id].work_m!).toBeLessThanOrEqual(GOAL_PACE_MAX_M[distance])
            const last = MAIN_SETS[steps[steps.length - 1]]
            expect(last.reps * last.work_m!).toBe(GOAL_PACE_MAX_M[distance])
        }
        expect(Math.max(...LONG_FINISH_KM) * 1000).toBeLessThanOrEqual(GOAL_PACE_MAX_M.half)
    })

    it('jogs 2 min between 3×10 reps and 3 min between 4×4 reps', () => {
        expect(MAIN_SETS.tempo_3x10).toEqual({ kind: 'tempo', reps: 3, work_s: 600, recover_s: 120 })
        expect(MAIN_SETS.intervals_4x4).toEqual({ kind: 'intervals', reps: 4, work_s: 240, recover_s: 180 })
        expect(MAIN_SETS.rp_half_2x3k).toEqual({ kind: 'race_pace', reps: 2, work_m: 3000, recover_s: 180 })
        expect(MAIN_SETS.rp_10k_5x1500).toEqual({ kind: 'race_pace', reps: 5, work_m: 1500, recover_s: 120 })
        expect(MAIN_SETS.rp_5k_6x800).toEqual({ kind: 'race_pace', reps: 6, work_m: 800, recover_s: 120 })
        expect(MAIN_SETS.rp_taper_3x1k).toEqual({ kind: 'race_pace', reps: 3, work_m: 1000, recover_s: 120 })
    })
})

describe('raceWeekChoices', () => {
    it('lays out a half plan that starts before winter', () => {
        const weeks = raceWeeks('half', '2026-11-23', '2027-04-11')
        const choices = raceWeekChoices(weeks, 'half', '2026-11-10')
        expect(choices.map(label)).toEqual([
            // base: tempo ramps 3×6 → 3×8 → 3×10, intervals 3×4 → 4×4; cutbacks (weeks 4 and 8) fall back one step
            'tempo_3x6', 'intervals_3x4', 'tempo_3x8', 'intervals_3x4',
            'tempo_3x10', 'intervals_4x4', 'tempo_3x10', 'intervals_3x4',
            // build: 3×10 and 4×4; the week-12 cutback runs 3×4
            'tempo_3x10', 'intervals_4x4', 'tempo_3x10', 'intervals_3x4', 'tempo_3x10', 'intervals_4x4',
            // peak: race pace alternating with 3×10
            'rp_half_2x3k', 'tempo_3x10', 'rp_half_3x3k', 'tempo_3x10',
            // taper week −1, race week, recovery
            'rp_taper_3x1k', 'race', null,
        ])
        expect(choices.map(c => (c.long.kind === 'long_finish' ? c.long.finish_km : 0)))
            .toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 3, 0, 5, 0, 0, 0])
    })

    it('places a time trial in the first outdoor week after winter and again once the anchor is 8 weeks old', () => {
        const weeks = raceWeeks('10k', '2027-03-01', '2027-06-27')
        const choices = raceWeekChoices(weeks, '10k', '2026-12-20')
        expect(choices.map(label)).toEqual([
            'time_trial', 'intervals_3x4', 'tempo_3x6', 'intervals_3x4', 'tempo_3x8', 'intervals_4x4',
            'tempo_3x10', 'intervals_3x4', 'tempo_3x10', 'time_trial', 'tempo_3x10', 'intervals_3x4',
            'rp_10k_5x1500', 'intervals_4x4', 'rp_10k_4x2k', 'intervals_4x4',
            'race', null,
        ])
    })

    it('never places a time trial in winter, peak or taper', () => {
        const weeks = raceWeeks('5k', '2026-11-23', '2027-03-14')
        const choices = raceWeekChoices(weeks, '5k', '2026-01-01')
        weeks.forEach((week, i) => {
            if (choices[i].quality?.kind === 'time_trial') {
                expect(week.season).toBe('summer')
                expect(['base', 'build']).toContain(week.phase)
            }
        })
        expect(choices.filter(c => c.quality?.kind === 'time_trial')).toHaveLength(1)
        expect(label(choices[0])).toBe('time_trial')
    })
})

describe('maintenanceChoice', () => {
    it('alternates the lighter sessions in a distance block', () => {
        expect([0, 1, 2, 3].map(p => maintenanceChoice('distance', p))).toEqual([
            { kind: 'tempo', set: 'tempo_2x10' },
            { kind: 'intervals', set: 'intervals_3x4' },
            { kind: 'tempo', set: 'tempo_2x10' },
            { kind: 'intervals', set: 'intervals_3x4' },
        ])
    })

    it('alternates the full sessions in a pace block and ends it with a time trial', () => {
        expect([0, 1, 2, 3].map(p => maintenanceChoice('pace', p))).toEqual([
            { kind: 'tempo', set: 'tempo_3x10' },
            { kind: 'intervals', set: 'intervals_4x4' },
            { kind: 'tempo', set: 'tempo_3x10' },
            { kind: 'time_trial' },
        ])
        const sets: readonly MainSetId[] = MAINTENANCE_SETS.pace
        expect(sets).toEqual(['tempo_3x10', 'intervals_4x4'])
    })
})
```

`src/utils/running/plan/structure.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    easyStructure, estimate, goalPaceOf, longStructure, qualityStructure, raceStructure, timeTrialStructure,
    type StructureContext,
} from './structure'
import { buildZones } from './zones'

const zones = buildZones(50, { max: 190, rest: 50, lthr: 172 })
const outdoor: StructureContext = { zones, environment: 'outdoor', vdot: 50, goalPace: 270 }
const treadmill: StructureContext = { ...outdoor, environment: 'treadmill' }
const noHr: StructureContext = { ...outdoor, zones: buildZones(50, { max: null, rest: null, lthr: null }) }

describe('qualityStructure', () => {
    it('steers 4×4 outdoors by its HR band with Daniels\' I pace as the guide', () => {
        expect(qualityStructure('intervals_4x4', outdoor)).toEqual({
            segments: [
                { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 153 }] },
                {
                    label: 'Main', repeat: 4, steps: [
                        { kind: 'work', seconds: 240, hr_range: [170, 180], pace_s_per_km: [230, 230] },
                        { kind: 'recover', seconds: 180 },
                    ],
                },
                { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 153 }] },
            ],
        })
    })

    it('gives the treadmill a 1% incline, a starting belt speed and a jog speed', () => {
        expect(qualityStructure('intervals_4x4', treadmill).segments[1]).toEqual({
            label: 'Main', repeat: 4, steps: [
                { kind: 'work', seconds: 240, incline_pct: 1, hr_range: [170, 180], speed_kmh: 15.7 },
                { kind: 'recover', seconds: 180, speed_kmh: 10.2, incline_pct: 1 },
            ],
        })
    })

    it('steers the 3×10 family by the sub-threshold band with a 2 min jog', () => {
        expect(qualityStructure('tempo_3x10', outdoor).segments[1]).toEqual({
            label: 'Main', repeat: 3, steps: [
                { kind: 'work', seconds: 600, hr_range: [158, 167], pace_s_per_km: [255, 255] },
                { kind: 'recover', seconds: 120 },
            ],
        })
    })

    it('falls back to the T and I pace ranges without HR', () => {
        expect(qualityStructure('tempo_3x10', noHr).segments[1].steps[0]).toEqual({ kind: 'work', seconds: 600, pace_s_per_km: [255, 268] })
        expect(qualityStructure('intervals_4x4', noHr).segments[1].steps[0]).toEqual({ kind: 'work', seconds: 240, pace_s_per_km: [230, 236] })
        expect(qualityStructure('tempo_3x10', noHr).segments[0].steps[0]).toEqual({ kind: 'warmup', distance_m: 2000, pace_s_per_km: [294, 352] })
    })

    it('steers race pace by the goal pace, as a belt speed on the treadmill', () => {
        expect(qualityStructure('rp_half_2x3k', outdoor).segments[1]).toEqual({
            label: 'Main', repeat: 2, steps: [
                { kind: 'work', distance_m: 3000, pace_s_per_km: [270, 270] },
                { kind: 'recover', seconds: 180 },
            ],
        })
        expect(qualityStructure('rp_half_2x3k', treadmill).segments[1].steps[0])
            .toEqual({ kind: 'work', distance_m: 3000, speed_kmh: 13.3, incline_pct: 1 })
    })

    it('refuses race pace without a goal pace', () => {
        expect(() => qualityStructure('rp_5k_5x1k', { ...outdoor, goalPace: null })).toThrow('needs a goal pace')
    })
})

describe('the other structures', () => {
    it('adds 6 × 20 s strides after an easy run', () => {
        expect(easyStructure({ km: 6 }, 6, outdoor)).toEqual({
            segments: [
                { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 153, pace_s_per_km: [294, 352] }] },
                { label: 'Strides', repeat: 6, steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
            ],
        })
    })

    it('steers treadmill easy running by the HR cap only', () => {
        expect(easyStructure({ minutes: 30 }, 0, treadmill)).toEqual({
            segments: [{ label: 'Main', steps: [{ kind: 'steady', seconds: 1800, incline_pct: 1, hr_max: 153 }] }],
        })
    })

    it('runs a long finish\'s last kilometres at goal pace', () => {
        expect(longStructure(14, 3, outdoor)).toEqual({
            segments: [{
                label: 'Main', steps: [
                    { kind: 'steady', distance_m: 11000, hr_max: 153, pace_s_per_km: [294, 352] },
                    { kind: 'work', distance_m: 3000, pace_s_per_km: [270, 270] },
                ],
            }],
        })
        expect(longStructure(12, 0, outdoor).segments[0].steps).toHaveLength(1)
    })

    it('targets the 5K pace predicted at today\'s VDOT in a time trial', () => {
        expect(timeTrialStructure(outdoor).segments[1]).toEqual({ label: 'Main', steps: [{ kind: 'work', distance_m: 5000, pace_s_per_km: [239, 239] }] })
        expect(timeTrialStructure(treadmill).segments[1].steps[0]).toEqual({ kind: 'work', distance_m: 5000, speed_kmh: 15.1, incline_pct: 1 })
    })

    it('makes the race its distance at goal pace', () => {
        expect(raceStructure('half', 270)).toEqual({
            segments: [{ label: 'Main', steps: [{ kind: 'work', distance_m: 21097.5, pace_s_per_km: [270, 270] }] }],
        })
        expect(goalPaceOf('half', 5700)).toBe(270)
        expect(goalPaceOf('10k', 2600)).toBe(260)
    })
})

describe('estimate', () => {
    it('sizes quality runs from their steps', () => {
        expect(estimate(qualityStructure('tempo_3x10', outdoor), zones)).toEqual({ distance_km: 11.67, est_minutes: 55 })
        expect(estimate(qualityStructure('intervals_4x4', outdoor), zones)).toEqual({ distance_km: 9.9, est_minutes: 47 })
        expect(estimate(qualityStructure('intervals_4x4', treadmill), zones)).toEqual({ distance_km: 9.73, est_minutes: 47 })
        expect(estimate(timeTrialStructure(outdoor), zones)).toEqual({ distance_km: 8.5, est_minutes: 39 })
    })

    it('counts strides as time but not distance', () => {
        expect(estimate(easyStructure({ km: 6 }, 6, outdoor), zones)).toEqual({ distance_km: 6, est_minutes: 38 })
    })

    it('converts minutes to kilometres at the middle of E', () => {
        expect(estimate(easyStructure({ minutes: 30 }, 4, outdoor), zones)).toEqual({ distance_km: 5.57, est_minutes: 34 })
        expect(estimate(longStructure(14, 3, outdoor), zones)).toEqual({ distance_km: 14, est_minutes: 73 })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/catalogue.test.ts src/utils/running/plan/structure.test.ts`
Expected: FAIL, because `./catalogue` and `./structure` cannot be resolved.

- [ ] **Step 3: Write both modules**

`src/utils/running/plan/catalogue.ts`:

```ts
import { INTERVALS_RECOVER_S, TEMPO_RECOVER_S, TIME_TRIAL_ANCHOR_AGE_DAYS } from './constants'
import { daysBetween, isSlot3Return } from './season'
import type { PlanWeek, RaceDistance } from './types'

/**
 * The quality catalogue and the weekly choice of sessions (running plan spec
 * §6.6, §6.9). Pure. Sizes are fixed once a session reaches full size;
 * progress shows as pace at the same HR, never as more reps.
 */

export type MainSetId =
    | 'tempo_3x6' | 'tempo_3x8' | 'tempo_3x10' | 'tempo_2x10'
    | 'intervals_3x4' | 'intervals_4x4'
    | 'rp_half_2x3k' | 'rp_half_3x3k' | 'rp_half_2x5k'
    | 'rp_10k_5x1500' | 'rp_10k_4x2k'
    | 'rp_5k_6x800' | 'rp_5k_5x1k'
    | 'rp_taper_3x1k'

export type MainSet = {
    kind: 'tempo' | 'intervals' | 'race_pace'
    reps: number
    /** A rep is timed (tempo, intervals) or measured (race pace). */
    work_s?: number
    work_m?: number
    recover_s: number
}

const tempo = (reps: number, minutes: number): MainSet => ({ kind: 'tempo', reps, work_s: minutes * 60, recover_s: TEMPO_RECOVER_S })
const intervals = (reps: number): MainSet => ({ kind: 'intervals', reps, work_s: 240, recover_s: INTERVALS_RECOVER_S })
const racePace = (reps: number, metres: number, recoverS: number): MainSet => ({ kind: 'race_pace', reps, work_m: metres, recover_s: recoverS })

export const MAIN_SETS: Record<MainSetId, MainSet> = {
    tempo_3x6: tempo(3, 6),
    tempo_3x8: tempo(3, 8),
    tempo_3x10: tempo(3, 10),
    tempo_2x10: tempo(2, 10),
    intervals_3x4: intervals(3),
    intervals_4x4: intervals(4),
    rp_half_2x3k: racePace(2, 3000, 180),
    rp_half_3x3k: racePace(3, 3000, 180),
    rp_half_2x5k: racePace(2, 5000, 180),
    rp_10k_5x1500: racePace(5, 1500, 120),
    rp_10k_4x2k: racePace(4, 2000, 120),
    rp_5k_6x800: racePace(6, 800, 120),
    rp_5k_5x1k: racePace(5, 1000, 120),
    rp_taper_3x1k: racePace(3, 1000, 120),
}

export const BASE_TEMPO_STEPS: readonly MainSetId[] = ['tempo_3x6', 'tempo_3x8', 'tempo_3x10']
export const BASE_INTERVALS_STEPS: readonly MainSetId[] = ['intervals_3x4', 'intervals_4x4']
export const PEAK_RACE_PACE_STEPS: Record<RaceDistance, readonly MainSetId[]> = {
    half: ['rp_half_2x3k', 'rp_half_3x3k', 'rp_half_2x5k'],
    '10k': ['rp_10k_5x1500', 'rp_10k_4x2k'],
    '5k': ['rp_5k_6x800', 'rp_5k_5x1k'],
}
/** What race pace alternates with in peak. */
export const PEAK_ALTERNATE: Record<RaceDistance, MainSetId> = { half: 'tempo_3x10', '10k': 'intervals_4x4', '5k': 'intervals_4x4' }
/** A cutback falls back one step; the fixed sessions fall to 2×10 and 3×4; the first steps are the floor. */
export const CUTBACK_FALLBACK: Partial<Record<MainSetId, MainSetId>> = {
    tempo_3x6: 'tempo_3x6',
    tempo_3x8: 'tempo_3x6',
    tempo_3x10: 'tempo_2x10',
    tempo_2x10: 'tempo_2x10',
    intervals_3x4: 'intervals_3x4',
    intervals_4x4: 'intervals_3x4',
}
/** Maintenance blocks (§6.9): a distance block's lighter sessions, a pace block's full ones. */
export const MAINTENANCE_SETS = {
    distance: ['tempo_2x10', 'intervals_3x4'],
    pace: ['tempo_3x10', 'intervals_4x4'],
} as const

/** Long-finish goal-pace distances in peak, half only: 3 km, then 5 km. */
export const LONG_FINISH_KM: readonly number[] = [3, 5]

export type QualityChoice =
    | { kind: 'tempo' | 'intervals' | 'race_pace'; set: MainSetId }
    | { kind: 'time_trial' }
    | { kind: 'race' }
export type LongChoice = { kind: 'long' } | { kind: 'long_finish'; finish_km: number }
export type WeekChoice = { quality: QualityChoice | null; long: LongChoice }

function fallback(set: MainSetId, cutback: boolean): MainSetId {
    return cutback ? (CUTBACK_FALLBACK[set] ?? set) : set
}

function choose(set: MainSetId): QualityChoice {
    return { kind: MAIN_SETS[set].kind, set }
}

/**
 * Slot 1 and slot 2's kind for every week of a race plan, in order.
 * - Main sets alternate week to week within a phase: tempo first in base and
 *   build, race pace first in peak (plan decision D8).
 * - A ramp grows one step each time its kind recurs, cutback weeks excluded.
 * - A 5K time trial replaces the quality run in an outdoor base or build week
 *   that is the first after winter, or whose anchor is more than 8 weeks
 *   old; a trial counts as the new anchor for the weeks after it.
 */
export function raceWeekChoices(weeks: readonly PlanWeek[], distance: RaceDistance, anchorDate: string): WeekChoice[] {
    const raceWeek = weeks.filter(w => w.phase === 'taper').at(-1)?.week_start
    let anchor = anchorDate
    let phase: PlanWeek['phase'] | null = null
    let position = 0
    let tempoCount = 0
    let intervalsCount = 0
    let racePaceCount = 0
    let finishCount = 0

    return weeks.map(week => {
        if (week.phase !== phase) {
            phase = week.phase
            position = 0
            tempoCount = 0
            intervalsCount = 0
            racePaceCount = 0
            finishCount = 0
        }
        const even = position % 2 === 0
        position += 1

        if (week.phase === 'recovery') return { quality: null, long: { kind: 'long' } }
        if (week.phase === 'taper') {
            return { quality: week.week_start === raceWeek ? { kind: 'race' } : choose('rp_taper_3x1k'), long: { kind: 'long' } }
        }

        if ((week.phase === 'base' || week.phase === 'build') && week.season === 'summer'
            && (isSlot3Return(week.week_start) || daysBetween(anchor, week.week_start) > TIME_TRIAL_ANCHOR_AGE_DAYS)) {
            anchor = week.week_start
            return { quality: { kind: 'time_trial' }, long: { kind: 'long' } }
        }

        if (week.phase === 'base') {
            if (even) {
                const set = BASE_TEMPO_STEPS[Math.min(tempoCount, BASE_TEMPO_STEPS.length - 1)]
                if (!week.cutback) tempoCount += 1
                return { quality: choose(fallback(set, week.cutback)), long: { kind: 'long' } }
            }
            const set = BASE_INTERVALS_STEPS[Math.min(intervalsCount, BASE_INTERVALS_STEPS.length - 1)]
            if (!week.cutback) intervalsCount += 1
            return { quality: choose(fallback(set, week.cutback)), long: { kind: 'long' } }
        }

        if (week.phase === 'build') {
            return { quality: choose(fallback(even ? 'tempo_3x10' : 'intervals_4x4', week.cutback)), long: { kind: 'long' } }
        }

        // Peak: race pace on even weeks, long_finish on odd weeks (half only).
        if (even) {
            const steps = PEAK_RACE_PACE_STEPS[distance]
            const set = steps[Math.min(racePaceCount, steps.length - 1)]
            racePaceCount += 1
            return { quality: choose(set), long: { kind: 'long' } }
        }
        if (distance === 'half') {
            const finish_km = LONG_FINISH_KM[Math.min(finishCount, LONG_FINISH_KM.length - 1)]
            finishCount += 1
            return { quality: choose(PEAK_ALTERNATE[distance]), long: { kind: 'long_finish', finish_km } }
        }
        return { quality: choose(PEAK_ALTERNATE[distance]), long: { kind: 'long' } }
    })
}

/** A maintenance week's quality run: positions 0 and 2 tempo, 1 intervals; position 3 is the cutback. */
export function maintenanceChoice(block: 'distance' | 'pace', position: number): QualityChoice {
    if (block === 'pace' && position === 3) return { kind: 'time_trial' }
    const sets = MAINTENANCE_SETS[block]
    const set = sets[position % 2]
    return choose(fallback(set, position === 3))
}
```

`src/utils/running/plan/structure.ts`:

```ts
import { COOLDOWN_M, RACE_DISTANCE_M, STRIDE_RECOVER_S, STRIDE_S, TIME_TRIAL_M, TREADMILL_INCLINE_PCT, WARMUP_M } from './constants'
import { MAIN_SETS, type MainSetId } from './catalogue'
import type { Environment, RaceDistance, Segment, Step, Structure } from './types'
import { easyMidPace, predictSeconds } from './vdot'
import { beltSpeed, type Zones } from './zones'

/**
 * Workout structures (running plan spec §6.8) and their size estimates. Pure.
 * How each session is steered follows §6.4's table: easy running by the HR
 * cap (plus the E range outdoors), the 3×10 family and 4×4 by their HR band
 * (plus a guide pace or a starting belt speed), and race pace, long finish
 * and the time trial by pace (belt speed on the treadmill).
 */

export type StructureContext = {
    zones: Zones
    environment: Environment
    vdot: number
    /** Goal pace in s/km; null for a maintenance plan. */
    goalPace: number | null
}

const treadmill = (ctx: StructureContext): Partial<Step> =>
    ctx.environment === 'treadmill' ? { incline_pct: TREADMILL_INCLINE_PCT } : {}

/** An easy step: the HR cap, or the E range when no HR is known. Outdoors the steady part of a run adds the E range. */
function easyStep(kind: Step['kind'], amount: Partial<Step>, ctx: StructureContext, withPace: boolean): Step {
    const cap = ctx.zones.hr.easy_cap
    const step: Step = { kind, ...amount, ...treadmill(ctx) }
    if (cap !== null) step.hr_max = cap
    if (ctx.environment === 'outdoor' && (withPace || cap === null)) step.pace_s_per_km = [...ctx.zones.paces.E]
    if (ctx.environment === 'treadmill' && cap === null) step.speed_kmh = beltSpeed(easyMidPace(ctx.zones.paces))
    return step
}

function warmup(ctx: StructureContext): Segment {
    return { label: 'Warm-up', steps: [easyStep('warmup', { distance_m: WARMUP_M }, ctx, false)] }
}

function cooldown(ctx: StructureContext): Segment {
    return { label: 'Cool-down', steps: [easyStep('cooldown', { distance_m: COOLDOWN_M }, ctx, false)] }
}

/** A jog between reps: nothing outdoors, the slow end of E as a belt speed on the treadmill. */
function jog(seconds: number, ctx: StructureContext): Step {
    return ctx.environment === 'treadmill'
        ? { kind: 'recover', seconds, speed_kmh: beltSpeed(ctx.zones.paces.E[1]), incline_pct: TREADMILL_INCLINE_PCT }
        : { kind: 'recover', seconds }
}

/** A step held at one pace: a pace target outdoors, a belt speed on the treadmill. */
function atPace(step: Step, pace: number, ctx: StructureContext): Step {
    return ctx.environment === 'treadmill'
        ? { ...step, speed_kmh: beltSpeed(pace), incline_pct: TREADMILL_INCLINE_PCT }
        : { ...step, pace_s_per_km: [pace, pace] }
}

function hrWork(set: MainSetId, ctx: StructureContext): Step {
    const main = MAIN_SETS[set]
    const family = main.kind === 'tempo' ? 'tempo' : 'intervals'
    const band = ctx.zones.hr[family]
    const step: Step = { kind: 'work', seconds: main.work_s, ...treadmill(ctx) }
    if (band === null) {
        step.pace_s_per_km = [...(family === 'tempo' ? ctx.zones.paces.T : ctx.zones.paces.I)]
        return step
    }
    step.hr_range = [...band]
    const guide = ctx.zones.guides[family][ctx.environment].pace
    if (ctx.environment === 'treadmill') step.speed_kmh = beltSpeed(guide)
    else step.pace_s_per_km = [guide, guide]
    return step
}

export function qualityStructure(set: MainSetId, ctx: StructureContext): Structure {
    const main = MAIN_SETS[set]
    let work: Step
    if (main.kind === 'race_pace') {
        if (ctx.goalPace === null) throw new Error(`race pace session ${set} needs a goal pace`)
        work = atPace({ kind: 'work', distance_m: main.work_m }, ctx.goalPace, ctx)
    } else {
        work = hrWork(set, ctx)
    }
    return {
        segments: [
            warmup(ctx),
            { label: 'Main', repeat: main.reps, steps: [work, jog(main.recover_s, ctx)] },
            cooldown(ctx),
        ],
    }
}

/** 2 km easy, 5 km all-out, 1.5 km easy; the target is the 5K pace predicted at today's VDOT. */
export function timeTrialStructure(ctx: StructureContext): Structure {
    const pace = Math.round(predictSeconds(ctx.vdot, TIME_TRIAL_M) / (TIME_TRIAL_M / 1000))
    return {
        segments: [
            warmup(ctx),
            { label: 'Main', steps: [atPace({ kind: 'work', distance_m: TIME_TRIAL_M }, pace, ctx)] },
            cooldown(ctx),
        ],
    }
}

/** A steady easy run by distance or by minutes, with optional strides after it. */
export function easyStructure(amount: { km: number } | { minutes: number }, strides: number, ctx: StructureContext): Structure {
    const size = 'km' in amount ? { distance_m: Math.round(amount.km * 1000) } : { seconds: amount.minutes * 60 }
    const segments: Segment[] = [{ label: 'Main', steps: [easyStep('steady', size, ctx, true)] }]
    if (strides > 0) {
        segments.push({
            label: 'Strides',
            repeat: strides,
            steps: [{ kind: 'work', seconds: STRIDE_S, ...treadmill(ctx) }, { kind: 'recover', seconds: STRIDE_RECOVER_S, ...treadmill(ctx) }],
        })
    }
    return { segments }
}

/** A long run; a long finish runs its last `finishKm` at goal pace. */
export function longStructure(km: number, finishKm: number, ctx: StructureContext): Structure {
    const total = Math.round(km * 1000)
    if (finishKm <= 0) return { segments: [{ label: 'Main', steps: [easyStep('steady', { distance_m: total }, ctx, true)] }] }
    if (ctx.goalPace === null) throw new Error('a long finish needs a goal pace')
    const finish = Math.round(finishKm * 1000)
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

/** The race: its distance at goal pace, always outdoors. */
export function raceStructure(distance: RaceDistance, goalPace: number): Structure {
    return { segments: [{ label: 'Main', steps: [{ kind: 'work', distance_m: RACE_DISTANCE_M[distance], pace_s_per_km: [goalPace, goalPace] }] }] }
}

/** The goal pace in whole seconds per km. */
export function goalPaceOf(distance: RaceDistance, goalSeconds: number): number {
    return Math.round(goalSeconds / (RACE_DISTANCE_M[distance] / 1000))
}

function stepPace(step: Step, easyPace: number): number {
    if (step.pace_s_per_km) return Math.round((step.pace_s_per_km[0] + step.pace_s_per_km[1]) / 2)
    if (step.speed_kmh) return 3600 / step.speed_kmh
    return easyPace
}

/**
 * Distance and duration of a structure (plan decision D7). Timed steps are
 * converted at the step's own pace, else at the middle of E. Strides add
 * time but no distance, so an easy run's distance is its steady part.
 */
export function estimate(structure: Structure, zones: Zones): { distance_km: number; est_minutes: number } {
    const easyPace = easyMidPace(zones.paces)
    let metres = 0
    let seconds = 0
    for (const segment of structure.segments) {
        const repeat = segment.repeat ?? 1
        for (const step of segment.steps) {
            const pace = stepPace(step, easyPace)
            const stepSeconds = step.seconds ?? ((step.distance_m ?? 0) / 1000) * pace
            const stepMetres = step.distance_m ?? (segment.label === 'Strides' ? 0 : ((step.seconds ?? 0) / pace) * 1000)
            seconds += stepSeconds * repeat
            metres += stepMetres * repeat
        }
    }
    return { distance_km: Math.round(metres / 10) / 100, est_minutes: Math.round(seconds / 60) }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/catalogue.test.ts src/utils/running/plan/structure.test.ts`
Expected: PASS, 23 tests (9 and 14).

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/catalogue.ts src/utils/running/plan/catalogue.test.ts src/utils/running/plan/structure.ts src/utils/running/plan/structure.test.ts
printf 'feat(running): quality catalogue, weekly session choice, workout structures\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 8: Rendering titles and notes

**Files:**
- Create: `src/utils/running/plan/render.ts`, `render.test.ts`

**Interfaces:**
- Consumes: Task 6's `Zones`; Task 7's structure builders (tests only).
- Produces:
  - `TITLE_MAX = 60`, `NOTES_MAX = 400`
  - `type RenderableWorkout = { kind: WorkoutKind; environment: Environment; structure: Structure }`
  - `formatPace(secondsPerKm: number): string`, `renderTitle(workout: RenderableWorkout): string`,
    `renderNotes(workout: RenderableWorkout, zones: Zones): string`,
    `renderWorkout(workout: RenderableWorkout, zones: Zones): { title: string; notes: string }`

  The first two tests rebuild §6.8's own example by hand (a 152 bpm cap, a 171–180 band, 4:25/km
  last time, 13.6 and 8.0 km/h) and pin both example notes word for word. Those numbers are
  illustrative: §6.4's reference inputs (190/50/172) give a 153 bpm cap and a 170–180 band (D5),
  which the other tests pin. `zones` supplies the guide's provenance, "Guide pace: …" for Daniels'
  and "Last time: … at that HR." once Wave 3 measures it.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/render.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { formatPace, renderWorkout, NOTES_MAX, TITLE_MAX } from './render'
import { easyStructure, longStructure, qualityStructure, raceStructure, timeTrialStructure, type StructureContext } from './structure'
import type { Structure } from './types'
import { buildZones } from './zones'

const zones = buildZones(50, { max: 190, rest: 50, lthr: 172 })
const outdoor: StructureContext = { zones, environment: 'outdoor', vdot: 50, goalPace: 270 }
const treadmill: StructureContext = { ...outdoor, environment: 'treadmill' }

/** §6.8's own example, built by hand: a 152 bpm cap, a 171–180 band, 4:25/km last time. */
const specZones = { ...zones, guides: { ...zones.guides, intervals: { outdoor: { pace: 265, source: 'last_time' as const }, treadmill: { pace: 265, source: 'last_time' as const } } } }
const specOutdoor: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [171, 180], pace_s_per_km: [265, 265] }, { kind: 'recover', seconds: 180 }] },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152 }] },
    ],
}
const specTreadmill: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152, incline_pct: 1 }] },
        { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [171, 180], speed_kmh: 13.6, incline_pct: 1 }, { kind: 'recover', seconds: 180, speed_kmh: 8, incline_pct: 1 }] },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152, incline_pct: 1 }] },
    ],
}

describe('renderWorkout: the spec\'s examples', () => {
    it('renders §6.8\'s outdoor 4×4 word for word', () => {
        expect(renderWorkout({ kind: 'intervals', environment: 'outdoor', structure: specOutdoor }, specZones)).toEqual({
            title: '4×4 min',
            notes: '2 km easy (≤ 152 bpm). 4 × 4 min at 171–180 bpm, 3 min easy jog. 1.5 km easy. Last time: 4:25/km at that HR.',
        })
    })

    it('renders §6.8\'s treadmill 4×4 word for word', () => {
        expect(renderWorkout({ kind: 'intervals', environment: 'treadmill', structure: specTreadmill }, specZones)).toEqual({
            title: '4×4 min',
            notes: 'Treadmill, 1% incline. 2 km easy (≤ 152 bpm). 4 × 4 min at 171–180 bpm (start at 13.6 km/h, adjust to HR), 3 min at 8.0 km/h. 1.5 km easy.',
        })
    })
})

describe('renderWorkout: every kind', () => {
    const render = (kind: Parameters<typeof renderWorkout>[0]['kind'], structure: Structure, ctx = outdoor) =>
        renderWorkout({ kind, environment: ctx.environment, structure }, zones)

    it('names Daniels\' guide pace until a session exists', () => {
        expect(render('tempo', qualityStructure('tempo_3x10', outdoor))).toEqual({
            title: '3×10 min',
            notes: '2 km easy (≤ 153 bpm). 3 × 10 min at 158–167 bpm, 2 min easy jog. 1.5 km easy. Guide pace: 4:15/km.',
        })
    })

    it('renders race pace outdoors and on the treadmill', () => {
        expect(render('race_pace', qualityStructure('rp_5k_6x800', outdoor))).toEqual({
            title: '6×800 m at goal pace',
            notes: '2 km easy (≤ 153 bpm). 6 × 800 m at 4:30/km, 2 min easy jog. 1.5 km easy.',
        })
        expect(render('race_pace', qualityStructure('rp_10k_5x1500', treadmill), treadmill)).toEqual({
            title: '5×1.5 km at goal pace',
            notes: 'Treadmill, 1% incline. 2 km easy (≤ 153 bpm). 5 × 1.5 km at 13.3 km/h, 2 min at 10.2 km/h. 1.5 km easy.',
        })
    })

    it('renders easy, strides, long and long-finish runs', () => {
        expect(render('easy_strides', easyStructure({ km: 6 }, 6, outdoor))).toEqual({
            title: 'Easy 6 km + strides',
            notes: '6 km easy at 4:54–5:52/km (≤ 153 bpm). Then 6 × 20 s strides, 40 s easy between.',
        })
        expect(render('easy', easyStructure({ minutes: 30 }, 0, treadmill), treadmill)).toEqual({
            title: 'Easy 30 min',
            notes: 'Treadmill, 1% incline. 30 min easy (≤ 153 bpm).',
        })
        expect(render('long', longStructure(12.5, 0, outdoor))).toEqual({
            title: 'Long run 12.5 km',
            notes: '12.5 km easy at 4:54–5:52/km (≤ 153 bpm).',
        })
        expect(render('long_finish', longStructure(14, 3, outdoor))).toEqual({
            title: 'Long run 14 km, last 3 km at goal pace',
            notes: '11 km easy at 4:54–5:52/km (≤ 153 bpm), then 3 km at goal pace, 4:30/km.',
        })
    })

    it('tells the treadmill time trial to trust the belt and press lap', () => {
        expect(render('time_trial', timeTrialStructure(treadmill), treadmill)).toEqual({
            title: '5K time trial',
            notes: 'Treadmill, 1% incline. 2 km easy (≤ 153 bpm). 5 km all-out (start at 15.1 km/h). 1.5 km easy. Run 5.0 km by the treadmill\'s display and press lap at the start and the end.',
        })
        expect(render('time_trial', timeTrialStructure(outdoor)).notes).toBe('2 km easy (≤ 153 bpm). 5 km all-out (aim for 3:59/km). 1.5 km easy.')
    })

    it('renders the race and a recovery run', () => {
        expect(render('race', raceStructure('half', 270))).toEqual({ title: 'Race: half marathon', notes: 'Race day: half marathon at 4:30/km.' })
        expect(render('recovery', easyStructure({ minutes: 40 }, 0, outdoor))).toEqual({
            title: 'Recovery run 40 min',
            notes: '40 min easy at 4:54–5:52/km (≤ 153 bpm).',
        })
    })
})

describe('limits', () => {
    it('formats paces as m:ss', () => {
        expect(formatPace(265)).toBe('4:25')
        expect(formatPace(360)).toBe('6:00')
        expect(formatPace(305)).toBe('5:05')
    })

    it('clamps a title to 60 and notes to 400 characters', () => {
        const long: Structure = { segments: Array.from({ length: 40 }, () => ({ label: 'Cool-down' as const, steps: [{ kind: 'cooldown' as const, distance_m: 1500 }] })) }
        const out = renderWorkout({ kind: 'easy', environment: 'outdoor', structure: long }, zones)
        expect(out.notes).toHaveLength(NOTES_MAX)
        expect(out.notes.endsWith('…')).toBe(true)
        expect(TITLE_MAX).toBe(60)
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/render.test.ts`
Expected: FAIL, because `./render` cannot be resolved.

- [ ] **Step 3: Write `render.ts`**

```ts
import { TREADMILL_INCLINE_PCT } from './constants'
import type { Environment, Segment, Step, Structure, WorkoutKind } from './types'
import type { Zones } from './zones'

/**
 * Title and notes for a workout, rendered from its structure (running plan
 * spec §6.8). Pure. The title is at most 60 characters and the notes at most
 * 400; the Morning Coach copies both onto the planned session (§8).
 */

export const TITLE_MAX = 60
export const NOTES_MAX = 400

export type RenderableWorkout = { kind: WorkoutKind; environment: Environment; structure: Structure }

export function formatPace(secondsPerKm: number): string {
    const m = Math.floor(secondsPerKm / 60)
    const s = Math.round(secondsPerKm - m * 60)
    return `${m}:${String(s).padStart(2, '0')}`
}

function formatKm(km: number): string {
    return Number.isInteger(km) ? String(km) : String(Math.round(km * 10) / 10)
}

function formatDistance(metres: number): string {
    return metres < 1000 ? `${metres} m` : `${formatKm(metres / 1000)} km`
}

function formatAmount(step: Step): string {
    if (step.distance_m !== undefined) return formatDistance(step.distance_m)
    const s = step.seconds ?? 0
    return s % 60 === 0 ? `${s / 60} min` : `${s} s`
}

const speed = (kmh: number) => `${kmh.toFixed(1)} km/h`
const paceText = ([fast, slow]: [number, number]) => (fast === slow ? `${formatPace(fast)}/km` : `${formatPace(fast)}–${formatPace(slow)}/km`)

function raceLabel(metres: number): string {
    return metres === 5000 ? '5K' : metres === 10000 ? '10K' : 'half marathon'
}

function clamp(text: string, max: number): string {
    return text.length <= max ? text : `${text.slice(0, max - 1)}…`
}

const mainOf = (structure: Structure): Segment | undefined => structure.segments.find(s => s.label === 'Main')

export function renderTitle(workout: RenderableWorkout): string {
    const main = mainOf(workout.structure)
    const first = main?.steps[0]
    const hasStrides = workout.structure.segments.some(s => s.label === 'Strides')
    switch (workout.kind) {
        case 'tempo':
        case 'intervals':
            return `${main?.repeat ?? 1}×${(first?.seconds ?? 0) / 60} min`
        case 'race_pace':
            return `${main?.repeat ?? 1}×${formatDistance(first?.distance_m ?? 0)} at goal pace`
        case 'time_trial':
            return '5K time trial'
        case 'race':
            return `Race: ${raceLabel(first?.distance_m ?? 0)}`
        case 'recovery':
            return `Recovery run ${formatAmount(first ?? { kind: 'steady' })}`
        case 'long':
        case 'long_finish': {
            const total = (main?.steps ?? []).reduce((sum, s) => sum + (s.distance_m ?? 0), 0)
            const finish = workout.kind === 'long_finish' ? main?.steps[1]?.distance_m : undefined
            return finish ? `Long run ${formatDistance(total)}, last ${formatDistance(finish)} at goal pace` : `Long run ${formatDistance(total)}`
        }
        default:
            return `Easy ${formatAmount(first ?? { kind: 'steady' })}${hasStrides ? ' + strides' : ''}`
    }
}

/** An easy step's targets: "at E/km (≤ cap bpm)" outdoors; "(≤ cap bpm)" or a belt speed on the treadmill. */
function easyTargets(step: Step): string {
    const parts: string[] = []
    if (step.pace_s_per_km) parts.push(` at ${paceText(step.pace_s_per_km)}`)
    if (step.speed_kmh !== undefined) parts.push(` at ${speed(step.speed_kmh)}`)
    if (step.hr_max !== undefined) parts.push(` (≤ ${step.hr_max} bpm)`)
    return parts.join('')
}

function workPhrase(step: Step): string {
    const amount = formatAmount(step)
    if (step.hr_range) {
        const start = step.speed_kmh !== undefined ? ` (start at ${speed(step.speed_kmh)}, adjust to HR)` : ''
        return `${amount} at ${step.hr_range[0]}–${step.hr_range[1]} bpm${start}`
    }
    if (step.speed_kmh !== undefined) return `${amount} at ${speed(step.speed_kmh)}`
    if (step.pace_s_per_km) return `${amount} at ${paceText(step.pace_s_per_km)}`
    return amount
}

function recoverPhrase(step: Step): string {
    return step.speed_kmh !== undefined ? `${formatAmount(step)} at ${speed(step.speed_kmh)}` : `${formatAmount(step)} easy jog`
}

function mainSentence(workout: RenderableWorkout, main: Segment): string {
    const [first, second] = main.steps
    if (main.repeat !== undefined && second) return `${main.repeat} × ${workPhrase(first)}, ${recoverPhrase(second)}.`
    if (workout.kind === 'race') return `Race day: ${raceLabel(first.distance_m ?? 0)} at ${first.pace_s_per_km ? paceText(first.pace_s_per_km) : 'goal pace'}.`
    if (workout.kind === 'time_trial') {
        const target = first.speed_kmh !== undefined ? ` (start at ${speed(first.speed_kmh)})` : first.pace_s_per_km ? ` (aim for ${paceText(first.pace_s_per_km)})` : ''
        return `${formatAmount(first)} all-out${target}.`
    }
    const steady = `${formatAmount(first)} easy${easyTargets(first)}`
    if (!second) return `${steady}.`
    const finish = second.speed_kmh !== undefined ? speed(second.speed_kmh) : second.pace_s_per_km ? paceText(second.pace_s_per_km) : ''
    return `${steady}, then ${formatAmount(second)} at goal pace, ${finish}.`
}

export function renderNotes(workout: RenderableWorkout, zones: Zones): string {
    const sentences: string[] = []
    if (workout.environment === 'treadmill') sentences.push(`Treadmill, ${TREADMILL_INCLINE_PCT}% incline.`)
    for (const segment of workout.structure.segments) {
        const step = segment.steps[0]
        if (segment.label === 'Warm-up') {
            const target = step.hr_max !== undefined ? ` (≤ ${step.hr_max} bpm)` : step.pace_s_per_km ? ` (${paceText(step.pace_s_per_km)})` : step.speed_kmh !== undefined ? ` (${speed(step.speed_kmh)})` : ''
            sentences.push(`${formatAmount(step)} easy${target}.`)
        } else if (segment.label === 'Cool-down') {
            sentences.push(`${formatAmount(step)} easy.`)
        } else if (segment.label === 'Strides') {
            const rest = segment.steps[1]
            sentences.push(`Then ${segment.repeat ?? 1} × ${formatAmount(step)} strides, ${rest ? formatAmount(rest) : '40 s'} easy between.`)
        } else {
            sentences.push(mainSentence(workout, segment))
        }
    }
    if (workout.kind === 'time_trial' && workout.environment === 'treadmill') {
        sentences.push('Run 5.0 km by the treadmill\'s display and press lap at the start and the end.')
    }
    const work = mainOf(workout.structure)?.steps[0]
    if ((workout.kind === 'tempo' || workout.kind === 'intervals') && workout.environment === 'outdoor' && work?.hr_range) {
        const guide = zones.guides[workout.kind][workout.environment]
        sentences.push(guide.source === 'last_time'
            ? `Last time: ${formatPace(guide.pace)}/km at that HR.`
            : `Guide pace: ${formatPace(guide.pace)}/km.`)
    }
    return sentences.join(' ')
}

export function renderWorkout(workout: RenderableWorkout, zones: Zones): { title: string; notes: string } {
    return { title: clamp(renderTitle(workout), TITLE_MAX), notes: clamp(renderNotes(workout, zones), NOTES_MAX) }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/render.test.ts`
Expected: PASS, 9 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/render.ts src/utils/running/plan/render.test.ts
printf 'feat(running): workout titles and notes rendered from the structure\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 9: Volume

**Files:**
- Create: `src/utils/running/plan/volume.ts`, `volume.test.ts`

**Interfaces:**
- Consumes: Task 4's constants and calendar; Task 5's `PaceZones`.
- Produces:
  - `KM_EPSILON = 1e-6`, `floorHalf(km: number): number`, `clampEasy(km: number): number`
  - `treadmillCapKm(paces: PaceZones): number`
  - `longRunCap(input: { reference: number; peak: number; environment: Environment; treadmillCapKm: number }): number`
  - `rampFactor(weekStart: string): number`
  - `type WeekSizing = { long_km: number; easy_km: number | null }`
  - `sizeProgressingWeek(input: { qualityKm; long; referenceLong; easy; cap }): WeekSizing`
  - `fillEasy(target: number, qualityKm: number, long: number): number`
  - `sizeCutbackWeek(input: { previousKm; previousLong; qualityKm; summer }): WeekSizing`
  - `sizeTaperWeek(input: { peakKm; peakLong; qualityKm; summer }): WeekSizing`
  - `sizeRaceWeek(input: { peakKm; summer; kmOf: (minutes: number, slot: 2 | 3) => number }): { slot2_min: number; slot3_min: number | null }`
  - `volumeInputs(runs: readonly { date: string; km: number }[], today: string): VolumeInputs`

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/volume.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    clampEasy, fillEasy, floorHalf, longRunCap, rampFactor, sizeCutbackWeek, sizeProgressingWeek, sizeRaceWeek,
    sizeTaperWeek, treadmillCapKm, volumeInputs,
} from './volume'
import { paceZones } from './vdot'

describe('long run', () => {
    it('grows by min(+1 km, ×1.10), in half kilometres rounded down', () => {
        expect(longRunCap({ reference: 5, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(5.5)
        expect(longRunCap({ reference: 10, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(11)
        expect(longRunCap({ reference: 12, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(13)
        expect(longRunCap({ reference: 7.5, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(8)
    })

    it('stops at the peak long run', () => {
        expect(longRunCap({ reference: 17.5, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(18)
        expect(longRunCap({ reference: 18, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(18)
        expect(longRunCap({ reference: 11, peak: 11, environment: 'outdoor', treadmillCapKm: 99 })).toBe(11)
    })

    it('stops at 90 minutes at the slow end of E on the treadmill', () => {
        // VDOT 50: E slow is 352 s/km, so 90 min covers 15.34 km.
        const cap = treadmillCapKm(paceZones(50))
        expect(cap).toBeCloseTo(15.34, 2)
        expect(longRunCap({ reference: 15, peak: 18, environment: 'treadmill', treadmillCapKm: cap })).toBe(15)
        expect(longRunCap({ reference: 15, peak: 18, environment: 'outdoor', treadmillCapKm: cap })).toBe(16)
    })
})

describe('easy run and the weekly ramp', () => {
    it('keeps the easy run between 4 and 10 km', () => {
        expect(clampEasy(2.3)).toBe(4)
        expect(clampEasy(6.74)).toBe(6.5)
        expect(clampEasy(13)).toBe(10)
        expect(fillEasy(25, 9.9, 8)).toBe(7)
    })

    it('allows 1.10, or 1.20 in the week slot 3 is added back', () => {
        expect(rampFactor('2027-03-08')).toBe(1.1)
        expect(rampFactor('2027-03-01')).toBe(1.2)
        expect(rampFactor('2026-12-07')).toBe(1.1)
    })

    it('trims the easy run first, then the long run\'s growth', () => {
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: 24 })).toEqual({ long_km: 9, easy_km: 5 })
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: 22 })).toEqual({ long_km: 8, easy_km: 4 })
    })

    it('stops trimming at the minimum sizes', () => {
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: 18 })).toEqual({ long_km: 8, easy_km: 4 })
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: null, cap: 15 })).toEqual({ long_km: 8, easy_km: null })
    })

    it('does not trim the first generated week', () => {
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: null })).toEqual({ long_km: 9, easy_km: 7 })
    })
})

describe('cutback, taper and race week', () => {
    it('drops a cutback week to 75% of the previous week', () => {
        expect(sizeCutbackWeek({ previousKm: 30, previousLong: 12, qualityKm: 8.3, summer: true })).toEqual({ long_km: 9, easy_km: 5 })
        expect(sizeCutbackWeek({ previousKm: 20, previousLong: 6, qualityKm: 8.3, summer: false })).toEqual({ long_km: 5, easy_km: null })
    })

    it('holds the half\'s week −1 to 70% of the peak week', () => {
        expect(sizeTaperWeek({ peakKm: 40, peakLong: 17, qualityKm: 7.61, summer: true })).toEqual({ long_km: 11.5, easy_km: 8.5 })
        expect(sizeTaperWeek({ peakKm: 26, peakLong: 13, qualityKm: 7.61, summer: true })).toEqual({ long_km: 6.5, easy_km: 4 })
    })

    it('fits race week\'s other runs into 50% of the peak week, a minute at a time', () => {
        const kmOf = (minutes: number) => Math.round(((minutes * 60) / 323) * 100) / 100
        expect(sizeRaceWeek({ peakKm: 40, summer: true, kmOf })).toEqual({ slot2_min: 30, slot3_min: 30 })
        expect(sizeRaceWeek({ peakKm: 20, summer: true, kmOf })).toEqual({ slot2_min: 29, slot3_min: 24 })
        expect(sizeRaceWeek({ peakKm: 10, summer: true, kmOf })).toEqual({ slot2_min: 25, slot3_min: 20 })
        expect(sizeRaceWeek({ peakKm: 10, summer: false, kmOf })).toEqual({ slot2_min: 26, slot3_min: null })
    })
})

describe('volumeInputs', () => {
    it('averages the last four complete weeks and finds the longest run in 30 days', () => {
        const runs = [
            { date: '2026-10-18', km: 8 },  // the Sunday before the four weeks
            { date: '2026-10-26', km: 10 },
            { date: '2026-11-02', km: 6 },
            { date: '2026-11-08', km: 12.4 },
            { date: '2026-11-15', km: 5.2 },
            { date: '2026-11-17', km: 7 },  // this week: not complete
        ]
        expect(volumeInputs(runs, '2026-11-19')).toEqual({ recent_weekly_km: 8.4, longest_30d_km: 12.4 })
    })

    it('floors the longest run at 5 km', () => {
        expect(volumeInputs([], '2026-11-19')).toEqual({ recent_weekly_km: 0, longest_30d_km: 5 })
        expect(volumeInputs([{ date: '2026-11-10', km: 3.2 }], '2026-11-19')).toEqual({ recent_weekly_km: 0.8, longest_30d_km: 5 })
    })

    it('rounds down to half kilometres', () => {
        expect(floorHalf(7.49)).toBe(7)
        expect(floorHalf(7.5)).toBe(7.5)
        expect(floorHalf(7.4999999999)).toBe(7.5)
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/volume.test.ts`
Expected: FAIL, because `./volume` cannot be resolved.

- [ ] **Step 3: Write `volume.ts`**

```ts
import {
    CUTBACK_FACTOR, DISTANCE_STEP_KM, EASY_MAX_KM, EASY_MIN_KM, LONG_RAMP, LONG_STEP_KM, LONGEST_DAYS,
    LONGEST_FLOOR_KM, RACE_WEEK_EASY_MIN, RACE_WEEK_EASY_STRIDES_MIN, RACE_WEEK_FACTOR, RECENT_WEEKS,
    TAPER_WEEK_FACTOR, TREADMILL_LONG_MAX_MIN, WEEKLY_RAMP, WEEKLY_RAMP_SLOT3_RETURN,
} from './constants'
import { addDays, addWeeks, isSlot3Return, weekStartOf } from './season'
import type { Environment, VolumeInputs } from './types'
import type { PaceZones } from './vdot'

/**
 * Weekly volume (running plan spec §6.7). Pure. Long and easy runs are sized
 * in half kilometres, rounded down, so a rounded size never passes a cap
 * (plan decision D7). Minimum sizes override every volume ceiling, as §6.7
 * already says of the first week (plan decision D9).
 */

/** Floating-point slack for "≤" between sums of two-decimal distances. */
export const KM_EPSILON = 1e-6

export function floorHalf(km: number): number {
    return Math.floor((km + KM_EPSILON) / DISTANCE_STEP_KM) * DISTANCE_STEP_KM
}

export function clampEasy(km: number): number {
    return Math.min(EASY_MAX_KM, Math.max(EASY_MIN_KM, floorHalf(km)))
}

/** The distance covered in 90 minutes at the slow end of E pace, in km. */
export function treadmillCapKm(paces: PaceZones): number {
    return (TREADMILL_LONG_MAX_MIN * 60) / paces.E[1]
}

/** min(previous + 1 km, 1.10 × reference, peak, treadmill cap), in half kilometres. */
export function longRunCap(input: { reference: number; peak: number; environment: Environment; treadmillCapKm: number }): number {
    const caps = [input.reference + LONG_STEP_KM, LONG_RAMP * input.reference, input.peak]
    if (input.environment === 'treadmill') caps.push(input.treadmillCapKm)
    return floorHalf(Math.min(...caps))
}

/** 1.20 in the week slot 3 is added back, 1.10 otherwise. */
export function rampFactor(weekStart: string): number {
    return isSlot3Return(weekStart) ? WEEKLY_RAMP_SLOT3_RETURN : WEEKLY_RAMP
}

export type WeekSizing = { long_km: number; easy_km: number | null }

/**
 * A progressing week: the easy run takes what the target leaves (race plans)
 * or its own progression (maintenance); then, above the ramp cap, the easy run
 * is trimmed first (to 4 km) and then the long run's growth (to its reference).
 */
export function sizeProgressingWeek(input: {
    qualityKm: number
    long: number
    /** The long run with no growth: the floor the trim stops at. */
    referenceLong: number
    /** The easy run before trimming; null in winter. */
    easy: number | null
    /** The ramp cap; null for the first generated week. */
    cap: number | null
}): WeekSizing {
    let long = input.long
    let easy = input.easy
    if (input.cap === null) return { long_km: long, easy_km: easy }
    const total = () => input.qualityKm + long + (easy ?? 0)
    if (total() > input.cap + KM_EPSILON && easy !== null) {
        easy = Math.max(EASY_MIN_KM, floorHalf(input.cap - input.qualityKm - long))
    }
    if (total() > input.cap + KM_EPSILON) {
        long = Math.max(Math.min(input.referenceLong, long), floorHalf(input.cap - input.qualityKm - (easy ?? 0)))
    }
    return { long_km: long, easy_km: easy }
}

/** The easy run that fills a target: at least 4 km, at most 10. */
export function fillEasy(target: number, qualityKm: number, long: number): number {
    return clampEasy(target - qualityKm - long)
}

/** A cutback week: 75% of the previous week's volume, the long run at 75% of the previous one. */
export function sizeCutbackWeek(input: { previousKm: number; previousLong: number; qualityKm: number; summer: boolean }): WeekSizing {
    const target = CUTBACK_FACTOR * input.previousKm
    const long = Math.max(LONGEST_FLOOR_KM, floorHalf(CUTBACK_FACTOR * input.previousLong))
    return { long_km: long, easy_km: input.summer ? fillEasy(target, input.qualityKm, long) : null }
}

/** A taper week before race week: at most 70% of the peak week, trimming the easy run, then the long run, to their minimums. */
export function sizeTaperWeek(input: { peakKm: number; peakLong: number; qualityKm: number; summer: boolean }): WeekSizing {
    const target = TAPER_WEEK_FACTOR * input.peakKm
    let long = Math.max(LONGEST_FLOOR_KM, floorHalf(TAPER_WEEK_FACTOR * input.peakLong))
    let easy = input.summer ? fillEasy(target, input.qualityKm, long) : null
    const total = () => input.qualityKm + long + (easy ?? 0)
    if (total() > target + KM_EPSILON && easy !== null) easy = Math.max(EASY_MIN_KM, floorHalf(target - input.qualityKm - long))
    if (total() > target + KM_EPSILON) long = Math.max(LONGEST_FLOOR_KM, floorHalf(target - input.qualityKm - (easy ?? 0)))
    return { long_km: long, easy_km: easy }
}

/**
 * Race week's runs besides the race, in minutes: start at the top of each
 * range and take a minute at a time, from whichever run is further above its
 * floor, until they total at most 50% of the peak week or both are at their floors.
 */
export function sizeRaceWeek(input: { peakKm: number; summer: boolean; kmOf: (minutes: number, slot: 2 | 3) => number }): { slot2_min: number; slot3_min: number | null } {
    const cap = RACE_WEEK_FACTOR * input.peakKm
    let slot2 = RACE_WEEK_EASY_STRIDES_MIN[1]
    let slot3 = input.summer ? RACE_WEEK_EASY_MIN[1] : null
    const total = () => input.kmOf(slot2, 2) + (slot3 === null ? 0 : input.kmOf(slot3, 3))
    while (total() > cap + KM_EPSILON) {
        const room2 = slot2 - RACE_WEEK_EASY_STRIDES_MIN[0]
        const room3 = slot3 === null ? 0 : slot3 - RACE_WEEK_EASY_MIN[0]
        if (room2 <= 0 && room3 <= 0) break
        if (room2 >= room3) slot2 -= 1
        else if (slot3 !== null) slot3 -= 1
    }
    return { slot2_min: slot2, slot3_min: slot3 }
}

/** `recent_weekly_km` over the last four complete weeks, and `longest_30d_km` with its 5 km floor. */
export function volumeInputs(runs: readonly { date: string; km: number }[], today: string): VolumeInputs {
    const thisMonday = weekStartOf(today)
    const from = addWeeks(thisMonday, -RECENT_WEEKS)
    const recent = runs.filter(r => r.date >= from && r.date < thisMonday).reduce((sum, r) => sum + r.km, 0) / RECENT_WEEKS
    const since = addDays(today, -LONGEST_DAYS)
    const longest = runs.filter(r => r.date >= since && r.date <= today).reduce((max, r) => Math.max(max, r.km), 0)
    return { recent_weekly_km: Math.round(recent * 10) / 10, longest_30d_km: Math.max(LONGEST_FLOOR_KM, longest) }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/volume.test.ts`
Expected: PASS, 14 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/volume.ts src/utils/running/plan/volume.test.ts
printf 'feat(running): long run, easy run, ramp, cutback, taper and race-week sizing\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 10: Maintenance blocks

**Files:**
- Create: `src/utils/running/plan/maintenance.ts`, `maintenance.test.ts`

**Interfaces:**
- Consumes: Task 4's `maintenancePosition` and calendar; Task 9's `floorHalf`, `longRunCap`.
- Produces:
  - `type BlockType = 'distance' | 'pace'`, `blockPhase(block: BlockType): Phase`,
    `blockTypeOf(phase: Phase): BlockType | null`
  - `maintenanceCeilingKm(environment: Environment, treadmillCapKm: number): number`
  - `nextBlockType(previous: BlockType | null, referenceLong: number, ceilingKm: number): BlockType`
  - `maintenanceLong(block, referenceLong, environment, ceilingKm, treadmillCapKm): number`
  - `maintenanceEasy(block: BlockType, referenceEasy: number): number`
  - `afterRaceLong(peakLongKm: number): number`
  - `blockEnd(startWeek: string, weekStart: string): string`
  - `extensionFrom(workouts: readonly { week_start: string; status: WorkoutStatus }[], today: string): string | null`

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/maintenance.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    afterRaceLong, blockEnd, blockPhase, blockTypeOf, extensionFrom, maintenanceCeilingKm, maintenanceEasy,
    maintenanceLong, nextBlockType,
} from './maintenance'

describe('blocks', () => {
    it('alternates distance → pace → distance, starting with distance', () => {
        expect(nextBlockType(null, 8, 16)).toBe('distance')
        expect(nextBlockType('distance', 10, 16)).toBe('pace')
        expect(nextBlockType('pace', 11, 16)).toBe('distance')
    })

    it('makes every block a pace block once the long run is at its ceiling', () => {
        expect(nextBlockType('pace', 16, 16)).toBe('pace')
        expect(nextBlockType(null, 16, 16)).toBe('pace')
        expect(nextBlockType('pace', 14.5, 14.3)).toBe('pace')
    })

    it('maps block types to phases and back', () => {
        expect(blockPhase('distance')).toBe('maintenance_distance')
        expect(blockTypeOf('maintenance_pace')).toBe('pace')
        expect(blockTypeOf('build')).toBeNull()
    })

    it('ends a block on its fourth week', () => {
        expect(blockEnd('2026-11-23', '2026-11-23')).toBe('2026-12-14')
        expect(blockEnd('2026-11-23', '2026-12-07')).toBe('2026-12-14')
        expect(blockEnd('2026-11-23', '2026-12-21')).toBe('2027-01-11')
    })
})

describe('progression', () => {
    it('grows the long run by 1 km a week in a distance block, up to 16 km outdoors', () => {
        expect(maintenanceLong('distance', 12, 'outdoor', 16, 15.3)).toBe(13)
        expect(maintenanceLong('distance', 15.5, 'outdoor', 16, 15.3)).toBe(16)
        expect(maintenanceLong('distance', 16, 'outdoor', 16, 15.3)).toBe(16)
    })

    it('stops at 90 minutes on the treadmill', () => {
        const ceiling = maintenanceCeilingKm('treadmill', 15.34)
        expect(ceiling).toBe(15.34)
        expect(maintenanceCeilingKm('outdoor', 15.34)).toBe(16)
        expect(maintenanceLong('distance', 15, 'treadmill', ceiling, 15.34)).toBe(15)
    })

    it('holds the long run in a pace block', () => {
        expect(maintenanceLong('pace', 13, 'outdoor', 16, 15.3)).toBe(13)
        expect(maintenanceLong('pace', 16, 'treadmill', 15.34, 15.34)).toBe(15)
    })

    it('grows the easy run by 0.5 km a week up to 10 km in a distance block, and holds it in a pace block', () => {
        expect(maintenanceEasy('distance', 6)).toBe(6.5)
        expect(maintenanceEasy('distance', 10)).toBe(10)
        expect(maintenanceEasy('pace', 7.5)).toBe(7.5)
    })

    it('starts after a race at 70% of the peak long run', () => {
        expect(afterRaceLong(18)).toBe(12.5)
        expect(afterRaceLong(14)).toBe(9.5)
        expect(afterRaceLong(11)).toBe(7.5)
    })
})

describe('extensionFrom', () => {
    const week = (week_start: string, status: 'planned' | 'completed' | 'missed' = 'planned') => ({ week_start, status })

    it('adds a block when fewer than two weeks of planned workouts remain', () => {
        // Thursday 3 December 2026: this week is the block's last.
        expect(extensionFrom([week('2026-11-23', 'completed'), week('2026-11-30')], '2026-12-03')).toBe('2026-12-07')
    })

    it('waits while two weeks remain', () => {
        expect(extensionFrom([week('2026-11-30'), week('2026-12-07')], '2026-12-03')).toBeNull()
    })

    it('counts only planned workouts from this week on', () => {
        expect(extensionFrom([week('2026-11-30', 'completed'), week('2026-12-07')], '2026-12-03')).toBe('2026-12-14')
    })

    it('starts this week when every workout is in the past', () => {
        expect(extensionFrom([week('2026-11-02', 'missed')], '2026-12-03')).toBe('2026-11-30')
        expect(extensionFrom([], '2026-12-03')).toBe('2026-11-30')
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/maintenance.test.ts`
Expected: FAIL, because `./maintenance` cannot be resolved.

- [ ] **Step 3: Write `maintenance.ts`**

```ts
import {
    AFTER_RACE_LONG_FACTOR, MAINTENANCE_BLOCK_WEEKS, MAINTENANCE_EASY_MAX_KM, MAINTENANCE_EASY_STEP_KM,
    MAINTENANCE_EXTEND_BELOW_WEEKS, MAINTENANCE_LONG_MAX_OUTDOOR_KM,
} from './constants'
import { maintenancePosition } from './phases'
import { addWeeks, weekStartOf } from './season'
import type { Environment, Phase, WorkoutStatus } from './types'
import { floorHalf, longRunCap } from './volume'

/**
 * The maintenance plan (running plan spec §6.9). Pure. Four-week blocks,
 * three progressing weeks then a cutback, alternating distance → pace →
 * distance until the long run reaches its ceiling.
 */

export type BlockType = 'distance' | 'pace'

export function blockPhase(block: BlockType): Phase {
    return block === 'distance' ? 'maintenance_distance' : 'maintenance_pace'
}

export function blockTypeOf(phase: Phase): BlockType | null {
    return phase === 'maintenance_distance' ? 'distance' : phase === 'maintenance_pace' ? 'pace' : null
}

/** 16 km outdoors, 90 minutes at the slow end of E on the treadmill. */
export function maintenanceCeilingKm(environment: Environment, treadmillCapKm: number): number {
    return environment === 'treadmill' ? treadmillCapKm : MAINTENANCE_LONG_MAX_OUTDOOR_KM
}

/** Blocks alternate, starting with distance; once the long run is at its ceiling, every block is a pace block. */
export function nextBlockType(previous: BlockType | null, referenceLong: number, ceilingKm: number): BlockType {
    const alternated: BlockType = previous === 'distance' ? 'pace' : 'distance'
    return alternated === 'distance' && referenceLong >= ceilingKm ? 'pace' : alternated
}

/** A distance block adds up to 1 km a week to the long run; a pace block holds it. Both stop at the ceiling. */
export function maintenanceLong(block: BlockType, referenceLong: number, environment: Environment, ceilingKm: number, treadmillCapKm: number): number {
    if (block === 'distance') return longRunCap({ reference: referenceLong, peak: ceilingKm, environment, treadmillCapKm })
    return floorHalf(Math.min(referenceLong, ceilingKm))
}

/** A distance block adds 0.5 km a week to the easy run, up to 10 km; a pace block holds it. */
export function maintenanceEasy(block: BlockType, referenceEasy: number): number {
    return block === 'distance' ? Math.min(referenceEasy + MAINTENANCE_EASY_STEP_KM, MAINTENANCE_EASY_MAX_KM) : referenceEasy
}

/** After a race, the first block's long run starts at 70% of the race plan's peak long run. */
export function afterRaceLong(peakLongKm: number): number {
    return floorHalf(AFTER_RACE_LONG_FACTOR * peakLongKm)
}

/** The last week of the block that holds `weekStart`. */
export function blockEnd(startWeek: string, weekStart: string): string {
    const { position } = maintenancePosition(startWeek, weekStart)
    return addWeeks(weekStart, MAINTENANCE_BLOCK_WEEKS - 1 - position)
}

/**
 * The week a maintenance plan extends from, or null. A block is added when
 * fewer than two weeks of planned workouts remain from this week on.
 */
export function extensionFrom(workouts: readonly { week_start: string; status: WorkoutStatus }[], today: string): string | null {
    const thisMonday = weekStartOf(today)
    const planned = new Set(workouts.filter(w => w.status === 'planned' && w.week_start >= thisMonday).map(w => w.week_start))
    if (planned.size >= MAINTENANCE_EXTEND_BELOW_WEEKS) return null
    const last = workouts.reduce<string | null>((max, w) => (max === null || w.week_start > max ? w.week_start : max), null)
    return last === null || last < thisMonday ? thisMonday : addWeeks(last, 1)
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/maintenance.test.ts`
Expected: PASS, 13 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/maintenance.ts src/utils/running/plan/maintenance.test.ts
printf 'feat(running): maintenance blocks, ceilings, progression and the extension check\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 11: The invariants

**Files:**
- Create: `src/utils/running/plan/invariants.ts`, `invariants.test.ts`

**Interfaces:**
- Consumes: Tasks 4, 9 and 10.
- Produces:
  - `type InvariantContext = { plan; fromWeek; volume; treadmillCapKm; previous; previousRace }`
  - `PROGRESSING: readonly Phase[]`
  - `checkPlanInvariants(workouts: readonly PlanWorkout[], ctx: InvariantContext): string[]`

  `workouts` is the whole plan as it will stand. Every violation is a string starting with its
  invariant's number, so Wave 3 can send the list back to the agent as it is (§7.7). The long-run
  (2), ramp (3) and taper (5) checks start at `fromWeek` and follow the same references the
  generator does (D10); a week at its minimum sizes is exempt (D9). Invariant 4's "unchanged" is
  checked against `previousRace`, which Wave 3's operations supply; a generation passes null and
  may rebuild the race. The test plan is built by hand, so this task does not depend on the
  generator that calls it.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/invariants.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { checkPlanInvariants, type InvariantContext } from './invariants'
import type { Phase, PlanWorkout, Slot, Structure, WorkoutKind } from './types'

/**
 * A hand-built half plan, all outdoors: four peak weeks from 1 March 2027,
 * taper week −1, race week (race on Sunday 11 April) and a recovery week.
 * Distances are chosen to sit inside every limit; each test breaks one.
 */
const byKm = (km: number): Structure => ({ segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: km * 1000 }] }] })
const byMinutes = (minutes: number): Structure => ({ segments: [{ label: 'Main', steps: [{ kind: 'steady', seconds: minutes * 60 }] }] })

function row(week_start: string, slot: Slot, phase: Phase, kind: WorkoutKind, distance_km: number, structure = byKm(distance_km)): PlanWorkout {
    return {
        week_start, slot, phase, kind, distance_km, structure, environment: 'outdoor', intensity: 'easy',
        est_minutes: Math.round(distance_km * 6), title: kind, notes: '', status: 'planned',
    }
}

const PLAN: PlanWorkout[] = [
    row('2027-03-01', 1, 'peak', 'race_pace', 7), row('2027-03-01', 2, 'peak', 'long', 8.5), row('2027-03-01', 3, 'peak', 'easy_strides', 5),
    row('2027-03-08', 1, 'peak', 'tempo', 8), row('2027-03-08', 2, 'peak', 'long_finish', 9), row('2027-03-08', 3, 'peak', 'easy_strides', 5),
    row('2027-03-15', 1, 'peak', 'race_pace', 8), row('2027-03-15', 2, 'peak', 'long', 9.5), row('2027-03-15', 3, 'peak', 'easy_strides', 6),
    row('2027-03-22', 1, 'peak', 'tempo', 8), row('2027-03-22', 2, 'peak', 'long_finish', 10), row('2027-03-22', 3, 'peak', 'easy_strides', 6),
    row('2027-03-29', 1, 'taper', 'race_pace', 7), row('2027-03-29', 2, 'taper', 'long', 5.5), row('2027-03-29', 3, 'taper', 'easy_strides', 4),
    row('2027-04-05', 1, 'taper', 'race', 21.1),
    row('2027-04-05', 2, 'taper', 'easy_strides', 5, byMinutes(30)), row('2027-04-05', 3, 'taper', 'easy', 5, byMinutes(30)),
    row('2027-04-12', 1, 'recovery', 'recovery', 5, byMinutes(30)), row('2027-04-12', 2, 'recovery', 'recovery', 6.7, byMinutes(40)),
    row('2027-04-12', 3, 'recovery', 'recovery', 5, byMinutes(30)),
]

const ctx: InvariantContext = {
    plan: { kind: 'race', distance: 'half', race_date: '2027-04-11', start_week: '2027-03-01' },
    fromWeek: '2027-03-01',
    volume: { recent_weekly_km: 20, longest_30d_km: 8 },
    treadmillCapKm: 14.14,
    previous: [],
    previousRace: null,
}

/** The plan with one row changed. */
function edit(week: string, slot: number, change: Partial<PlanWorkout>): PlanWorkout[] {
    return PLAN.map(r => (r.week_start === week && r.slot === slot ? { ...r, ...change } : r))
}

describe('checkPlanInvariants', () => {
    it('passes a plan inside every limit', () => {
        expect(checkPlanInvariants(PLAN, ctx)).toEqual([])
    })

    it('1: each week has exactly its season\'s slots, and race week an outdoor race in slot 1', () => {
        const missing = PLAN.filter(r => !(r.week_start === '2027-04-12' && r.slot === 3))
        expect(checkPlanInvariants(missing, ctx)).toEqual(['1: week 2027-04-12 has slots 1,2; summer needs 1,2,3'])
        expect(checkPlanInvariants(edit('2027-04-05', 1, { environment: 'treadmill' }), ctx))
            .toEqual(['1: race week 2027-04-05 has no outdoor race in slot 1'])
    })

    it('2: each long run is within its reference, the peak and the treadmill cap', () => {
        // The first week's reference is the longest run of the last 30 days, 8 km: at most 8.8 km.
        expect(checkPlanInvariants(edit('2027-03-01', 2, { distance_km: 9 }), ctx)).toContain('2: week 2027-03-01 long run 9 km is over its limit 8.80 km')
        expect(checkPlanInvariants(edit('2027-03-15', 2, { environment: 'treadmill' }), { ...ctx, treadmillCapKm: 9 }))
            .toContain('2: week 2027-03-15 treadmill long run 9.5 km is over 90 minutes')
        expect(checkPlanInvariants(PLAN, { ...ctx, volume: { recent_weekly_km: 20, longest_30d_km: 18 } })).toEqual([])
    })

    it('3: the weekly ramp is at most 1.10', () => {
        // 2027-03-08 may total 1.1 × 20.5 = 22.55 km.
        expect(checkPlanInvariants(edit('2027-03-08', 3, { distance_km: 6 }), ctx)).toEqual(['3: week 2027-03-08 totals 23.00 km, over 1.1 × 20.50 km'])
    })

    it('3: a week at its minimum sizes is exempt from the ramp', () => {
        // 2027-03-22 may total 1.1 × 23.5 = 25.85 km. A 13 km quality run takes it to 26.5 km, but with
        // the easy run at 4 km and the long run no longer than last week's, the week cannot shrink further.
        const sizes: Record<Slot, number> = { 1: 13, 2: 9.5, 3: 4 }
        const minimal = PLAN.map(r => (r.week_start === '2027-03-22' ? { ...r, distance_km: sizes[r.slot] } : r))
        expect(checkPlanInvariants(minimal, ctx)).toEqual([])
        const notMinimal = minimal.map(r => (r.week_start === '2027-03-22' && r.slot === 3 ? { ...r, distance_km: 4.5 } : r))
        expect(checkPlanInvariants(notMinimal, ctx)).toEqual(['3: week 2027-03-22 totals 27.00 km, over 1.1 × 23.50 km'])
    })

    it('4: the race workout exists, in race week, unchanged', () => {
        expect(checkPlanInvariants(PLAN.filter(r => r.kind !== 'race'), ctx))
            .toEqual(['1: week 2027-04-05 has slots 2,3; summer needs 1,2,3', '1: race week 2027-04-05 has no outdoor race in slot 1', '4: the plan needs exactly one 21.1 km race in slot 1 of 2027-04-05'])
        const race = PLAN.find(r => r.kind === 'race')!
        expect(checkPlanInvariants(PLAN, { ...ctx, previousRace: { ...race, notes: 'Something else.' } })).toEqual(['4: the race workout changed'])
        expect(checkPlanInvariants(PLAN, { ...ctx, previousRace: race })).toEqual([])
    })

    it('5: a recovery week has no quality run', () => {
        expect(checkPlanInvariants(edit('2027-04-12', 1, { kind: 'tempo' }), ctx)).toEqual(['5: recovery week 2027-04-12 has a quality or long run'])
    })

    it('5: taper week −1 stays within 70%, and race week\'s other runs within 50%, of the peak week', () => {
        // The peak week, 2027-03-22, totals 24 km: 16.8 km for week −1 and 12 km for race week.
        expect(checkPlanInvariants(edit('2027-03-29', 3, { distance_km: 5 }), ctx)).toEqual(['5: taper week 2027-03-29 totals 17.50 km, over 70% of 24.00 km'])
        expect(checkPlanInvariants(edit('2027-04-05', 3, { distance_km: 7.5 }), ctx)).toEqual(['5: race week 2027-04-05\'s other runs total 12.50 km, over 50% of 24.00 km'])
    })

    it('6: no completed or missed workout has changed', () => {
        const done: PlanWorkout = { ...PLAN[0], status: 'completed', garmin_activity_id: 7, actual: { distance_km: 7.2, moving_seconds: 2400, pace_s_per_km: 333, avg_hr: 150, flags: [] } }
        const withDone = PLAN.map((r, i) => (i === 0 ? done : r))
        expect(checkPlanInvariants(withDone, { ...ctx, previous: [done] })).toEqual([])
        expect(checkPlanInvariants(PLAN, { ...ctx, previous: [done] })).toEqual(['6: the completed workout in 2027-03-01 slot 1 changed'])
    })

    it('starts the long-run and ramp checks at fromWeek', () => {
        const early = edit('2027-03-01', 2, { distance_km: 12 })
        expect(checkPlanInvariants(early, ctx)).not.toEqual([])
        expect(checkPlanInvariants(early, { ...ctx, fromWeek: '2027-03-08', volume: { recent_weekly_km: 24, longest_30d_km: 8.5 } })).toEqual([])
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/invariants.test.ts`
Expected: FAIL, because `./invariants` cannot be resolved.

- [ ] **Step 3: Write `invariants.ts`**

```ts
import { EASY_MIN_KM, LONGEST_FLOOR_KM, PEAK_LONG_KM, RACE_DISTANCE_M, RACE_WEEK_EASY_MIN, RACE_WEEK_EASY_STRIDES_MIN, RACE_WEEK_FACTOR, TAPER_WEEK_FACTOR, LONG_RAMP, LONG_STEP_KM } from './constants'
import { maintenanceCeilingKm } from './maintenance'
import { isCutbackWeek } from './phases'
import { seasonOf, slotsOf, weekStartOf, weeksBetween } from './season'
import type { Phase, PlanKind, PlanWorkout, RaceDistance, VolumeInputs } from './types'
import { KM_EPSILON, rampFactor } from './volume'

/**
 * `checkPlanInvariants(workouts, context)` (running plan spec §6.10). Pure.
 * Runs after every generation, where a violation is a bug and throws, and
 * after every set of operations (Wave 3), where it is a violation sent back
 * to the agent. Each message starts with the invariant's number.
 */

export type InvariantContext = {
    plan: { kind: PlanKind; distance: RaceDistance | null; race_date: string | null; start_week: string }
    /** The first week the change touched: the long-run, ramp and taper checks start here. */
    fromWeek: string
    /** The references for the first week from `fromWeek` (§6.7: every regeneration re-anchors on actual runs). */
    volume: VolumeInputs
    treadmillCapKm: number
    /** The plan's rows before the change; their completed and missed rows must come through unchanged. */
    previous: readonly PlanWorkout[]
    /** The race row before a set of operations; null for a generation, which may legitimately rebuild it. */
    previousRace: PlanWorkout | null
}

export const PROGRESSING: readonly Phase[] = ['base', 'build', 'peak', 'maintenance_distance', 'maintenance_pace']

const total = (rows: readonly PlanWorkout[]) => rows.reduce((sum, r) => sum + r.distance_km, 0)
const slot = (rows: readonly PlanWorkout[], n: number) => rows.find(r => r.slot === n)
const isLong = (row: PlanWorkout | undefined) => row?.kind === 'long' || row?.kind === 'long_finish'

/** Minutes of a time-based run's steady part, strides excluded. */
function steadyMinutes(row: PlanWorkout | undefined): number {
    const step = row?.structure.segments.find(s => s.label === 'Main')?.steps[0]
    return (step?.seconds ?? 0) / 60
}

function same(a: PlanWorkout, b: PlanWorkout): boolean {
    const pick = (r: PlanWorkout) => JSON.stringify([
        r.week_start, r.slot, r.status, r.phase, r.environment, r.kind, r.intensity, r.distance_km, r.est_minutes,
        r.structure, r.title, r.notes, r.garmin_activity_id ?? null, r.actual ?? null,
    ])
    return pick(a) === pick(b)
}

export function checkPlanInvariants(workouts: readonly PlanWorkout[], ctx: InvariantContext): string[] {
    const violations: string[] = []
    const byWeek = new Map<string, PlanWorkout[]>()
    for (const w of workouts) byWeek.set(w.week_start, [...(byWeek.get(w.week_start) ?? []), w])
    const weeks = [...byWeek.keys()].sort()
    const raceWeek = ctx.plan.kind === 'race' && ctx.plan.race_date ? weekStartOf(ctx.plan.race_date) : null

    // 1. Each week has exactly its season's slots; race week has an outdoor race in slot 1.
    for (const week of weeks) {
        const season = seasonOf(week)
        const got = byWeek.get(week)!.map(r => r.slot).sort().join(',')
        const want = slotsOf(season).join(',')
        if (got !== want) violations.push(`1: week ${week} has slots ${got}; ${season} needs ${want}`)
    }
    if (raceWeek && byWeek.has(raceWeek)) {
        const first = slot(byWeek.get(raceWeek)!, 1)
        if (first?.kind !== 'race' || first.environment !== 'outdoor') violations.push(`1: race week ${raceWeek} has no outdoor race in slot 1`)
    }

    // 2 and 3. Long runs within §6.7's limits; the weekly ramp. The references start
    // from actual runs at fromWeek and follow the plan's own progressing weeks.
    let refLong = ctx.volume.longest_30d_km
    let lastFullKm = ctx.volume.recent_weekly_km
    let first = true
    for (const week of weeks.filter(w => w >= ctx.fromWeek)) {
        const rows = byWeek.get(week)!
        const phase = rows[0].phase
        const progressing = PROGRESSING.includes(phase)
        const cutback = isCutbackWeek(weeksBetween(ctx.plan.start_week, week), phase)
        const long = slot(rows, 2)
        const easy = slot(rows, 3)
        if (progressing && !cutback && isLong(long)) {
            const peak = ctx.plan.kind === 'race' && ctx.plan.distance
                ? PEAK_LONG_KM[ctx.plan.distance]
                : maintenanceCeilingKm(long!.environment, ctx.treadmillCapKm)
            const limit = Math.min(refLong + LONG_STEP_KM, LONG_RAMP * refLong, peak)
            if (long!.status === 'planned' && long!.distance_km > limit + KM_EPSILON) {
                violations.push(`2: week ${week} long run ${long!.distance_km} km is over its limit ${limit.toFixed(2)} km`)
            }
            if (long!.status === 'planned' && long!.environment === 'treadmill' && long!.distance_km > ctx.treadmillCapKm + KM_EPSILON) {
                violations.push(`2: week ${week} treadmill long run ${long!.distance_km} km is over 90 minutes`)
            }
            if (!first) {
                const cap = rampFactor(week) * lastFullKm
                const atMinimum = (!easy || easy.distance_km <= EASY_MIN_KM + KM_EPSILON) && long!.distance_km <= refLong + KM_EPSILON
                if (total(rows) > cap + KM_EPSILON && !atMinimum) {
                    violations.push(`3: week ${week} totals ${total(rows).toFixed(2)} km, over ${rampFactor(week)} × ${lastFullKm.toFixed(2)} km`)
                }
            }
            refLong = long!.distance_km
            lastFullKm = total(rows)
        }
        first = false
    }

    // 4. The race workout exists, in race week, unchanged.
    if (ctx.plan.kind === 'race' && ctx.plan.distance && raceWeek) {
        const races = workouts.filter(w => w.kind === 'race')
        const race = races[0]
        const distanceKm = Math.round(RACE_DISTANCE_M[ctx.plan.distance] / 10) / 100
        if (races.length !== 1 || race.week_start !== raceWeek || race.slot !== 1 || race.distance_km !== distanceKm) {
            violations.push(`4: the plan needs exactly one ${distanceKm} km race in slot 1 of ${raceWeek}`)
        } else if (ctx.previousRace && !same(race, ctx.previousRace)) {
            violations.push('4: the race workout changed')
        }
    }

    // 5. A recovery week has no quality run and no long run; taper volumes respect §6.7.
    for (const week of weeks.filter(w => w >= ctx.fromWeek && byWeek.get(w)![0].phase === 'recovery')) {
        if (byWeek.get(week)!.some(r => r.kind !== 'recovery')) violations.push(`5: recovery week ${week} has a quality or long run`)
    }
    if (ctx.plan.kind === 'race' && raceWeek) {
        const peakWeek = weeks.filter(w => byWeek.get(w)![0].phase === 'peak').at(-1)
        const peakKm = peakWeek ? total(byWeek.get(peakWeek)!) : ctx.volume.recent_weekly_km
        for (const week of weeks.filter(w => w >= ctx.fromWeek && byWeek.get(w)![0].phase === 'taper')) {
            const rows = byWeek.get(week)!
            if (week === raceWeek) {
                const others = rows.filter(r => r.kind !== 'race')
                const atMinimum = steadyMinutes(slot(rows, 2)) <= RACE_WEEK_EASY_STRIDES_MIN[0]
                    && (!slot(rows, 3) || steadyMinutes(slot(rows, 3)) <= RACE_WEEK_EASY_MIN[0])
                if (total(others) > RACE_WEEK_FACTOR * peakKm + KM_EPSILON && !atMinimum) {
                    violations.push(`5: race week ${week}'s other runs total ${total(others).toFixed(2)} km, over 50% of ${peakKm.toFixed(2)} km`)
                }
            } else {
                const atMinimum = (!slot(rows, 3) || slot(rows, 3)!.distance_km <= EASY_MIN_KM + KM_EPSILON)
                    && (slot(rows, 2)?.distance_km ?? 0) <= LONGEST_FLOOR_KM + KM_EPSILON
                if (total(rows) > TAPER_WEEK_FACTOR * peakKm + KM_EPSILON && !atMinimum) {
                    violations.push(`5: taper week ${week} totals ${total(rows).toFixed(2)} km, over 70% of ${peakKm.toFixed(2)} km`)
                }
            }
        }
    }
    // 6. No completed or missed workout has changed.
    for (const before of ctx.previous.filter(r => r.status !== 'planned')) {
        const after = workouts.find(w => w.week_start === before.week_start && w.slot === before.slot)
        if (!after || !same(before, after)) violations.push(`6: the ${before.status} workout in ${before.week_start} slot ${before.slot} changed`)
    }

    return violations
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/invariants.test.ts`
Expected: PASS, 10 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/invariants.ts src/utils/running/plan/invariants.test.ts
printf 'feat(running): checkPlanInvariants, one test per invariant\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 12: The generator

**Files:**
- Create: `src/utils/running/plan/generate.ts`, `generate.test.ts`

**Interfaces:**
- Consumes: Tasks 4 to 11.
- Produces:
  - `type GeneratePlan = Pick<RunningPlanRow, 'kind' | 'distance' | 'goal_seconds' | 'race_date' | 'start_week' | 'fitness'>`
  - `type GenerateInput = { plan; hr; fromWeek; volume; existing; lastTime?; afterRace? }`
  - `type GenerateResult = { drafts: WorkoutDraft[]; weeks: PlanWeek[]; treadmillCapKm: number }`
  - `class PlanInvariantError extends Error { readonly violations: string[] }`
  - `generatePlan(input: GenerateInput): GenerateResult`

  How it works:
  - A race plan's weeks are `raceWeeks` and its sessions `raceWeekChoices`, both computed over
    the whole plan so the alternation and ramps never depend on `fromWeek`; only the weeks from
    `fromWeek` on are emitted.
  - A maintenance plan's layout runs from `fromWeek` to the end of its last block (D13).
  - Each week is sized in order. The first generated week re-anchors on actual runs (D10).
  - A completed or missed slot is never emitted. It stays as it is, and its distance counts
    toward its week.
  - The whole resulting plan goes through `checkPlanInvariants`; a violation throws.

  The tests pin the half plan's every weekly total and long run, so a change to any rule shows
  up as a diff of numbers a reviewer can trace by hand.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/generate.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { generatePlan, PlanInvariantError, type GenerateInput, type GeneratePlan } from './generate'
import type { Fitness, PlanWorkout, WorkoutDraft } from './types'

const HR = { max: 190, rest: 50, lthr: 172 }
const fitness = (vdot: number, date: string): Fitness => ({
    vdot, source: 'manual', distance_m: 5000, seconds: 1350, date, confidence: 'high', last_raise_on: null, last_reanchor_on: null,
})

/** Week totals in km, two decimals, in week order. */
function totals(drafts: readonly WorkoutDraft[]): Record<string, number> {
    const out: Record<string, number> = {}
    for (const d of drafts) out[d.week_start] = Math.round(((out[d.week_start] ?? 0) + d.distance_km) * 100) / 100
    return out
}
const slot = (drafts: readonly WorkoutDraft[], week: string, n: number) => drafts.find(d => d.week_start === week && d.slot === n)
const asRows = (drafts: readonly WorkoutDraft[], status: (d: WorkoutDraft) => PlanWorkout['status']): PlanWorkout[] =>
    drafts.map(d => ({ ...d, status: status(d) }))

// A half marathon on Sunday 11 April 2027, started Monday 23 November 2026 at VDOT 45.
const HALF: GeneratePlan = { kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-23', fitness: fitness(45, '2026-11-10') }
const half = generatePlan({ plan: HALF, hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [] })

describe('generatePlan: a half-marathon plan across winter', () => {
    it('lays out base, build, peak, taper and a recovery week', () => {
        expect(half.weeks.map(w => w.phase)).toEqual([
            'base', 'base', 'base', 'base', 'base', 'base', 'base', 'base',
            'build', 'build', 'build', 'build', 'build', 'build',
            'peak', 'peak', 'peak', 'peak', 'taper', 'taper', 'recovery',
        ])
    })

    it('gives winter weeks two treadmill runs and summer weeks three outdoor runs', () => {
        expect(half.drafts.filter(d => d.week_start === '2026-11-30').map(d => [d.slot, d.environment])).toEqual([[1, 'treadmill'], [2, 'treadmill']])
        expect(half.drafts.filter(d => d.week_start === '2027-03-01').map(d => [d.slot, d.environment])).toEqual([[1, 'outdoor'], [2, 'outdoor'], [3, 'outdoor']])
    })

    it('ramps each week within its caps', () => {
        expect(Object.values(totals(half.drafts))).toEqual([
            23.41, 19.77, 21.6, 16.77, 23.39, 22.69, 24.89, 18.27,
            24.89, 23.19, 24.89, 18.27, 24.89, 23.19,
            28.53, 31, 34.04, 37, 25.53, 31.36, 17.1,
        ])
    })

    it('grows the long run by at most min(+1 km, ×1.10), holding it to 90 minutes on the treadmill', () => {
        // VDOT 45: E slow is 382 s/km, so the treadmill cap is 14.14 km.
        expect(half.treadmillCapKm).toBeCloseTo(14.14, 2)
        expect(half.weeks.map(w => slot(half.drafts, w.week_start, 2)!.distance_km)).toEqual([
            11, 12, 12, 9, 12.5, 13.5, 14, 10.5, 14, 14, 14, 10.5, 14, 14,
            14, 15, 16, 17, 11.5, 5.13, 6.84,
        ])
    })

    it('cuts back every fourth week: the long run to 75% and the quality run one step back', () => {
        expect(slot(half.drafts, '2026-12-14', 2)!.distance_km).toBe(9) // 75% of 12
        expect(slot(half.drafts, '2026-12-14', 1)!.title).toBe('3×4 min')
        expect(slot(half.drafts, '2027-02-08', 1)!.title).toBe('3×4 min')
    })

    it('alternates long and long-finish runs in peak', () => {
        expect(['2027-03-01', '2027-03-08', '2027-03-15', '2027-03-22'].map(w => slot(half.drafts, w, 2)!.title)).toEqual([
            'Long run 14 km', 'Long run 15 km, last 3 km at goal pace', 'Long run 16 km', 'Long run 17 km, last 5 km at goal pace',
        ])
    })

    it('tapers to 70% and then 50% of the peak week', () => {
        const t = totals(half.drafts)
        expect(t['2027-03-29']).toBeLessThanOrEqual(0.7 * t['2027-03-22'])
        const raceWeekOthers = half.drafts.filter(d => d.week_start === '2027-04-05' && d.kind !== 'race').reduce((s, d) => s + d.distance_km, 0)
        expect(raceWeekOthers).toBeLessThanOrEqual(0.5 * t['2027-03-22'])
    })

    it('puts the race, outdoors, in slot 1 of race week, with easy strides and an easy run around it', () => {
        expect(half.drafts.filter(d => d.week_start === '2027-04-05').map(d => [d.slot, d.kind, d.environment, d.intensity, d.title])).toEqual([
            [1, 'race', 'outdoor', 'hard', 'Race: half marathon'],
            [2, 'easy_strides', 'outdoor', 'easy', 'Easy 30 min + strides'],
            [3, 'easy', 'outdoor', 'easy', 'Easy 30 min'],
        ])
    })

    it('ends with a recovery week of easy runs only', () => {
        expect(half.drafts.filter(d => d.week_start === '2027-04-12').map(d => [d.kind, d.est_minutes])).toEqual([
            ['recovery', 30], ['recovery', 40], ['recovery', 30],
        ])
    })
})

describe('generatePlan: a 10K plan from February', () => {
    const plan: GeneratePlan = { kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-06-13', start_week: '2027-02-01', fitness: fitness(45, '2027-01-25') }
    const tenK = generatePlan({ plan, hr: HR, fromWeek: '2027-02-01', volume: { recent_weekly_km: 24, longest_30d_km: 11 }, existing: [] })

    it('allows 20% growth in the week slot 3 is added back', () => {
        const t = totals(tenK.drafts)
        // 2027-02-22 is a cutback, so the base is 2027-02-15's 22.6 km.
        expect(t['2027-02-15']).toBe(22.6)
        expect(t['2027-03-01']).toBe(27)
        expect(t['2027-03-01']).toBeGreaterThan(1.1 * 22.6)
        expect(t['2027-03-01']).toBeLessThanOrEqual(1.2 * 22.6)
    })

    it('opens the outdoor season with a time trial, and repeats it once the anchor is 8 weeks old', () => {
        expect(tenK.drafts.filter(d => d.kind === 'time_trial').map(d => [d.week_start, d.phase, d.environment])).toEqual([
            ['2027-03-01', 'base', 'outdoor'], ['2027-05-03', 'build', 'outdoor'],
        ])
    })

    it('regenerates from a later week without touching completed workouts, re-anchoring on actual runs', () => {
        const existing = asRows(tenK.drafts, d => (d.week_start < '2027-03-15' || (d.week_start === '2027-03-15' && d.slot === 3) ? 'completed' : 'planned'))
        const again = generatePlan({ plan: { ...plan, fitness: fitness(46.5, '2027-03-02') }, hr: HR, fromWeek: '2027-03-15', volume: { recent_weekly_km: 27, longest_30d_km: 12 }, existing })
        expect(again.drafts.every(d => d.week_start >= '2027-03-15')).toBe(true)
        expect(again.drafts.filter(d => d.week_start === '2027-03-15').map(d => d.slot)).toEqual([1, 2])
        // The first regenerated week's long run grows from the longest run of the last 30 days, 12 km.
        expect(slot(again.drafts, '2027-03-15', 2)!.distance_km).toBe(13)
        // New paces: VDOT 46.5's 3×10 is longer than VDOT 45's.
        expect(slot(again.drafts, '2027-03-29', 1)!.distance_km).toBe(11.19)
    })
})

describe('generatePlan: short plans', () => {
    const short = (distance: 'half' | '5k' | '10k', raceDate: string, goal: number) => generatePlan({
        plan: { kind: 'race', distance, goal_seconds: goal, race_date: raceDate, start_week: '2026-11-23', fitness: fitness(45, '2026-11-10') },
        hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 20, longest_30d_km: 9 }, existing: [],
    })

    it('makes a plan of three weeks or fewer all taper, with 3×1 km at goal pace before race week', () => {
        const plan = short('5k', '2026-12-13', 1400)
        expect(plan.weeks.map(w => w.phase)).toEqual(['taper', 'taper', 'taper', 'recovery'])
        expect(plan.drafts.filter(d => d.slot === 1).map(d => d.title)).toEqual(['3×1 km at goal pace', '3×1 km at goal pace', 'Race: 5K', 'Recovery run 30 min'])
    })

    it('keeps a winter race outdoors', () => {
        const plan = short('half', '2026-12-06', 6000)
        expect(slot(plan.drafts, '2026-11-30', 1)).toMatchObject({ kind: 'race', environment: 'outdoor' })
        expect(slot(plan.drafts, '2026-11-30', 2)).toMatchObject({ kind: 'easy_strides', environment: 'treadmill' })
    })

    it('shortens base first: a 7-week 10K plan is 2 build, 4 peak and race week', () => {
        expect(short('10k', '2027-01-10', 2900).weeks.map(w => w.phase)).toEqual(['build', 'build', 'peak', 'peak', 'peak', 'peak', 'taper', 'recovery'])
    })
})

describe('generatePlan: maintenance', () => {
    const maintenance = (startWeek: string, date: string): GeneratePlan => ({
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: startWeek, fitness: fitness(45, date),
    })

    it('generates four weeks: a distance block whose long run grows 1 km a week, then a cutback', () => {
        const plan = generatePlan({ plan: maintenance('2027-04-26', '2027-04-10'), hr: HR, fromWeek: '2027-04-26', volume: { recent_weekly_km: 25, longest_30d_km: 12 }, existing: [] })
        expect(plan.weeks.map(w => [w.week_start, w.phase, w.cutback])).toEqual([
            ['2027-04-26', 'maintenance_distance', false], ['2027-05-03', 'maintenance_distance', false],
            ['2027-05-10', 'maintenance_distance', false], ['2027-05-17', 'maintenance_distance', true],
        ])
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([13, 14, 15, 11])
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 3)!.distance_km)).toEqual([4, 4.5, 5, 4])
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 1)!.title)).toEqual(['2×10 min', '3×4 min', '2×10 min', '3×4 min'])
    })

    it('alternates distance and pace blocks as it is extended, with a time trial ending each pace block', () => {
        const plan = maintenance('2027-02-01', '2027-01-20')
        const first = generatePlan({ plan, hr: HR, fromWeek: '2027-02-01', volume: { recent_weekly_km: 20, longest_30d_km: 9 }, existing: [] })
        const second = generatePlan({ plan, hr: HR, fromWeek: '2027-03-01', volume: { recent_weekly_km: 24, longest_30d_km: 13 }, existing: asRows(first.drafts, () => 'completed') })
        const third = generatePlan({
            plan, hr: HR, fromWeek: '2027-03-29', volume: { recent_weekly_km: 27, longest_30d_km: 14 },
            existing: [...asRows(first.drafts, () => 'completed'), ...asRows(second.drafts, () => 'completed')],
        })
        expect([first, second, third].map(p => p.weeks[0].phase)).toEqual(['maintenance_distance', 'maintenance_pace', 'maintenance_distance'])
        expect(second.drafts.filter(d => d.slot === 1).map(d => d.title)).toEqual(['3×10 min', '4×4 min', '3×10 min', '5K time trial'])
        // A pace block holds the long run.
        expect(second.weeks.slice(0, 3).map(w => slot(second.drafts, w.week_start, 2)!.distance_km)).toEqual([13, 13, 13])
        // A winter time trial would run on the treadmill; this one falls in March, outdoors.
        expect(slot(second.drafts, '2027-03-22', 1)).toMatchObject({ kind: 'time_trial', environment: 'outdoor' })
        // Back to distance: the long run climbs to the 16 km ceiling and stops.
        expect(third.weeks.slice(0, 3).map(w => slot(third.drafts, w.week_start, 2)!.distance_km)).toEqual([15, 16, 16])
    })

    it('makes every block a pace block once the long run is at its ceiling', () => {
        const plan = generatePlan({ plan: maintenance('2027-06-07', '2027-06-01'), hr: HR, fromWeek: '2027-06-07', volume: { recent_weekly_km: 40, longest_30d_km: 16 }, existing: [] })
        expect(plan.weeks.every(w => w.phase === 'maintenance_pace')).toBe(true)
        expect(plan.weeks.slice(0, 3).map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([16, 16, 16])
    })

    it('starts after a race with a distance block at 70% of the peak long run', () => {
        const plan = generatePlan({
            plan: maintenance('2027-04-19', '2027-04-11'), hr: HR, fromWeek: '2027-04-19',
            volume: { recent_weekly_km: 30, longest_30d_km: 21.1 }, existing: [], afterRace: { peak_long_km: 17 },
        })
        expect(plan.weeks[0].phase).toBe('maintenance_distance')
        expect(plan.weeks.map(w => slot(plan.drafts, w.week_start, 2)!.distance_km)).toEqual([11.5, 12.5, 13.5, 10])
    })
})

describe('generatePlan: invariants', () => {
    it('throws when the plan it would leave breaks an invariant', () => {
        // A completed slot 3 in a winter week cannot exist; keeping it breaks invariant 1.
        const bad: PlanWorkout = { ...slot(half.drafts, '2026-11-30', 1)!, slot: 3, status: 'completed' }
        const input: GenerateInput = { plan: HALF, hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [bad] }
        expect(() => generatePlan(input)).toThrow(PlanInvariantError)
        expect(() => generatePlan(input)).toThrow('1: week 2026-11-30 has slots 1,2,3; winter needs 1,2')
    })

    it('renders pace-only targets without HR', () => {
        const noHr = generatePlan({ plan: HALF, hr: { max: null, rest: null, lthr: null }, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [] })
        expect(slot(noHr.drafts, '2026-11-23', 1)!.notes).toBe('2 km easy (5:19–6:22/km). 3 × 6 min at 4:38–4:51/km, 2 min easy jog. 1.5 km easy.')
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/generate.test.ts`
Expected: FAIL, because `./generate` cannot be resolved.

- [ ] **Step 3: Write `generate.ts`**

```ts
import { MAIN_SETS, maintenanceChoice, raceWeekChoices, type QualityChoice, type WeekChoice } from './catalogue'
import {
    EASY_MIN_KM, INTENSITY_BY_KIND, MAINTENANCE_BLOCK_WEEKS, PEAK_LONG_KM, RACE_WEEK_STRIDE_COUNT, RECOVERY_MINUTES, STRIDE_COUNT,
} from './constants'
import { checkPlanInvariants, PROGRESSING } from './invariants'
import {
    afterRaceLong, blockEnd, blockPhase, blockTypeOf, maintenanceCeilingKm, maintenanceEasy, maintenanceLong,
    nextBlockType, type BlockType,
} from './maintenance'
import { maintenancePosition, raceWeeks } from './phases'
import { renderWorkout } from './render'
import { addWeeks, environmentOf, seasonOf, slotsOf } from './season'
import {
    easyStructure, estimate, goalPaceOf, longStructure, qualityStructure, raceStructure, timeTrialStructure,
    type StructureContext,
} from './structure'
import type {
    EffectiveHr, Environment, PlanWeek, PlanWorkout, RunningPlanRow, Slot, Structure, VolumeInputs, WorkoutDraft, WorkoutKind,
} from './types'
import {
    fillEasy, longRunCap, rampFactor, sizeCutbackWeek, sizeProgressingWeek, sizeRaceWeek, sizeTaperWeek, treadmillCapKm,
    type WeekSizing,
} from './volume'
import { buildZones, type LastTimePaces, type Zones } from './zones'

/**
 * The plan generator (running plan spec §3.1, §6). Pure. It builds the
 * workouts of every week from `fromWeek` on, re-anchoring on actual runs for
 * the first of them (§6.7), and never alters a completed or missed workout:
 * such a slot is kept as it is and counts toward its week's volume. Every
 * result is checked with `checkPlanInvariants`; a violation is a bug and
 * throws `PlanInvariantError`.
 */

export type GeneratePlan = Pick<RunningPlanRow, 'kind' | 'distance' | 'goal_seconds' | 'race_date' | 'start_week' | 'fitness'>

export type GenerateInput = {
    plan: GeneratePlan
    hr: EffectiveHr
    /** The first week to (re)generate, a Monday; clamped to the plan's start week. */
    fromWeek: string
    volume: VolumeInputs
    /** The plan's existing rows, any status. */
    existing: readonly PlanWorkout[]
    lastTime?: LastTimePaces
    /** Set when a maintenance plan follows a race: its first block starts from 70% of the peak long run. */
    afterRace?: { peak_long_km: number } | null
}

export type GenerateResult = {
    /** The rows to write: every generated slot that is not completed or missed. */
    drafts: WorkoutDraft[]
    /** The weeks generated, `fromWeek` on. */
    weeks: PlanWeek[]
    treadmillCapKm: number
}

export class PlanInvariantError extends Error {
    constructor(readonly violations: string[]) {
        super(`generated plan breaks ${violations.length} invariant(s): ${violations.join('; ')}`)
        this.name = 'PlanInvariantError'
    }
}

type State = {
    first: boolean
    refLong: number
    refEasy: number | null
    lastFullKm: number
    prevKm: number
    prevLong: number
    peak: { km: number; long: number } | null
}

function makeDraft(week: PlanWeek, slot: Slot, kind: WorkoutKind, environment: Environment, structure: Structure, zones: Zones): WorkoutDraft {
    const { distance_km, est_minutes } = estimate(structure, zones)
    const { title, notes } = renderWorkout({ kind, environment, structure }, zones)
    return {
        week_start: week.week_start, slot, phase: week.phase, environment, kind, intensity: INTENSITY_BY_KIND[kind],
        distance_km, est_minutes, structure, title, notes,
    }
}

function qualityDraft(week: PlanWeek, choice: QualityChoice, ctx: StructureContext, plan: GeneratePlan, zones: Zones): WorkoutDraft {
    if (choice.kind === 'race') {
        const race = raceStructure(plan.distance!, ctx.goalPace!)
        return makeDraft(week, 1, 'race', 'outdoor', race, zones)
    }
    if (choice.kind === 'time_trial') return makeDraft(week, 1, 'time_trial', ctx.environment, timeTrialStructure(ctx), zones)
    return makeDraft(week, 1, MAIN_SETS[choice.set].kind, ctx.environment, qualityStructure(choice.set, ctx), zones)
}

const weekKm = (rows: readonly { distance_km: number }[]) => Math.round(rows.reduce((s, r) => s + r.distance_km, 0) * 100) / 100

export function generatePlan(input: GenerateInput): GenerateResult {
    const { plan } = input
    const fromWeek = input.fromWeek < plan.start_week ? plan.start_week : input.fromWeek
    const zones = buildZones(plan.fitness.vdot, input.hr, input.lastTime ?? {})
    const tmCap = treadmillCapKm(zones.paces)
    const goalPace = plan.kind === 'race' ? goalPaceOf(plan.distance!, plan.goal_seconds!) : null
    const locked = new Map(input.existing.filter(r => r.status !== 'planned').map(r => [`${r.week_start}:${r.slot}`, r]))

    const state: State = {
        first: true,
        refLong: input.volume.longest_30d_km,
        refEasy: null,
        lastFullKm: input.volume.recent_weekly_km,
        prevKm: input.volume.recent_weekly_km,
        prevLong: input.volume.longest_30d_km,
        peak: null,
    }

    // The weeks and their sessions.
    let weeks: PlanWeek[]
    let choices: WeekChoice[]
    if (plan.kind === 'race') {
        const all = raceWeeks(plan.distance!, plan.start_week, plan.race_date!)
        const allChoices = raceWeekChoices(all, plan.distance!, plan.fitness.date)
        const lastPeak = all.filter(w => w.phase === 'peak').at(-1)
        if (lastPeak && lastPeak.week_start < fromWeek) {
            const rows = input.existing.filter(r => r.week_start === lastPeak.week_start)
            const long = rows.find(r => r.slot === 2)
            if (rows.length > 0) state.peak = { km: weekKm(rows), long: long?.distance_km ?? input.volume.longest_30d_km }
        }
        weeks = all.filter(w => w.week_start >= fromWeek)
        choices = allChoices.filter((_, i) => all[i].week_start >= fromWeek)
    } else {
        const layout = maintenanceLayout(input, fromWeek, state, tmCap)
        weeks = layout.weeks
        choices = layout.choices
    }

    const drafts: WorkoutDraft[] = []
    weeks.forEach((week, i) => {
        const environment = environmentOf(week.season)
        const summer = week.season === 'summer'
        const ctx: StructureContext = { zones, environment, vdot: plan.fitness.vdot, goalPace }
        const keep = (slot: Slot) => locked.get(`${week.week_start}:${slot}`)
        const rows: { slot: Slot; draft: WorkoutDraft | null; distance_km: number }[] = []
        const put = (slot: Slot, make: () => WorkoutDraft) => {
            const kept = keep(slot)
            const draft = kept ? null : make()
            rows.push({ slot, draft, distance_km: kept ? kept.distance_km : draft!.distance_km })
        }
        const choice = choices[i]
        const peak = state.peak ?? { km: input.volume.recent_weekly_km, long: input.volume.longest_30d_km }

        if (week.phase === 'recovery') {
            for (const slot of slotsOf(week.season)) {
                put(slot, () => makeDraft(week, slot, 'recovery', environment, easyStructure({ minutes: RECOVERY_MINUTES[slot] }, 0, ctx), zones))
            }
        } else if (choice.quality?.kind === 'race') {
            put(1, () => qualityDraft(week, choice.quality!, ctx, plan, zones))
            const kmOf = (minutes: number, slot: 2 | 3) =>
                estimate(easyStructure({ minutes }, slot === 2 ? RACE_WEEK_STRIDE_COUNT : 0, ctx), zones).distance_km
            const sized = sizeRaceWeek({ peakKm: peak.km, summer, kmOf })
            put(2, () => makeDraft(week, 2, 'easy_strides', environment, easyStructure({ minutes: sized.slot2_min }, RACE_WEEK_STRIDE_COUNT, ctx), zones))
            const slot3 = sized.slot3_min
            if (slot3 !== null) put(3, () => makeDraft(week, 3, 'easy', environment, easyStructure({ minutes: slot3 }, 0, ctx), zones))
        } else {
            put(1, () => qualityDraft(week, choice.quality!, ctx, plan, zones))
            const sized = sizeWeek({ week, qualityKm: rows[0].distance_km, environment, state, peak, input, tmCap })
            const finishKm = choice.long.kind === 'long_finish' ? choice.long.finish_km : 0
            put(2, () => makeDraft(week, 2, finishKm > 0 ? 'long_finish' : 'long', environment, longStructure(sized.long_km, finishKm, ctx), zones))
            const easyKm = sized.easy_km
            if (easyKm !== null) put(3, () => makeDraft(week, 3, 'easy_strides', environment, easyStructure({ km: easyKm }, STRIDE_COUNT, ctx), zones))
        }

        for (const row of rows) if (row.draft) drafts.push(row.draft)
        const km = weekKm(rows)
        const long = rows.find(r => r.slot === 2)?.distance_km ?? 0
        const easyKm = rows.find(r => r.slot === 3)?.distance_km ?? null
        state.prevKm = km
        state.prevLong = long
        if (PROGRESSING.includes(week.phase) && !week.cutback) {
            state.refLong = long
            state.lastFullKm = km
            if (easyKm !== null) state.refEasy = easyKm
        }
        if (week.phase === 'peak') state.peak = { km, long }
        state.first = false
    })

    // Check the whole plan as it will stand: earlier weeks as they are, kept slots, then the drafts.
    const plannedDrafts: PlanWorkout[] = drafts.map(d => ({ ...d, status: 'planned' as const }))
    const whole: PlanWorkout[] = [
        ...input.existing.filter(r => r.status !== 'planned' || r.week_start < fromWeek),
        ...plannedDrafts,
    ]
    const violations = checkPlanInvariants(whole, {
        plan: { kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week },
        fromWeek,
        volume: input.volume,
        treadmillCapKm: tmCap,
        previous: input.existing,
        previousRace: null,
    })
    if (violations.length > 0) throw new PlanInvariantError(violations)
    return { drafts, weeks, treadmillCapKm: tmCap }
}

/** Slot 2 and slot 3 of a week that is neither recovery nor race week. */
function sizeWeek(a: {
    week: PlanWeek
    qualityKm: number
    environment: Environment
    state: State
    peak: { km: number; long: number }
    input: GenerateInput
    tmCap: number
}): WeekSizing {
    const { week, qualityKm, environment, state, input, tmCap } = a
    const summer = week.season === 'summer'
    if (week.phase === 'taper') return sizeTaperWeek({ peakKm: a.peak.km, peakLong: a.peak.long, qualityKm, summer })
    if (week.cutback) return sizeCutbackWeek({ previousKm: state.prevKm, previousLong: state.prevLong, qualityKm, summer })

    const block = blockTypeOf(week.phase)
    let long: number
    if (block) {
        long = maintenanceLong(block, state.refLong, environment, maintenanceCeilingKm(environment, tmCap), tmCap)
        if (state.first && input.afterRace) long = Math.min(long, afterRaceLong(input.afterRace.peak_long_km))
    } else {
        long = longRunCap({ reference: state.refLong, peak: PEAK_LONG_KM[input.plan.distance!], environment, treadmillCapKm: tmCap })
    }
    const cap = state.first ? null : rampFactor(week.week_start) * state.lastFullKm
    const target = cap ?? Math.max(input.volume.recent_weekly_km, qualityKm + long + (summer ? EASY_MIN_KM : 0))
    const easy = !summer ? null
        : block && state.refEasy !== null && !state.first ? maintenanceEasy(block, state.refEasy)
        : fillEasy(target, qualityKm, long)
    return sizeProgressingWeek({ qualityKm, long, referenceLong: state.refLong, easy, cap })
}

/**
 * A maintenance plan's weeks from `fromWeek` to the end of its last block
 * (at least the block that holds `fromWeek`; never shorter than what exists).
 * Block types come from the rows that already exist in a block; a new block
 * alternates from the one before it, or starts with distance.
 */
function maintenanceLayout(input: GenerateInput, fromWeek: string, state: State, tmCap: number): { weeks: PlanWeek[]; choices: WeekChoice[] } {
    const start = input.plan.start_week
    const known = new Map<number, BlockType>()
    let lastExisting = fromWeek
    for (const row of input.existing) {
        if (row.week_start < start) continue
        if (row.week_start > lastExisting) lastExisting = row.week_start
        const type = blockTypeOf(row.phase)
        if (type && row.week_start < fromWeek) known.set(maintenancePosition(start, row.week_start).block, type)
    }
    const end = blockEnd(start, lastExisting)
    const weeks: PlanWeek[] = []
    const choices: WeekChoice[] = []
    for (let week = fromWeek; week <= end; week = addWeeks(week, 1)) {
        const { block, position } = maintenancePosition(start, week)
        const season = seasonOf(week)
        if (!known.has(block)) {
            const ceiling = maintenanceCeilingKm(environmentOf(season), tmCap)
            const type = input.afterRace && weeks.length === 0 ? 'distance' : nextBlockType(known.get(block - 1) ?? null, state.refLong, ceiling)
            known.set(block, type)
        }
        const type = known.get(block)!
        weeks.push({ week_start: week, index: block * MAINTENANCE_BLOCK_WEEKS + position, season, phase: blockPhase(type), cutback: position === 3 })
        choices.push({ quality: maintenanceChoice(type, position), long: { kind: 'long' } })
    }
    return { weeks, choices }
}
```

- [ ] **Step 4: Run the plan suite and type-check**

```bash
npx vitest run src/utils/running/plan
npx tsc --noEmit -p tsconfig.json
```

Expected: PASS, 153 tests in 14 files (21 in `generate.test.ts`); `tsc` is clean.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/generate.ts src/utils/running/plan/generate.test.ts
printf 'feat(running): the plan generator, race and maintenance, checked by the invariants\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 13: Persisting a plan — `regeneratePlan`

**Files:**
- Create: `src/utils/running/plan/persist.ts`, `persist.test.ts`

**Interfaces:**
- Consumes: Task 1's tables; Task 12's `generatePlan`; Task 9's `volumeInputs`; Task 6's
  `effectiveHr` and `medianRestingHr`; `RUNNING_SPORTS`.
- Produces:
  - `type RegenerateOptions = { fromWeek; today; timezone; afterRace?; lastTime?; now? }`
  - `type RegenerateResult = { drafts: WorkoutDraft[]; written: number; deleted: number }`
  - `toWorkoutRow(row: Record<string, unknown>): RunningWorkoutRow`
  - `loadWorkouts(supabase: SupabaseClient, userId: string, planId: string): Promise<RunningWorkoutRow[]>`
  - `loadGenerationInputs(supabase, userId, today, timezone): Promise<{ volume: VolumeInputs; restingMedian: number | null }>`
  - `regeneratePlan(supabase: SupabaseClient, userId: string, plan: RunningPlanRow, opts: RegenerateOptions): Promise<RegenerateResult>`

  The one entry point for every regeneration (stage now, Wave 2b's actions, Wave 3's
  operations). Upserts on `(user_id, week_start, slot)`, so ids stay stable and
  `planned_sessions` links survive; deletes the planned rows from `fromWeek` on that the new plan
  no longer has; never touches a completed or missed row. Activity dates are local, through the
  planner's timezone.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/plan/persist.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadGenerationInputs, loadWorkouts, regeneratePlan } from './persist'
import type { Fitness, RunningPlanRow } from './types'

const stackIsUp = await checkStackIsUp()

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-10', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const TODAY = '2026-11-19'
const TZ = 'Europe/Helsinki'
const now = () => new Date('2026-11-19T07:30:00.000Z')

describe.skipIf(!stackIsUp)('regeneratePlan', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `running-plan-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    let plan: RunningPlanRow

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const inserted = await admin.from('running_plans').insert({
            user_id: userId, kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11',
            start_week: '2026-11-23', fitness: FITNESS,
            hr: { max: { value: 190, source: 'manual' }, lthr: { value: 172, source: 'manual' } },
        }).select('*').single()
        expect(inserted.error).toBeNull()
        plan = inserted.data as RunningPlanRow
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('reads recent volume by local date and the resting-HR median', async () => {
        const runs = [
            // 22:30 UTC on Sunday 15 November is 00:30 on Monday 16 November in Helsinki: this week, not the last four.
            { started_at: '2026-11-15T22:30:00Z', distance_km: 9 },
            { started_at: '2026-11-08T07:00:00Z', distance_km: 12 },
            { started_at: '2026-10-25T07:00:00Z', distance_km: 8 },
        ]
        for (const [i, r] of runs.entries()) {
            const { error } = await admin.from('garmin_activities').insert({ user_id: userId, garmin_activity_id: stamp + i, sport: 'running', ...r })
            expect(error).toBeNull()
        }
        for (const [date, resting_hr] of [['2026-11-17', 50], ['2026-11-18', 52], ['2026-11-19', 49], ['2026-11-10', 70]] as const) {
            const { error } = await admin.from('garmin_daily_metrics').insert({ user_id: userId, date, resting_hr })
            expect(error).toBeNull()
        }
        expect(await loadGenerationInputs(user, userId, TODAY, TZ)).toEqual({
            volume: { recent_weekly_km: 5, longest_30d_km: 12 },
            restingMedian: 50,
        })
    })

    it('writes the whole plan the first time, all planned', async () => {
        const result = await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        const rows = await loadWorkouts(user, userId, plan.id)
        // 8 summer weeks of 3 runs, 13 winter weeks of 2.
        expect(result).toMatchObject({ written: 50, deleted: 0 })
        expect(rows).toHaveLength(50)
        expect(rows.every(r => r.status === 'planned' && r.source === 'generator')).toBe(true)
        expect(rows.find(r => r.kind === 'race')).toMatchObject({ week_start: '2027-04-05', slot: 1, environment: 'outdoor', distance_km: 21.1 })
        const stamped = await admin.from('running_plans').select('generated_at').eq('id', plan.id).single()
        expect(stamped.data!.generated_at).toBe('2026-11-19T07:30:00+00:00')
    })

    it('keeps ids, never touches a completed row, and deletes the weeks a moved race no longer has', async () => {
        const before = await loadWorkouts(user, userId, plan.id)
        const done = before.find(r => r.week_start === '2026-11-23' && r.slot === 1)!
        const marked = await admin.from('running_workouts').update({ status: 'completed', notes: 'ran it' }).eq('id', done.id)
        expect(marked.error).toBeNull()

        const moved: RunningPlanRow = { ...plan, race_date: '2027-03-28' }
        const updated = await admin.from('running_plans').update({ race_date: '2027-03-28' }).eq('id', plan.id)
        expect(updated.error).toBeNull()
        const result = await regeneratePlan(user, userId, moved, { fromWeek: '2026-11-23', today: TODAY, timezone: TZ, now })
        // Race week moves to 22 March and recovery to 29 March: 5 and 12 April lose their 6 rows.
        expect(result.deleted).toBe(6)

        const after = await loadWorkouts(user, userId, plan.id)
        expect(after.find(r => r.id === done.id)).toMatchObject({ status: 'completed', notes: 'ran it' })
        const kept = after.find(r => r.week_start === '2026-11-30' && r.slot === 2)!
        expect(kept.id).toBe(before.find(r => r.week_start === '2026-11-30' && r.slot === 2)!.id)
        expect(after.filter(r => r.week_start >= '2027-04-05')).toEqual([])
        expect(after.find(r => r.kind === 'race')).toMatchObject({ week_start: '2027-03-22', slot: 1 })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/plan/persist.test.ts`
Expected: FAIL, because `./persist` cannot be resolved. If the suite shows as skipped, the stack
is down: start it and rerun.

- [ ] **Step 3: Write `persist.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { RECENT_WEEKS, RESTING_HR_DAYS } from './constants'
import { generatePlan, type GenerateInput } from './generate'
import { addDays, weekStartOf } from './season'
import type { PlanWorkout, RunningPlanRow, RunningWorkoutRow, WorkoutDraft } from './types'
import { volumeInputs } from './volume'
import { effectiveHr, medianRestingHr, type LastTimePaces } from './zones'

/**
 * Reads what the generator needs, runs it, and writes the result (running
 * plan spec §5.1). The one entry point for every regeneration: the Running
 * Coach stage now, the Running tab's actions in Wave 2b, operations in Wave 3.
 *
 * - Upserts on (user_id, week_start, slot), so workout ids stay stable and
 *   planned_sessions links survive.
 * - Never touches a completed or missed row; the generator keeps those slots.
 * - Deletes the planned rows from `fromWeek` on that the new plan no longer
 *   has (a week that lost a slot, weeks past a moved race); the
 *   planned_sessions foreign key then falls to NULL.
 * - Runs under the caller's session; every write names user_id. A database
 *   error throws `Error('<table> <step>: <code>')`, never a payload.
 */

export type RegenerateOptions = {
    fromWeek: string
    today: string
    timezone: string
    afterRace?: GenerateInput['afterRace']
    lastTime?: LastTimePaces
    now?: () => Date
}

export type RegenerateResult = { drafts: WorkoutDraft[]; written: number; deleted: number }

const WORKOUT_COLUMNS = 'id, user_id, plan_id, week_start, slot, phase, environment, kind, intensity, distance_km, est_minutes, structure, title, notes, status, garmin_activity_id, actual, source'

/** NUMERIC comes back from PostgREST as a number here, but never trust it to: coerce. */
export function toWorkoutRow(row: Record<string, unknown>): RunningWorkoutRow {
    return { ...(row as RunningWorkoutRow), distance_km: Number(row.distance_km), garmin_activity_id: row.garmin_activity_id === null ? null : Number(row.garmin_activity_id) }
}

export async function loadWorkouts(supabase: SupabaseClient, userId: string, planId: string): Promise<RunningWorkoutRow[]> {
    const { data, error } = await supabase
        .from('running_workouts')
        .select(WORKOUT_COLUMNS)
        .eq('user_id', userId)
        .eq('plan_id', planId)
        .order('week_start')
        .order('slot')
    if (error) throw new Error(`running_workouts read: ${error.code}`)
    return (data ?? []).map(r => toWorkoutRow(r as Record<string, unknown>))
}

/** The generator's inputs from the database: recent volume and the resting-HR median. */
export async function loadGenerationInputs(supabase: SupabaseClient, userId: string, today: string, timezone: string) {
    // Five weeks before this Monday covers both the four complete weeks and the
    // last 30 days, with a day to spare for the timezone; volumeInputs filters exactly.
    const earliest = addDays(weekStartOf(today), -7 * (RECENT_WEEKS + 1))
    const runs = await supabase
        .from('garmin_activities')
        .select('started_at, distance_km')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .gte('started_at', `${earliest}T00:00:00Z`)
    if (runs.error) throw new Error(`garmin_activities read: ${runs.error.code}`)
    const volume = volumeInputs(
        (runs.data ?? []).map(r => ({ date: formatInTimeZone(r.started_at as string, timezone, 'yyyy-MM-dd'), km: Number(r.distance_km ?? 0) })),
        today,
    )
    const metrics = await supabase
        .from('garmin_daily_metrics')
        .select('resting_hr')
        .eq('user_id', userId)
        .gte('date', addDays(today, -(RESTING_HR_DAYS - 1)))
        .lte('date', today)
    if (metrics.error) throw new Error(`garmin_daily_metrics read: ${metrics.error.code}`)
    const restingMedian = medianRestingHr((metrics.data ?? []).map(m => (m.resting_hr as number | null) ?? null))
    return { volume, restingMedian }
}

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

    const { drafts } = generatePlan({
        plan,
        hr: effectiveHr(plan.hr, restingMedian),
        fromWeek,
        volume,
        existing: existing as PlanWorkout[],
        lastTime: opts.lastTime,
        afterRace: opts.afterRace,
    })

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
    return { drafts, written: drafts.length, deleted: stale.length }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/plan/persist.test.ts`
Expected: PASS, 3 tests, none skipped.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/plan/persist.ts src/utils/running/plan/persist.test.ts
printf 'feat(running): regeneratePlan reads volume and HR, upserts by slot, keeps completed rows\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 14: The reconcile code steps, pure

**Files:**
- Create: `src/utils/running/coach/reconcile.ts`, `reconcile.test.ts`

**Interfaces:**
- Consumes: Task 5's `anchorFromResult`, `detrainingFactor`, `isDetrainingGap`, `roundVdot`;
  Task 4's calendar and constants; `isTreadmillSport`, `LapRow`, `mapLaps` and the spike's lap
  fixtures (tests).
- Produces:
  - `type ReconcileLap`, `type ReconcileActivity`, `type ReconcileSession`, `type ReconcileInput`
  - `type AppliedStep` (`match`, `unplanned`, `missed`, `reanchor`, `reanchor_skipped`,
    `detraining`, `maintenance`, `regenerate`, `extend`)
  - `type Match = { workout_id: string; garmin_activity_id: number; actual: WorkoutActual }`
  - `type ReconcileOutcome = { matches; missed; fitness; fitnessChanged; transition; regenerateFrom; applied; reviewed }`
  - `type Result = { distance_m: number; seconds: number }`
  - `actualOf(activity): WorkoutActual`, `matchActivities(activities, workouts, sessions)`,
    `missedWorkouts(workouts, matched, today): string[]`,
    `timeTrialResult(laps, treadmill): Result | null`, `raceResult(activity): Result | null`,
    `gapBefore(date, runDates, fitness): number | null`, `reconcile(input: ReconcileInput): ReconcileOutcome`

  Lap facts this relies on (spike §8): all reps of a structured run share `wktStepIndex` 1; a
  rep boundary is a RECOVERY lap; the 1 km auto-lap splits a 3×10's reps across two laps; every
  structured run ends with a 1–4 s ACTIVE stop lap with no step index. The time-trial reading
  therefore sums every ACTIVE or INTERVAL lap that carries a step index, which merges split reps
  and drops the stop lap. Wave 3's shape detection builds on the same facts.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/reconcile.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import { mapLaps } from '@/utils/garmin/mapping'
import type { Fitness, Phase, RunningWorkoutRow, Slot, WorkoutKind } from '@/utils/running/plan/types'
import {
    actualOf, gapBefore, matchActivities, missedWorkouts, raceResult, reconcile, timeTrialResult,
    type ReconcileActivity, type ReconcileInput, type ReconcileLap,
} from './reconcile'

function workout(id: string, week_start: string, slot: Slot, kind: WorkoutKind, distance_km: number, phase: Phase = 'base'): RunningWorkoutRow {
    return {
        id, user_id: 'u', plan_id: 'p', week_start, slot, phase, environment: 'outdoor', kind, intensity: 'easy',
        distance_km, est_minutes: 60, structure: { segments: [] }, title: kind, notes: '', status: 'planned',
        garmin_activity_id: null, actual: null, source: 'generator',
    }
}

function run(id: number, date: string, km: number, extra: Partial<ReconcileActivity> = {}): ReconcileActivity {
    return { garmin_activity_id: id, date, sport: 'running', distance_km: km, duration_minutes: Math.round(km * 6), avg_hr: 150, laps: [], ...extra }
}

const lap = (lap_index: number, distance_m: number, duration_seconds: number, intensity_type: string | null = null, wkt_step_index: number | null = null): ReconcileLap =>
    ({ lap_index, distance_m, duration_seconds, moving_seconds: duration_seconds, intensity_type, wkt_step_index })

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-10-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}

// Last week (16 Nov) and this week (23 Nov); today is Thursday 26 November 2026.
const WORKOUTS = [
    workout('w1', '2026-11-16', 1, 'tempo', 9.9), workout('w2', '2026-11-16', 2, 'long', 12), workout('w3', '2026-11-16', 3, 'easy_strides', 6),
    workout('w4', '2026-11-23', 1, 'intervals', 9.7), workout('w5', '2026-11-23', 2, 'long', 13), workout('w6', '2026-11-23', 3, 'easy_strides', 6.5),
]

describe('matchActivities', () => {
    it('pairs runs with the closest planned workout of their week, oldest run first', () => {
        const { matches, unplanned } = matchActivities([run(2, '2026-11-22', 12.3), run(1, '2026-11-17', 10.1)], WORKOUTS, [])
        expect(matches.map(m => [m.garmin_activity_id, m.workout_id, m.via])).toEqual([[1, 'w1', 'week'], [2, 'w2', 'week']])
        expect(unplanned).toEqual([])
    })

    it('takes the workout behind a planned session on the run\'s date first', () => {
        const { matches } = matchActivities([run(3, '2026-11-24', 6.4)], WORKOUTS, [{ planned_date: '2026-11-24', running_workout_id: 'w4' }])
        expect(matches.map(m => [m.workout_id, m.via])).toEqual([['w4', 'session']])
    })

    it('breaks a distance tie toward the lower slot', () => {
        const { matches } = matchActivities([run(4, '2026-11-25', 9.75)], [workout('a', '2026-11-23', 3, 'easy_strides', 9.8), workout('b', '2026-11-23', 1, 'tempo', 9.7)], [])
        expect(matches[0].workout_id).toBe('b')
    })

    it('leaves a run with no planned workout in its week unplanned, and never reuses a workout', () => {
        const { matches, unplanned } = matchActivities([run(5, '2026-11-09', 5), run(6, '2026-11-24', 13), run(7, '2026-11-24', 13.1)], [workout('w5', '2026-11-23', 2, 'long', 13)], [])
        expect(matches.map(m => m.garmin_activity_id)).toEqual([6])
        expect(unplanned).toEqual([5, 7])
    })

    it('records the matched run as actual', () => {
        const laps = mapLaps('u', 9, splitsOutdoor, '2026-11-24T08:00:00Z')
        expect(actualOf(run(9, '2026-11-24', 13.38, { laps }))).toEqual({
            distance_km: 13.38, moving_seconds: 5843, pace_s_per_km: 437, avg_hr: 150, flags: [],
        })
        expect(actualOf(run(9, '2026-11-24', 8, { duration_minutes: 48 }))).toEqual({
            distance_km: 8, moving_seconds: 2880, pace_s_per_km: 360, avg_hr: 150, flags: [],
        })
    })
})

describe('missedWorkouts', () => {
    it('marks a planned workout missed once its week has ended, and never one of this week', () => {
        expect(missedWorkouts(WORKOUTS, new Set(['w1', 'w2']), '2026-11-26')).toEqual(['w3'])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-11-22')).toEqual([])
        expect(missedWorkouts(WORKOUTS, new Set(), '2026-11-23')).toEqual(['w1', 'w2', 'w3'])
    })
})

describe('results', () => {
    it('reads an outdoor structured time trial from its work step, leaving out the stop lap', () => {
        const laps = mapLaps('u', 1, splits3x10, '2026-11-24T08:00:00Z')
        expect(timeTrialResult(laps, false)).toEqual({ distance_m: 5120, seconds: 1800 })
    })

    it('reads an auto-lapped outdoor time trial as the fastest 5 km of consecutive laps', () => {
        const laps = mapLaps('u', 1, splitsOutdoor, '2026-11-24T08:00:00Z')
        expect(timeTrialResult(laps, false)).toEqual({ distance_m: 5000, seconds: 1895 })
        const faster = [lap(1, 2000, 760), lap(2, 1000, 280), lap(3, 1000, 270), lap(4, 1000, 272), lap(5, 1000, 268), lap(6, 1000, 275), lap(7, 1500, 600)]
        expect(timeTrialResult(faster, false)).toEqual({ distance_m: 5000, seconds: 1365 })
    })

    it('scores the treadmill lap closest to 5 km as exactly 5,000 m', () => {
        const laps = [lap(1, 2000, 720), lap(2, 5040, 1260), lap(3, 1500, 560)]
        expect(timeTrialResult(laps, true)).toEqual({ distance_m: 5000, seconds: 1260 })
        expect(timeTrialResult(mapLaps('u', 1, splits3x10, 'x'), true)).toEqual({ distance_m: 5000, seconds: 1800 })
    })

    it('finds no result without 5 km of laps', () => {
        expect(timeTrialResult([lap(1, 3000, 900)], false)).toBeNull()
        expect(timeTrialResult([], true)).toBeNull()
    })

    it('reads a race as the whole activity', () => {
        expect(raceResult(run(1, '2026-11-29', 21.1, { laps: [lap(1, 10000, 2900), lap(2, 11120, 3250)] }))).toEqual({ distance_m: 21120, seconds: 6150 })
        expect(raceResult(run(1, '2026-11-29', 10, { duration_minutes: 47 }))).toEqual({ distance_m: 10000, seconds: 2820 })
    })
})

describe('gapBefore', () => {
    it('counts from the later of the previous run, the anchor and the last detraining', () => {
        expect(gapBefore('2026-11-24', ['2026-10-01', '2026-11-12', '2026-11-24'], FITNESS)).toBe(12)
        expect(gapBefore('2026-11-24', ['2026-10-01'], FITNESS)).toBe(35)
        expect(gapBefore('2026-11-24', ['2026-10-01'], { ...FITNESS, last_detrain_on: '2026-11-20' })).toBe(4)
        expect(gapBefore('2026-10-15', [], FITNESS)).toBeNull()
    })
})

describe('reconcile', () => {
    const input = (over: Partial<ReconcileInput>): ReconcileInput => ({
        today: '2026-11-26',
        plan: { kind: 'race', distance: 'half', race_date: '2027-04-11', fitness: FITNESS },
        workouts: WORKOUTS,
        sessions: [],
        activities: [],
        runDates: [],
        ...over,
    })

    it('matches, marks missed and lists every step', () => {
        const out = reconcile(input({ activities: [run(1, '2026-11-17', 10.1), run(2, '2026-11-22', 12.3)], runDates: ['2026-11-15', '2026-11-17', '2026-11-22'] }))
        expect(out.applied).toEqual([
            { step: 'match', garmin_activity_id: 1, workout_id: 'w1', via: 'week' },
            { step: 'match', garmin_activity_id: 2, workout_id: 'w2', via: 'week' },
            { step: 'missed', workout_id: 'w3' },
        ])
        expect(out).toMatchObject({ missed: ['w3'], fitnessChanged: false, transition: null, regenerateFrom: null, reviewed: [1, 2] })
    })

    it('re-anchors on a completed time trial and regenerates from next Monday', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const laps = [lap(1, 2000, 700, 'WARMUP', 0), ...[2, 3, 4, 5, 6].map(i => lap(i, 1000, 270, 'ACTIVE', 1)), lap(7, 1500, 540, 'COOLDOWN', 2), lap(8, 3, 2, 'ACTIVE', null)]
        const out = reconcile(input({ workouts: [trial], activities: [run(8, '2026-11-25', 8.5, { laps })], runDates: ['2026-11-22', '2026-11-25'] }))
        expect(out.fitness).toEqual({
            vdot: 43.4, source: 'time_trial', distance_m: 5000, seconds: 1350, date: '2026-11-25', confidence: 'high',
            last_raise_on: null, last_reanchor_on: '2026-11-26', last_detrain_on: null,
        })
        expect(out.applied).toContainEqual({ step: 'reanchor', garmin_activity_id: 8, source: 'time_trial', vdot_from: 45, vdot_to: 43.4 })
        expect(out.regenerateFrom).toBe('2026-11-30')
    })

    it('skips a re-anchor it cannot read, and says so', () => {
        const trial = workout('tt', '2026-11-23', 1, 'time_trial', 8.5)
        const out = reconcile(input({ workouts: [trial], activities: [run(8, '2026-11-25', 3, { laps: [lap(1, 3000, 900)] })], runDates: ['2026-11-22', '2026-11-25'] }))
        expect(out.applied).toContainEqual({ step: 'reanchor_skipped', garmin_activity_id: 8, reason: 'no 5 km of laps' })
        expect(out.fitnessChanged).toBe(false)
    })

    it('lowers VDOT once for a gap of 10 days or more, on the first run after it', () => {
        const out = reconcile(input({
            activities: [run(3, '2026-11-24', 6.4), run(4, '2026-11-25', 6.5)],
            runDates: ['2026-10-01', '2026-11-12', '2026-11-24', '2026-11-25'],
        }))
        expect(out.applied.filter(s => s.step === 'detraining')).toEqual([
            { step: 'detraining', garmin_activity_id: 3, gap_days: 12, factor: expect.closeTo(0.979, 10), vdot_from: 45, vdot_to: 44.1 },
        ])
        expect(out.fitness).toMatchObject({ vdot: 44.1, last_detrain_on: '2026-11-24' })
        expect(out.regenerateFrom).toBe('2026-11-30')
    })

    it('turns a race plan into maintenance once the race is run, two weeks after race week', () => {
        const plan = { kind: 'race' as const, distance: 'half' as const, race_date: '2026-11-29', fitness: FITNESS }
        const rows = [workout('p', '2026-11-09', 2, 'long', 17, 'peak'), workout('race', '2026-11-23', 1, 'race', 21.1, 'taper')]
        const raceRun = run(10, '2026-11-29', 21.1, { laps: [lap(1, 21100, 6000)] })
        const out = reconcile(input({ today: '2026-11-29', plan, workouts: rows, activities: [raceRun], runDates: ['2026-11-26', '2026-11-29'] }))
        expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 17 })
        expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
        expect(out.regenerateFrom).toBe('2026-12-07')
        expect(out.fitness).toMatchObject({ source: 'race', confidence: 'high', last_reanchor_on: '2026-11-29' })
    })

    it('turns a race plan into maintenance when the race is missed', () => {
        const plan = { kind: 'race' as const, distance: '10k' as const, race_date: '2026-11-29', fitness: FITNESS }
        const out = reconcile(input({ today: '2026-12-01', plan, workouts: [workout('race', '2026-11-23', 1, 'race', 10, 'taper')] }))
        expect(out.missed).toEqual(['race'])
        expect(out.transition).toEqual({ start_week: '2026-12-07', peak_long_km: 14 })
        expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_missed', start_week: '2026-12-07' })
    })

    it('has nothing to do without new runs or ended weeks', () => {
        const out = reconcile(input({ today: '2026-11-18', workouts: WORKOUTS.slice(0, 3) }))
        expect(out).toMatchObject({ applied: [], reviewed: [], missed: [], regenerateFrom: null })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/reconcile.test.ts`
Expected: FAIL, because `./reconcile` cannot be resolved.

- [ ] **Step 3: Write `reconcile.ts`**

```ts
import { isTreadmillSport } from '@/utils/garmin/sports'
import type { LapRow } from '@/utils/garmin/types'
import { anchorFromResult } from '@/utils/running/plan/anchor'
import { PEAK_LONG_KM, TIME_TRIAL_M } from '@/utils/running/plan/constants'
import { addDays, addWeeks, daysBetween, nextMonday, weekStartOf } from '@/utils/running/plan/season'
import type { Fitness, RunningPlanRow, RunningWorkoutRow, WorkoutActual } from '@/utils/running/plan/types'
import { detrainingFactor, isDetrainingGap, roundVdot } from '@/utils/running/plan/vdot'

/**
 * The Running Coach's code steps (running plan spec §7.2), as pure functions
 * over rows the stage has already read: match, missed, results (re-anchor),
 * detraining. The maintenance extension runs after regeneration and lives in
 * `plan/maintenance.ts` (`extensionFrom`). Each step is listed in `applied`.
 */

export type ReconcileLap = Pick<LapRow, 'lap_index' | 'duration_seconds' | 'moving_seconds' | 'distance_m' | 'intensity_type' | 'wkt_step_index'>

export type ReconcileActivity = {
    garmin_activity_id: number
    /** The local date the run started on. */
    date: string
    sport: string | null
    distance_km: number | null
    duration_minutes: number | null
    avg_hr: number | null
    laps: ReconcileLap[]
}

/** A live planned session that carries a running workout (written from Wave 2c). */
export type ReconcileSession = { planned_date: string; running_workout_id: string }

export type ReconcileInput = {
    today: string
    plan: Pick<RunningPlanRow, 'kind' | 'distance' | 'race_date' | 'fitness'>
    workouts: readonly RunningWorkoutRow[]
    sessions: readonly ReconcileSession[]
    /** Running activities with laps synced and not yet reviewed. */
    activities: readonly ReconcileActivity[]
    /** The local date of every running activity on record, for detraining gaps. */
    runDates: readonly string[]
}

export type AppliedStep =
    | { step: 'match'; garmin_activity_id: number; workout_id: string; via: 'session' | 'week' }
    | { step: 'unplanned'; garmin_activity_id: number }
    | { step: 'missed'; workout_id: string }
    | { step: 'reanchor'; garmin_activity_id: number; source: 'time_trial' | 'race'; vdot_from: number; vdot_to: number }
    | { step: 'reanchor_skipped'; garmin_activity_id: number; reason: string }
    | { step: 'detraining'; garmin_activity_id: number; gap_days: number; factor: number; vdot_from: number; vdot_to: number }
    | { step: 'maintenance'; reason: 'race_completed' | 'race_missed'; start_week: string }
    | { step: 'regenerate'; from_week: string }
    | { step: 'extend'; from_week: string }

export type Match = { workout_id: string; garmin_activity_id: number; actual: WorkoutActual }

export type ReconcileOutcome = {
    matches: Match[]
    missed: string[]
    fitness: Fitness
    fitnessChanged: boolean
    /** A race plan whose race is done or missed becomes a maintenance plan from this week. */
    transition: { start_week: string; peak_long_km: number } | null
    regenerateFrom: string | null
    applied: AppliedStep[]
    /** Every activity processed, to be stamped `reviewed_at`. */
    reviewed: number[]
}

export type Result = { distance_m: number; seconds: number }

const sum = (laps: readonly ReconcileLap[], key: 'duration_seconds' | 'moving_seconds' | 'distance_m') =>
    laps.reduce((total, lap) => total + (lap[key] ?? 0), 0)

/** The matched run as `running_workouts.actual` (Wave 3 adds the signal flags). */
export function actualOf(activity: ReconcileActivity): WorkoutActual {
    const distanceKm = activity.distance_km ?? (activity.laps.length > 0 ? Math.round(sum(activity.laps, 'distance_m') / 10) / 100 : null)
    const moving = activity.laps.length > 0 ? Math.round(sum(activity.laps, 'moving_seconds'))
        : activity.duration_minutes !== null ? activity.duration_minutes * 60 : null
    return {
        distance_km: distanceKm,
        moving_seconds: moving,
        pace_s_per_km: distanceKm && moving ? Math.round(moving / distanceKm) : null,
        avg_hr: activity.avg_hr,
        flags: [],
    }
}

/** Closest prescribed distance to the run's; ties go to the lower slot. */
function closest(candidates: readonly RunningWorkoutRow[], km: number): RunningWorkoutRow | undefined {
    return [...candidates].sort((a, b) => Math.abs(a.distance_km - km) - Math.abs(b.distance_km - km) || a.slot - b.slot)[0]
}

/**
 * 1. Match: the session-linked workout on the run's date, else the unmatched
 * planned workout of the same week with the closest distance, else unplanned.
 * Runs are taken oldest first, so an earlier run claims its workout first.
 */
export function matchActivities(
    activities: readonly ReconcileActivity[],
    workouts: readonly RunningWorkoutRow[],
    sessions: readonly ReconcileSession[],
): { matches: (Match & { via: 'session' | 'week' })[]; unplanned: number[] } {
    const open = new Map(workouts.filter(w => w.status === 'planned').map(w => [w.id, w]))
    const matches: (Match & { via: 'session' | 'week' })[] = []
    const unplanned: number[] = []
    for (const activity of sortRuns(activities)) {
        const km = activity.distance_km ?? 0
        const linked = sessions
            .filter(s => s.planned_date === activity.date)
            .map(s => open.get(s.running_workout_id))
            .filter((w): w is RunningWorkoutRow => w !== undefined)
        let pick = closest(linked, km)
        let via: 'session' | 'week' = 'session'
        if (!pick) {
            pick = closest([...open.values()].filter(w => w.week_start === weekStartOf(activity.date)), km)
            via = 'week'
        }
        if (!pick) {
            unplanned.push(activity.garmin_activity_id)
            continue
        }
        open.delete(pick.id)
        matches.push({ workout_id: pick.id, garmin_activity_id: activity.garmin_activity_id, actual: actualOf(activity), via })
    }
    return { matches, unplanned }
}

/** 2. Missed: a planned workout whose week ended before today and that nothing matched. Never moved. */
export function missedWorkouts(workouts: readonly RunningWorkoutRow[], matched: ReadonlySet<string>, today: string): string[] {
    return workouts
        .filter(w => w.status === 'planned' && !matched.has(w.id) && addDays(w.week_start, 7) <= today)
        .map(w => w.id)
}

/** The structured work step's laps: ACTIVE or INTERVAL laps that carry a step index (the final stop lap has none). */
function workStepLaps(laps: readonly ReconcileLap[]): ReconcileLap[] {
    return laps.filter(l => l.wkt_step_index !== null && (l.intensity_type === 'ACTIVE' || l.intensity_type === 'INTERVAL'))
}

/**
 * 3. A time trial's result. Outdoors: the structured work step when there is
 * one, else the fastest run of consecutive laps covering 5 km. On the
 * treadmill the belt is the authority: the lap (or work step) closest to 5 km,
 * scored as exactly 5,000 m.
 */
export function timeTrialResult(laps: readonly ReconcileLap[], treadmill: boolean): Result | null {
    const sorted = [...laps].sort((a, b) => a.lap_index - b.lap_index)
    const step = workStepLaps(sorted)
    if (treadmill) {
        const candidates = step.length > 0 ? [step] : sorted.map(l => [l])
        const best = candidates
            .filter(c => sum(c, 'distance_m') > 0)
            .sort((a, b) => Math.abs(sum(a, 'distance_m') - TIME_TRIAL_M) - Math.abs(sum(b, 'distance_m') - TIME_TRIAL_M))[0]
        return best ? { distance_m: TIME_TRIAL_M, seconds: Math.round(sum(best, 'duration_seconds')) } : null
    }
    if (step.length > 0) return { distance_m: Math.round(sum(step, 'distance_m')), seconds: Math.round(sum(step, 'duration_seconds')) }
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

/** 3. A race's result: the whole activity. */
export function raceResult(activity: ReconcileActivity): Result | null {
    if (activity.laps.length > 0) return { distance_m: Math.round(sum(activity.laps, 'distance_m')), seconds: Math.round(sum(activity.laps, 'duration_seconds')) }
    if (activity.distance_km !== null && activity.duration_minutes !== null) return { distance_m: activity.distance_km * 1000, seconds: activity.duration_minutes * 60 }
    return null
}

/**
 * 4. The days without running before `date`, counted from the later of the
 * previous run, the anchor's date and the last detraining. Null when that
 * start is not before `date`.
 */
export function gapBefore(date: string, runDates: readonly string[], fitness: Fitness): number | null {
    const previous = runDates.filter(d => d < date).sort().at(-1) ?? null
    const start = [previous, fitness.date, fitness.last_detrain_on ?? null].filter((d): d is string => d !== null).sort().at(-1)
    if (!start || start >= date) return null
    return daysBetween(start, date)
}

function sortRuns<T extends { date: string; garmin_activity_id: number }>(runs: readonly T[]): T[] {
    return [...runs].sort((a, b) => (a.date === b.date ? a.garmin_activity_id - b.garmin_activity_id : a.date < b.date ? -1 : 1))
}

function peakLongKm(workouts: readonly RunningWorkoutRow[], plan: ReconcileInput['plan']): number {
    const longs = workouts.filter(w => w.slot === 2 && (w.kind === 'long' || w.kind === 'long_finish'))
    const peak = longs.filter(w => w.phase === 'peak')
    const pool = peak.length > 0 ? peak : longs
    if (pool.length > 0) return Math.max(...pool.map(w => w.distance_km))
    return plan.distance ? PEAK_LONG_KM[plan.distance] : 0
}

export function reconcile(input: ReconcileInput): ReconcileOutcome {
    const applied: AppliedStep[] = []
    const byId = new Map(input.workouts.map(w => [w.id, w]))
    const runs = sortRuns(input.activities)
    const byActivity = new Map(runs.map(a => [a.garmin_activity_id, a]))

    // 1. Match.
    const { matches, unplanned } = matchActivities(runs, input.workouts, input.sessions)
    for (const m of matches) applied.push({ step: 'match', garmin_activity_id: m.garmin_activity_id, workout_id: m.workout_id, via: m.via })
    for (const id of unplanned) applied.push({ step: 'unplanned', garmin_activity_id: id })

    // 2. Missed.
    const missed = missedWorkouts(input.workouts, new Set(matches.map(m => m.workout_id)), input.today)
    for (const id of missed) applied.push({ step: 'missed', workout_id: id })

    // 3. Results: a completed time trial or race re-anchors VDOT; the latest wins.
    let fitness = input.plan.fitness
    let fitnessChanged = false
    const reanchored = new Set<number>()
    for (const m of matches) {
        const workout = byId.get(m.workout_id)!
        if (workout.kind !== 'time_trial' && workout.kind !== 'race') continue
        const activity = byActivity.get(m.garmin_activity_id)!
        const treadmill = isTreadmillSport(activity.sport)
        const result = workout.kind === 'race' ? raceResult(activity) : timeTrialResult(activity.laps, treadmill)
        if (!result) {
            applied.push({ step: 'reanchor_skipped', garmin_activity_id: activity.garmin_activity_id, reason: 'no 5 km of laps' })
            continue
        }
        const anchor = anchorFromResult({ source: workout.kind, ...result, date: activity.date, environment: treadmill ? 'treadmill' : 'outdoor' })
        applied.push({ step: 'reanchor', garmin_activity_id: activity.garmin_activity_id, source: workout.kind, vdot_from: fitness.vdot, vdot_to: anchor.vdot })
        fitness = { ...anchor, last_raise_on: fitness.last_raise_on, last_reanchor_on: input.today, last_detrain_on: fitness.last_detrain_on ?? null }
        fitnessChanged = true
        reanchored.add(activity.garmin_activity_id)
    }

    // 4. Detraining, once per gap, on the first run after it; a re-anchoring result already measures it.
    for (const activity of runs) {
        if (reanchored.has(activity.garmin_activity_id)) continue
        const gap = gapBefore(activity.date, input.runDates, fitness)
        if (gap === null || !isDetrainingGap(gap)) continue
        const factor = detrainingFactor(gap)
        const vdot = roundVdot(fitness.vdot * factor)
        applied.push({ step: 'detraining', garmin_activity_id: activity.garmin_activity_id, gap_days: gap, factor, vdot_from: fitness.vdot, vdot_to: vdot })
        fitness = { ...fitness, vdot, last_detrain_on: activity.date }
        fitnessChanged = true
    }

    // A race plan whose race is done or missed becomes a maintenance plan (plan decision D12).
    let transition: ReconcileOutcome['transition'] = null
    if (input.plan.kind === 'race' && input.plan.race_date) {
        const race = input.workouts.find(w => w.kind === 'race' && w.status === 'planned')
        const completed = race && matches.some(m => m.workout_id === race.id)
        const wasMissed = race && missed.includes(race.id)
        if (race && (completed || wasMissed)) {
            const startWeek = [nextMonday(input.today), addWeeks(weekStartOf(input.plan.race_date), 2)].sort().at(-1)!
            transition = { start_week: startWeek, peak_long_km: peakLongKm(input.workouts, input.plan) }
            applied.push({ step: 'maintenance', reason: completed ? 'race_completed' : 'race_missed', start_week: startWeek })
        }
    }

    const regenerateFrom = transition ? transition.start_week : fitnessChanged ? nextMonday(input.today) : null
    if (regenerateFrom) applied.push({ step: 'regenerate', from_week: regenerateFrom })

    return {
        matches: matches.map(({ workout_id, garmin_activity_id, actual }) => ({ workout_id, garmin_activity_id, actual })),
        missed,
        fitness,
        fitnessChanged,
        transition,
        regenerateFrom,
        applied,
        reviewed: runs.map(a => a.garmin_activity_id),
    }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/reconcile.test.ts`
Expected: PASS, 19 tests.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/coach/reconcile.ts src/utils/running/coach/reconcile.test.ts
printf 'feat(running): reconcile steps: match, missed, re-anchor, detraining, race to maintenance\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 15: The reconcile against the database — `applyReconcile`

**Files:**
- Create: `src/utils/running/coach/apply-reconcile.ts`, `apply-reconcile.test.ts`

**Interfaces:**
- Consumes: Task 14's `reconcile`; Task 13's `loadWorkouts` and `regeneratePlan`; Task 10's
  `extensionFrom`.
- Produces:
  - `type ApplyReconcileOptions = { plan: RunningPlanRow; today: string; timezone: string; hrChanged: boolean; now: () => Date }`
  - `type ApplyReconcileResult = { status: 'done' | 'nothing_to_review'; applied: AppliedStep[]; activities: number[] }`
  - `applyReconcile(supabase: SupabaseClient, userId: string, opts: ApplyReconcileOptions): Promise<ApplyReconcileResult>`

  Order: read; `reconcile`; write the matches and the missed; update the plan (fitness, and on a
  transition the kind and start week); regenerate once; extend a maintenance plan; stamp
  `reviewed_at` last, so a failure anywhere leaves the runs to be processed again. Every write
  names `user_id`; every update of a workout also requires `status = 'planned'`, so a completed or
  missed row can never be overwritten. The run history it reads is bounded: past 72 days the
  detraining factor is flat (§6.2).

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/apply-reconcile.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadWorkouts, regeneratePlan } from '@/utils/running/plan/persist'
import type { Fitness, RunningPlanRow } from '@/utils/running/plan/types'
import { applyReconcile } from './apply-reconcile'

const stackIsUp = await checkStackIsUp()

const TZ = 'Europe/Helsinki'
const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
const at = (iso: string) => () => new Date(iso)

describe.skipIf(!stackIsUp)('applyReconcile', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    let nextId = stamp * 10

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    /** A fresh user with a plan; each test owns one, because a user has one plan. */
    async function withPlan(fields: Partial<RunningPlanRow>): Promise<{ user: SupabaseClient; userId: string; plan: RunningPlanRow }> {
        const email = `running-reconcile-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const inserted = await admin.from('running_plans').insert({ user_id: userId, fitness: FITNESS, ...fields }).select('*').single()
        expect(inserted.error).toBeNull()
        return { user: await signIn(email), userId, plan: inserted.data as RunningPlanRow }
    }

    /** A running activity whose laps have synced, not yet reviewed. */
    async function seedRun(userId: string, startedAt: string, km: number, laps: { distance_m: number; duration_seconds: number; intensity_type?: string; wkt_step_index?: number }[] = []): Promise<number> {
        const id = nextId++
        const activity = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'running',
            distance_km: km, duration_minutes: Math.round(km * 6), avg_hr: 150, laps_synced_at: startedAt,
        })
        expect(activity.error).toBeNull()
        if (laps.length > 0) {
            const rows = laps.map((l, i) => ({ user_id: userId, garmin_activity_id: id, lap_index: i + 1, moving_seconds: l.duration_seconds, ...l }))
            const { error } = await admin.from('garmin_activity_laps').insert(rows)
            expect(error).toBeNull()
        }
        return id
    }

    async function reviewedAt(userId: string, id: number): Promise<string | null> {
        const { data } = await admin.from('garmin_activities').select('reviewed_at').eq('user_id', userId).eq('garmin_activity_id', id).single()
        return (data?.reviewed_at as string | null) ?? null
    }

    async function planRow(userId: string) {
        const { data } = await admin.from('running_plans').select('*').eq('user_id', userId).single()
        return data as RunningPlanRow
    }

    it('matches a run, marks the rest of an ended week missed and stamps reviewed_at; then has nothing to review', async () => {
        // An anchor three days before the run: no detraining gap.
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-16', fitness: { ...FITNESS, date: '2026-11-15' } })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-16', today: '2026-11-16', timezone: TZ, now: at('2026-11-16T06:00:00Z') })
        const week = (await loadWorkouts(user, userId, plan.id)).filter(w => w.week_start === '2026-11-16')
        const long = week.find(w => w.slot === 2)!
        const run = await seedRun(userId, '2026-11-18T06:00:00Z', long.distance_km)

        const first = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(first.status).toBe('done')
        expect(first.activities).toEqual([run])
        expect(first.applied).toEqual([
            { step: 'match', garmin_activity_id: run, workout_id: long.id, via: 'week' },
            { step: 'missed', workout_id: week.find(w => w.slot === 1)!.id },
            { step: 'missed', workout_id: week.find(w => w.slot === 3)!.id },
        ])
        const after = (await loadWorkouts(user, userId, plan.id)).filter(w => w.week_start === '2026-11-16')
        expect(after.map(w => [w.slot, w.status])).toEqual([[1, 'missed'], [2, 'completed'], [3, 'missed']])
        expect(after.find(w => w.slot === 2)).toMatchObject({ garmin_activity_id: run, actual: { distance_km: long.distance_km, avg_hr: 150, flags: [] } })
        expect(await reviewedAt(userId, run)).toBe('2026-11-26T06:00:00+00:00')

        const second = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T07:00:00Z') })
        expect(second).toEqual({ status: 'nothing_to_review', applied: [], activities: [] })
    })

    it('re-anchors on a time trial found through its planned session, and regenerates from next Monday', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-06-27', start_week: '2026-11-23' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        const before = await loadWorkouts(user, userId, plan.id)
        const trial = before.find(w => w.week_start === '2026-11-23' && w.slot === 1)!
        await admin.from('running_workouts').update({ kind: 'time_trial' }).eq('id', trial.id)
        const type = await admin.from('activity_types').insert({ user_id: userId, name: `Run ${stamp}`, has_distance: true }).select('id').single()
        const session = await admin.from('planned_sessions').insert({ user_id: userId, activity_type_id: type.data!.id, planned_date: '2026-11-25', running_workout_id: trial.id })
        expect(session.error).toBeNull()
        const laps = [
            { distance_m: 2000, duration_seconds: 700, intensity_type: 'WARMUP', wkt_step_index: 0 },
            ...[1, 2, 3, 4, 5].map(() => ({ distance_m: 1000, duration_seconds: 270, intensity_type: 'ACTIVE', wkt_step_index: 1 })),
            { distance_m: 1500, duration_seconds: 540, intensity_type: 'COOLDOWN', wkt_step_index: 2 },
        ]
        const run = await seedRun(userId, '2026-11-25T06:00:00Z', 8.5, laps)

        const out = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(out.applied).toEqual([
            { step: 'match', garmin_activity_id: run, workout_id: trial.id, via: 'session' },
            { step: 'reanchor', garmin_activity_id: run, source: 'time_trial', vdot_from: 45, vdot_to: 43.4 },
            { step: 'regenerate', from_week: '2026-11-30' },
        ])
        expect((await planRow(userId)).fitness).toEqual({
            vdot: 43.4, source: 'time_trial', distance_m: 5000, seconds: 1350, date: '2026-11-25', confidence: 'high',
            last_raise_on: null, last_reanchor_on: '2026-11-26', last_detrain_on: null,
        })
        const after = await loadWorkouts(user, userId, plan.id)
        const quality = (rows: typeof after) => rows.find(w => w.week_start === '2026-11-30' && w.slot === 1)!
        // The same row, rewritten at the slower VDOT: same id, fewer kilometres in the same minutes.
        expect(quality(after).id).toBe(quality(before).id)
        expect(quality(after).distance_km).toBeLessThan(quality(before).distance_km)
        expect(after.find(w => w.id === trial.id)).toMatchObject({ status: 'completed', garmin_activity_id: run })
    })

    it('turns the plan into maintenance once the race is run', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '5k', goal_seconds: 1400, race_date: '2026-11-29', start_week: '2026-11-23' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-23', today: '2026-11-23', timezone: TZ, now: at('2026-11-23T06:00:00Z') })
        const run = await seedRun(userId, '2026-11-29T08:00:00Z', 5, [{ distance_m: 5000, duration_seconds: 1350 }])

        const out = await applyReconcile(user, userId, { plan, today: '2026-11-29', timezone: TZ, hrChanged: false, now: at('2026-11-29T12:00:00Z') })
        expect(out.applied).toContainEqual({ step: 'match', garmin_activity_id: run, workout_id: expect.any(String), via: 'week' })
        expect(out.applied).toContainEqual({ step: 'maintenance', reason: 'race_completed', start_week: '2026-12-07' })
        expect(await planRow(userId)).toMatchObject({
            kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-12-07',
            fitness: { vdot: 43.4, source: 'race', date: '2026-11-29' },
        })
        const rows = await loadWorkouts(user, userId, plan.id)
        expect(rows.filter(w => w.week_start >= '2026-12-07').map(w => [w.week_start, w.slot, w.phase])).toEqual([
            ['2026-12-07', 1, 'maintenance_distance'], ['2026-12-07', 2, 'maintenance_distance'],
            ['2026-12-14', 1, 'maintenance_distance'], ['2026-12-14', 2, 'maintenance_distance'],
            ['2026-12-21', 1, 'maintenance_distance'], ['2026-12-21', 2, 'maintenance_distance'],
            ['2026-12-28', 1, 'maintenance_distance'], ['2026-12-28', 2, 'maintenance_distance'],
        ])
        // The recovery week the race plan wrote stays.
        expect(rows.filter(w => w.week_start === '2026-11-30').map(w => w.kind)).toEqual(['recovery', 'recovery'])
    })

    it('adds a maintenance block when fewer than two weeks of planned workouts remain', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'maintenance', start_week: '2026-11-02' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-02', today: '2026-11-02', timezone: TZ, now: at('2026-11-02T06:00:00Z') })

        const out = await applyReconcile(user, userId, { plan, today: '2026-11-26', timezone: TZ, hrChanged: false, now: at('2026-11-26T06:00:00Z') })
        expect(out.status).toBe('done')
        expect(out.applied.filter(s => s.step === 'missed')).toHaveLength(9)
        expect(out.applied.at(-1)).toEqual({ step: 'extend', from_week: '2026-11-30' })
        const rows = await loadWorkouts(user, userId, plan.id)
        expect([...new Set(rows.filter(w => w.week_start >= '2026-11-30').map(w => `${w.week_start} ${w.phase}`))]).toEqual([
            '2026-11-30 maintenance_pace', '2026-12-07 maintenance_pace', '2026-12-14 maintenance_pace', '2026-12-21 maintenance_pace',
        ])
    })

    it('regenerates from next Monday when the stage stored new HR values', async () => {
        const { user, userId, plan } = await withPlan({ kind: 'race', distance: '10k', goal_seconds: 2700, race_date: '2027-01-31', start_week: '2026-11-30' })
        await regeneratePlan(user, userId, plan, { fromWeek: '2026-11-30', today: '2026-11-26', timezone: TZ, now: at('2026-11-26T06:00:00Z') })
        const withHr: RunningPlanRow = { ...plan, hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } } }

        const out = await applyReconcile(user, userId, { plan: withHr, today: '2026-11-26', timezone: TZ, hrChanged: true, now: at('2026-11-26T06:00:00Z') })
        expect(out).toEqual({ status: 'nothing_to_review', applied: [{ step: 'regenerate', from_week: '2026-11-30' }], activities: [] })
        const tempo = (await loadWorkouts(user, userId, plan.id)).find(w => w.kind === 'tempo')!
        expect(tempo.notes).toContain('158–167 bpm')
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/apply-reconcile.test.ts`
Expected: FAIL, because `./apply-reconcile` cannot be resolved.

- [ ] **Step 3: Write `apply-reconcile.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { RUNNING_SPORTS } from '@/utils/garmin/sports'
import { DETRAINING_POINTS } from '@/utils/running/plan/constants'
import { extensionFrom } from '@/utils/running/plan/maintenance'
import { loadWorkouts, regeneratePlan } from '@/utils/running/plan/persist'
import { addDays, nextMonday } from '@/utils/running/plan/season'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import { reconcile, type AppliedStep, type ReconcileActivity, type ReconcileLap } from './reconcile'

/**
 * The reconcile against the database (running plan spec §7.2): reads what
 * `reconcile` needs, writes what it decided, regenerates once, extends a
 * maintenance plan, and stamps `reviewed_at`. Wave 2a has no review call, so
 * a run with something new is `done` here; Wave 3 puts the Claude call
 * between the code steps and the stamp.
 *
 * Every write runs under the caller's session and names user_id. A database
 * error throws `Error('<table> <step>: <code>')`; the stage records it.
 * Nothing is logged here.
 */

export type ApplyReconcileOptions = {
    plan: RunningPlanRow
    today: string
    timezone: string
    /** The stage stored new Garmin HR values: regenerate from next Monday even with nothing else new. */
    hrChanged: boolean
    now: () => Date
}

export type ApplyReconcileResult = {
    status: 'done' | 'nothing_to_review'
    applied: AppliedStep[]
    /** The Garmin activity ids processed, for `running_reviews.activities`. */
    activities: number[]
}

/** Older runs than this change no detraining factor: past 72 days it is flat. */
const RUN_HISTORY_DAYS = DETRAINING_POINTS[DETRAINING_POINTS.length - 1][0] + 8

export async function applyReconcile(supabase: SupabaseClient, userId: string, opts: ApplyReconcileOptions): Promise<ApplyReconcileResult> {
    const stamp = opts.now().toISOString()
    const localDate = (iso: string) => formatInTimeZone(iso, opts.timezone, 'yyyy-MM-dd')
    let plan = opts.plan

    const workouts = await loadWorkouts(supabase, userId, plan.id)

    const pending = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id, started_at, sport, distance_km, duration_minutes, avg_hr')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .not('laps_synced_at', 'is', null)
        .is('reviewed_at', null)
        .order('started_at')
    if (pending.error) throw new Error(`garmin_activities read: ${pending.error.code}`)
    const ids = (pending.data ?? []).map(a => Number(a.garmin_activity_id))

    const lapsById = new Map<number, ReconcileLap[]>()
    if (ids.length > 0) {
        const laps = await supabase
            .from('garmin_activity_laps')
            .select('garmin_activity_id, lap_index, duration_seconds, moving_seconds, distance_m, intensity_type, wkt_step_index')
            .eq('user_id', userId)
            .in('garmin_activity_id', ids)
        if (laps.error) throw new Error(`garmin_activity_laps read: ${laps.error.code}`)
        for (const l of laps.data ?? []) {
            const id = Number(l.garmin_activity_id)
            lapsById.set(id, [...(lapsById.get(id) ?? []), {
                lap_index: l.lap_index as number,
                duration_seconds: l.duration_seconds === null ? null : Number(l.duration_seconds),
                moving_seconds: l.moving_seconds === null ? null : Number(l.moving_seconds),
                distance_m: l.distance_m === null ? null : Number(l.distance_m),
                intensity_type: l.intensity_type as string | null,
                wkt_step_index: l.wkt_step_index as number | null,
            }])
        }
    }

    const activities: ReconcileActivity[] = (pending.data ?? []).map(a => ({
        garmin_activity_id: Number(a.garmin_activity_id),
        date: localDate(a.started_at as string),
        sport: a.sport as string | null,
        distance_km: a.distance_km === null ? null : Number(a.distance_km),
        duration_minutes: a.duration_minutes as number | null,
        avg_hr: a.avg_hr as number | null,
        laps: lapsById.get(Number(a.garmin_activity_id)) ?? [],
    }))

    const oldest = activities[0]?.date ?? opts.today
    const history = await supabase
        .from('garmin_activities')
        .select('started_at')
        .eq('user_id', userId)
        .in('sport', [...RUNNING_SPORTS])
        .gte('started_at', `${addDays(oldest, -RUN_HISTORY_DAYS)}T00:00:00Z`)
    if (history.error) throw new Error(`garmin_activities history: ${history.error.code}`)

    const sessions = await supabase
        .from('planned_sessions')
        .select('planned_date, running_workout_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .not('running_workout_id', 'is', null)
    if (sessions.error) throw new Error(`planned_sessions read: ${sessions.error.code}`)

    const outcome = reconcile({
        today: opts.today,
        plan,
        workouts,
        sessions: (sessions.data ?? []).map(s => ({ planned_date: s.planned_date as string, running_workout_id: s.running_workout_id as string })),
        activities,
        runDates: (history.data ?? []).map(h => localDate(h.started_at as string)),
    })
    const applied = [...outcome.applied]

    for (const m of outcome.matches) {
        const { error } = await supabase
            .from('running_workouts')
            .update({ status: 'completed', garmin_activity_id: m.garmin_activity_id, actual: m.actual, updated_at: stamp })
            .eq('user_id', userId)
            .eq('id', m.workout_id)
            .eq('status', 'planned')
        if (error) throw new Error(`running_workouts match: ${error.code}`)
    }
    if (outcome.missed.length > 0) {
        const { error } = await supabase
            .from('running_workouts')
            .update({ status: 'missed', updated_at: stamp })
            .eq('user_id', userId)
            .eq('status', 'planned')
            .in('id', outcome.missed)
        if (error) throw new Error(`running_workouts missed: ${error.code}`)
    }

    if (outcome.fitnessChanged || outcome.transition) {
        const patch = {
            fitness: outcome.fitness,
            updated_at: stamp,
            ...(outcome.transition
                ? { kind: 'maintenance' as const, distance: null, goal_seconds: null, race_date: null, start_week: outcome.transition.start_week }
                : {}),
        }
        const { error } = await supabase.from('running_plans').update(patch).eq('user_id', userId).eq('id', plan.id)
        if (error) throw new Error(`running_plans update: ${error.code}`)
        plan = { ...plan, ...patch }
    }

    const regenerateFrom = outcome.regenerateFrom ?? (opts.hrChanged ? nextMonday(opts.today) : null)
    if (regenerateFrom) {
        if (!outcome.regenerateFrom) applied.push({ step: 'regenerate', from_week: regenerateFrom })
        await regeneratePlan(supabase, userId, plan, {
            fromWeek: regenerateFrom,
            today: opts.today,
            timezone: opts.timezone,
            afterRace: outcome.transition ? { peak_long_km: outcome.transition.peak_long_km } : null,
            now: opts.now,
        })
    }

    // 5. Maintenance extension (§6.9): a block is added when fewer than two weeks remain.
    if (plan.kind === 'maintenance') {
        const extendFrom = extensionFrom(await loadWorkouts(supabase, userId, plan.id), opts.today)
        if (extendFrom) {
            await regeneratePlan(supabase, userId, plan, { fromWeek: extendFrom, today: opts.today, timezone: opts.timezone, now: opts.now })
            applied.push({ step: 'extend', from_week: extendFrom })
        }
    }

    if (outcome.reviewed.length > 0) {
        const { error } = await supabase
            .from('garmin_activities')
            .update({ reviewed_at: stamp })
            .eq('user_id', userId)
            .in('garmin_activity_id', outcome.reviewed)
        if (error) throw new Error(`garmin_activities reviewed: ${error.code}`)
    }

    const somethingNew = outcome.reviewed.length > 0 || outcome.missed.length > 0
    return { status: somethingNew ? 'done' : 'nothing_to_review', applied, activities: outcome.reviewed }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/apply-reconcile.test.ts`
Expected: PASS, 5 tests, none skipped.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/coach/apply-reconcile.ts src/utils/running/coach/apply-reconcile.test.ts
printf 'feat(running): applyReconcile writes the code steps, regenerates, extends, stamps\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 16: The stage — plan, HR inputs, reconcile, tokens

**Files:**
- Modify: `src/utils/garmin/laps.ts`, `src/utils/garmin/laps.test.ts`
- Modify (replace whole files): `src/utils/running/coach/run.ts`, `src/utils/running/coach/run.test.ts`
- Modify: `src/utils/planner/agent/run.ts`, `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes: Task 3's `fetchHrInputs`; Task 6's `mergeGarminHr`; Task 15's `applyReconcile`.
- Produces:
  - `syncLaps(…, opts: { deadline: number; now?: () => Date; limit?: number; persistTokens?: boolean })`;
    `persistTokens` defaults to true, so the backfill and every other caller keep Wave 1's behaviour.
  - `HR_FETCH_SLICE_MS = 5_000`
  - `type RunningCoachArgs = { client: GarminClient | null; plannerRunId: string; today: string; timezone: string; now: () => Date }`
  - `type RunningCoachDeps = { syncLaps: typeof syncLaps; fetchHrInputs: typeof fetchHrInputs; applyReconcile: typeof applyReconcile }`
  - `runRunningCoach(supabase, userId, args, deps?): Promise<RunningCoachResult>`, unchanged in shape;
    `RunningCoachResult.summary` stays null until Wave 3.
  - `runMorningPlanner` passes `timezone` to the stage.

  The stage records `activities` and `applied` on its `running_reviews` row (both columns exist
  since Wave 1). A database step's error is recorded as its `'<table> <step>: <code>'`; anything
  else by its name only, so an invariant message never reaches a log.

- [ ] **Step 1: Write the failing tests**

1. In `src/utils/garmin/laps.test.ts`, add this test at the end of the `describe('syncLaps', …)` block:

```ts
    it('leaves the token save to its caller when told to', async () => {
        const id = await seedActivity('running', '2026-11-13T06:00:00Z')
        stubSplits()
        const save = vi.spyOn(SupabaseTokenStore.prototype, 'save')
        try {
            expect(await syncLaps(user, userId, newClient(), { deadline: later(), persistTokens: false }))
                .toEqual({ synced: 1, warnings: [], error: null })
            expect(save).not.toHaveBeenCalled()
            expect(await stampOf(id)).not.toBeNull()
        } finally {
            save.mockRestore()
        }
    })
```

2. Replace `src/utils/running/coach/run.test.ts` with:

```ts
import { describe, it, expect, beforeAll, beforeEach, afterAll, afterEach, vi, type MockInstance } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { fetchHrInputs } from '@/utils/garmin/hr'
import type { syncLaps } from '@/utils/garmin/laps'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import type { applyReconcile } from './apply-reconcile'
import { HR_FETCH_SLICE_MS, LAP_SYNC_SLICE_MS, runRunningCoach, type RunningCoachDeps } from './run'

const stackIsUp = await checkStackIsUp()

const FITNESS = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-01', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null,
}

describe.skipIf(!stackIsUp)('runRunningCoach', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []
    const start = new Date('2026-11-19T07:30:00.000Z')
    const now = () => start
    let save: MockInstance<SupabaseTokenStore['save']>

    /** Deps that do nothing: no laps, no HR, nothing to review. Override one at a time. */
    function deps(over: Partial<RunningCoachDeps> = {}): RunningCoachDeps {
        return {
            syncLaps: vi.fn<typeof syncLaps>().mockResolvedValue({ synced: 0, warnings: [], error: null }),
            fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: null, lthr: null }, warnings: [] }),
            applyReconcile: vi.fn<typeof applyReconcile>().mockResolvedValue({ status: 'nothing_to_review', applied: [], activities: [] }),
            ...over,
        }
    }

    async function makeUser(withPlan: boolean): Promise<{ user: SupabaseClient; userId: string; plannerRunId: string }> {
        const email = `running-coach-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const run = await admin.from('planner_runs')
            .insert({ user_id: userId, run_date: '2026-11-19', trigger: 'manual', status: 'running' })
            .select('id').single()
        expect(run.error).toBeNull()
        if (withPlan) {
            const plan = await admin.from('running_plans').insert({
                user_id: userId, kind: 'maintenance', start_week: '2026-11-16', fitness: FITNESS,
                hr: { max: { value: 186, source: 'manual' } },
            })
            expect(plan.error).toBeNull()
        }
        return { user: await signIn(email), userId, plannerRunId: run.data!.id as string }
    }

    async function reviewRow(id: string) {
        const { data, error } = await admin.from('running_reviews')
            .select('user_id, planner_run_id, run_date, status, activities, applied, warnings, error, started_at, finished_at')
            .eq('id', id).single()
        expect(error).toBeNull()
        return data!
    }

    const args = (plannerRunId: string, client: GarminClient | null) =>
        ({ client, plannerRunId, today: '2026-11-19', timezone: 'Europe/Helsinki', now })

    let noPlan: Awaited<ReturnType<typeof makeUser>>
    let withPlan: Awaited<ReturnType<typeof makeUser>>

    beforeAll(async () => {
        noPlan = await makeUser(false)
        withPlan = await makeUser(true)
    })

    beforeEach(() => {
        save = vi.spyOn(SupabaseTokenStore.prototype, 'save').mockResolvedValue()
    })

    afterEach(() => {
        save.mockRestore()
    })

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    describe('without a plan', () => {
        it('syncs laps within a 20-second slice, leaving the token save to itself, and records no_plan', async () => {
            const client = new GarminClient()
            const d = deps({ syncLaps: vi.fn<typeof syncLaps>().mockResolvedValue({ synced: 2, warnings: ['laps 7: 500'], error: null }) })

            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, client), d)

            expect(d.syncLaps).toHaveBeenCalledWith(noPlan.user, noPlan.userId, client, {
                deadline: start.getTime() + LAP_SYNC_SLICE_MS, now: expect.any(Function), persistTokens: false,
            })
            // No plan is today's production path: the stage's own save must still run.
            expect(save).toHaveBeenCalledTimes(1)
            expect(save).toHaveBeenCalledWith(client.dumps())
            expect(d.fetchHrInputs).not.toHaveBeenCalled()
            expect(d.applyReconcile).not.toHaveBeenCalled()
            expect(result).toMatchObject({ status: 'no_plan', summary: null, warnings: ['laps 7: 500'] })
            expect(await reviewRow(result.reviewId!)).toEqual({
                user_id: noPlan.userId,
                planner_run_id: noPlan.plannerRunId,
                run_date: '2026-11-19',
                status: 'no_plan',
                activities: [],
                applied: [],
                warnings: ['laps 7: 500'],
                error: null,
                started_at: '2026-11-19T07:30:00+00:00',
                finished_at: '2026-11-19T07:30:00+00:00',
            })
        })

        it('skips the lap sync without a client, says why, and saves no tokens', async () => {
            const d = deps()
            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, null), d)
            expect(d.syncLaps).not.toHaveBeenCalled()
            expect(save).not.toHaveBeenCalled()
            expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: skipped, the Garmin sync did not complete'] })
        })

        it('turns a lap sync error into a warning, not a failure', async () => {
            const d = deps({ syncLaps: vi.fn<typeof syncLaps>().mockResolvedValue({ synced: 1, warnings: [], error: 'garmin_activity_laps upsert: XX000' }) })
            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, new GarminClient()), d)
            expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: garmin_activity_laps upsert: XX000'] })
        })

        it('still returns a result when its own row cannot be written', async () => {
            // A planner run id that does not exist: the insert fails on the foreign key.
            const result = await runRunningCoach(noPlan.user, noPlan.userId, args(crypto.randomUUID(), new GarminClient()), deps())
            expect(result).toEqual({ status: 'no_plan', reviewId: null, summary: null, warnings: [] })
        })

        it('never throws when the clock itself throws', async () => {
            const throwingNow = () => { throw new RangeError('clock') }
            const result = await runRunningCoach(noPlan.user, noPlan.userId, { ...args(noPlan.plannerRunId, new GarminClient()), now: throwingNow }, deps())
            expect(result.status).toBe('no_plan')
            expect(result.reviewId).not.toBeNull()
        })
    })

    describe('tokens', () => {
        it('saves the Garmin tokens once, after the lap sync and the HR fetch', async () => {
            const client = new GarminClient()
            const d = deps()
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, client), d)
            expect(save).toHaveBeenCalledTimes(1)
            expect(save).toHaveBeenCalledWith(client.dumps())
            expect(save.mock.invocationCallOrder[0]).toBeGreaterThan(vi.mocked(d.fetchHrInputs).mock.invocationCallOrder[0])
        })

        it('saves them even when a Garmin step throws', async () => {
            const d = deps({ syncLaps: vi.fn<typeof syncLaps>().mockRejectedValue(new TypeError('boom')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(save).toHaveBeenCalledTimes(1)
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'unexpected: TypeError' })
        })

        it('turns a failed save into a warning', async () => {
            save.mockRejectedValueOnce(new Error('garmin_credentials write failed: XX000'))
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), deps())
            expect(result).toMatchObject({ status: 'nothing_to_review', warnings: ['tokens: garmin_credentials write failed: XX000'] })
        })
    })

    describe('with a plan', () => {
        it('fetches HR into the plan without touching a manual value, and hands the plan to the reconcile', async () => {
            const d = deps({
                fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }),
                applyReconcile: vi.fn<typeof applyReconcile>().mockResolvedValue({
                    status: 'done', applied: [{ step: 'unplanned', garmin_activity_id: 7 }], activities: [7],
                }),
            })
            const client = new GarminClient()
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, client), d)

            expect(d.fetchHrInputs).toHaveBeenCalledWith(client, { deadline: start.getTime() + LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS, now: expect.any(Function) })
            const hr = { max: { value: 186, source: 'manual' }, lthr: { value: 172, source: 'garmin' } }
            const stored = await admin.from('running_plans').select('hr').eq('user_id', withPlan.userId).single()
            expect(stored.data!.hr).toEqual(hr)
            const call = vi.mocked(d.applyReconcile).mock.calls[0]
            expect(call[2]).toMatchObject({ today: '2026-11-19', timezone: 'Europe/Helsinki', hrChanged: true })
            expect((call[2].plan as RunningPlanRow).hr).toEqual(hr)

            expect(result).toMatchObject({ status: 'done', summary: null, warnings: [] })
            expect(await reviewRow(result.reviewId!)).toMatchObject({
                status: 'done', activities: [7], applied: [{ step: 'unplanned', garmin_activity_id: 7 }],
            })
        })

        it('reports no HR change once Garmin agrees with what is stored', async () => {
            const d = deps({ fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: 190, lthr: 172 }, warnings: [] }) })
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(vi.mocked(d.applyReconcile).mock.calls[0][2]).toMatchObject({ hrChanged: false })
        })

        it('records nothing_to_review, and keeps an HR warning a warning', async () => {
            const d = deps({ fetchHrInputs: vi.fn<typeof fetchHrInputs>().mockResolvedValue({ values: { max: null, lthr: null }, warnings: ['hr zones: 503'] }) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result).toMatchObject({ status: 'nothing_to_review', warnings: ['hr zones: 503'] })
        })

        it('still reconciles without a Garmin client, with no HR fetch', async () => {
            const d = deps()
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, null), d)
            expect(d.fetchHrInputs).not.toHaveBeenCalled()
            expect(d.applyReconcile).toHaveBeenCalledTimes(1)
            expect(result.status).toBe('nothing_to_review')
        })

        it('records a failed database step by its code', async () => {
            const d = deps({ applyReconcile: vi.fn<typeof applyReconcile>().mockRejectedValue(new Error('running_workouts upsert: 23505')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result.status).toBe('failed_retryable')
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'running_workouts upsert: 23505' })
        })

        it('records anything else by its name only', async () => {
            const d = deps({ applyReconcile: vi.fn<typeof applyReconcile>().mockRejectedValue(new Error('generated plan breaks 1 invariant(s): 3: week 2026-11-30 totals 30 km')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(await reviewRow(result.reviewId!)).toMatchObject({ status: 'failed_retryable', error: 'unexpected: Error' })
        })
    })
})
```

3. In `src/utils/planner/agent/run.test.ts`, in the test
   `'runs the Running Coach stage with the synced client, before the coach plans'`, replace:

```ts
        expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client, plannerRunId: result.runId }))
```

with:

```ts
        expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client, plannerRunId: result.runId, timezone: 'Europe/Helsinki' }))
```

- [ ] **Step 2: Run them to see them fail**

```bash
npx vitest run src/utils/garmin/laps.test.ts src/utils/running/coach/run.test.ts src/utils/planner/agent/run.test.ts
```

Expected:
- `laps.test.ts`: the new test FAILS, because the save still happens.
- `run.test.ts`: FAILS. The old stage passes no `persistTokens`, never reads the plan, never
  calls `fetchHrInputs` or `applyReconcile`, and saves no tokens; `HR_FETCH_SLICE_MS` is not
  exported yet.
- `planner/agent/run.test.ts`: the amended test FAILS, because no `timezone` is passed.

- [ ] **Step 3: Give `syncLaps` the option**

In `src/utils/garmin/laps.ts`:

1. Replace the last bullet of the header comment:

```ts
 * - Tokens are persisted on every path out after the queue read, a throw
 *   included, because a refresh during the fetches can rotate the refresh
 *   token. A throw is rethrown after the save attempt, unmasked.
 */
```

with:

```ts
 * - Tokens are persisted on every path out after the queue read, a throw
 *   included, because a refresh during the fetches can rotate the refresh
 *   token. A throw is rethrown after the save attempt, unmasked.
 * - `persistTokens: false` leaves that save to a caller that makes more
 *   Garmin calls after this one: the Running Coach stage saves once, in a
 *   `finally` that covers all of them.
 */
```

2. Replace the options type:

```ts
    opts: { deadline: number; now?: () => Date; limit?: number },
```

with:

```ts
    opts: { deadline: number; now?: () => Date; limit?: number; persistTokens?: boolean },
```

3. Replace the save block:

```ts
    let tokenError: string | null = null
    try {
        await new SupabaseTokenStore(supabase, userId).save(client.dumps())
    } catch (err) {
        tokenError = err instanceof Error ? err.message : 'token persist failed'
    }
```

with:

```ts
    let tokenError: string | null = null
    if (opts.persistTokens !== false) {
        try {
            await new SupabaseTokenStore(supabase, userId).save(client.dumps())
        } catch (err) {
            tokenError = err instanceof Error ? err.message : 'token persist failed'
        }
    }
```

- [ ] **Step 4: Replace the stage**

`src/utils/running/coach/run.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { fetchHrInputs } from '@/utils/garmin/hr'
import { syncLaps } from '@/utils/garmin/laps'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { mergeGarminHr } from '@/utils/running/plan/hr-inputs'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import { applyReconcile } from './apply-reconcile'
import type { AppliedStep } from './reconcile'

/**
 * The Running Coach stage of the morning job (running plan spec §3, §7, §11).
 *
 * Wave 2a: it syncs laps, reads the plan, fetches Garmin's HR inputs into
 * it, and applies the reconcile's code steps (§7.2). Wave 3 adds the review
 * call. With no plan the row records `no_plan`; with nothing new,
 * `nothing_to_review`; otherwise `done`.
 *
 * Tokens: the stage owns their persistence. It makes more than one Garmin
 * call (laps, then HR), and a refresh during any of them can rotate the
 * refresh token, so one save in a `finally` covers every call it makes.
 *
 * It never throws (spec §3.3). Every failure is a warning or a status on its
 * row, and the Morning Coach runs after it regardless. Nothing logged carries
 * laps, HR or a payload: a step name and a code only.
 */

export const LAP_SYNC_SLICE_MS = 20_000
/** The HR fetch's slice, after the lap sync's (plan decision D4). */
export const HR_FETCH_SLICE_MS = 5_000

export const RUNNING_REVIEW_STATUSES = [
    'no_plan',
    'nothing_to_review',
    'skipped_budget',
    'done',
    'failed_retryable',
    'failed_final',
] as const
export type RunningReviewStatus = (typeof RUNNING_REVIEW_STATUSES)[number]

export type RunningCoachArgs = {
    /** The client syncGarmin built and refreshed; null when that sync did not complete. */
    client: GarminClient | null
    plannerRunId: string
    /** The local date of the morning run, yyyy-MM-dd. */
    today: string
    /** The planner's IANA timezone: runs are matched by their local date. */
    timezone: string
    now: () => Date
}

export type RunningCoachResult = {
    status: RunningReviewStatus
    reviewId: string | null
    /** The review's assessment, for the Morning Coach brief. Always null until Wave 3. */
    summary: string | null
    warnings: string[]
}

export type RunningCoachDeps = {
    syncLaps: typeof syncLaps
    fetchHrInputs: typeof fetchHrInputs
    applyReconcile: typeof applyReconcile
}

const DEFAULT_DEPS: RunningCoachDeps = { syncLaps, fetchHrInputs, applyReconcile }

type ReviewRecord = {
    planner_run_id: string
    run_date: string
    status: RunningReviewStatus
    activities: number[]
    applied: AppliedStep[]
    warnings: string[]
    error: string | null
    started_at: string
    finished_at: string
}

/** One running_reviews row. A failed insert is logged by code and returns null; it never throws. */
async function recordReview(supabase: SupabaseClient, userId: string, record: ReviewRecord): Promise<string | null> {
    try {
        const { data, error } = await supabase
            .from('running_reviews')
            .insert({ user_id: userId, ...record })
            .select('id')
            .single()
        if (error || !data) {
            console.error('running_reviews insert failed:', error?.code ?? 'no row')
            return null
        }
        return data.id as string
    } catch (err) {
        console.error('running_reviews insert failed:', err instanceof Error ? err.name : 'unknown')
        return null
    }
}

/** Reads the injected clock; falls back to the real one so the stage never throws (spec §3.3). */
function stageClock(now: () => Date): Date {
    try {
        const d = now()
        if (d instanceof Date && Number.isFinite(d.getTime())) return d
    } catch {
        // fall through to the real clock
    }
    return new Date()
}

/** A thrown database step carries "<table> <step>: <code>"; anything else is reported by name only. */
function stageError(err: unknown): string {
    if (err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z]+$/.test(err.message)) return err.message
    return `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
}

async function readPlan(supabase: SupabaseClient, userId: string): Promise<RunningPlanRow | null> {
    const { data, error } = await supabase.from('running_plans').select('*').eq('user_id', userId).maybeSingle()
    if (error) throw new Error(`running_plans read: ${error.code}`)
    return (data as RunningPlanRow | null) ?? null
}

export async function runRunningCoach(
    supabase: SupabaseClient,
    userId: string,
    args: RunningCoachArgs,
    deps: RunningCoachDeps = DEFAULT_DEPS,
): Promise<RunningCoachResult> {
    const startedAt = stageClock(args.now)
    const now = () => stageClock(args.now)
    const warnings: string[] = []
    let status: RunningReviewStatus = 'no_plan'
    let error: string | null = null
    let applied: AppliedStep[] = []
    let activities: number[] = []

    try {
        try {
            // a. Laps. The stage saves the tokens itself, below.
            if (args.client) {
                const laps = await deps.syncLaps(supabase, userId, args.client, {
                    deadline: startedAt.getTime() + LAP_SYNC_SLICE_MS,
                    now,
                    persistTokens: false,
                })
                warnings.push(...laps.warnings)
                if (laps.error) warnings.push(`laps: ${laps.error}`)
            } else {
                warnings.push('laps: skipped, the Garmin sync did not complete')
            }

            // b. The plan. Without one only the laps sync (§7.1).
            let plan = await readPlan(supabase, userId)
            if (plan) {
                // HR inputs (§4.4): a manual value is never overwritten; a failure is a warning.
                let hrChanged = false
                if (args.client) {
                    const hr = await deps.fetchHrInputs(args.client, {
                        deadline: startedAt.getTime() + LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS,
                        now,
                    })
                    warnings.push(...hr.warnings)
                    const merged = mergeGarminHr(plan.hr, hr.values)
                    if (merged.changed) {
                        const { error: hrError } = await supabase
                            .from('running_plans')
                            .update({ hr: merged.hr, updated_at: now().toISOString() })
                            .eq('user_id', userId)
                            .eq('id', plan.id)
                        if (hrError) warnings.push(`hr: running_plans update: ${hrError.code}`)
                        else {
                            plan = { ...plan, hr: merged.hr }
                            hrChanged = true
                        }
                    }
                }

                // c. The code steps (§7.2).
                const outcome = await deps.applyReconcile(supabase, userId, {
                    plan, today: args.today, timezone: args.timezone, hrChanged, now,
                })
                status = outcome.status
                applied = outcome.applied
                activities = outcome.activities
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
        applied,
        warnings,
        error,
        started_at: startedAt.toISOString(),
        finished_at: now().toISOString(),
    })
    return { status, reviewId, summary: null, warnings }
}
```

- [ ] **Step 5: Pass the timezone from the morning job**

In `src/utils/planner/agent/run.ts`, in the `deps.runningCoach(…)` call, replace:

```ts
                today: clock.today,
                now: deps.now,
```

with:

```ts
                today: clock.today,
                timezone,
                now: deps.now,
```

`timezone` is already in scope: `runMorningPlanner` reads it from `planner_settings` before the
lock (`const { timezone } = settings`).

- [ ] **Step 6: Run the tests and type-check**

```bash
npx vitest run src/utils/garmin/laps.test.ts src/utils/running src/utils/planner
npx tsc --noEmit -p tsconfig.json
```

Expected:
- PASS. `laps.test.ts` 13 tests, `run.test.ts` 14 tests, none skipped; the planner suite passes.
- `tsc` is clean.
- If the "runs 'Re-plan…'" test in `coach-card.test.tsx` fails only under a full run, rerun it on
  its own before suspecting this change: it is a known flake.

- [ ] **Step 7: Commit**

```bash
git add src/utils/garmin/laps.ts src/utils/garmin/laps.test.ts src/utils/running/coach/run.ts src/utils/running/coach/run.test.ts src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
printf 'feat(running): the stage reads the plan, fetches HR, reconciles, and owns token saving\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 17: Documentation, verification and hand-over

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Update the project-structure tree**

In `AGENTS.md`, replace these three lines:

```
    ├── garmin/                # Garmin Connect sync: token store, client helpers, mappers, lap sync
    ├── planner/agent/          # Morning Coach: brief, prompt, Claude call, validator, diff, run
    ├── running/coach/          # Running Coach stage of the morning job (running plan spec)
```

with:

```
    ├── garmin/                # Garmin Connect sync: token store, client helpers, mappers, lap sync, HR inputs
    ├── planner/agent/          # Morning Coach: brief, prompt, Claude call, validator, diff, run
    ├── running/coach/          # Running Coach stage of the morning job: laps, HR inputs, reconcile (running plan spec)
    ├── running/plan/           # Running plan model: VDOT, zones, phases, volume, generator, invariants
```

Commit:

```bash
git add AGENTS.md
printf 'docs(running): project structure names the running plan model\n' > "${TMPDIR:-/tmp}/msg.txt"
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
- The reset replays every migration, the three new ones included.
- Lint is clean.
- The build succeeds. It is a real `next build`, which type-checks everything vitest can't.
- Every test passes. `ownership-rls`, `laps`, `persist`, `apply-reconcile` and
  `running/coach/run` show as run, not skipped.

- [ ] **Step 3: Check roborev**

```bash
node .claude/hooks/roborev-open-findings.mjs
```

Expected: no open failing review for this repository. If any are listed, stop and report them
to the owner, who runs `/roborev-fix`. Don't open a PR over open findings.

- [ ] **Step 4: Hand-over to the owner**

Report these points:

1. **The migrations to apply**, in order:
   - `20261119000400_running_plans.sql`
   - `20261119000500_running_workouts.sql`
   - `20261119000600_planned_sessions_running_workout.sql`
2. **A precondition.** `ON DELETE SET NULL (column)` needs Postgres 15 or later. Before the
   deploy, the owner runs `show server_version;` in the production SQL editor (read-only) and
   expects 15 or higher. On 14 or lower, the two `SET NULL (…)` keys fail to create and the push
   stops: stop and report.
3. **The deploy order: migrations first, then merge.**
   - Applying the migrations before the code is harmless. The old stage never reads the new
     tables, and `planned_sessions` gains one nullable column that no existing code names.
   - Merging first does not break the morning job, but it is noisy. The new stage reads
     `running_plans` before anything else that is new. Without the table that read fails, so
     every morning's `running_reviews` row records `failed_retryable` with
     `running_plans read: <code>` (PostgREST's "table not found", `PGRST205`). Laps still sync
     before the read, tokens are still saved in the `finally`, and the Morning Coach still runs
     (§3.3).
   - So: the three migrations go to production **first**, with the owner's explicit approval,
     following AGENTS.md's sequence: show the SQL, run `migration list --linked` and the dry
     run, then ask. **Only then** is the PR merged.
4. **What production does afterwards.** Nothing visible. No user has a `running_plans` row
   until Wave 2b's goal bar exists, so the stage keeps recording `no_plan` and the HR fetch never
   runs (D4).
5. **The next plans.** Wave 2b (the tabs, the Running tab, the chart, the goal-bar actions,
   which call `chooseAnchor`, `goalCheck`, `shortPlanWarning` and `regeneratePlan`, and the seed
   data) and Wave 2c (§8) build on the interfaces above.

---

## Self-review notes (already applied)

- **Spec coverage, Wave 2a:**

  | Spec item | Task |
  |---|---|
  | §5.1 `running_plans`, `running_workouts`; §5.2 `planned_sessions.running_workout_id` | 1, 2 |
  | §12.1 four tables in the RLS suite (the last two here), composite keys | 2 |
  | §4.4 max HR and LTHR into `running_plans.hr`, manual never overwritten | 3, 6, 16 |
  | §6.1 Thursday rule, slots, start-week rule | 4 |
  | §6.2 VDOT, paces (Daniels ±3 s/km), predictions (bisection to 1 s), detraining, anchor | 5 |
  | §6.3 goal check | 5 |
  | §6.4 HR bands, fallbacks, steering, guide pace, belt speed | 6, 7 |
  | §6.5 phases, short plans, all-taper plans, winter slots | 4, 12 |
  | §6.6 weekly shape, catalogue, caps, time trial, intensity mapping | 4, 7, 12 |
  | §6.7 volume inputs, long run, easy run, ramp, cutback, taper, recovery | 9, 12, 13 |
  | §6.8 structure and rendering | 7, 8 |
  | §6.9 maintenance blocks, ceilings, horizon, after a race | 10, 12, 15 |
  | §6.10 invariants, a generation that breaks one throws | 11, 12 |
  | §7.1 when there is something to review; §11 statuses | 15, 16 |
  | §7.2 match, missed, results, detraining, maintenance extension | 14, 15 |
  | §13 `vdot`, `season`, `generate`, `invariants`, `goal-check`, `zones`, `render`, `reconcile` tests | 4–14 |
  | Token persistence at stage level (Wave 1 carry-forward) | 16 |
  | AGENTS.md project structure | 17 |

- **Spec items found impossible or ambiguous as written** (each resolved by a decision, and
  reported to the controller):
  - §6.6's half peak progression ("2×3 km → 3×3 km → 2×5 km, alternating with 3×10") over §6.5's
    four peak weeks holds only two race-pace sessions, so `2×5 km`, the stated 10 km cap, is never
    reached. The plan follows the text: 2×3 km, then 3×3 km.
  - §6.8's example notes (≤ 152 bpm, 171–180 bpm) don't come from §6.4's reference inputs. The
    render test pins both example strings on a hand-built structure, and §6.4's numbers separately.
  - §6.4's "the 4×4 band uses max HR first" leaves the Karvonen 4×4 cell unreachable if read as
    "the max-only row first" (D5).
  - §6.7's ramp, 70% and 50% ceilings can't all be met by the minimum session sizes of a short or
    low-volume plan, which §6.10 would then turn into a throw (D9).
  - §5.1 stores no plan start, which §6.5, §6.7 and §6.9 all count from (D2).
- **Deliberately deferred, though nominally in reach:**
  - `LastTimePaces` exists, but only Wave 3's signals (§7.3) can fill it; until then every
    guide is Daniels'.
  - `previousRace` (invariant 4's "unchanged") is exercised only by Wave 3's operations.
  - `chooseAnchor`, `goalCheck` and `shortPlanWarning` are built and tested here; their first
    caller is Wave 2b's goal bar.
  - The README's feature list waits for Wave 2b, when the feature is visible.
- **Type consistency.** These names are the same everywhere they are used:
  - `RunningPlanRow`, `RunningWorkoutRow`, `PlanWorkout`, `WorkoutDraft`, `PlanWeek`, `Fitness`,
    `HrInputs`, `EffectiveHr`, `VolumeInputs`
  - `Zones`, `HrZones.tempo` and `.intervals`, `PaceZones`
  - `generatePlan`, `GenerateInput`, `PlanInvariantError`, `checkPlanInvariants`, `InvariantContext`
  - `regeneratePlan`, `loadWorkouts`, `loadGenerationInputs`
  - `reconcile`, `ReconcileOutcome`, `AppliedStep`, `applyReconcile`, `ApplyReconcileResult`
  - `fetchHrInputs`, `GarminHrValues`, `mapHrSettings`, `mergeGarminHr`
  - `RunningCoachArgs.timezone`, `RunningCoachDeps`, `syncLaps(…, { persistTokens })`
- **Every expected number was produced by running this code**, not computed by hand: the plan's
  code was built and its tests run (pure suites, then the database suites against the local
  stack with these migrations applied) before this document was written.
- **The deploy-order hazard** in Task 17, item 3 was found by tracing what the new stage does
  against an un-migrated production database.
