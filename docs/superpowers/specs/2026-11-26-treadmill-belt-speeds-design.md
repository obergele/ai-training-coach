# Treadmill belt speeds — design

Date: 2026-11-26. Status: approved by the owner section by section in brainstorming; the
implementation plan follows in `docs/superpowers/plans/`.

Builds on the running plan (`2026-11-19-running-plan-design.md`): the lap sync (§4.2), the
reconcile (§7.2) and the review's signals (§7.3).

## 1. Problem

Garmin under-reads speed on the treadmill. The owner runs at a belt speed set on the machine
and the watch records a slower pace. On the one sample so far, the gap varies a lot and is
worse at faster paces.

The running coach already distrusts treadmill pace in three ways:

- signals never flag pace on the treadmill (`pace_reliable: false`), and the prompt says
  "on the treadmill pace is unreliable: judge by HR";
- a treadmill time trial scores the lap closest to 5 km as exactly 5,000 m on its time,
  whatever the watch says its distance was (`timeTrialResult`, reconcile.ts);
- a treadmill anchor has medium confidence, not high.

Garmin's slower numbers still reach the coach and the plan in five places:

1. **The treadmill guide pace (the worst).** A treadmill 3×10 or 4×4 stores its `pace_at_hr`
   in `running_workouts.actual`. `lastTimeFrom` (persist.ts) makes it the next treadmill
   session's "last time" guide, which `beltSpeed` turns into the prescribed km/h. Garmin's
   slow reading becomes next week's belt speed.
2. **Weekly volume.** `garmin_activities.distance_km` feeds the plan's volume inputs, so
   treadmill kilometres are undercounted.
3. **Completion and matching.** The run's distance is compared with the prescription
   (`cut_short` below 0.8) and used to pick the closest workout.
4. **What Claude sees.** The brief's laps carry Garmin's km and pace.
5. **The treadmill time trial.** Its work step ends at Garmin's 5 km, which on the belt is
   further. The time over that longer distance is scored as 5,000 m, so the VDOT reads low.

## 2. Scope

**In scope:**
- a Belt speeds form for planned treadmill workouts, one km/h per workout step;
- applying the speeds to the run's laps, in the morning job before the reconcile and at
  once when a late entry is saved;
- corrected distance and speed wherever the coach and the plan read them;
- judging a corrected treadmill run's pace like an outdoor run's;
- seed data and a smoke test of the form (§10).

**Out of scope:**
- treadmill runs outside the plan (D5);
- a learned correction curve (§12);
- outdoor runs, HR, cadence, anything Garmin measures besides distance and speed;
- writing to Garmin, or to Garmin's own columns in this database (D8);
- re-reviewing a run, or re-scoring fitness, after a late entry (D7);
- removing an entry (§12).

The owner may separately try the watch's own "Calibrate & Save" after a treadmill run. It is
not known whether it rescales lap distances or only the total. Nothing here depends on it.

## 3. Decisions

All made by the owner on 2026-11-26.

