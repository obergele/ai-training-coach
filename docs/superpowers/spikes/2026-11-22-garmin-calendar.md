# Running plan: Garmin calendar spike findings (2026-11-22)

Spike for the running plan Wave 7 plan, Task 0 (`docs/superpowers/plans/2026-11-22-running-plan-wave-7.md`,
decision T7). The question: can the watch reconcile find a schedule entry whose id a schedule call
never returned (spec §10.2, V5)? A throwaway route ran on a local dev server against the production
project, with the owner signed in, and read the owner's Garmin calendar. It wrote nothing to Garmin.
The route was deleted afterwards and never committed.

Like the 2026-11-19 note, this one records paths, key names, shapes and counts only. It holds no id,
title, date or value from the owner's account.

**Verdict: pass, month base 0.** T7 (Task 5) goes ahead.

## 1. What ran

- **Mode:** read only. The owner had two `planned_sessions` rows holding a `garmin_schedule_id`, so
  the write fallback (`?write=1`) was not needed and not used.
- **Calls:** `GET /calendar-service/year/{year}/month/{m}` for the rows' one month, with `m` as the
  0-based month (base 0) and as the 1-based month (base 1). Two calls in all.
- **Tokens:** no refresh happened (`refreshed: false`), so the probe wrote no tokens back.
- **Where from:** the owner's machine, not Vercel. The host (`connectapi.garmin.com`) and the auth
  (DI bearer token through `GarminClient`) are the ones the 2026-11-19 spike reached from a Vercel
  preview, so nothing here depends on the network it ran from.

## 2. The endpoint

`GET /calendar-service/year/{year}/month/{monthIndex}`, with **`monthIndex` 0-based** (November is
`10`).

Top-level keys: `calendarItems`, `month`, `numOfDaysInMonth`, `numOfDaysInPrevMonth`,
`startDayOfMonth`, `year`. The values of the scalar keys were not recorded; nothing in T7 reads them.

`calendarItems` is an array mixing item types. The month probed held 24 items of four types:
`activity`, `userTimeChanged`, `weight`, `workout`.

## 3. A workout item

A scheduled workout is an item with `itemType: "workout"`. Every workout item carries the same ~70
keys; on these items all but these were `null`:

| Key | Shape | Meaning, as matched against the rows |
|---|---|---|
| `id` | number | the schedule entry's id: equals `planned_sessions.garmin_schedule_id` |
| `workoutId` | number | the workout's id: equals `planned_sessions.garmin_workout_id` |
| `date` | string, `YYYY-MM-DD` | the scheduled day: equals `planned_sessions.planned_date` |
| `itemType` | string | `"workout"` |
| `title` | string | the workout's name |
| `sportTypeKey` | string | |
| `trainingPlanId` | number | not used |
| `phasedTrainingPlan`, `protectedWorkoutSchedule`, `shareableEvent` | boolean | not used |

## 4. Matches

| Base | Request (for November) | Workout items dated in November | Rows | Matched on `id` | on `id` + `workoutId` | on all three |
|---|---|---|---|---|---|---|
| 0 | `month/10` | 2 | 2 | 2 | 2 | 2 |
| 1 | `month/11` | 1 | 2 | 1 | 1 | 1 |

**Base 0 is the month.** Its answer held 24 items of every type and matched both rows on every
field.

**Base 1 asked for December**, and its answer held one item: a workout **dated in November**, which
matched one row. A month's answer covers its whole calendar grid, including the last days of the
month before (the `numOfDaysInPrevMonth` and `startDayOfMonth` keys describe that grid). It is
the same entry seen through the next month's grid, not a second reading of November, so the base is
not ambiguous. The plan's pass rule ("the other base must not also match") was written before this
was known; base 1 matched one of two rows, not all, and only through the grid's overlap.

**What T7 takes from this:**
- read the month of the session's own date, at base 0: it holds every entry of that month;
- filter on `itemType`, `workoutId` **and** `date`, never on the month alone. A neighbouring month's
  grid can carry the same entry, and an item outside the asked-for month must never be taken for
  one inside it.

## 5. Fixture

`src/utils/garmin/__fixtures__/calendar-month.json` is synthetic: the recorded shape, with invented
ids and dates, and only the non-null keys of a workout item. It holds two workout items (entry 1001
for workout 2001 on 2026-11-24, entry 1002 for workout 2002 on 2026-11-26), an `activity` item and a
`weight` item. Its top-level scalar values are invented too.
