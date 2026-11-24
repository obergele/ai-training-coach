# HRV-guided run moves — design

Date: 2026-11-24. Status: approved by the owner; implemented per
`docs/superpowers/plans/2026-11-24-hrv-run-moves.md`.

Builds on the Morning Coach (`2026-09-28-planner-2-morning-coach-design.md`) and the running
plan's Morning Coach integration (`2026-11-19-running-plan-design.md` §8).

## 1. Scope

On a morning when last night's HRV is low against the owner's own recent nights, the Morning
Coach does not run a quality run today. It swaps that run with a later easy run of the same
week. When the week holds no easy run still to run, it softens the quality run instead.

Example (winter, two runs a week): Monday holds the 4×4, Wednesday the easy long run.

| Monday morning's HRV | Monday | Wednesday |
|---|---|---|
| normal or high | 4×4 | long run |
| low | long run | 4×4 |
| low, and the long run was already done | 4×4 softened to easy | — |

**In scope:**
- a pure HRV check, computed from `garmin_daily_metrics` and added to the brief;
- one new validator rule for runs (rule 6), enforced only on a low morning;
- a rewrite of the prompt's running-plan readiness guidance.

**Out of scope:**
- The Garmin zone labels on HR targets. That is a separate, smaller change on its own branch.
- The running plan's generator, the running review (the Running Coach stage) and the watch.
  None of them changes (§9).
- Gym and other non-run sessions. The prompt's general readiness guidance for them stays as it
  is.

## 2. Decisions

All made by the owner on 2026-11-24.