| # | Decision |
|---|---|
| D1 | **Corrections are entered per run.** A fixed correction factor was rejected: on the one sample the error varies a lot and is worse at faster paces. |
| D2 | **The speeds are entered on the day and applied before the review.** Rejected: correcting after the review only (the verdict would keep Garmin's numbers), and holding treadmill runs back a morning for a correction (feedback always a day late, and it depends on the owner acting). The owner would not remember interval speeds the next morning. |
| D3 | **The form follows the planned workout's steps.** The workout on the watch is the one the app sends and cannot be changed in Garmin, so Garmin's laps follow the plan's steps. Garmin has no way to edit lap speeds, so the form is in the app. |
| D4 | **One speed per step.** Where the owner changed speed partway through a step, they enter the average. |
| D5 | **Planned treadmill runs only.** The owner rarely or never runs on the treadmill outside the plan. |
| D6 | **A corrected treadmill run is judged on pace like an outdoor run.** Its pace is compared only with other corrected treadmill sessions. An uncorrected treadmill run is judged exactly as today. |
| D7 | **A late entry still fixes the stored numbers.** Distance, pace, `pace_at_hr` and therefore the next guide speed are recalculated. The flags, the written review and the fitness anchor stay as they were. |
| D8 | **Corrections live in their own columns** (approach A). Rejected: overwriting Garmin's columns (the sync re-downloads the last 14 days of activities every morning and would quietly undo a correction), and correcting at read time from the entries (the step matching would be repeated in every reader, and readers that never load laps are easy to miss). |
| D9 | **The owner sees a smoke test of the form on the local stack before any production deployment** (§10). |

## 4. The form

**Where.** Running tab → This week (`this-week.tsx`). A row whose workout has
`environment = 'treadmill'` gets a **Belt speeds** button in its expanded area. It appears
when the workout is `completed`, or when it is `planned` and its scheduled date is today or
earlier. It never appears on a `missed` workout. The **scheduled date** is the `planned_date`
of the workout's `planned_sessions` row with status `planned`. A completed workout whose
session is gone still shows the button, because it already has its run. It opens the
existing `dialog.tsx`, full height on a phone, as the fitness dialog does. The button is at
least 44 px tall.

**Rows.** The planned workout's segments, with repeats written out, one row per step:

```
Warm-up        2 km     [ 9.5] km/h · 6:19/km
Rep 1          10 min   [13.0] km/h · 4:37/km
Recovery 1     2 min    [ 8.0] km/h · 7:30/km
Rep 2          10 min   [13.0] km/h · 4:37/km
Recovery 2     2 min    [ 8.0] km/h · 7:30/km
Rep 3          10 min   [13.0] km/h · 4:37/km
Recovery 3     2 min    [ 8.0] km/h · 7:30/km
Cool-down      1.5 km   [ 9.5] km/h · 6:19/km
```

A repeated segment writes out every step of every repeat, including the last recovery:
Garmin records it (spike §8). Labels number the repeats ("Rep 1", "Recovery 1"; for the
strides segment "Stride 1", "Stride recovery 1"). The pace beside each field updates as the
owner types.

**Pre-filled speeds**, in this order:
0. the workout's own saved entry, when there is one and it has the same number of steps
   (added in planning: reopening the form shows what was saved);
1. the step's prescribed `speed_kmh` (reps, recovery jogs, and easy steps when no HR cap is
   known);
2. otherwise, the speed the owner last saved for a step with the same segment label and step
   kind, from their most recent entry that has one;
3. otherwise, empty.

Easy steps steered by an HR cap and the strides have no prescribed speed, so they use rule 2
from the second time on.

**Validation** (Zod, client and server): every row needs a number from 3 to 25 km/h, one
decimal. The form cannot be saved with an empty row.

**Status**, shown on the row and in the dialog:
- **Saved:** the entry exists and no run has been matched to it yet;
- **Applied:** the speeds are on a run's laps;
- **Couldn't match:** with the reason (§6.3).

The owner can open the dialog and save again at any time. Saving again replaces the entry.

## 5. Storage

One migration, `…_treadmill_belt_speeds.sql`. Idempotent like every migration here.

**`public.treadmill_belt_entries`**, one row per treadmill workout the owner fills in:

| Column | Type | Notes |
|---|---|---|
| `id` | UUID PK | `gen_random_uuid()` |
| `user_id` | UUID NOT NULL | `REFERENCES auth.users(id) ON DELETE CASCADE` |
| `running_workout_id` | UUID NOT NULL | composite FK `(user_id, running_workout_id)` → `running_workouts (user_id, id)` `ON DELETE CASCADE`, using the existing `running_workouts_user_id_id_key` |
| `steps` | JSONB NOT NULL | `[{ "label", "segment", "kind", "speed_kmh" }]` in run order, as saved |
| `garmin_activity_id` | BIGINT NULL | the run the speeds were applied to |
| `applied_at` | TIMESTAMPTZ NULL | set when applied |
| `apply_error` | TEXT NULL | why it could not be matched; NULL otherwise |
| `created_at`, `updated_at` | TIMESTAMPTZ NOT NULL | `DEFAULT now()` |

`UNIQUE (user_id, running_workout_id)`. The composite FK stops an entry pointing at another
user's workout, as the laps table's FK does for activities. `garmin_activity_id` carries no
FK: it is a status pointer, and the app never deletes an activity.

