# Running Plan — a race plan the Morning Coach schedules

- **Date**: 2026-11-19
- **Feature**: a running plan for a 5K, 10K or half marathon. It is generated from distance,
  goal time, race day and current fitness. A Running Coach agent reviews each run and adjusts
  the plan within limits enforced in code; the Morning Coach places the runs on days. As an
  opt-in extra, the plan can be sent to the watch as structured workouts.
- **Predecessor**: `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md`.
  That spec covers the Morning Coach, the Garmin sync, `planner_runs` and the guardrail model,
  all of which this feature extends.
- **Branch**: `running-plan`, cut from `main` at `b28941f`.
- **Status**: design approved section by section by the owner on 2026-11-19 in a brainstorming
  session. Wave 4 (§10) was added at the end of that session and is reviewed with this
  document. Pending roborev review before an implementation plan is written (AGENTS.md,
  "Multi-agent wave workflow", rule 2).

## 1. Scope

1. **Lap history.** A `garmin_activity_laps` table keyed to `garmin_activities`, filled every
   morning for new runs, treadmill included.
2. **Plan page tabs.** A pill selector at the top: **Overall** (today's planner, unchanged)
   and **Running**.
3. **The Running tab**, from top to bottom:
   - distance, goal time and race day;
   - the plan's status;
   - the latest review;
   - this week's runs;
   - a plan overview, with a bar chart of weekly distance.
4. **A plan generator** in code. It combines published plans and the Norwegian 3×10 and 4×4
   sessions (§17) with the owner's seasonal rule: **two treadmill runs a week from December to February, three outdoor runs a week from
   March to November.**
5. **A Running Coach stage** in the morning job. It syncs laps and matches runs to workouts.
   When there is something new, it makes one Claude call; the call returns bounded operations,
   which adjust the plan automatically.
6. **A maintenance plan, with progression,** whenever no race is set.
7. **Wave 4: structured workouts on the watch**, opt-in.

**Out of scope:**
- the one-time history backfill (§4.5 states only what it must write);
- the marathon;
- goal history;
- adjusting for heat or weather;
- prescribed cross-training;
- running plans for the second account, since Garmin is connected for the owner only;
- editing workouts by hand.

## 2. Decisions

Every decision below was taken with the owner on 2026-11-19. Each one records its reason, so a
later reader doesn't reopen it without new information.

| # | Decision | Why |
|---|---|---|
| 1 | **The running plan prescribes the runs and the Morning Coach schedules them.** | This keeps one writer for `planned_sessions` and Google Calendar. The Morning Coach already places sessions around the calendar and readiness; a second scheduler would fight it. |
| 2 | **The Morning Coach may soften a run, or leave one out if it gives a reason. It may never add a run, raise one's intensity or rewrite its paces.** Code overwrites each run's title, notes and duration from its workout. | Judging readiness stays with the coach that sees the readiness data, and the prescription stays exact. |
| 3 | **Runs are reviewed by a stage of the existing morning job, which runs before the Morning Coach.** "Review my run" is the existing Re-plan now. | Garmin data reaches the app only in the morning sync. No new clock and no new code path. |
| 4 | **Distances are 5K, 10K and half marathon.** | All three work on 2–3 runs a week. The marathon doesn't: plans at that frequency still need long runs over 30 km, and the winter phase has only two runs a week. |
| 5 | **Training paces come from current fitness.** Only race-pace segments use the goal pace. The goal is checked rather than trusted, and is labelled on track, stretch or unrealistic. | Daniels, McMillan and Runna all set paces from current fitness. Paces taken from an ambitious goal make every hard session too hard. |
| 6 | **When no race is set, a maintenance plan runs, with progression.** | The owner wants to keep a base between goals and keep improving it. |
| 7 | **Code generates the plan. The agent changes it only through a closed set of bounded operations, which code validates and applies.** This was approach A of three. | It is testable and cheap, and the plan exists even when the API is down. It reuses the Morning Coach's "code holds the pen" model. The rejected approaches: B, Claude writes every week, which is untestable, drifts and costs tokens; C, rules only, which is too rigid to tell a hot day from a bad week. |
| 8 | **The agent's operations apply automatically.** | They are bounded, and each one appears on the tab with its reason. A confirmation tap tends to sit untapped. |
| 9 | **The history backfill is one-time work outside this feature. The daily lap sync lives in the Running Coach stage.** | The owner's decision. The feature must work on partial history. |
| 10 | **A week's season is the month its Thursday falls in.** | No week is split between two run counts. This follows ISO's convention for assigning weeks to months. |
| 11 | **Pace progression comes only from evidence: a time trial or a review nudge, never a schedule.** | Training at paces that fitness hasn't reached yet is the overreach decision 5 exists to prevent. |
| 12 | **The tab selector uses the Radix `ui/tabs` primitive, styled like the Arena's pill. The Arena is untouched.** | The Arena hand-wrote its tabs only because it needs a swipe track. Radix provides keyboard support and ARIA for free. |
| 13 | **Structured workouts on the watch are Wave 4. They are opt-in and reconciled from row state, the way the calendar is.** | They give the review exact step-by-step laps, and the owner asked for them. It means writing to an unofficial API, so it is off by default. |
| 14 | **The tempo and interval runs are the Norwegian 3×10 (sub-threshold) and 4×4 (Helgerud) sessions, steered by heart rate. Their size is fixed; progress is measured as a faster pace at the same HR.** Race-pace work keeps its place in the peak phase. | The owner already runs both. 4×4 has the strongest VO2max evidence of any session in the catalogue. A sub-threshold ceiling keeps 3×10 repeatable. HR steering works the same indoors and out, and the treadmill's pace is unreliable anyway. With one quality run a week the sessions carry over, but the full Norwegian system (two threshold sessions a day, twice a week) does not. |

> Since 2026-11-26, a treadmill run with belt speeds entered is judged on pace: see 2026-11-26-treadmill-belt-speeds-design.md.

## 3. Architecture

```
runMorningPlanner (src/utils/planner/agent/run.ts)
 ├─ 1. lock, syncGarmin              + race predictor (§4.3)
 ├─ 2. gates                         unchanged
 ├─ 3. runRunningCoach               NEW — src/utils/running/coach/run.ts
 │     a. syncLaps      running activities with laps_synced_at NULL → garmin_activity_laps
 │     b. reconcile     match runs to workouts; mark missed; re-anchor on a time trial
 │                      or race; detraining; extend a maintenance plan          (§7.2)
 │     c. review        only if something is new: signals → brief → Claude →
 │                      validate operations → apply through the generator      (§7.3–7.7)
 │     d. record        one running_reviews row
 ├─ 4. Morning Coach                 the brief gains `running` (§8)
 ├─ 5. apply, calendar reconcile, watch reconcile (Wave 4, §10), push
 └─ 6. finalise planner_runs
```

### 3.1 Who owns what

- **Generator** (`src/utils/running/plan/`). Pure. It runs:
  - when the goal or the fitness inputs are saved;
  - when an operation or a re-anchor needs it;
  - when a maintenance plan needs extending.
- **Running Coach agent.** One structured call. It judges the runs and proposes operations;
  it never writes anything itself.
- **Morning Coach.** Its role is unchanged. It places each prescribed run on a date and at a
  time, as §8 describes.

### 3.2 When the stage runs, and its time budget

The stage runs whenever a job gets past the gates (step 2), on either trigger, scheduled or
manual. A job that stops at a gate (`outside_window`, `already_planned`, `waiting_sync` and so
on) never reaches it, so the stage runs about once a day, plus once per Re-plan tap.

The run budget is `RUN_BUDGET_MS` (280 s) minus `APPLY_RESERVE_MS` (20 s), and the Morning
Coach's two attempts can use up to 220 s of it. The stage therefore has fixed slices:

- `syncLaps` handles at most `LAP_SYNC_LIMIT` (10) activities within `LAP_SYNC_SLICE_MS`
  (20 s). Anything left over waits for the next run.
- The review starts only if at least `REVIEW_SLICE_MS` (60 s) plus `COACH_RESERVE_MS`
  (140 s) remain before the run deadline. Otherwise it records `skipped_budget`.
  `COACH_RESERVE_MS` is one full Morning Coach attempt (110 s) plus one minimum retry (30 s).
- Within its slice, the review makes one attempt with a 45 s timeout. It retries only if at
  least `MIN_ATTEMPT_MS` (30 s) of the slice is left.

### 3.3 Failure isolation

`runRunningCoach` never throws to its caller. Every failure becomes a status or a warning on
its `running_reviews` row, and the Morning Coach then runs on the plan as it stands. If the
running data can't be read at all, the Morning Coach brief carries `running: null` and the
coach plans runs from the weekly targets, as it does today.

## 4. Garmin data

### 4.1 Running activities

`RUNNING_SPORTS` in `src/utils/garmin/sports.ts` lists the `typeKey`s that count as running.
The initial list is `running`, `treadmill_running`, `indoor_running`, `trail_running`,
`track_running` and `virtual_run`; the spike pins it against the owner's real data.
`treadmill_running` and `indoor_running` count as treadmill runs.

### 4.2 Laps

- **Endpoint.** garmin-auth's `ACTIVITY_DETAIL_ENDPOINTS.splits`, which is
  `/activity-service/activity/{aid}/splits` and returns `lapDTOs`. The request goes through
  `garminGet` in `client.ts`.
- **Mapper.** `mapLaps(userId, garminActivityId, payload, fetchedAt)` in
  `src/utils/garmin/mapping.ts`. Pure, with golden-file tests. The spike pins the field paths.
  The expected ones are `lapIndex`, `startTimeGMT`, `duration`, `movingDuration`, `distance`,
  `averageSpeed`, `averageHR`, `maxHR`, `averageRunCadence`, `elevationGain`,
  `elevationLoss`, `averagePower`, `intensityType` and `wktStepIndex`.
- **Sync.** `syncLaps(supabase, userId, client, { limit, deadline })` in
  `src/utils/garmin/laps.ts`:
  1. Select running activities with `laps_synced_at IS NULL`, newest first.
  2. Fetch them **one after another**. This is the same reason `fetchDay` is sequential:
     parallel requests that hit an expired token would race each other to refresh it.
  3. Upsert the laps on `(user_id, garmin_activity_id, lap_index)` and stamp
     `laps_synced_at`. An activity whose payload has no laps is stamped too, so it is not
     fetched forever.
  4. A failed fetch leaves `laps_synced_at` NULL and adds a warning `laps <id>: <status>`.
     It never logs a payload.
- **Client and tokens.** The stage reuses the `GarminClient` that `syncGarmin` built, which
  `syncGarmin` now returns on `synced`. After the lap fetches the stage persists the tokens
  again, because a refresh during them can rotate the refresh token (Planner 2.0 §4.1). If
  `syncGarmin` did not return `synced`, lap sync is skipped with a warning.

### 4.3 Race predictor

`DAILY_ENDPOINTS.race_predictions`, which is
`/metrics-service/metrics/racepredictions/latest/{display}`:

- `syncGarmin` calls it once per run, for today only.
- It fills `race_pred_5k_seconds`, `race_pred_10k_seconds` and `race_pred_half_seconds` on
  today's `garmin_daily_metrics` row. The expected fields are `time5K`, `time10K` and
  `timeHalfMarathon`; the spike pins them.
- `COLUMNS_BY_ENDPOINT` gains `racePredictions`, so a failure drops only these three columns
  (`withoutFailedEndpoints`).

### 4.4 Heart-rate inputs

The plan uses three heart-rate values:

- **Resting HR**: the median of `garmin_daily_metrics.resting_hr` over the last 7 days.
- **Max HR and LTHR**: from the owner's Garmin settings. The spike pins the endpoint. The
  candidates are `/biometric-service/heartRateZones`,
  `/biometric-service/biometric/latestLactateThreshold` and
  `/userprofile-service/userprofile/user-settings`.

The stage fetches max HR and LTHR once per run and writes them to `running_plans.hr` with
`source: 'garmin'`. A value the owner entered carries `source: 'manual'` and is never
overwritten. If the spike finds no endpoint, both fields are manual-only and the tab asks for
them; §6.4's fallbacks apply until they are filled in.

### 4.5 The backfill boundary

The backfill is one-time work outside this feature. It runs after Wave 1's migrations, and it
must:

- write running activities into `garmin_activities` using `mapActivities`;
- write their laps into `garmin_activity_laps` using `mapLaps`;
- set both `laps_synced_at` and `reviewed_at` on each activity, so history is never reviewed
  as new.

The feature assumes nothing about how far back the history reaches.

## 5. Data model

Every new table:
- has RLS enabled;
- has four ownership policies on `auth.uid() = user_id`, with UPDATE carrying both USING and
  WITH CHECK;
- is granted to `authenticated` and `service_role`, with `REVOKE ALL FROM anon`;
- uses idempotent DDL and carries a comment stating its RLS intent;
- gets one migration per table or change;
- is added to `OWNED_TABLES` and `TOUCH` in `src/utils/ownership-rls.test.ts`.

### 5.1 New tables

**`garmin_activity_laps`**: one row per lap, unique on `(user_id, garmin_activity_id, lap_index)`.

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid not null, fk auth.users cascade | |
| `garmin_activity_id` | bigint not null | composite FK `(user_id, garmin_activity_id)` → `garmin_activities (user_id, garmin_activity_id)` `ON DELETE CASCADE`. It reuses the existing unique constraint and guarantees that a lap and its activity belong to the same user. |
| `lap_index` | int not null | Garmin's `lapIndex` |
| `started_at` | timestamptz | |
| `duration_seconds`, `moving_seconds` | numeric(8,1) | |
| `distance_m` | numeric(8,1) | |
| `avg_speed_mps` | numeric(6,3) | pace is derived in code |
| `avg_hr`, `max_hr` | int | |
| `avg_cadence` | int | steps per minute |
| `elevation_gain_m`, `elevation_loss_m` | numeric(6,1) | |
| `avg_power` | int | |
| `intensity_type` | text | Garmin's WARMUP / ACTIVE / REST / RECOVERY / COOLDOWN / INTERVAL |
| `wkt_step_index` | int | set for a structured workout step, NULL for an auto-lap |
| `raw` | jsonb not null | |
| `fetched_at` | timestamptz not null | |

**`running_plans`**: one row per user, unique on `user_id`. Changing the goal updates this row,
so the manual inputs survive.

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid unique, fk auth.users cascade | |
| `kind` | text not null, `race` / `maintenance` | |
| `distance` | text, `5k` / `10k` / `half` | NULL when the kind is maintenance |
| `goal_seconds` | int | NULL when the kind is maintenance |
| `race_date` | date | NULL when the kind is maintenance |
| `fitness` | jsonb not null | `{ vdot, source, distance_m, seconds, date, confidence, last_raise_on, last_reanchor_on }` (§6.2) |
| `manual_result` | jsonb | `{ distance_m, seconds, date }` or NULL |
| `hr` | jsonb not null default `'{}'` | `{ max, rest, lthr }`, each `{ value, source: 'garmin' \| 'manual' }` |
| `send_to_watch` | boolean not null default false | Wave 4 |
| `start_week` | date not null | The Monday the plan's phases, cutback rhythm and maintenance blocks count from (§6.5, §6.7, §6.9). Added by the Wave 2a plan (its decision D2). |
| `adjustments` | jsonb not null default `'{}'` | `{ hold?: { from_week, until_week, km, long_km }, restarts?: string[], after_race?: { peak_long_km, week } }`. `hold` and `restarts` are the review's `hold_progression` and `cutback_next_week` (§7.6), and every later regeneration keeps them. `restarts` holds every restart (Wave 4 W15); Wave 3's single `rhythm_from` is still read, never written. `after_race` is written by the transition to maintenance, so the first maintenance week keeps its 0.7 × peak long-run cap through any regeneration (Wave 4 W14). Cleared by a change of kind. Added by the Wave 3 plan (its decision R2). |
| `generated_at`, `created_at`, `updated_at` | timestamptz | |

A CHECK constraint ties the columns to the kind: `race` requires `distance`, `goal_seconds` and
`race_date`, and `maintenance` requires all three to be NULL.

The keys between the running tables are composite, `(user_id, …)`, as `garmin_activity_laps`'
is: `running_workouts.plan_id` references `running_plans (user_id, id)`, and
`planned_sessions.running_workout_id` references `running_workouts (user_id, id)`. One user's
rows can then never attach to another user's plan or workout (Wave 2a plan, decision D3).

**`running_workouts`**: the prescription, unique on `(user_id, week_start, slot)`.

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid not null, fk auth.users cascade | |
| `plan_id` | uuid not null, fk running_plans cascade | |
| `week_start` | date not null | a Monday, checked by `CHECK (extract(isodow from week_start) = 1)` |
| `slot` | smallint 1–3 | 1 quality, 2 long, 3 easy. Slots are stable across seasons: winter weeks use 1–2 and summer weeks 1–3. |
| `phase` | text | `base`, `build`, `peak`, `taper`, `recovery`, `maintenance_distance` or `maintenance_pace` |
| `environment` | text, `outdoor` / `treadmill` | |
| `kind` | text | `easy`, `easy_strides`, `long`, `long_finish`, `tempo`, `intervals`, `race_pace`, `time_trial`, `race` or `recovery` |
| `intensity` | text, `easy` / `moderate` / `hard` | mapped per §6.6 |
| `distance_km` | numeric(5,2) | |
| `est_minutes` | int | |
| `structure` | jsonb not null | §6.8 |
| `title`, `notes` | text not null | rendered from `structure` |
| `status` | text, `planned` / `completed` / `missed` | |
| `garmin_activity_id` | bigint | composite FK `(user_id, garmin_activity_id)` → `garmin_activities` `ON DELETE SET NULL (garmin_activity_id)` |
| `actual` | jsonb | the matched run: distance, moving time, average pace and HR, signal flags |
| `source` | text, `generator` / `review` | |
| `reviewed_at` | timestamptz | When a review covered this workout's `missed` outcome; NULL until then. Only missed rows use it. Added by the Wave 3 plan (R3). |
| `created_at`, `updated_at` | timestamptz | |

The generator writes by upsert on `(user_id, week_start, slot)`, which keeps workout ids
stable, so `planned_sessions` links survive a regeneration. It never alters a `completed` or
`missed` row. When a week loses a slot, for example a summer week regenerated as winter, the
generator deletes that slot's row, and the `planned_sessions` FK falls to NULL.

**`running_reviews`**: one row per stage run.

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid not null, fk auth.users cascade | |
| `planner_run_id` | uuid, fk planner_runs `ON DELETE SET NULL` | A plain FK, not a composite one: a user could insert a review that names another user's run id. Accepted on 2026-11-19, because RLS still hides the other run, run ids are unguessable UUIDs, and nothing is exposed. |
| `run_date` | date | the local date |
| `status` | text | §11 |
| `activities` | jsonb | the Garmin ids reviewed |
| `signals` | jsonb | |
| `brief`, `output`, `violations` | jsonb | |
| `applied` | jsonb | the code steps (§7.2) and operations (§7.6) actually applied |
| `summary` | text | the assessment shown on the tab and passed to the Morning Coach |
| `warnings` | jsonb | lap sync and HR fetch warnings |
| `model`, `input_tokens`, `output_tokens`, `error` | | |
| `started_at`, `finished_at` | timestamptz | |

### 5.2 Changed tables

- **`garmin_activities`** gains `laps_synced_at` and `reviewed_at` (timestamptz). NULL means
  "not yet".
- **`garmin_daily_metrics`** gains `race_pred_5k_seconds`, `race_pred_10k_seconds` and
  `race_pred_half_seconds` (int).
- **`planned_sessions`** gains `running_workout_id` uuid → `running_workouts(id)`
  `ON DELETE SET NULL`, plus a partial unique index on `(running_workout_id)`
  `WHERE status = 'planned' AND running_workout_id IS NOT NULL`, so a workout has at most one
  live session. Wave 4 adds two more columns (§10.6).
- **`planner_runs`**: Wave 4 adds `watch_synced` (§10.6).

## 6. The plan model

Every number below lives in `src/utils/running/plan/constants.ts`, which the generator, the
validators and both prompts read.

### 6.1 Calendar and season

- **Weeks** run Monday to Sunday.
- **Season.** `seasonOf(weekStart)` takes the month of `weekStart + 3 days`, the Thursday:
  - **December, January and February** are winter: two runs (slots 1 and 2), on the
    treadmill.
  - **March to November** is summer: three runs (slots 1–3), outdoors.
- **The race** is always outdoors, whatever the season.
- **Start week.** The plan starts in the current week if today is Monday to Wednesday, and
  otherwise next Monday. Four days or fewer can't hold three runs with rest days between them,
  and applying the same rule to two-run weeks keeps it simple.

### 6.2 Fitness anchor and VDOT

The anchor is chosen in this order:

1. The **most recent** of these, if dated within the last 56 days:
   - a `manual_result`, confidence high;
   - a completed `time_trial` or `race` workout, with the result read as in §7.2. Confidence
     is high outdoors and medium on the treadmill.
2. Garmin's race predictor for the goal distance (the half for a maintenance plan), from the
   latest `garmin_daily_metrics` row that has one, multiplied by 1.02. Confidence low.
3. None of these: the tab requires a manual result before it will save a goal.

**VDOT** (the Daniels–Gilbert formula), for a race of `d` metres in `t` minutes:

```
v     = d / t                                                      (m/min)
VO2   = −4.60 + 0.182258·v + 0.000104·v²
pct   = 0.8 + 0.1894393·e^(−0.012778·t) + 0.2989558·e^(−0.1932605·t)
VDOT  = VO2 / pct
```

**Pace at a fraction `f` of VDOT**:

```
v(f) = (−0.182258 + √(0.182258² + 4·0.000104·(4.60 + f·VDOT))) / (2·0.000104)   (m/min)
```

**Zones**, as fractions of VDOT:
- **E**: 0.59–0.74.
- **T**: 0.83–0.88.
- **I**: 0.97–1.00.

Race-pace segments run at the goal pace (`goal_seconds` ÷ distance). Strides go by feel, with
no pace target.

**Predicted time** at a VDOT for a distance: solve `VDOT(d, t) = target` for `t` by bisection,
to within 1 s. Tests pin the paces to Daniels' published tables, within 3 s/km.

**Detraining.** A gap of 10 days or more without any running activity lowers VDOT. The
reduction is applied once per gap, when the first run after it is matched, using Daniels'
factor for the gap's length:

| Gap | Factor |
|---|---|
| 5 days or less | 1.000 |
| 14 days | 0.973 |
| 28 days | 0.931 |
| 72 days or more | 0.80 |

Factors between those points are interpolated linearly.

### 6.3 Goal check

```
expected VDOT at race = current + min(4, 0.25 × outdoor training weeks + 0.125 × treadmill training weeks)
```

"Training weeks" are the weeks before the taper, not counting cutback weeks. `predicted` is the
finish time at the expected VDOT. The status is:
- **on track** when `goal_seconds ≥ predicted`;
- **stretch** when `goal_seconds ≥ predicted × 0.97`;
- **unrealistic** otherwise.

The tab also shows the predicted finish at today's fitness.

### 6.4 Heart rate

The plan uses three HR targets:
- the **easy cap**;
- the **sub-threshold band**, for the 3×10 family;
- the **4×4 band**.

Each target comes from the first source available. The easy cap and the sub-threshold band
look in the order the table lists: LTHR, then Karvonen, then max HR only. The 4×4 band uses
max HR first whenever it is known, because that is how Helgerud's protocol defines it.

| Source | Easy cap | Sub-threshold band | 4×4 band |
|---|---|---|---|
| LTHR (Friel's running zones) | 89% LTHR, the top of Z2 | 92–97% LTHR | 100–105% LTHR |
| Max and resting HR (Karvonen) | rest + 0.75·(max − rest) | rest + 0.78–0.84·(max − rest) | rest + 0.86–0.93·(max − rest) |
| Max HR only | 79% max | 84–88% max | 90–95% max |
| None | pace only; the tab asks for HR | pace only | pace only |

**The sub-threshold band's ceiling is set by LTHR.** The "85–90% of max" figure amateurs often
quote is a rule of thumb, not research. For a typical runner it reaches threshold, so the two
fallback rows are set to land on the LTHR row instead. For a max HR of 190, resting HR of 50
and LTHR of 172, the three rows give 158–167, 159–168 and 160–167 bpm.

**How each session is steered:**

| Session | Outdoors | Treadmill (1% incline) |
|---|---|---|
| Easy, long, recovery | E pace range and the HR cap | the HR cap |
| 3×10 family, 4×4 | the HR band, with a guide pace | the HR band, with a starting belt speed |
| Race pace, long finish, time trial | pace | belt speed |

- **The guide pace** is the `pace_at_hr` the owner held in the most recent completed session
  of the same kind and environment (§7.3). Until one exists, it is Daniels' T pace for 3×10
  and I pace for 4×4.
- **Belt speed:** `km/h = 3600 / pace(s/km)`, rounded to 0.1.

### 6.5 Phases

Phases are counted back from race week, which is the last taper week.

| | Half | 10K | 5K |
|---|---|---|---|
| Taper weeks | 2 | 1 | 1 |
| Peak weeks | 4 | 4 | 4 |
| Build weeks | 6 | 6 | 6 |
| Peak long run | 18 km | 14 km | 11 km |
| Short-plan warning below | 10 weeks | 8 weeks | 6 weeks |

- **Base:** every week before the build.
- **Short plans:** base shrinks first, then build, then peak. A plan of three weeks or fewer
  is all taper.
- **Winter weeks** keep their phase but run only slots 1 and 2: the quality run and the long
  run.

### 6.6 Weekly shape and the quality catalogue

**Slots:** 1 is the quality run, 2 the long run, 3 an easy run with 4–6 × 20 s strides
(summer only).

**Every quality run** has a 2 km easy warm-up and a 1.5 km easy cool-down.

**The two Norwegian sessions are the plan's tempo and interval runs:**
- **3×10** (`tempo`): 3 × 10 min in the sub-threshold band, with a 2 min jog between reps.
  That matches the owner's own structured 3×10 workout (decided 2026-11-19; the classic
  Norwegian format's 1 min was considered and not chosen).
  The intensity stays under threshold, so the session is repeatable. Staying under the
  ceiling matters more than the pace.
- **4×4** (`intervals`): 4 × 4 min in the 4×4 band, with 3 min of easy jogging between reps.
  This is Helgerud's 2007 protocol.

Once a session reaches its full size, the size is fixed. Progress shows as a faster pace at
the same HR, which the review tracks (§7.3); reps are never added. A main set that ramps grows
by one step each time that kind of run recurs within its phase.

| Phase | Main sets, alternating week to week |
|---|---|
| Base | ramps into the two sessions: tempo `3×6` → `3×8` → `3×10 min`; intervals `3×4` → `4×4 min` |
| Build | `3×10` and `4×4` |
| Peak, half | race pace `2×3 km at goal pace, 3 min jog` → `3×3 km`, alternating with `3×10`. The four-week peak holds two race-pace weeks, so the progression stops at `3×3 km`: there is no `2×5 km` step (owner decision, 2026-11-20). Long runs alternate `long` and `long_finish`, whose last 3 km (then 5 km) run at goal pace. A finish takes at most half its long run: the largest of 3 and 5 km that fits, else the run is a plain `long` (Wave 4 W12). |
| Peak, 10K | race pace `5×1.5 km at goal pace, 2 min jog` → `4×2 km`, alternating with `4×4` |
| Peak, 5K | race pace `6×800 m at goal pace, 2 min jog` → `5×1 km`, alternating with `4×4` |
| Taper, half only | week −1: `3×1 km at goal pace, 2 min jog`. The 10K and 5K have a single taper week, which is race week. |
| Race week | slot 1 is the race, on `race_date`; slot 2 is `easy_strides`, 25–30 min; slot 3 (summer only) is `easy`, 20–30 min |
| Time trial | 2 km easy, 5 km all-out, 1.5 km easy |

**Caps per session.** These are absolute limits, because Daniels' percentage-of-volume limits
would allow only 2.5 km of threshold work in a 25 km week:
- Sub-threshold time: 30 minutes, which 3×10 reaches exactly.
- 4×4-band time: 18 minutes; 4×4 is 16.
- Goal-pace distance: 9 km for the half, 8 km for the 10K, 5 km for the 5K. Each cap is the
  last step of that distance's peak progression above: `3×3 km`, `4×2 km` and `5×1 km`. The
  generator never exceeds it.

**Time trial.** A 5K time trial replaces the quality run:
- in the **first outdoor base or build week after winter**, always. A winter anchor comes from
  a treadmill or from a race predictor frozen by treadmill-only running, so the outdoor build
  starts from a fresh outdoor result.
- in any other outdoor base or build week where the anchor is more than 8 weeks old.

A time trial is never placed in peak or taper.

**Intensity mapping** for the Morning Coach:

| Workout kinds | Intensity |
|---|---|
| easy, easy_strides, long, recovery | easy |
| long_finish, tempo, race_pace | moderate |
| intervals, time_trial, race | hard |

### 6.7 Volume

**Inputs:**
- `recent_weekly_km`: the average weekly running distance over the last four complete weeks.
- `longest_30d_km`: the longest completed run in the last 30 days, with a floor of 5 km.

**Long run (slot 2):**

```
long_k = min(previous + 1 km, 1.10 × reference, peak, treadmill cap)
```

- The reference for the first generated week is `longest_30d_km`. For each later week it is
  the previous week's planned long run, assumed completed. Every regeneration re-anchors on
  the actual runs. In the weeks right after a race it also stays within the plan's own
  progression (§6.9, the after-race window).
- The treadmill cap is the distance covered in 90 minutes at the slow end of E pace.

**Easy run (slot 3):** at least 4 km and at most 10 km. It takes whatever the week's target
leaves after the long run and the quality run.

**Weekly ramp:**
- The first week targets `max(recent_weekly_km, the minimum sizes of its runs)`.
- After that, each week may grow to at most 1.10 × the last non-cutback week, or 1.20 × in the
  week slot 3 is added back, the first summer week.
- Returning to the pre-cutback level after a cutback doesn't count as a ramp.
- When the runs add up to more than the cap, the generator trims the easy run first, then the
  long run's growth.

**Cutback:** every fourth week, counted from the plan's start, in base, build and maintenance.
The week drops to 75% of the previous week's volume, and the quality main set falls back one
step. For the fixed sessions, that means `2×10` or `3×4`. There are no cutbacks in peak or
taper.

**Taper:**
- Half marathon: week −1 is 70% of the peak week's volume.
- Race week, for every distance: the runs other than the race total at most 50% of the peak
  week's volume, not counting the race itself.

**Recovery:** the week after a race has easy runs only, 30–40 minutes each, in that season's
slots. No quality run and no long run.

### 6.8 Structure and rendering

```
structure = {
  segments: [ {
    label: 'Warm-up' | 'Main' | 'Cool-down' | 'Strides',
    repeat?: number,
    steps: [ {
      kind: 'warmup' | 'work' | 'recover' | 'cooldown' | 'steady',
      distance_m?: number, seconds?: number,
      pace_s_per_km?: [fast, slow],
      hr_max?: number, hr_range?: [low, high],
      speed_kmh?: number, incline_pct?: number
    } ]
  } ]
}
```

`renderWorkout(workout, zones)` is pure. It produces `title` (at most 60 characters) and
`notes` (at most 400). For example:

The bpm figures in this example are illustrative. They do not come from §6.4's reference
inputs, which give a 153 bpm easy cap and a 170–180 bpm 4×4 band.

- Title: "4×4 min".
- Notes, outdoors: "2 km easy (≤ 152 bpm, Z2). 4 × 4 min at 171–180 bpm (Z4–Z5), 3 min
  easy jog. 1.5 km easy. Last time: 4:25/km at that HR."
- Notes, on the treadmill: "Treadmill, 1% incline. 2 km easy (≤ 152 bpm, Z2). 4 × 4 min at
  171–180 bpm (Z4–Z5; start at 13.6 km/h, adjust to HR), 3 min at 8.0 km/h. 1.5 km easy."

**Garmin zone labels** (added 2026-11-24). Every HR cap and band in the notes carries the
Garmin LTHR zone it falls in, so the targets read in the zones the watch shows. The zones are
Garmin's default LTHR zones, `GARMIN_LTHR_ZONE_FLOORS_PCT`: Z1 from 65% of LTHR, Z2 from 80%,
Z3 from 89%, Z4 from 95% and Z5 from 100% (to 114%).
- A bpm sits in the highest zone whose floor it reaches. The comparison is exact integer
  arithmetic (`bpm × 100 ≥ pct × LTHR`), so a value on a floor belongs to that zone.
- A cap reads "Z2". A band reads one zone, or "Z3–Z4" when its ends fall in two.
- With no LTHR, or with a bound below Z1, there is no label. The targets themselves never
  change: the labels are text only.
- The softened variant labels its cap the same way, from the plan's LTHR.
- Notes are rendered when a workout is generated, so rows generated before the labels keep
  their old notes until they are regenerated.

The same structure feeds Wave 4's watch payload.

### 6.9 Maintenance

The plan runs in **four-week blocks**: three progressing weeks, then a cutback at 75%. Blocks
alternate distance → pace → distance. After a race, the first block is a distance block whose
long run starts at 70% of the race plan's peak long run.

- **Distance block:**
  - The long run grows by 1 km a week, up to 16 km outdoors or 90 minutes on the treadmill.
  - The easy run grows by 0.5 km a week, up to 10 km.
  - The quality run uses the lighter variants, `2×10` and `3×4`, alternating, so the added
    distance is the block's only growing load.
- **Pace block:**
  - Distance holds.
  - The quality run is the full `3×10` and `4×4`, alternating. Progress is a faster pace at
    the same HR, which the review tracks (§7.3) and can turn into a fitness raise (§7.6).
  - In the cutback week, the quality slot is a 5K time trial: outdoors, or on the treadmill in
    winter. Its result re-anchors VDOT (§7.2).
- **Ceiling:** once the long run has reached its ceiling, every block is a pace block.
- **Horizon:** the plan is generated four weeks ahead. The stage adds a block when fewer than
  two weeks of planned workouts remain.
- The caps in §6.7 apply to maintenance too.

**The after-race window** (added by the Wave 5 plan, V2). For a few weeks after a race,
`longest_30d_km` still holds the race plan's long runs; only the race itself is left out. A
plain re-anchor would then size the first block from the pre-race peak: a regeneration from its
second week gave 16, 16 and 12 km instead of 12.5, 13.5 and 10.
- **The rule:** a maintenance generation that starts after the after-race week, and no later
  than four weeks after it, takes its long-run references from the plan's own progression since
  the after-race week, as if every planned long run had been run. It uses the lesser of that and
  `longest_30d_km`, so actual runs can still pull a reference down.
- **Why four weeks is enough:** the after-race week starts at least 8 days after the race
  (§7.2's transition starts maintenance no earlier than two weeks after the race week). So
  every pre-race run is out of the 30-day window from the Wednesday of the block's fourth
  week. Until then, no generation starts later than the week after the first block, which is
  where the horizon's extension starts.
- **The lead-in is never checked** (added by the Wave 6 plan, U7). Its drafts are never
  written, so only the plan the generation returns is checked against the invariants (§6.10),
  using the reference the lead-in seeded. A lead-in therefore cannot throw, and the review's
  operations (§7.6) are never blamed for a violation that only the lead-in would have had.

### 6.10 Invariants

`checkPlanInvariants(plan, context)` is pure. It runs after every generation and after every
set of operations is applied:

1. Each week has exactly its season's slots. Race week has an outdoor race in slot 1.
2. Each long run is within its §6.7 limits: the reference, the peak and the treadmill cap.
3. The weekly ramp is at most 1.10, or 1.20 in the week slot 3 is added.
4. The race workout exists, in race week, unchanged.
5. A recovery week has no quality run. Taper volumes respect §6.7.
6. No `completed` or `missed` workout has changed.

A generation that breaks an invariant is a bug: it throws, and tests cover it. Operations that
break one are a violation, sent back to the agent (§7.7).

## 7. The Running Coach stage

### 7.1 When it reviews

**There is something to review** when either:
- a running activity has `laps_synced_at` set and `reviewed_at` still NULL; or
- a workout was newly marked `missed`: one whose `reviewed_at` is still NULL. A review that is
  skipped or fails, or a stage that throws after the missed write, still sees it on the next run
  (Wave 3 plan, R3).

**There is nothing to review** otherwise: the row records `nothing_to_review` and no Claude call
is made.

**With no `running_plans` row,** laps still sync, and the row records `no_plan`.

### 7.2 Code steps, applied before any Claude call

These live in `src/utils/running/coach/reconcile.ts`, as pure functions over rows already
fetched. Each step is listed in `running_reviews.applied`.

1. **Match.** Each unreviewed running activity is paired with a workout:
   - first, the workout behind the planned session on the activity's local date that carries a
     `running_workout_id`;
   - otherwise, the unmatched planned workout in the same week whose prescribed distance is
     closest to the run's, with ties going to the lower slot;
   - otherwise, nothing: the run is **unplanned**.

   A matched workout becomes `completed`, with `garmin_activity_id` and `actual` set.
2. **Missed.** A planned workout whose week ended before today, still unmatched, becomes
   `missed`. It is never moved into the next week.
3. **Results.** A completed `time_trial` or `race` sets a new VDOT (§6.2), `last_reanchor_on`
   is stamped, and the plan is regenerated from next Monday.
   - For an outdoor time trial, the result is the 5 km work segment. That is the structured
     work step's laps when `wkt_step_index` is present; otherwise, the fastest run of
     consecutive laps covering 5 km.
   - On the treadmill, the belt is the authority on distance, not the watch. The workout's
     notes say to run 5.0 km by the treadmill's display and to press lap at the start and the
     end. The result is the time of the lap (or work step) closest to 5 km, scored as exactly
     5,000 m.
   - For a race, the result is the whole activity.
4. **Detraining**, as in §6.2.
5. **Maintenance extension**, as in §6.9.

### 7.3 Signals

`src/utils/running/coach/signals.ts` is pure. It computes signals for each run under review.

**Every run:**
- `completion_ratio`: actual distance ÷ prescribed distance.
- `cut_short`: set when `completion_ratio` is below 0.8.

**Easy, long and recovery runs:**
- The share of moving time above the HR cap, weighted by lap.
- Average HR against the cap.
- **Decoupling**, for runs of 40 minutes or more: the pace:HR ratio in the first half divided
  by the ratio in the second half, minus 1, with the halves split by cumulative moving time.
- Flags: `hr_above_cap` when more than 20% of moving time is above the cap;
  `decoupling_high` when decoupling exceeds 5%.

**Work laps**, for every quality run, are found in this order:
1. the structured work steps, when `wkt_step_index` is present;
2. otherwise, the work laps of the session's detected shape (`detectSessionShape`, below);
3. otherwise, it depends on how the session is steered:
   - **3×10 and 4×4, steered by HR:** the laps whose average HR reaches the lower edge of
     the session's HR band. Pace plays no part, so a hot or tired session whose pace drops is
     still found. With auto-laps, each lap blends work and recovery, so the signal is
     coarser, and such a run never becomes a `reference` unless step 2 found its shape.
   - **Race pace and long finish, steered by pace:** the laps faster than the midpoint
     between E-fast and T-slow pace.

**3×10 and 4×4, which are steered by HR:**
- HR is judged over the **second half of each work rep**, by time, because HR lags for the
  first minute or two of a rep.
- `pace_at_hr`: the mean pace over those second halves.
- `reference`: the median `pace_at_hr` of the last three sessions of the same kind and
  environment within 12 weeks. These come from completed workouts and from detected sessions
  in history. With fewer than two such sessions there is no reference and no pace flag.
- Flags:
  - `quality_short`: HR within the band and `pace_at_hr` more than 3% slower than the
    reference, or fewer reps than prescribed.
  - `quality_strong`: HR within the band and `pace_at_hr` at least 2% faster than the
    reference.
  - `over_ceiling` (3×10 only): second-half HR above the band on two or more reps. The session
    was run too hard. The review coaches it, and it never counts as strong.
  - `under_band` (4×4 only): second-half HR below the band on two or more reps.

**Race pace and long finish, which are steered by pace:**
- Work pace delta against the target, in % (positive means slower).
- Hit rate: the share of work laps within the target ± 2%.
- Flags:
  - `quality_short` when the mean delta exceeds 3%;
  - `quality_strong` when every work lap hit its target and the last rep's HR was at most 3%
    above the first rep's.

**Session shapes.** `detectSessionShape(laps)` is pure. It recognises two shapes in a run with
manual laps:
- a **4×4**: four laps of 3:30–4:30 min, each followed by a lap of 2–4 min;
- a **3×10**: three laps of 9–11 min, each followed by a lap of 0:30–2:30 min.

That lets unplanned runs and backfilled history serve as references, including the 4×4s and
3×10s the owner has already run. A run with 1 km auto-laps has no shape.

**Treadmill runs:** `pace_reliable: false`. Pace signals are reported but never flagged, and the
HR signals carry the judgement.

**Unplanned runs:** only the HR-share and decoupling signals.

### 7.4 Brief

`buildReviewBrief` is pure and has a golden-file test.

```
{
  today: { date, weekday, timezone },
  plan: { kind, distance, goal_seconds, race_date, weeks_to_race, phase,
          fitness: { vdot, source, confidence, date }, goal_status,
          zones: { easy_cap, tempo, intervals, source }, paces: { E, T, I, goal } },
  reviewed: [ { date, environment, sport,
                workout: { id, kind, structure } | null,
                laps: [ { i, km, sec, pace, hr, max_hr, cad, gain, type, step } ],   // ≤ 40
                signals } ],
  history:   [ { week_start, slot, kind, status, flags } ],                 // last 6 weeks
  readiness: [ ...the Morning Coach's readiness rows... ],                  // last 7 days
  upcoming:  [ { id, week_start, slot, kind, distance_km, est_minutes, intensity, phase } ],  // next 14 days
  limits:    { max_operations, min_shorten_fraction, vdot_delta_min, vdot_delta_max,
               raise_allowed, cut_allowed, taper_weeks }
}
```

Code computes `raise_allowed` and `cut_allowed` (§7.6), so the model knows what validation will
accept. A run with more than 40 laps has adjacent laps merged in pairs until it fits.

### 7.5 Output

The output is one flat object, with each operation's fields checked in code. Planner 2.0 had to
hand-write its schema to get an enum through structured outputs (deviation D2), and a
discriminated union carries the same risk.

```
{
  assessment: string,          // ≤ 400; shown on the tab and passed to the Morning Coach
  operations: [ {              // ≤ 3
    op: 'ease_workout' | 'hold_progression' | 'cutback_next_week' | 'adjust_fitness',
    workout_id?: string, to?: 'easy' | 'shorter', distance_km?: number,
    weeks?: number, vdot_delta?: number
  } ],
  rationale: string            // ≤ 600
}
```

### 7.6 Operations

Each operation may appear at most once per review.

| Operation | Effect | Limits |
|---|---|---|
| `ease_workout {workout_id, to, distance_km?}` | `easy`: a quality run becomes an easy run of no longer duration. `shorter`: the run is cut to `distance_km`. | Planned workouts dated within today to today + 13 only; never the race. `shorter` requires `distance_km` of at least 0.6 × the original and below the original. |
| `hold_progression {weeks: 1–2}` | Regenerates from next Monday with volume and the long run held at this week's planned level for `weeks` weeks, then progression resumes within the caps. | Not when the following weeks are taper. |
| `cutback_next_week` | Next week becomes a cutback week, and the four-week rhythm restarts from it. | Not when next week is peak, taper or recovery. |
| `adjust_fitness {vdot_delta}` | Changes VDOT and regenerates the paces from next Monday. The current week keeps its paces unless an `ease_workout` touches it. A positive `vdot_delta` stamps `fitness.last_raise_on` with today's local date; a negative one stamps nothing. | `vdot_delta` from −2.0 to +0.5. **Raising** needs `quality_strong` on 2 of the last 3 completed quality runs, and neither `last_raise_on` nor `last_reanchor_on` within 21 days. **Cutting** needs `quality_short` on 2 of the last 3. Neither is allowed in the taper. |

**Order of application:**
1. `adjust_fitness`.
2. `cutback_next_week` or `hold_progression`, followed by one regeneration.
3. `ease_workout`, last, by id, onto the regenerated rows. Because ids are stable (§5.1), an
   ease is never overwritten by the regeneration.

**An ease lasts until a regeneration rewrites its week.** The generator's prescription then
comes back (owner decision 2026-11-21; Wave 3 plan, R4). The stage regenerates from next Monday,
so an ease in the current week survives every morning's regeneration.

### 7.7 Validation, retry and outcome

`validateReviewOps(output, context)`:
1. Checks every operation against its limits.
2. Applies the operations to an in-memory copy of the plan.
3. Runs `checkPlanInvariants` on the result.

**If anything fails,** the violations go back for one corrected attempt in the same
conversation, in the shape of the Morning Coach's `retryMessage`. If the second attempt also
fails:
- the status is `failed_final` and no operation is applied;
- `reviewed_at` is stamped, so the same runs don't loop;
- the summary reads "The review couldn't adjust the plan; it stands as it was."

**On success:**
1. The workouts are upserted.
2. `reviewed_at` is stamped on the reviewed activities.
3. The row is written as `done`.

The §7.2 code steps are applied in every case except `no_plan`.

### 7.8 The call

- **Machinery:** the same model, transport and deadline-bounded attempts as the Morning Coach
  (`src/utils/planner/agent/call.ts`), with `effort: 'medium'`. The brief is small, and the
  call has to fit its 45 s attempt.
- **Prompt:** the system prompt is a constant in `src/utils/running/coach/prompt.ts`. It quotes
  the constants, so the model never wastes its retry on a known rule.
- **Principles the prompt teaches**, all drawn from §17:
  - Don't make up missed runs.
  - Protect the long run.
  - Heat and hills raise HR.
  - Treadmill pace is unreliable.
  > Since 2026-11-26, a treadmill run with belt speeds entered is judged on pace: see 2026-11-26-treadmill-belt-speeds-design.md.
  - Prefer easing a run to cutting fitness.
  - Raise fitness only on evidence.
  - In a 3×10, staying under the HR ceiling matters more than the pace. A session run too
    hard is coached, not rewarded.
- **Cost:** about 2–3 calls a week, against the Morning Coach's one call a day.

## 8. Morning Coach integration

**Brief** (`brief.ts`) gains:

```
running: {
  phase, environment, race_date,
  last_review: string | null,                       // running_reviews.summary from today
  prescribed: [ { workout_id, week_start, week_end, slot, kind, intensity,
                  est_minutes, title, activity_type_id, fixed_date } ]
} | null
```

- **`prescribed`** lists every `planned` workout whose week overlaps the 7-day window.
- **`activity_type_id`** is the owner's first activity type, in name order, in the `RUN`
  category (outdoors and the race) or the `TREADMILL` category (treadmill).
  - If the owner has no such type, workouts in that environment are left out and the Running
    tab says so.
- **`fixed_date`** is `race_date` for the race, and NULL otherwise.
- **Weekly targets:** while a `running_plans` row exists, the entries for `RUN` and `TREADMILL`
  activity types are dropped from `profile.weekly_targets`.

**Output:** a plan item gains `running_workout_id: string | null`.

**Validator rules** (`validate.ts`), on top of the existing ones:
1. A session on a `RUN` or `TREADMILL` activity type must carry a `running_workout_id` from
   `prescribed`, and must use that workout's `activity_type_id`.
2. Each `running_workout_id` appears at most once.
3. The date falls within the workout's week and the window. The race goes on its
   `fixed_date`.
4. The intensity is no higher than prescribed, ordering easy < moderate < hard.
5. `duration_minutes` equals `est_minutes`, or is at most `est_minutes` when the intensity was
   lowered.
6. On a low-HRV morning (`hrv_check.state` is `low`; added 2026-11-24, HRV-guided run moves
   spec §7), a quality run (prescribed `moderate` or `hard`, not the race) placed today must
   not keep its prescribed intensity. It may be softened only when today is its `week_end` or
   its week has no easy run left; otherwise it is swapped with one, moved to a later
   day of its week, or left out.

The existing overlap rule, and the limit of one hard session a day, apply to runs as to every
other session.

**Prompt.** The system prompt gains a "Running plan" section:
- Place every prescribed run in its own week.
- Space the runs out.
- Put the long run on a day with room for it.
- `hrv_check` decides quality runs (added 2026-11-24, HRV-guided run moves spec §8): on a low
  morning, swap a quality run with a later easy run of its week, softening it only when none
  is left; on a normal morning, run it as planned; on an unknown morning, soften a run rather
  than skipping it when readiness is poor.
- Leaving a run out requires naming it and giving the reason in `changes`.
- Never add a run.
- The app fills in each run's title and notes.

**Apply.** After validation, code overwrites each run's title, notes and duration from its
workout. When the coach lowered the intensity, the notes render an easy variant headed
"Softened by your coach".

**Diff** (`diff.ts`). A row with a `running_workout_id` is matched by that id, not by
date + type + ordinal, so moving a run to another day is an **update** of `planned_date`. The
existing calendar reconcile moves the event because `updated_at` changes.

## 9. UI

Mobile first: 44 px touch targets, no horizontal overflow, checked on a phone viewport before
desktop. Every prop that crosses the server–client boundary is plain JSON, and a real
`next build` proves it, because vitest can't.

### 9.1 Plan page tabs

`src/app/plan/page.tsx`:
- reads `searchParams.tab` (`overall` or `running`, defaulting to `overall`);
- fetches the data for both tabs;
- renders `PlanTabs`.

`PlanTabs` is a client component built on `@/components/ui/tabs` (Radix):
- It is styled like the Arena's pill: a rounded-full track, a light selected pill, and
  triggers at least 44 px tall (`min-h-11`).
- Changing tab writes `?tab=` with `history.replaceState`, keeping every other parameter, as
  the Arena does.

**Overall** is today's page, the CoachCard and the WeeklyPlanner, unchanged.

### 9.2 Running tab

The components live in `src/app/plan/running/`, each file under 300 lines, with their Server
Actions in `src/app/plan/running/actions.ts`. Every action calls `auth.getUser()` and takes
`user_id` from it.

1. **Goal bar.**
   - **Distance:** a 5K / 10K / Half pill. It uses the Stats page's `SegmentedControl`, moved
     to `src/components/segmented-control.tsx`, with the Stats import updated.
   - **Goal time:** three numeric inputs, h, min and s, each with `inputMode="numeric"`.
   - **Race day:** the existing Popover and Calendar, from tomorrow up to 52 weeks ahead.
   - **Save goal** calls `saveRunningGoal`. Zod checks the distance enum, `goal_seconds`
     between 600 and 14,400, and the race date. The action upserts `running_plans` as kind
     `race`, regenerates, and returns `{ ok, warning? }`, where the warning is the short-plan
     one.
   - **No race** calls `startMaintenance`, which sets the kind to `maintenance` and
     regenerates.
2. **Status card.**
   - The predicted finish at today's fitness and at the expected fitness, with an on-track /
     stretch / unrealistic badge.
   - The fitness source and its confidence, e.g. "Garmin race predictor · low confidence".
   - The phase, the weeks to race day, and the season, e.g. "Treadmill season until 28 Feb".
   - Warnings: a short plan, no HR, or no `RUN` / `TREADMILL` activity type.
   - **Edit fitness inputs** opens `saveFitnessInputs`:
     - a recent result: 5K, 10K, half or another distance in km, plus the time and the date
       (within the past year);
     - max HR (100–230), resting HR (30–100) and LTHR (100–220), each optional, with
       Garmin's values as placeholders.

     Saving regenerates the plan from its start week.
   - Wave 4 adds the "Send runs to my watch" switch here.
3. **Latest review.**
   - The summary, the operations applied in plain language (e.g. "Eased Thursday's intervals
     to an easy run", "Paces slowed by 1 VDOT point"), and when the review ran.
   - A status line when the review failed or was skipped.
   - **Review my run** calls the page's existing `replanNow` action, with the same pending
     state and outcome copy as the CoachCard.
4. **This week.** One row per workout.
   - The scheduled day, from the planned session with that `running_workout_id`, or "not
     scheduled yet".
   - The title, the distance, and the key target: an HR band with its guide pace, a pace
     range, an HR cap, or a belt speed. An HR target carries its Garmin zone (§6.8), for
     example "158–167 bpm (Z3–Z4, ~4:15/km)" or "≤ 153 bpm (Z2)". The tab works the label
     out when it shows the row, so every row has one, however old.
   - The status: ✓ done, with the actual distance, pace and average HR; or missed.
   - Tapping a row shows the notes.
5. **Plan overview.** The weekly distance chart (§9.3), then one collapsible row per week:
   - the dates, a phase badge, treadmill or outdoor, total km and long-run km;
   - markers for cutback weeks, time trials and the race;
   - the current week highlighted.

**Empty states:**
- No plan yet: the goal bar, plus **Start maintenance plan**.
- No usable anchor (§6.2): the result fields are required before saving.
- No `RUN` or `TREADMILL` activity type: a note pointing to Settings.

### 9.3 Weekly distance chart

`weeklyDistanceSeries(activities, workouts, weeks, today)` is pure. It returns one entry per
week: `{ week_start, actual_km, planned_km, remaining_km, season, phase, marker }`.

**Range:** the eight weeks before the plan started, through race week. A maintenance plan shows
8 weeks back and 4 ahead.

**Bars** (a recharts `BarChart`):
- **Past weeks:** the **actual** km, from `garmin_activities` running sports, so unplanned
  runs count.
- **Future weeks:** the **planned** km, drawn lighter and outlined.
- **Current week:** km done (solid), stacked with km remaining (light).

**Annotations and interaction:**
- Winter weeks sit on a faint background band. Race week has a marker.
- Tapping a bar opens and scrolls to that week's row.
- A screen-reader summary table sits alongside.
- Colours come from the theme's tokens and are checked in both themes. The dataviz skill
  applies when this is built.

## 10. Wave 4 — structured workouts on the watch

### 10.1 What it does

While `running_plans.send_to_watch` is true, every planned run session from today to
today + 6 exists on the owner's Garmin account as a structured running workout, scheduled on
its date. These are `planned_sessions` rows with `status = 'planned'` and a
`running_workout_id`.

The watch picks the workouts up at its next sync and guides each run step by step. The laps it
records then carry `wkt_step_index`, which lets §7.3 identify work laps exactly instead of
guessing from pace.

### 10.2 Reconcile

`syncWorkoutsToGarmin` lives in `src/utils/garmin/workout-sync.ts`. Like
`syncPlanToCalendar`, it derives its work from row state alone, so running it again is always
safe:

1. A planned run session in the window with no `garmin_workout_id`: create the workout,
   schedule it on `planned_date`, and store the id and `garmin_synced_at`.
2. A session with an id and `updated_at > garmin_synced_at`: delete the old workout, then
   create and schedule a new one. Recreating keeps a single code path, and a moved date is a
   reschedule anyway. A changed session that has moved beyond the window is removed instead,
   and pass 1 sends it again once it is inside. A past session is never recreated.
3. A `cancelled` row with an id, or **any** row with an id while `send_to_watch` is false:
   delete the workout (a 404 counts as already gone) and clear the id. So does a session that is
   no longer one of the plan's runs (its `running_workout_id` was cleared), and a workout whose
   day is 14 or more days past. The 14-day prune is the owner's decision (2026-11-22); it keeps
   the Garmin workout library from growing by about 150 workouts a year.

The reconcile only ever deletes ids it stored itself. Workout names start with "ST · ", so they
are recognisable on the watch and in Garmin Connect.

Added by the Wave 4 plan (`docs/superpowers/plans/2026-11-22-running-plan-wave-4.md`):
- **The schedule entry (W2).** Deleting a workout leaves its schedule entry behind, and the
  entry then errors on Garmin Connect's home screen (seen after the spike, 2026-11-20). The
  reconcile stores the entry's id too, and deletes the entry before the workout.
- **Cancelled rows (W3).** A cancelled row survives until both the calendar and the watch have
  removed their copies; whichever finishes last deletes the row. `retirePlanRows` cancels a
  row holding an event **or** a workout, and deletes only a row holding neither. *(Superseded by U4: the sweep deletes the row.)*
- **Failures (W8).** A Garmin error stops the reconcile, as a calendar error does. A session
  whose payload cannot be built is skipped, and the others still go.

Added by the Wave 5 plan (`docs/superpowers/plans/2026-11-22-running-plan-wave-5.md`):
- **Compare-and-set stamps (V3).** The switch, a morning run and a Re-plan can reconcile at the
  same time, and nothing locks them apart. So every write of a row's Garmin ids names the
  `garmin_workout_id` the run expects the row to hold: the one it read, null for a create, or
  the one it has just created.
  - **A send whose stamp matches no row** has lost the row: the session was deleted, or another
    run stamped it first. It takes back off Garmin what it has just put there, schedule entry
    first, and skips the session.
  - **A removal** writes (clears the ids, or deletes a cancelled row) only while the row still
    holds the workout **and the schedule entry** it read. A row another run has changed since
    stays tracked, and a later run removes it. *(Since U4 a removal only clears; the sweep deletes.)*
- **Stamp failures (V4).** A database error on either stamp makes the run withdraw what it has
  just put on Garmin, the fresh workout and its entry once scheduled, before it reports the
  error. The accepted residuals below are the cases this does not cover.
- **Retiring rows (final review).** `retirePlanRows` cancels every retiring row, then deletes
  only the cancelled rows that hold neither a calendar event nor a workout at that moment, so a
  workout the switch sent while the Morning Coach was thinking is never orphaned.
- **Accepted residuals (V5, final review).**
  - A schedule call that fails, or answers without an id, may leave an entry that Garmin knows
    and the row does not. The spike saw the call answer with its id every time. Finding a lost
    entry would need Garmin's calendar endpoint, which nothing has verified. The run reports
    the error. **Narrowed by Wave 7 (T7): a lost answer is looked up on Garmin's calendar; see
    the Wave 7 list below.**
  - A recreate that reads a row between another run's two stamps deletes the workout but not
    the entry it never saw, and its own stamp then wins, so that entry is orphaned (window: one
    Garmin round trip). **Fixed by Wave 6 (U2, U3).**
  - A second stamp that commits but whose answer is lost makes the run withdraw the workout and
    entry while the row says synced, so the session is off the watch until its row changes.
    **Fixed by Wave 6 (U3).**

Added by the Wave 6 plan (`docs/superpowers/plans/2026-11-22-running-plan-wave-6.md`):
- **A recreate's first stamp compares on the entry too (U2).** It names the workout **and** the
  schedule entry the run read. A row whose second stamp another run has landed since then no
  longer matches, so the recreate cannot overwrite that entry. It withdraws its own workout and
  skips the session, as any lost stamp does.
- **Stale marks (U3).** A run may delete workout X from Garmin and then fail to record that on
  the row: the write matches no row, fails, or commits with its answer lost. The run then sets
  `garmin_synced_at = null` on the row, but only while that row still holds X. The next run sees
  the row as stale and recreates or removes it; deleting X then answers 404, which counts as
  gone. This covers the two residuals above. It also covers a removal whose write finds the row
  changed: that row would otherwise stay "synced" on a deleted workout, and a switch turned back
  on would never send the session again.
- **The sweep (U4).** Cancelled rows are deleted in one place: `sweepRetiredRows`, a single
  statement that deletes the user's cancelled rows holding neither an event nor a workout, as
  they are when it runs.
  - `retirePlanRows` ends with the sweep instead of its own delete by id.
  - The calendar reconcile's pass A clears each event id, compared on the event it deleted,
    then sweeps.
  - The watch's removal pass always clears its ids, then sweeps.

  No reconcile decides to delete a row on an earlier read any more. A row stranded by an
  earlier failure goes at the next sweep; before, nothing deleted it for a user with no Google
  connection. This replaces W3's "whichever finishes last deletes the row".
- **Accepted residuals after Wave 6** (final review; each needs two runs, or a failure, inside one
  round trip):
  - **The calendar's pass B 404 clear is not compare-and-set.** Two calendar runs overlapping on
    an event deleted by hand: one re-inserts and stamps through pass C, then the other's pass-B
    clear erases that stamp, so the new event is orphaned. **Fixed by Wave 7 (T2).**
  - **A U5 withdrawal that fails** leaves its event on the calendar with no row; the run reports
    `calendar delete: <status>`. **Healed by Wave 7 (T4): the orphan sweep deletes the event at a later calendar run, while
    the session is still today or later (see the Wave 7 residuals).**
  - **A recreate's first stamp that fails** (not lost) inside the U2 race: its stale mark can land
    before the other run's second stamp, leaving the row "synced" on a deleted workout. **Fixed by
    Wave 7 (T6).**
  - **Token rotation.** A manual save or clear now also loads the stored Garmin tokens and saves
    them after its writes; overlapping a morning run that rotated them, it can write stale tokens
    back. The switch and Re-plan already had this. **Fixed by Wave 7 (T5), for every process that
    saves tokens.**
- **The calendar's insert stamp (U5; the owner's decision, 2026-11-22).** `syncPlanToCalendar`'s
  pass C writes a new event's id only while the row holds none. A write that matches no row has
  lost it: the session was retired and deleted meanwhile, or another calendar run stamped its own
  event first. No row will ever find that event, so it is deleted again and the session counts
  as skipped. A database error keeps the event, as before, because its write may have landed.

Added by the Wave 7 plan (`docs/superpowers/plans/2026-11-22-running-plan-wave-7.md`):
- **The calendar's pass B compares on the event it read (T2).** Both its writes, the stamp after a
  PATCH and the clear after a 404, land only while the row still holds the event this run read. A
  clear that matches no row means another run has taken the row over: the session is skipped,
  and nothing is re-inserted.
- **The calendar's insert stamp needs a planned row (T3).** A session retired while its event was
  being inserted loses the stamp even when it survives as cancelled for its watch workout, and
  the event is taken back off at once.
- **Tagged events and the orphan sweep (T4).** Every event the planner inserts carries a private
  extended property. After pass A's sweep, the calendar reconcile lists the tagged events from
  today on and deletes each one no row of the user holds, once it is 10 minutes old: older than
  any run, so it cannot be another run's insert whose stamp is still on its way. This heals a U5
  withdrawal that failed, and an insert whose process died before its stamp.
- **Tokens are written back only when refreshed (T5).** Every process that holds a Garmin client
  (the morning sync, the lap sync, the Running Coach stage, the watch reconcile) writes its tokens
  back only when a refresh has changed them since it last read or wrote them. A process that never
  refreshed can no longer overwrite tokens another has just rotated.
- **A recreate's failed first stamp forgets (T6).** The run has already deleted the row's workout
  and entry, so it clears the row's ids, compared on what it read, and marks the row stale if
  that clear does not land (it matches no row, or fails). Another run's second stamp on that workout then matches no row and
  withdraws its entry. A removal's write is the same step.
- **A lost schedule answer is looked up (T7).** A schedule call that fails, or answers without an id, is followed by one read of
  Garmin's calendar month. Exactly one entry for the fresh workout on its date is stamped as if
  the call had answered; otherwise the run reports the call's failure, as before. The Wave 7
  spike (`docs/superpowers/spikes/2026-11-22-garmin-calendar.md`) verified the endpoint, at
  month base 0.
- **Accepted residuals after Wave 7:**
  - Events inserted before Wave 7 carry no tag; an orphan among them is never found.
  - One Google calendar is connected to one account. Two accounts sharing a calendar would each
    sweep the other's planner events.
  - A schedule call and its calendar read that both fail while the call made an entry; and a
    process that dies between the schedule call and its stamp (W8).
  - An orphan for today's session survives if no calendar run comes after its grace period that
    day; by the next morning the session is in the past, where the sweep does not look, leaving
    a harmless past duplicate.
  - Unverified: if Google Calendar's "Duplicate" copies private extended properties, a copy the
    user makes of a planner event would carry the tag, be held by no row, and be swept after 10
    minutes.
  - Two processes that both need a refresh in one window: if Garmin retires a refresh token once
    it is used, the later refresh is refused, and the morning sync then marks the connection
    invalid although valid tokens are stored. The 2026-11-19 spike saw no refresh at all, so
    whether Garmin retires a used refresh token has never been observed.
  - A forget whose clear and stale mark both fail leaves the row as it was: the Wave 6 residual,
    one failure deeper.

  **Wave 8 closes or heals every one of these; see its list below.**

Added by the Wave 8 plan (`docs/superpowers/plans/2026-11-24-running-plan-wave-8.md`), the last
carry-forward (the owner, 2026-11-24: no further waves):
- **Google events carry their account and their own id (S2).**
  - The planner chooses each event's id: 32 lowercase hex characters, which Google accepts as
    base32hex.
  - Each event carries two private properties:
    - `sportTrackerOwner`, a SHA-256 digest of the account id;
    - `sportTrackerEvent`, the event's own id.
  - The orphan sweep lists the account's events only, and skips an event whose `sportTrackerEvent`
    is not its own id. Two accounts sharing a calendar therefore never sweep each other's events, and
    a copy made with "Duplicate" is never swept.
  - An update sends neither the id nor the properties, so they stay.
- **The orphan sweep looks back a week (S3).** Only `sweepRetiredRows` deletes a row, and only a
  row holding no event, so an event no row holds is an orphan whatever its date. An orphan for
  today's session that no run swept that day goes the next morning.
- **A sweep failure no longer stops passes B and C (S4).** It is reported at the end, so the
  morning's retry slots run the calendar again. A later failure follows it in the message.
- **Token invalidation compares on what was read (S5).** The morning sync marks the Garmin
  connection invalid only while the credential row is still at the `updated_at` it loaded. If
  another process wrote it meanwhile, the sync retries once with the stored tokens. A refresh token
  spent by another process's refresh can no longer cost the owner a fresh login.
- **The watch reads Garmin's calendar once per run (S6).**
  - **What it reads:** every workout entry from 14 days back to the window's end, at most two
    months.
  - **When:** the morning job's calls and Re-plan (which runs the same job) pass `check: true`.
    The switch and a manual plan change read the calendar only when a row about to leave Garmin
    holds a workout without an entry id, so they make no Garmin call with nothing to do.
  - **Failure:** a failed read never stops the passes. On the check it is reported at the end.
- **An entry the row never learned goes before its workout (S7).** This covers a schedule call
  whose answer and lookup were both lost, and a process that died before its second stamp (W8). No
  entry is left behind on a deleted workout.
- **A session whose entry has gone is sent again (S8; the owner's decision, 2026-11-24).**
  - **Which:** on the check, a planned run after today inside the window, synced and holding an
    entry id, whose entry the calendar does not list for its workout. It is recreated in the same
    run.
  - **Why:** the watch mirrors the plan, so a workout deleted by hand on Garmin comes back.
  - **What it heals:** a forget whose two writes both failed, and the T6 race one failure
    deeper, since Garmin's calendar does not list an entry whose workout is gone (Wave 8 spike,
    §5).
  - **What it leaves out:** today, because a workout done today may leave the calendar's workout
    items.
- **Entries no row holds are removed (S9).** On the check, every "ST · " entry whose workout no
  row holds goes, entry then workout. A workout is scheduled only after its first stamp has landed,
  and a row never returns to a workout it has left, so this needs no grace period. Entries whose
  name does not start with "ST · " are never touched.
- **Unscheduled workouts no row holds are removed (S10; the Wave 8 spike verified Garmin's
  workout library).**
  - **What it catches:** a process that died between a workout's create and its first stamp
    leaves an "ST · " workout on no calendar day.
  - **The rule:** the check deletes such a workout once no row holds it and it is 10 minutes to
    7 days old.
- **Accepted after Wave 8:**
  - **Old tags.** Events inserted before Wave 7, untagged, and those Wave 7 tagged
    (`sportTracker=planned-session`) are never swept. All of them are for sessions planned before
    Wave 8's merge, so they age out within about two weeks.
  - **The "ST · " prefix is the planner's mark on Garmin.** Any workout or entry on the Garmin
    account whose name starts with it is treated as the planner's. A copy the owner makes in
    Garmin Connect and keeps under that name is removed by S9 once scheduled, or by S10 while it
    is 10 minutes to 7 days old, so a kept copy is renamed. One Garmin account is connected to one
    app account and one database; only the owner can connect one (`scripts/garmin-login.py`, the
    `full` tier's token route). A Garmin workout carries no field the app can tag the way S2 tags
    a Google event.
  - **An unscheduled orphan workout older than 7 days stays.** S10 looks back 7 days; every
    morning's check looks, so one is missed only if no check ran for a week.
  - **A refresh not yet saved.** The watch reconcile, the lap sync and the coach stage save
    rotated tokens after their writes (T5). If the morning sync's refresh is refused while another
    process holds rotated tokens it has not saved yet, the row is unchanged, so the sync
    invalidates the connection, and that morning ends `garmin_disconnected`. The other process's
    save then restores the connection (it writes `status: 'connected'`), so no fresh login is
    needed, but that morning's plan is lost. It needs an expired access token and two refreshes
    within the same seconds.

### 10.3 Payload

`toGarminWorkout(workout, session)` is pure and has golden-file tests. It builds the
workout from `structure`. The Wave 4 plan dropped the `zones` argument (W5): the easy cap is
read from the structure's own easy steps, so the watch agrees with the notes rendered from the
same structure.

- Warm-up and cool-down steps.
- A repeat group for repeated reps.
- Each step ends on distance or time.
- **Targets:**
  - 3×10 and 4×4 work steps: an HR range (the sub-threshold or 4×4 band), indoors and out,
    with the guide pace or the starting belt speed in the step note;
  - race-pace, long-finish and time-trial steps: a pace target (a speed range in m/s). On the
    treadmill the step note also carries the belt speed, since the watch's indoor pace is
    approximate;
  - easy and long steps, and 4×4 recoveries: an HR range of `[cap − 20, cap]` bpm;
  - strides: 20 s steps with no target.
- **Details the Wave 4 plan settles (W5, W7):**
  - **Single paces:** a single pace (a goal pace, or a belt speed) becomes a pace range 5 s/km
    either side, since a zero-width target would alert for the whole step.
  - **No HR known:** an easy step falls back to the E range outdoors and to no target on the
    treadmill.
  - **Step types:** steady running is an interval step ("Run").
  - **No length:** a step with no length is left out.

A softened session sends its softened variant. The spike pins the exact payload (spike §6 and
`src/utils/garmin/__fixtures__/workout-accepted.json`).

### 10.4 Where it runs

- **In the morning job:** step 5, after the calendar reconcile, and on every Re-plan. The morning
  job's two calls (the plan and the retry) also check Garmin's calendar (Wave 8 S6–S10, §10.2).
- **Its outcome:** `planner_runs.watch_synced`, which is NULL when there was nothing to send
  (sending off and nothing stored) or Garmin is not connected, and false on failure. The Coach
  card adds "watch not updated" when it is false.
- **Retries:** the existing `calendar_retry` gate widens to "`calendar_synced = false` and
  Google is connected, **or** `watch_synced = false`". Later slots that morning then re-run
  only the reconciles that failed, and finalise as `calendar_retry` (W9).
- **The switch:** the status card's **Send runs to my watch** switch calls `setSendToWatch`,
  which updates the column and runs the reconcile at once.
- **A manual plan change** (added by the Wave 6 plan, U6; the owner's decision, 2026-11-22).
  The weekly planner's save and **Clear plan** retire sessions that may be on the watch. Each
  runs the reconcile once its retire is done (a save, once its new rows are written, so a slow Garmin call never sits between the retire and the insert), with the stored tokens, and quietly: the change
  already stands, nothing new is shown, a failure is logged by step and status, and the next
  morning run reconciles again.

### 10.5 Failures

A Garmin write error never fails a run. It is recorded as a warning, and the plan and the
calendar are unaffected. Tokens are persisted after the writes, as everywhere else, when a
refresh has changed them (added by the Wave 7 plan, T5).

### 10.6 Schema

- `planned_sessions` gains `garmin_workout_id` (bigint), `garmin_schedule_id` (bigint; added
  by the Wave 4 plan, W2) and `garmin_synced_at` (timestamptz).
- The `updated_at` trigger's ignore list gains all three columns. Without that, each bookkeeping
  write would mark its row as changed, and every reconcile would recreate every workout. This
  is the same reason the trigger already ignores `google_event_id` and `google_synced_at`.
- `planner_runs` gains `watch_synced` (boolean).
- `planned_sessions.activity_type_id` becomes `ON DELETE NO ACTION`, replacing `CASCADE`
  (added by the Wave 5 plan, V6). The cascade deleted rows behind both reconciles' backs, so
  their Google events and Garmin workouts were left with no row to find them by.
  - An activity type that still has planned sessions can no longer be deleted.
  - Deleting an account still removes everything: NO ACTION is checked at the end of the
    statement, after every cascade has run.

## 11. Statuses and failures

`running_reviews.status`:

| status | meaning | `reviewed_at` stamped |
|---|---|---|
| `no_plan` | no `running_plans` row; only the laps synced | — |
| `nothing_to_review` | nothing new since the last review | — |
| `skipped_budget` | too little time left for the review (§3.2) | no |
| `done` | reviewed; the operations, if any, applied | yes |
| `failed_retryable` | Claude transient error or timeout; the next run or a tap retries | no |
| `failed_final` | the operations were invalid twice; no operation applied | yes |

**Code steps:** §7.2's steps are applied and recorded in every status except `no_plan`.

**Warnings:** lap sync and HR fetch warnings go on the row's `warnings` and never change the
status.

**The Morning Coach** is never blocked by the stage (§3.3).

## 12. Security and privacy

Mapped to AGENTS.md's multi-user rules:

1. **RLS.** There are four new tables: `garmin_activity_laps`, `running_plans`,
   `running_workouts` and `running_reviews`. Each has four ownership policies and `anon`
   revoked, and is in the RLS suite. The composite FKs also stop a lap or a workout from
   referencing another user's activity.
2. **Who writes.** `saveRunningGoal`, `startMaintenance`, `saveFitnessInputs` and
   `setSendToWatch` call `auth.getUser()` and take `user_id` from it. The stage runs under the
   Morning Coach's session: the bearer route or the cookie session.
3. **Filters.** Every update or delete by id also filters on `user_id`.
4. **`anon`** gets no DML on anything new.
5. **No new `SECURITY DEFINER` functions.**
6. **No cross-user reads.** Running data never reaches the Arena RPCs.
7. **No service-role key.**
8. **Logs** name a step and a status code. They never contain laps, HR, briefs or Garmin
   payloads. That health data lives under RLS in the tables above and nowhere else.

The Running tab and its actions sit under `/plan`, which the middleware already limits to the
full tier.

## 13. Testing and verification

**Unit tests** (vitest, next to the source):

- **`plan/vdot.test.ts`:** VDOT from known results; paces against Daniels' tables (±3 s/km);
  predicted times.
- **`plan/season.test.ts`:** the Thursday rule, including the weeks that contain 1 December
  and 1 March; the start-week rule.
- **`plan/generate.test.ts`:**
  - the phase layout for each distance, short plans, and plans of three weeks or fewer;
  - winter slots and race week;
  - the cutback rhythm and the taper volumes;
  - the ramp and long-run caps, including the 20% allowance in the first summer week;
  - the recovery week;
  - maintenance block alternation and ceilings;
  - time-trial placement.
- **`plan/invariants.test.ts`:** one test per invariant.
- **`plan/goal-check.test.ts`, `plan/zones.test.ts`, `plan/render.test.ts`:** the goal
  check, the zones, and the rendered titles and notes, including treadmill speeds.
- **`coach/reconcile.test.ts`:** matching, missed workouts, re-anchoring on a time trial or
  race, detraining, maintenance extension.
- **`coach/signals.test.ts`:** lap fixtures from the spike for an outdoor easy run, a treadmill
  easy run, structured intervals, an auto-lapped run, a long run cut short, and the owner's own
  4×4 and 3×10. The tests cover second-half HR, `pace_at_hr` against its reference, and
  `over_ceiling` and `under_band`.
- **`coach/shape.test.ts`:** `detectSessionShape` on 4×4, 3×10, auto-lapped runs and
  near-misses.
- **`coach/validate.test.ts`:** one test per operation limit; a violation of the invariants
  after application; an ease applied after a regeneration.
- **`coach/brief.test.ts`:** a golden file.
- **`coach/run.test.ts`:** every status; the budget skip; the retry; the refusal; isolation, so
  that a failed stage still leaves the Morning Coach running.
- **Garmin:**
  - `garmin/mapping.test.ts`: `mapLaps` and the race-predictor columns against the golden
    payloads.
  - `garmin/laps.test.ts`: the limit; stamping, including activities with no laps; a failure
    leaving the activity NULL; token persistence.
- **Morning Coach:** the new validator rules; the updated brief golden file; the diff by
  `running_workout_id`, including a date move; the title, notes and duration overwrite.
- **Wave 4:** golden payloads for `toGarminWorkout`; the three reconcile passes and their
  idempotence.
- **Components:** the plan tabs (ARIA and URL), the goal bar's validation, the fitness inputs,
  the review card, the week list, and `weeklyDistanceSeries`.

**Integration tests** (self-skipping without Docker):
- the four new tables in `ownership-rls.test.ts`;
- a composite FK rejecting a cross-user reference;
- Wave 4's trigger ignore list;
- every migration replaying on a local reset.

**Seed data:** `supabase/seed.sql` gives Ada a half-marathon `running_plans` row, with workouts
relative to `CURRENT_DATE`, a few completed running activities with laps, and a `done` review.
That lets the tab be looked at.

**Browser check:** the Running tab at a mobile viewport, against the local stack via
`npm run dev:local`, using Chrome DevTools MCP with `emulate` (not `resize_page`).

**Build:** `npm run lint`, a real `npm run build` (the server–client boundary), `npm run test`.

## 14. Build order

0. **Spike.** Throwaway, about half a day. It records:
   - lap payloads for an outdoor run, a treadmill run, a structured workout, and one of the
     owner's earlier 4×4 and 3×10 runs;
   - the race-prediction payload;
   - the endpoint that carries max HR and LTHR;
   - the owner's running `typeKey`s;
   - whether a workout can be created, scheduled and deleted from a Vercel preview, which
     decides Wave 4's feasibility.

   Output: a findings note under `docs/superpowers/spikes/`, plus golden fixtures.
1. **Wave 1, data.**
   - The migrations for `garmin_activity_laps` and `running_reviews`, and for the new columns
     on `garmin_activities` and `garmin_daily_metrics`.
   - `mapLaps`, `syncLaps`, and the race predictor in `syncGarmin`.
   - The stage skeleton, which syncs laps and records `no_plan`.

   *The one-time backfill runs after this wave, outside the feature.*
2. **Wave 2, the plan.**
   - The `running_plans` and `running_workouts` migrations, and
     `planned_sessions.running_workout_id`.
   - The generator, VDOT, zones, the goal check, rendering and the invariants.
   - The reconcile code steps (§7.2).
   - The plan tabs and the Running tab, without the review card, plus the chart.
   - The Morning Coach integration (§8).
   - The seed data.
3. **Wave 3, the review.** Signals, the brief, the prompt, the call, operations and their
   validation and application, the review card, and Review my run.
4. **Wave 4, the watch.** The columns and the trigger change, `toGarminWorkout`, the
   reconcile, the switch, and the widened gate.
5. **Wave 5, the carry-forward.** The after-race window (§6.9), the watch's compare-and-set
   stamps and withdrawals (§10.2), the activity-type foreign key (§10.6), and the switch's live
   region. Plan: `docs/superpowers/plans/2026-11-22-running-plan-wave-5.md`.
6. **Wave 6, the second carry-forward.** The watch's last two races and its stale marks (§10.2:
   U2, U3), the sweep and the calendar's insert stamp (§10.2: U4, U5), the watch after a manual
   plan change (§10.4: U6), the unchecked lead-in (§6.9: U7) and the generator's split, and
   always-mounted live regions for the remaining status lines. Plan:
   `docs/superpowers/plans/2026-11-22-running-plan-wave-6.md`.
7. **Wave 7, the third carry-forward.** The calendar's pass B and insert stamp (§10.2: T2, T3),
   tagged events and the orphan sweep (T4), tokens written back only when refreshed (§10.2,
   §10.5: T5), a recreate's failed first stamp (T6), and, after a spike of Garmin's calendar
   endpoint, a lost schedule answer (T7). Plan:
   `docs/superpowers/plans/2026-11-22-running-plan-wave-7.md`.
8. **Wave 8, the last carry-forward.** It is the last wave (the owner, 2026-11-24):
   - Google events carry their account and their own id; the sweep looks back a week and never blocks
     passes B and C (§10.2: S2–S4);
   - token invalidation compares on what was read (S5);
   - the watch's morning check against Garmin's calendar (S6–S9);
   - after a spike with the owner: the workout-library sweep (S10) and the four live checks (S11, §16).

   Plan: `docs/superpowers/plans/2026-11-24-running-plan-wave-8.md`.

**Process:** this spec and the implementation plan are committed, and roborev reviews both
before any agent is dispatched. The owner fixes findings with `/roborev-fix`. At most two
implementation agents run at once.

## 15. Dependencies and environment

**No new packages.** The ones this feature relies on are already installed:
- `garmin-auth`, which carries the endpoint table, including `splits`, `race_predictions` and
  `hr_zones`;
- `@anthropic-ai/sdk`;
- `recharts`;
- the Radix tabs primitive;
- `date-fns` and `date-fns-tz`.

**No new environment variables or secrets.** **No new routes.**

**Documentation this feature owns:**
- the AGENTS.md project structure, which gains `src/utils/running/`;
- the README feature list.

## 16. Assumptions to confirm (spike or Wave 1)

- `splits` returns `lapDTOs` for treadmill runs too, with distance from the watch's
  accelerometer or from a calibrated value.
- The race predictor returns all three distances for this account, under the expected field
  names.
- An endpoint exposes max HR and LTHR. If not, both become manual inputs.
- The owner has activity types in the `RUN` and `TREADMILL` categories. If not, Settings fixes
  that.
- The owner's earlier 4×4 and 3×10 runs have manual laps, or came from a structured workout,
  so `detectSessionShape` can find them. Auto-lapped ones can't serve as references; the trend
  then starts from the plan's first sessions.
- For Wave 4:
  - workout create, schedule and delete accept the DI token from Vercel's IP addresses;
  - the owner's watch supports pace and HR targets in structured running workouts.

  **The owner's live check (2026-11-22):**
  - **Confirmed:** with the switch on, the workouts were created and appeared in Garmin
    Connect's calendar. Switching off removed the calendar entries, so
    `DELETE /workout-service/schedule/{id}` works.
  - **Answered by the Wave 8 spike (2026-11-24;
    `docs/superpowers/spikes/2026-11-24-garmin-library-and-live-checks.md`):**
    - **Step notes (V1):** Garmin keeps them.
    - **Pace bounds (V2):** Garmin wants the faster speed first, which the payload sends. The
      owner's own workouts confirm it (11 of 11 pace steps), and the owner's look at a test
      workout read 4:18-4:28 /km.
    - **The half's race step (V3):** Garmin accepted the 21,097.5 m step and read it back
      exactly. It shows as one 21.1 km step.
    - **The home screen:** still owed. No "ST · " workout was on the spike's day, so it stays the
      owner's glance on the next day with a planned run.

## 17. References

Researched on 2026-11-19. These are the evidence for §6 and §7.

**Plans and their methods:**

- Hal Higdon, half-marathon plans:
  https://www.halhigdon.com/training-programs/half-marathon-training/novice-1-half-marathon/
- Nike Run Club, half-marathon plan:
  https://www.nike.com/running/half-marathon-training-plan
- Jack Daniels, VDOT zones: https://vdoto2.com/learn-more/training-definitions
- Daniels' running formula, sample programme:
  https://us.humankinetics.com/blogs/excerpt/sample-running-program-from-daniels-running-formula
- Pfitzinger, *Faster Road Racing* half-marathon plans (a secondary summary):
  https://runningwithrock.com/pete-pfitzinger-half-marathon-plans/
- FIRST, "Run Less, Run Faster": https://www.furman.edu/first/services-training-programs/ and
  https://marathonhandbook.com/mab/three-days-a-week-to-faster-running/
- McMillan, using the calculator's results:
  https://www.mcmillanrunning.com/wp-content/uploads/2016/08/UsingMcMillanCalculatorResults.pdf
- Garmin Coach: https://www.garmin.com/en-GB/blog/which-adaptive-training-plan-is-right-for-you/
- Runna, adjusting the estimated race time:
  https://support.runna.com/en/articles/6205998-adjusting-your-estimated-current-race-time

**The Norwegian sessions:**

- Helgerud et al. 2007, the 4×4 protocol (4 × 4 min at 90–95% of max HR, 3 min at about 70%;
  +7.2% VO2max in 8 weeks): https://pubmed.ncbi.nlm.nih.gov/17414804/
- The Norwegian method and sub-threshold training:
  https://www.outsideonline.com/health/training-performance/norwegian-method-jakob-ingebrigtsen/?scope=anon
  and https://runlovers.it/en/?p=100864
- 4×4 can drive lactate high: https://inscyd.com/article/hiit-vs-norwegian-4x4/

**Evidence:**

- Seiler 2010, intensity distribution: https://pubmed.ncbi.nlm.nih.gov/20861519/
- Muñoz 2014, polarised training in recreational runners:
  https://pubmed.ncbi.nlm.nih.gov/23752040/
- Spiering 2021, maintaining endurance on reduced training:
  https://pubmed.ncbi.nlm.nih.gov/33629972
- Hickson 1985, the effect of cutting intensity: https://pubmed.ncbi.nlm.nih.gov/3156841/
- Jones & Doust 1996, the 1% treadmill incline: https://read.qxmd.com/read/8887211
- Miller 2019, treadmill against outdoor running: https://pubmed.ncbi.nlm.nih.gov/30847825/
- Friel's zones: https://www.trainingpeaks.com/learn/articles/joe-friel-s-quick-guide-to-setting-zones/
- Aerobic decoupling:
  https://www.trainingpeaks.com/learn/articles/aerobic-endurance-and-decoupling/
- Damsted 2019, weekly distance changes and injury in half-marathon preparation:
  https://events.lih.lu/crp/publication/the-association-between-changes-in-weekly-running-distance-and-running-related-injury-preparing-for-a-half-marathon-11906
- Garmin-RUNSAFE, single-run distance spikes and injury:
  https://ph.au.dk/display/artikel/everything-we-thought-about-running-injury-development-was-wrong-study-shows
- Garmin VO2max on the treadmill:
  https://www8.garmin.com/manuals-apac/webhelp/forerunner265series/EN-SG/GUID-59A0003C-5F3B-4769-A85A-DBB8C95D955C-4091.html
- Garmin's race predictor: https://the5krunner.com/garmin-features/performance/race-predictor/
