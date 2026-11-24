# Running plan: Garmin library and live-check spike findings (2026-11-24)

Spike for the running plan Wave 8 plan, Task 0 (`docs/superpowers/plans/2026-11-24-running-plan-wave-8.md`,
decisions S8, S10, S11). A throwaway route ran on a local dev server against the production project, with
the owner signed in and present. It read the owner's Garmin workout library and calendar, and read back one
workout the reconcile had sent. It created two test workouts, scheduled one, and deleted both. The owner
looked at the test workouts in Garmin Connect between the create and the cleanup. The route was deleted
afterwards and never committed.

Like the 2026-11-19 and 2026-11-22 notes, this one records paths, key names, shapes and counts only. It
holds no id, title, date or value from the owner's account. The two test workouts were built from this
repo's golden payloads (`src/utils/garmin/__fixtures__/watch-payloads.golden.json`: "time trial treadmill"
and "race"), so their values are the repo's own.

**Verdicts:**

| | Question | Verdict |
|---|---|---|
| V1 | Are step notes (`description`) kept? | **Pass** |
| V2 | Which pace bound does Garmin want first? | **The faster speed**, as the payload sends. No swap. |
| V3 | Is the half's 21,097.5 m race step accepted? | **Pass**, read back at 21097.5 |
| V4 | Does the workout library serve S10? | **Pass** |
| V5 | Does the calendar list an entry whose workout is deleted? | **No.** Deleting the workout removed its entry too. |

## 1. What ran

Three calls of one route, `GET /api/spike/garmin-wave8?mode=…`:
- **read:** nothing written;
- **create:** two workouts created, one scheduled 60 days out;
- **cleanup:** both deleted, the scheduled one first and on its own, the entry checked, then the other.

No token refresh happened on any call (`refreshed: false`), so the probe wrote no tokens back. Afterwards
the library held neither test workout (`libraryClean: true`), and the calendar held no entry
(`entryGone: true`).

## 2. The workout library (V4)

`GET /workout-service/workouts?start=0&limit=100` answers a JSON **array** of workout summaries. The page
held 100 items, so the library holds at least that many.

| Key | Shape | Used by S10 |
|---|---|---|
| `workoutId` | number | the workout's id: equals `planned_sessions.garmin_workout_id` |
| `workoutName` | string | the name; the planner's start with `ST · ` |
| `createdDate` | `9999-99-99T99:99:99.9` | **UTC, no zone mark, whole seconds** (see below) |
| `updateDate` | `9999-99-99T99:99:99.9` | not used |

Other keys, not used:
- numbers: `atpPlanId`, `estimatedDistanceInMeters`, `estimatedDurationInSecs`, `ownerId`, `poolLength`;
- strings: `description`, `estimateType`, `workoutProvider`, `workoutSourceId`, `workoutThumbnailUrl`;
- objects: `author`, `estimatedDistanceUnit`, `poolLengthUnit`, `sportType`;
- booleans: `estimated`, `shared`;
- arrays: `specializedWorkoutCategories`;
- always null: `consumer`, `descriptionI18nKey`, `trainingPlanId`, `workoutNameI18nKey`.

- **Newest first:** yes. Across the 100 items, each `createdDate` was no later than the one before it.
- **Zone:** the two test workouts were created between 11:06:06.08Z and 11:06:06.59Z, and both read
  `…T11:06:07.0`. That is UTC, rounded to the whole second, not the owner's local time (UTC+2). S10 reads a
  `createdDate` without a mark as UTC; a second of rounding is nothing against its 10-minute grace.
- **The fraction has one digit.** S10 pads it to three before `Date.parse`.
- **Dry run of S10:** 3 `ST · ` workouts in the page, all 3 held by a row. Nothing would be deleted today.

## 3. Garmin's own order for pace targets (V2)

The probe read 10 of the owner's own workouts (not `ST · `) and their `pace.zone` steps:

| `targetValueOne` vs `targetValueTwo` | Steps |
|---|---|
| greater (the faster speed first) | 11 |
| smaller (the slower speed first) | 0 |

The payload sends the faster speed as `targetValueOne` (`paceTarget` in `workout-payload.ts`), which matches
Garmin's own workouts. The owner saw the test workout's treadmill work step read **4:18–4:28 /km** in Garmin
Connect, the intended range. **No swap** (plan S11, Task 4 Step 6 skipped).

## 4. Read-backs (V1, V3)

| Workout | Steps sent / stored | Lengths kept | Notes sent / kept | Bounds |
|---|---|---|---|---|
| a synced tempo run the reconcile sent | 4 / 4 | yes | 1 / 1 | 3 HR ranges as sent |
| test: golden "time trial treadmill" | 3 / 3 | yes | 1 / 1 | 2 HR ranges and 1 pace range, as sent |
| test: golden "race" (the half) | 1 / 1 | yes, 21097.5 | 0 / 0 | 1 pace range, as sent |

The owner saw in Garmin Connect:
- the treadmill work step's note, "Belt 13.7 km/h";
- the race workout as one 21.1 km step;
- the race test workout on its calendar day.

## 5. An entry whose workout is deleted (V5)

The probe scheduled the race test workout 60 days out, and the calendar listed the entry (`listedBefore:
true`). It then deleted **the workout only**:
- the calendar no longer listed the entry (`orphanListed: false`);
- a `DELETE /workout-service/schedule/{id}` for that entry answered **404** (`deleteOrphanEntry`).

So deleting a workout took its schedule entry with it. That is the opposite of what the 2026-11-20 home-screen
orphan suggested: that entry was dated on the day itself, and this one 60 days ahead. Either Garmin has
changed, or it treats an entry on or before today differently. One observation does not tell which, so
W2's order (entry first, then workout) and S7 stay as written.

What Wave 8 takes from it:
- **S8 heals the T6 race one failure deeper.** A row left "synced" on a deleted workout has no listed entry,
  so the morning check sees it missing and sends the session again. The plan's last "race corner" residual
  is closed.
- **S9 still matters** for entries whose workout is alive and held by no row: a schedule answer and its
  lookup both lost, or a process that died before its stamp.

## 6. The calendar (dry run of S8 and S9)

The probe read the two months covering 14 days back to 6 days ahead, as S6 does:
- 3 workout entries, all `ST · `;
- 0 held by no row, so S9 would remove nothing;
- 2 synced future sessions, 0 of them with a missing entry, so S8 would recreate nothing.

On real data the check has no false positives.

## 7. The home screen

No `ST · ` workout was on today's date, so the home screen could not be looked at. It stays the owner's
glance on the next day with a planned run. The mechanism behind the 2026-11-20 error, an entry left on a
deleted workout, is covered three ways: W2's order, S7, and §5 above.