`steps` is the saved list, not a reference to the plan. Applying reads it, so a later change
to the workout's structure cannot shift which speed lands on which lap.

RLS: enabled, with all four ownership policies (`auth.uid() = user_id`), `REVOKE ALL ... FROM
anon`, grants to `authenticated` and `service_role` as the laps migration does. The table is
added to `src/utils/ownership-rls.test.ts` (multi-user rules 1 and 4).

**`public.garmin_activity_laps`:**
- `belt_speed_mps NUMERIC(6, 3) NULL`, with `CHECK (belt_speed_mps IS NULL OR belt_speed_mps
  BETWEEN 0.833 AND 6.945)`, which is the form's 3–25 km/h;
- `belt_distance_m NUMERIC(12, 1) GENERATED ALWAYS AS (round(belt_speed_mps *
  duration_seconds, 1)) STORED`. It cannot disagree with the speed. Its precision holds the
  product of any value the two NUMERIC(6, 3) and NUMERIC(8, 1) inputs allow, so it can never
  overflow and fail a lap write (as the km/h migration took care to do).

`duration_seconds` is the right factor. Garmin's `averageSpeed` is lap distance over the same
duration (`20261126000000_garmin_activity_laps_speed_units.sql`).

**`public.garmin_activities`:** `belt_distance_km NUMERIC(6, 2) NULL`. It is the sum of the
corrected lap distances, with Garmin's distance for any lap that has no belt speed (normally
only the 1–4 s stop lap).

**A run is corrected when its `belt_distance_km` is not NULL.** Everything in §7 keys on that
one fact.

Garmin's own columns are never written. The activity sync's upsert and the lap sync's upsert
name their columns, so neither can touch the new ones. A test pins this for the activity
sync, which re-downloads the last 14 days every morning (§9).

RLS on the two existing tables is unchanged: new columns on rows the existing ownership
policies already cover.

## 6. Applying the speeds

One function, `applyBeltEntry(supabase, userId, entry)`, in `src/utils/running/belt/`. It is
called from two places (§6.5).

### 6.1 Which run

- If the workout is already matched to a run (`running_workouts.garmin_activity_id` is set),
  that run, always. Once the reconcile has matched a workout, the by-date lookup below is
  never consulted for it, so a late entry cannot land on another run of the same day.
- Otherwise (the workout is not matched yet), the treadmill run (`isTreadmillSport`) whose local start date equals the
  workout's scheduled date and whose laps have synced (`laps_synced_at` not NULL).
  - None: the entry stays **Saved**. It is tried again the next morning, while the scheduled
    date is inside the 14-day sync window (`ACTIVITY_DAYS`).
  - More than one: `apply_error = 'two treadmill runs on that day'`.

### 6.2 Matching steps to laps (pure: `matchSteps(steps, laps)`)

1. Sort the laps by `lap_index`. Drop laps with no `wkt_step_index`: on a structured run that
   is only the stop lap.
2. Group consecutive laps that share a `wkt_step_index`. The 1 km auto-lap's splits fold back
   into their step. The reps share one index, but the recovery laps between them keep them
   apart.
3. Check each group against the saved step in the same position. The group's
   `intensity_type` must agree with the step's kind: `warmup` → `WARMUP`, `cooldown` →
   `COOLDOWN`, `recover` → `RECOVERY`, `work` and `steady` → `ACTIVE` or `INTERVAL` (the watch
   sends both as interval steps; workout-payload.ts). This also catches two steps merged into
   one group.
4. Fewer groups than steps is allowed when they agree from the start: the owner ended the
   workout early, and the steps not run get no speed.

The result is either one km/h per lap, or an error:

| Case | `apply_error` |
|---|---|
| every lap lacks `wkt_step_index` | `the run's laps carry no workout steps` |
| more groups than steps | `the run has more steps than the workout` |
| a lap type that does not agree | `step N does not match the run's laps` |

### 6.3 Writing

On success:
- each lap's `belt_speed_mps` = km/h ÷ 3.6, three decimals. Laps that got no speed (the stop
  lap, steps not run) are set to NULL;