| # | Decision |
|---|---|
| D1 | A morning is **low** when last night's HRV is more than one standard deviation below the mean of the 30 nights before it. At least 14 of those nights must hold a value; otherwise the morning is **unknown**. |
| D2 | A **quality run** is any prescribed run whose intensity is `moderate` or `hard`: the 4×4, the time trial, the 3×10 family, race-pace reps and the long run with a goal-pace finish. The race is never a quality run for this purpose; it stays on its `fixed_date` (existing rule 3). |
| D3 | On a **normal or high** morning the prompt tells the coach to run today's quality run as planned, but the coach may still soften it for clearly poor sleep or body battery, naming the reason in `changes`. This side is **not** enforced in code. |
| D4 | Approach: code judges the morning, the coach places the runs, and a validator rule enforces the low side. Rejected: code swapping runs itself before the coach sees the plan (it would duplicate the coach's calendar, timeframe and spacing logic, which is the hard part), and a prompt-only change (unenforced and untestable). |
| D5 | A swap partner is an easy run of the **same week**. A run never leaves its week (existing rule 3), so a quality run is never pushed into the next week. |
| D6 | An HRV well above the mean is treated as normal. |
| D7 | The SD the threshold subtracts is never less than 10% of the baseline mean (added 2026-11-24, after the final review). A low morning therefore always needs a drop of more than 10%, however steady the baseline. Garmin stores HRV in whole milliseconds, and a very steady baseline (SD under 1 ms) would otherwise turn a 2 ms dip into a low morning. The owner chose 10% over 5% and over a fixed 3 ms, knowing it also raises the bar on ordinary mornings where the SD is under 10% of the mean. |

## 3. Why this rule

HRV-guided training schedules moderate and hard sessions only on mornings when HRV is within
the athlete's normal range, and low-intensity training otherwise. Vesterinen et al. (2016)
did this with recreational runners: their 3000 m speed improved by 2.1% against 1.1% for a
predefined plan, a small between-group effect. Meta-analyses find small average gains for
VO2max and performance, with fewer non-responders than predefined training.

A single night's value is noisy. In the same lab's data, morning RMSSD varied by 14.5% from
day to day, against 6.7% for a 7-day rolling average. "Below average" alone would therefore
fire on about half of all mornings. D1's one-standard-deviation margin is the owner's choice to
keep false alarms near one morning in six. It is not a figure taken from the studies, whose
bands were set differently and partly on 7-day averages. D7's floor of 10% of the mean is also
the owner's choice. Garmin's overnight average varies less from night to night than the
morning spot readings in those studies, so the floor will often be the binding margin.

## 4. The HRV check

A new pure module, `src/utils/planner/agent/hrv.ts`.

```ts
export const HRV_BASELINE_NIGHTS = 30
export const HRV_MIN_NIGHTS = 14
export const HRV_LOW_SDS = 1
export const HRV_MIN_SD_FRACTION = 0.1   // D7

export type HrvState = 'low' | 'normal' | 'unknown'

export type HrvCheck = {
    state: HrvState
    /** Today's hrv_last_night: the night that ended this morning. */
    last_night: number | null
    /** The baseline's mean and sample standard deviation, and mean − HRV_LOW_SDS·max(sd, HRV_MIN_SD_FRACTION·mean); 1 decimal. Null when unknown for lack of nights. */
    mean: number | null
    sd: number | null
    threshold: number | null
    /** Baseline nights that held a value. */
    nights: number
}

export function hrvCheck(today: string, metrics: readonly { date: string; hrv_last_night: number | null }[]): HrvCheck
```

**Last night** is the `hrv_last_night` of the row dated `today`. Garmin dates a night by the
morning it ends, and the run already waits for that row's sleep to sync before it calls the
coach (Morning Coach spec §4.4).

**The baseline** is the `hrv_last_night` of the rows dated `today − 30` through `today − 1`,
nulls skipped. Today's value is never part of its own baseline.

**The state:**
- **unknown** when last night is null, or when the baseline holds fewer than
  `HRV_MIN_NIGHTS` values. `mean`, `sd` and `threshold` are null when the baseline is too
  short.
- **low** when `last_night < mean − HRV_LOW_SDS × max(sd, HRV_MIN_SD_FRACTION × mean)`,
  compared on unrounded values. The comparison is strict, so a night exactly on the threshold
  is normal.
- **normal** otherwise.

`sd` is the sample standard deviation (divisor n − 1), and the brief reports it unfloored. The
floor (D7) applies only inside the threshold, so `threshold` can sit further below `mean` than
`sd` does. A flat baseline with an SD of 0 needs no special case: the floor sets its threshold
at 90% of the mean.

**Worked examples.**
- 30 baseline nights with mean 55.0 and sd 6.0: 6.0 is above the floor of 5.5, so the
  threshold is 49.0. Last night 48 is low. Last night 49 is normal.
- A steady baseline with mean 55.0 and sd 1.0: the floor of 5.5 applies, so the threshold is
  49.5. A 2 ms dip to 53 is normal. Last night 49 is low.

## 5. Loading

`loadPlannerContext` (`inputs.ts`) already reads `garmin_daily_metrics` for the last 7 days
(`READINESS_DAYS`). It widens that one read to `HRV_BASELINE_NIGHTS + 1` days, `today − 30`
through `today`. It adds no new query and selects no new column.

The brief's `readiness` keeps exactly 7 days, because `buildBrief` already filters
`inputs.metrics` to `readinessFrom … today` (`brief.ts`, the `readiness:` mapping). No other
code reads `inputs.metrics` (checked 2026-11-24: its only reader is that mapping).

## 6. The brief

`Brief` gains a top-level field, after `readiness`:

```ts
hrv_check: HrvCheck
```

`buildBrief` computes it as `hrvCheck(clock.today, inputs.metrics)`. It is always present.
With no data its state is `unknown`.

The brief is stored on the `planner_runs` row as JSON, so this needs no migration. Every
morning's row shows what the coach was told.

## 7. Rule 6

A new rule in `runViolations` (`running-rules.ts`), after rules 1–5. It applies only when
`brief.running !== null` and `brief.hrv_check.state === 'low'`.

**Definitions:**
- A **quality run** is a `prescribed` run with intensity `moderate` or `hard` and
  `fixed_date === null`.
- The **easy runs left in its week** are the other `prescribed` runs with the same
  `week_start` and intensity `easy`. `prescribed` lists only `planned` workouts, so a run
  already done is never one of them. A run planned for an earlier day and missed still is.

**6a. No quality run today at its prescribed intensity.** A session that places a quality run
on `brief.today.date` without softening it is a violation:

> `plan[i] (date time): HRV is low this morning (hrv_check), so quality run <quality id> must
> not run today as prescribed. Swap it with a later easy run of its week (<easy ids>), or
> soften it only when none is left. You may also move it to a later day of its week, or leave
> it out and say why in changes.`

When the week has no easy runs left, the parenthesised ids are left out.

**6b. Soften only when no swap is possible.** A session that places a quality run on today,
softened to easy (rules 4 and 5 already define softening), is a violation when both of these
hold:
- today is before the run's `week_end`, so a later day exists to move it to; and
- its week still has an easy run left.

> `plan[i] (date time): HRV is low this morning (hrv_check) and easy run <easy id> is still to
> run this week, so swap instead of softening: place <easy id> today and quality run
> <quality id> on a later day of its week. If <easy id> does not fit today, still move
> <quality id> to a later day of its week, or leave it out and say why in changes.`

When several easy runs are left, the sentence names the first by `slot`.

**What the rule allows on a low morning:**
- the swap: the easy run today, the quality run on a later day of its week;
- moving the quality run to a later day of its week without a swap, for example when the
  easy run does not fit today's timeframe or calendar;
- softening the quality run today when its week has no easy run left, or today is its
  `week_end`;
- leaving the quality run out, with the reason in `changes` (existing prompt rule).

Leaving the run out always satisfies rule 6, so the rule can never make a plan impossible.
The prompt names leaving it out as the last resort.

**What it does not check:**
- where a quality run lands on a later day;
- whether tomorrow's HRV will be better;
- spacing between hard days (that stays prompt guidance, as today).

Each morning is judged afresh. A quality run moved to Wednesday meets Wednesday's own check.

## 8. The prompt

`SYSTEM_PROMPT` (`prompt.ts`) stays a constant: the cacheable prefix.

**"How to coach"** keeps its readiness line for every session. A clause sends runs to the
running section:

> - Readiness decides today and tomorrow. When sleep, HRV or body battery are poor against the
>   athlete's own recent days, make the day easier or a rest day rather than piling on. A null
>   metric means the watch did not record it; do not guess it. For runs, hrv_check comes first:
>   see Running plan.

**"Running plan"**: the third bullet ("A run keeps its prescribed intensity … On a
poor-readiness day, soften it rather than skip it …") becomes:

> - A run keeps its prescribed intensity and lasts exactly its est_minutes. To soften a run,
>   set intensity easy and duration_minutes at most its est_minutes. A run prescribed as easy
>   is placed as prescribed or left out.
> - hrv_check compares last night's HRV with the athlete's own 30 nights before it. A quality
>   run is a run prescribed moderate or hard, other than the race.
>   - low: no quality run today. Swap it with a later easy run of its week: the easy run today,
>     the quality run on that run's day or another later day of its week with room. Soften it
>     only when its week has no easy run left, or today is its week_end. If the easy run does
>     not fit today, still move the quality run to a later day of its week. Leave it out only
>     when nothing fits, and say why.
>   - normal: run today's quality run as planned. Soften it only for clearly poor sleep or body
>     battery, and name the reason in changes.
>   - unknown: readiness decides, as above: on a poor-readiness day, soften a run rather than
>     skip it.
>   - When hrv_check moved or softened a run, say so in changes, and in today.guidance give
>     last_night against mean (for example "HRV 41 against your usual 55").

The `unknown` bullet keeps today's "soften rather than skip" (plan decision P1).

The prompt's "30 nights" interpolates `HRV_BASELINE_NIGHTS`, as the existing rules
interpolate their constants, so the two cannot drift apart.

## 9. What does not change

- **Applying the plan.** The diff matches a run by `running_workout_id`, so a moved run is an
  update of its `planned_date` (running plan spec §8, "Diff"). The calendar reconcile moves
  the event because `updated_at` changes.
- **The watch.** A changed session's `updated_at` passes its `garmin_synced_at`, so the next
  watch sync re-creates the workout on its new date (running plan spec §10.6). A softened
  session already sends its easy variant (Wave 4 W6).
- **The running review.** It matches a run through its planned session (`via: 'session'`),
  which carries the new date. A softened run is already reviewed as easy (Wave 3 R11).
- **Re-plan now.** It goes through the same `runMorningPlanner`, so rule 6 applies there too,
  with the same `hrv_check`.
- **Schema.** No migration, no RLS change, no new environment variable.

## 10. Failures

| Case | Result |
|---|---|
| No HRV recorded last night | `unknown`: the coach behaves as before this change. |
| Fewer than 14 baseline nights (a new watch, a long gap) | `unknown`, as above. |
| The coach breaks rule 6 twice | The existing path: the run ends `failed_final` with the violations stored, and the saved plan stays as it was. |
| The quality run cannot move and the week has easy runs left | The coach leaves it out with a reason. Rule 6 allows that. |
| A quality run saved to start within the freeze window (Morning Coach spec: started sessions) | It is held by the started session and not in `prescribed`, so rule 6 cannot reach it: it stays as planned. Known limitation. |

## 11. Testing

- **`hrv.test.ts`** (new):
  - low, normal and exactly-on-threshold (normal);
  - the SD floor (D7): a steady baseline, where a 2 ms dip stays normal, and a flat one
    (SD 0);
  - nulls skipped in the baseline;
  - 13 baseline nights give unknown and 14 decide;
  - last night null gives unknown;
  - today's row is excluded from its own baseline;
  - a row older than 30 nights is ignored;
  - rounding of `mean`, `sd` and `threshold`.
- **`running-rules.test.ts`:** rule 6 cases:
  - 6a on a quality run placed today at full intensity;
  - the 6a message without ids when no easy run is left;
  - 6b when softened while an easy run is left;
  - softening allowed when no easy run is left;
  - softening allowed on `week_end`;
  - a quality run moved to a later day passes;
  - the race is untouched on a low morning;
  - normal and unknown mornings add no violation;
  - `running === null` adds none;
  - leaving the quality run out passes.
- **`brief.test.ts`:** the golden briefs gain `hrv_check`. One fixture holds 17 baseline nights before today while
  `readiness` stays at 7.
- **`inputs.test.ts`:** the metrics read starts at `today − 30`.
- **`prompt.test.ts`:** the new running paragraph is present, and the prompt is still a
  constant.
- **`live.test.ts`** (opt-in, spends money): optionally a low-HRV variant of the fixture
  brief, run once by the owner to see the coach choose the swap. Not part of `npm run test`.

**Verification after deploy:**
1. On the first low morning, read that day's `planner_runs.brief.hrv_check` and the coach's
   `changes`.
2. Confirm the swapped runs appear on their new dates in the planner, Google Calendar and the
   watch.

## 12. Documents to update with the implementation

- Running plan spec §8: validator rule 6, and the replaced prompt bullet.
- Morning Coach spec §6.2: the brief's `hrv_check`.
- `AGENTS.md`: no change. The routes, tables and environment are untouched.

## 13. Later, if wanted

- The same move for gym sessions.
- A 7-day rolling HRV average in place of the single night, which the studies favour for
  reliability.
- Showing `hrv_check` on the Plan page.
- Treating a very high HRV as a possible fatigue sign. D6 treats it as normal.

## 14. References

- Vesterinen et al. 2016, Individual Endurance Training Prescription with Heart Rate
  Variability: https://pubmed.ncbi.nlm.nih.gov/26909534/
- The same lab's thesis on daily vs 7-day rolling RMSSD (CV 14.5% vs 6.7%):
  https://jyx.jyu.fi/handle/123456789/45036
- Granero-Gallegos et al. 2020, HRV-based training for VO2max, meta-analysis:
  https://pmc.ncbi.nlm.nih.gov/articles/PMC7663087/
- Manresa-Rocamora et al. 2021, HRV-guided training, methodological review with
  meta-analysis: https://www.ncbi.nlm.nih.gov/pmc/articles/PMC8507742/