- the activity's `belt_distance_km` = the sum of `belt_distance_m` (or `distance_m` where
  NULL) ÷ 1000, two decimals. It goes through `fitsNumeric(…, 6, 2)` as the mappers do. A sum
  that does not fit is an error, and nothing is written;
- the entry's `garmin_activity_id` and `applied_at` are set and `apply_error` is cleared.

On an error, the entry's `apply_error` is written and its `garmin_activity_id` cleared. If the
entry had been applied to a run before, that run's belt columns are cleared too. When the
workout is completed with that run, its stored numbers are recalculated from Garmin's (§6.4,
without `belt`). **Couldn't match** therefore never leaves a correction behind that the
coach, the volume or the tab would still read (roborev review 426, which replaced "lap and
activity columns are left as they were").

Every write filters by `user_id` (multi-user rule 3). Applying twice gives the same rows. If
the same entry is saved again, the second apply overwrites the first. If an entry is moved
to a different run (not expected, but possible through §6.1), the old run's belt columns are
cleared first.

### 6.4 A run that already has its result

If the matched workout is `completed` with this run, its `actual` is recalculated (D7):
- `distance_km`, `moving_seconds` and `pace_s_per_km` through `actualOf`;
- `pace_at_hr` and `work_source` through `runSignals`, with the plan's current zones and
  reference;
- `belt: true` (§7.3).

`flags`, `softened`, the row in `running_reviews` and the plan's fitness stay as they were.
For a time trial already scored, the dialog shows "Fitness was already set from Garmin's
numbers. Adjust it under Fitness if needed."

### 6.5 When it runs

**In the morning job.** A new step in `runRunningCoach` (`src/utils/running/coach/run.ts`),
after the lap sync (a) and the plan read (b), before the reconcile (c). It applies every entry
with `applied_at` NULL whose workout's scheduled date is inside the sync window. As a
result, the matching, the stored result, the time-trial score and the review all see the
corrected numbers. It never fails the stage: a failure becomes a warning such as
`belt: <code>`, as every other part of the stage does. It runs inside the stage's time slices
and needs no Garmin call.

**On save.** The server action `saveBeltSpeeds` (`src/app/plan/running/actions.ts`):
1. calls `auth.getUser()` and takes `user_id` from it, never from the payload (multi-user
   rule 2);
2. validates the payload with Zod (§4);
3. checks that the workout belongs to the user, is a treadmill workout and is not missed;
4. builds `steps` from the workout's structure and the submitted speeds;
5. upserts the entry with `applied_at` and `apply_error` cleared. `garmin_activity_id` is kept
   (changed in planning): applying compares it with the run it finds, which is how §6.3
   knows to clear a run the entry has moved away from;
6. calls `applyBeltEntry`. If no run is there yet, the entry stays **Saved**.

It returns a structured result for the dialog, per the error-handling rules.

## 7. Reading the corrections

### 7.1 Laps

`SIGNAL_LAP_COLUMNS` gains `belt_speed_mps, belt_distance_m`. `toSignalLap`
(review-load.ts) returns `distance_m = belt_distance_m ?? distance_m` and `avg_speed_mps =
belt_speed_mps ?? avg_speed_mps`. Both the review's `loadLaps` and the reconcile's lap read go
through it, so signals, completion, matching and the brief's laps switch over together.

### 7.2 Run distance

A shared helper, `runDistanceKm(row)`, returns `belt_distance_km ?? distance_km`. Each of
these reads selects `belt_distance_km` too and uses the helper:

| Reader | Used for |
|---|---|
| `apply-reconcile.ts`, the pending runs | matching and `actualOf` |
| `persist.ts` `loadGenerationInputs` | weekly volume for generation |
| `tab/load.ts` `loadRuns` | the Running tab's weekly distance chart |
| `planner/agent/inputs.ts`, the activity history | the Morning Coach's history |

### 7.3 The coach

- **The corrected flag.** `ReconcileActivity`, `HistoryRun` and the signals' input gain
  `corrected: boolean` (`belt_distance_km !== null`). `actualOf` writes `belt: true` onto
  `actual` for a corrected run. `WorkoutActual` gains `belt?: boolean`. No migration: `actual`
  is JSONB.
- **Pace reliable** = not treadmill, or corrected. Every `treadmill` gate in `signals.ts`
  becomes this: `pace_reliable`, the decoupling flag on easy and long runs, `judged` in
  `hrSteered` (the strong and short flags), and the pace check in `paceSteered`.
- **The comparison set.** `referenceFor` with environment `treadmill` counts only corrected
  sessions. With fewer than `REFERENCE_MIN_SESSIONS` (2) in the last 84 days, there is no
  reference and no pace flag, as today.
- **The guide pace.** `lastTimeFrom` skips a treadmill row whose `actual.belt` is not true.
  The guide then comes from the most recent corrected treadmill session, or else from
  Daniels' pace. From the day this ships, past treadmill sessions stop setting the belt speed.
  This is a permanent rule, not a rollout transient. An uncorrected treadmill session never
  sets the guide, now or later. Until the owner has a corrected 3×10 or 4×4 on the treadmill,
  that session's guide is Daniels' pace.
- **The time trial.** `timeTrialResult(laps, treadmill, corrected)`. Uncorrected treadmill:
  unchanged (the lap closest to 5 km, scored as 5,000 m). Corrected treadmill: the outdoor
  rule on the corrected laps, so the longest structured work step's belt distance and time
  are scored. `trialVdot` and the reconcile's step 3 pass the flag. Confidence stays medium:
  `anchorFromResult` still sees environment `treadmill`.
- **The prompt** (`prompt.ts`). The line "On the treadmill pace is unreliable (pace_reliable
  false): judge by HR." becomes: "pace_reliable false means an uncorrected treadmill run:
  judge it by HR. A treadmill run with pace_reliable true carries belt speeds the athlete
  entered: judge its pace like an outdoor run's." The prompt has no golden file.
  `prompt.test.ts` checks for its principles by phrase, and its "pace is unreliable" phrase
  becomes "uncorrected treadmill run".

An uncorrected treadmill run takes every path it takes today.

## 8. Failures

| Failure | Result |
|---|---|
| the entry's run has not synced yet | **Saved**; tried again each morning in the window |
| a §6.2 matching error | **Couldn't match** with the reason; no belt values on the run, including any an earlier apply of this entry wrote (§6.3) |
| a database error in the morning step | warning `belt: <table> <step>: <code>`; the stage carries on; retried next morning |
| a database error on save | structured error to the dialog with a specific message; nothing half-written is shown as Applied |
| the workout is deleted | the entry goes with it (FK cascade); the run keeps its belt columns and stays corrected |

No message or log line holds a token, an email or a payload (multi-user rule 8).

## 9. Testing

Vitest, next to the source.

**Pure:**
- `matchSteps`, using the spike's real lap recordings (`splits-treadmill.json`,
  `splits-3x10.json`) and the seed's 3×10 laps:
  - a full match;
  - auto-lap splits folded into their step;
  - the stop lap dropped;
  - a workout ended early;
  - the three errors.
- Expanding a structure into form rows: repeats written out, labels, the last recovery, and
  strides.
- Prefill order (prescribed, last saved, empty).
- `runDistanceKm`.
- Signals: a corrected treadmill run is pace-judged on every gate in §7.3. Every existing test
  of an uncorrected treadmill run passes unchanged.
- `referenceFor`: treadmill uses corrected sessions only.
- `lastTimeFrom`: skips a treadmill row without `belt`.
- `timeTrialResult`: a corrected treadmill trial is scored on belt distance; an uncorrected
  one is unchanged.
- The prompt golden.

**With the database** (local stack; each self-skips when it is unreachable):
- the migration replays from scratch (`npx supabase db reset`);
- `treadmill_belt_entries` in the ownership suite;
- a re-run of the activity sync's upsert leaves `belt_distance_km` and the laps' belt columns
  untouched (the test D8 rests on);
- `applyBeltEntry`:
  - a second apply gives the same rows;
  - saving again overwrites;
  - a late entry recalculates `actual` and keeps `flags` and fitness;
  - two treadmill runs on a day is an error;
- the morning step: a **Saved** entry becomes **Applied** once its run has synced, before the
  reconcile runs, and the review then sees `pace_reliable: true` for that run (with the
  Claude call stubbed, as the stage's existing tests do).

**The action:** `auth.getUser()` first, user id from the session, Zod, every write filtered
by `user_id`, and a missed or outdoor workout refused.

**UI:**
- component tests for the button's visibility (treadmill, day arrived, not missed), prefill,
  validation and the three statuses;
- the smoke test (§10).

**Definition of done:** `npm run lint`, `npm run build` and `npm run test` all pass, run one
after another, never in parallel.

## 10. Smoke test and rollout

**Seed** (revised in planning). A winter week has only two run slots, so the current week
cannot hold three treadmill workouts whatever the season. `supabase/seed.sql` instead turns
the current week's first two slots into treadmill workouts, whatever the season:
- **slot 1, this week's completed 3×10.** Its Monday run (already seeded with structured
  laps) becomes `treadmill_running`. Its reps and recovery jogs carry belt speeds, so the form
  opens pre-filled. Saving applies at once, through the late path (§6.4): **Applied**.
- **slot 2, this week's long run**, with a planned session today and no run: **Saved**.

**Couldn't match** is produced in the smoke test: clear the 3×10's step tags with `psql`,
then save again.

The seed's running plan still satisfies what the generator checks on rows it keeps: no slot
is added, and only `environment` changes.

**Smoke test (D9).** On the local stack (`npm run dev:local`, signed in as Ada), on a
phone-sized viewport (the Chrome DevTools emulation, not `resize_page`):
1. Running tab → This week: the Belt speeds button shows on the 3×10 and the long run, and
   not on the outdoor slot-3 run.
2. Open the 3×10: eight rows written out, reps and recoveries pre-filled, warm-up and
   cool-down empty (steered by HR cap), and the pace beside each filled row.
3. An empty or out-of-range row blocks saving with a message.
4. Fill in the warm-up and cool-down and save: **Applied**. Its laps and activity carry belt
   values (checked with `docker exec supabase_db_Sport-tracker psql`). The row's "Done:" line
   and the weekly distance chart show the corrected numbers after a reload.
5. Reopen the 3×10: the saved speeds show. Change one and save: still **Applied**, and that
   lap's belt value changes.
6. Open the long run, enter a speed, save: **Saved**.
7. Clear the 3×10's step tags with `psql`, reopen and save: **Couldn't match: the run's laps
   carry no workout steps**. The 3×10's laps and activity no longer carry belt values, and
   its "Done:" line is back to Garmin's numbers. A local `npx supabase db reset` restores the
   seed afterwards.

The morning job's path is not part of the smoke test. It would call the Claude API, so its
integration test covers it (§9). Screenshots of each step go to the owner. **No production deployment happens until the owner
has seen the smoke test and said yes.**

**Order** (AGENTS.md, multi-agent wave workflow rule 2, and the production deploy rules):
1. This spec and the plan are committed on `treadmill-belt-speeds`.
2. roborev reviews them. Stop, report the findings, and wait for `/roborev-fix`, which the
   owner runs.
3. Implementation, test-first.
4. Lint, build and test pass, and roborev is clean for the branch.
5. The smoke test is shown to the owner and approved (D9).
6. The migration goes to production: the SQL, `migration list --linked` and the dry run are
   shown, and the owner gives an explicit yes for that deploy.
7. Merge. The migration is on production before the merge, because the morning job on `main`
   reads the new columns.

## 11. Documents to update with the implementation

- `AGENTS.md`: the project structure line for `src/utils/running/`, adding `belt/`.
- `2026-11-19-running-plan-design.md`: a one-line pointer from §7.3's "treadmill pace is
  unreliable" and decision 14 to this spec. The rest stays as the dated record.

## 12. Later, if wanted

- **A learned correction curve.** Every corrected lap keeps Garmin's speed next to the belt
  speed, so a speed-dependent factor could be fitted once there are enough samples. It could
  then pre-fill the form or correct runs that have no entry.
- **Removing an entry**, which would clear the run's belt columns.
- **Unplanned treadmill runs**, with a single speed or a speed-and-duration list matched by
  time.
- **Re-reviewing** a run after a late entry.
