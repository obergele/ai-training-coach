# Running plan: Garmin spike findings (2026-11-19)

Spike for running-plan spec §14 step 0. The throwaway probe route ran from a Vercel
Preview deployment against the owner's stored Garmin credential, in four probes
(`history`, `splits`, `profile`, `workout`), at about 13:39-13:41 local time.

This note records shapes, JSON paths, units and counts only. It deliberately holds no
physiological values, GPS, activity/user/device ids or activity names. The raw responses
stay local and uncommitted.

**Gate summary**

| Gate item | Result |
|---|---|
| 1. Laps from Vercel | Pass. `splits` returned a `lapDTOs` array for every probed activity. |
| 2. Sport keys | No change to the list. Only `running` and `treadmill_running` occur. |
| 4. Race predictor | Pass. Plain object with four times in seconds. |
| 6. Workout writes | Pass. Create, schedule and delete all succeeded; the payload was accepted as written. |

**Coverage.** A follow-up splits probe covered a real treadmill run and a real 3x10 and 4x4
run, all started from structured Garmin workouts (see section 1 and section 8). The first
probe's three activities were plain outdoor runs with automatic 1 km laps.

## 1. Laps from Vercel

Both splits probes returned `ok: true` for every activity (as did the history, profile and
workout probes). The HTTP status itself is not in the probe wrapper; `ok: true` means
`connectapi` did not throw, so the response was a 2xx with a JSON body.

Endpoint: `ACTIVITY_DETAIL_ENDPOINTS.splits` (the activity splits endpoint, one request per
activity). The payload is an object `{ activityId, lapDTOs, eventDTOs }`.

| Probe | Activity kind | Result | Laps | ms |
|---|---|---|---|---|
| splits | Outdoor run, about 14 km, auto 1 km laps | ok | 15 | 80 |
| splits | Outdoor run, about 5 km, auto laps | ok | 6 | 93 |
| splits | Outdoor run, about 5 km, auto laps | ok | 6 | 178 |
| splits (follow-up) | Treadmill run, structured "Easy Run" | ok | 7 | 74 |
| splits (follow-up) | Outdoor 3x10 Norwegian, structured | ok | 14 | 75 |
| splits (follow-up) | Outdoor 4x4, structured | ok | 13 | 101 |

The first three have `activityType.typeKey` `running`, a default "<place> Running" name
and exact 1000 m laps followed by short partial laps (automatic 1 km laps, no workout). The
follow-up three were started from structured workouts: the treadmill run has typeKey
`treadmill_running`, the other two `running`.


`lapDTOs[i]` keys seen on the outdoor runs:
`startTimeGMT, startLatitude, startLongitude, distance, duration, movingDuration,
elapsedDuration, elevationGain, elevationLoss, maxElevation, minElevation, averageSpeed,
averageMovingSpeed, maxSpeed, calories, bmrCalories, averageHR, maxHR, averageRunCadence,
maxRunCadence, averageTemperature, maxTemperature, minTemperature, strideLength,
endLatitude, endLongitude, maxVerticalSpeed, lapIndex, lengthDTOs, connectIQMeasurement,
messageIndex`. Structured runs add `wktStepIndex`, `wktIndex` and `intensityType`; the 4x4
also has `maxRespirationRate` and `avgRespirationRate`.


Field paths `mapLaps` reads (all relative to `lapDTOs[i]`):

| Field | Path | Type, unit and format | Seen? |
|---|---|---|---|
| lap index | `lapIndex` | integer, 1-based (first lap is 1; `messageIndex` is 0-based) | yes |
| start time | `startTimeGMT` | string `YYYY-MM-DDTHH:mm:ss.0` in UTC, no `Z`, fractional part is always `.0` | yes |
| duration | `duration` | seconds, float | yes |
| moving duration | `movingDuration` | seconds, float. Can be shorter than `duration` (one lap had a stopped period) | yes |
| distance | `distance` | metres, float | yes |
| average speed | `averageSpeed` | metres per second, float | yes |
| average HR | `averageHR` | integer bpm | yes |
| max HR | `maxHR` | integer bpm | yes |
| average cadence | `averageRunCadence` | float, steps per minute (values around 160-180, so total steps per minute, not per foot) | yes |
| elevation gain | `elevationGain` | metres, float | yes |
| elevation loss | `elevationLoss` | metres, float | yes |
| average power | `averagePower` | no such key | **absent on every lap of all six activities** (no key containing "ower" anywhere in the payloads) |
| intensity type | `intensityType` | string; seen values `WARMUP`, `ACTIVE`, `RECOVERY`, `COOLDOWN` | **structured runs only** (all three follow-up activities); absent on the three auto-lap runs |
| workout step index | `wktStepIndex` | integer, 0-based index of the workout step the lap belongs to | **structured runs only**; absent on the three auto-lap runs |

`averagePower` appeared nowhere, so its real path is still unconfirmed (the
`splits-outdoor.json` fixture keeps it on lap 1 because the plan pins it; see Fixtures).
`intensityType` and `wktStepIndex` are now observed on structured runs. On each structured
run the final lap is a tiny stop artefact (about 1-4 s, 0-4 m) with `intensityType`
`ACTIVE` and **no** `wktStepIndex`. `wktStepIndex` values seen: 0 (warm-up), 1 (work),
2 (recovery) and then 4 (cool-down) on the 3x10 and 4x4; 0, 1 and 2 (warm-up, run,
cool-down) on the treadmill run. Repeats share one index: every work rep of a 3x10 or 4x4
carries the same `wktStepIndex`, and so does every recovery. `mapLaps` must treat all
three fields as optional and map a missing one to `null`.

Treadmill run (real, `treadmill_running`): absent on every lap are `startLatitude`,
`startLongitude`, `endLatitude`, `endLongitude`, `elevationGain`, `elevationLoss`,
`maxElevation`, `minElevation` and `maxVerticalSpeed`. Present: `duration`,
`movingDuration`, `distance`, the speeds, `averageHR`, `maxHR`, cadences, temperatures,
`strideLength`, `intensityType`, `wktStepIndex`. So elevation and power map to
`null` for treadmill laps.


Other payload facts:
- `eventDTOs` is a sibling array of timer events (3 to 45 entries); `mapLaps` does not use it.
- `lengthDTOs` and `connectIQMeasurement` are empty arrays on every lap.
- Laps are not summed to the activity: structured runs have a short final stop lap (see
  above), and the unstructured runs end with a partial lap.


## 2. Running sport keys

Every `activityType.typeKey` containing "run" across the full history:

| typeKey | Count | Treadmill? |
|---|---|---|
| `running` | 160 | no |
| `treadmill_running` | 13 | yes |

That is 173 runs. The other typeKeys seen (no "run" in the name) are strength, tennis,
cycling and others; none of them is a run (`other` is a catch-all with 170 activities and
was not inspected).

Comparison with the spec's initial `RUNNING_SPORTS` (`running`, `treadmill_running`,
`indoor_running`, `trail_running`, `track_running`, `virtual_run`):
- Additions: none.
- Removals: none are required. `indoor_running`, `trail_running`, `track_running` and
  `virtual_run` do not occur in this history; keeping them costs nothing and covers a
  future watch profile.
- `TREADMILL_SPORTS` = `treadmill_running` (present) and `indoor_running` (absent, kept).

So Task 4 uses the spec's list unchanged.

## 3. Backfill size

- Total activities: 889 (15 typeKeys).
- Runs: 173 (160 outdoor, 13 treadmill).
- Oldest `startTimeGMT`: 2017-10-12 15:42:44 (same string format as lap start times,
  but with a space instead of `T` and no fractional part).
- Thirty pages of 100 would have covered 3000 activities; 889 is far below that, so the
  paging reached the end of the history. The history probe made 9 non-empty pages.
- A backfill therefore needs one splits request per run: 173 requests, at roughly 80-180 ms
  each from Vercel.

## 4. Race predictor

- Endpoint: `DAILY_ENDPOINTS.race_predictions`. Status: ok (44 ms).
- Payload: a single object, not an array.
- Fields: `userId` (number), `fromCalendarDate` (null), `toCalendarDate` (null),
  `calendarDate` (string `YYYY-MM-DD`), `time5K`, `time10K`, `timeHalfMarathon`,
  `timeMarathon`.
- Unit: seconds. All four times are integers in the expected range for a recreational
  runner, and increase with distance.
- `time10K` and `time5K` are the names the brief expected; the half marathon is
  `timeHalfMarathon`, the marathon `timeMarathon`.

## 5. Heart rate

All three candidate endpoints returned data (ok, 45-99 ms).

| Endpoint | Shape | What it holds |
|---|---|---|
| `/biometric-service/heartRateZones` | array of 3, one per `sport`: `DEFAULT` (`trainingMethod` `HR_RESERVE`), `RUNNING` (`LACTATE_THRESHOLD`), `CYCLING` (`LACTATE_THRESHOLD`) | `maxHeartRateUsed`, `restingHeartRateUsed`, `lactateThresholdHeartRateUsed`, `zone1Floor` to `zone5Floor`, `restingHrAutoUpdateUsed`, `sport`, `changeState`, `trainingMethod`. **Best single source: it has max, resting, LTHR and the zones in one place.** |
| `/biometric-service/biometric/latestLactateThreshold` | array of 2: one entry with `speed` set, one with `hearRate` set (spelled that way), the other fields null | LTHR as `hearRate` (integer bpm), threshold speed as `speed`; `calendarDate` is `YYYY-MM-DDTHH:mm:ss.0`; also `userProfilePK`, `version`, `sequence` |
| `/userprofile-service/userprofile/user-settings` | object `{ id, userData, userSleep, connectDate, sourceType }` | `userData.lactateThresholdHeartRate`, `userData.lactateThresholdSpeed`, `userData.thresholdHeartRateAutoDetected`, `userData.vo2MaxRunning`. No max or resting HR. Also holds profile PII (birth date, weight, height, weather location), so a Wave 2 mapper should read only the named fields. |

Recommendation for Wave 2 (spec §4.4): take max HR, resting HR and LTHR from the `RUNNING`
entry of `/biometric-service/heartRateZones` (fall back to `DEFAULT` for max and resting),
and use `latestLactateThreshold` as a cross-check or fallback for LTHR. The LTHR from
`user-settings` and from `heartRateZones` may differ by a few bpm because they are stored
separately; the code should pick one source deliberately.

## 6. Workout writes (Wave 4 feasibility)

Probe 4 created, scheduled and deleted a test workout; the first attempt succeeded, so no
payload corrections were needed.

| Step | Call | Result |
|---|---|---|
| create | `POST /workout-service/workout` | ok (84 ms). Returns the full workout object including `workoutId`, `ownerId`, generated `stepId`s and a `workoutThumbnailUrl`. |
| schedule | `POST /workout-service/schedule/{workoutId}` with body `{ date: "YYYY-MM-DD" }` | ok (81 ms). Returns an object with `workoutScheduleId`, the nested `workout`, and `calendarDate` equal to the date sent. |
| delete | `DELETE /workout-service/workout/{workoutId}` | ok (76 ms). Empty response body (`undefined` after parsing), which is normal for this call. |

Accepted payload: exactly the `SPIKE_WORKOUT` object from the probe route, saved as
`src/utils/garmin/__fixtures__/workout-accepted.json`. Garmin accepted it as written, and
every field of it comes back unchanged in the create response (checked field by field: no
mismatches). Garmin adds `stepId`, `description`, `displayOrder`, `strokeType`,
`equipmentType` and other null-valued fields itself.

- Structure: `workoutName`, `sportType`, `workoutSegments[0].workoutSteps[]`; steps are
  `ExecutableStepDTO` (warmup, interval, recovery, cooldown) and a `RepeatGroupDTO`
  (`stepType` `repeat`, `numberOfIterations`, nested `workoutSteps`).
- End conditions that worked: `time` (`conditionTypeId` 2, seconds) and `distance` (id 3,
  metres). The repeat group gets an `iterations` end condition (id 7) from Garmin.
- Targets that worked: `no.target` (id 1), `heart.rate.zone` (id 4) with
  `targetValueOne`/`targetValueTwo` as plain bpm bounds, and `pace.zone` (id 6) with
  `targetValueOne`/`targetValueTwo` as metres per second (faster bound first). Both the
  HR-range target and the pace target were accepted as written and echoed unchanged. The
  generated thumbnail URL renders the pace bounds as a different number from what was sent,
  so how Garmin Connect displays the pace target on the watch was not checked.
- The workout was scheduled for the next day and deleted again; the owner should still have
  confirmed in Garmin Connect's calendar that nothing remains.

## 7. Tokens

`refreshTokenRotated` was `false` on all four probes (history, splits, profile, workout) and on the follow-up splits probe,
so no refresh happened and the stored credential was written back unchanged.

Next-morning sync: to be confirmed on 2026-11-20.

If `TOKEN_ENCRYPTION_KEY` had to be added to the Preview environment for the spike, remove
it again (Task 9).

## 8. Shapes (4x4 and 3x10)

From the real follow-up payloads (lap duration in seconds, then `intensityType` and
`wktStepIndex`). The structured steps get their own laps, and the 1 km auto-lap still cuts
long steps into several laps.

**3x10 Norwegian (14 laps)**

| Laps | Duration (s) | intensityType | wktStepIndex |
|---|---|---|---|
| 1-2 | 456, 444 | WARMUP | 0 |
| 3-4 | 319, 281 | ACTIVE | 1 |
| 5 | 120 | RECOVERY | 2 |
| 6-7 | 347, 253 | ACTIVE | 1 |
| 8 | 120 | RECOVERY | 2 |
| 9-10 | 376, 224 | ACTIVE | 1 |
| 11 | 120 | RECOVERY | 2 |
| 12-13 | 559, 141 | COOLDOWN | 4 |
| 14 | 1 | ACTIVE | none |

**4x4 (13 laps)**

| Laps | Duration (s) | intensityType | wktStepIndex |
|---|---|---|---|
| 1-2 | 452, 448 | WARMUP | 0 |
| 3, 5, 7, 9 | 240 each | ACTIVE | 1 |
| 4, 6, 8, 10 | 180 each | RECOVERY | 2 |
| 11-12 | 583, 113 | COOLDOWN | 4 |
| 13 | 4 | ACTIVE | none |

Findings:
- **A work rep is not always one lap.** In the 3x10, each 600 s work step is split by the
  1 km auto-lap into two consecutive ACTIVE laps (319+281, 347+253, 376+224: each pair sums
  to 600 s). A 4x4 work rep (240 s) is shorter than a km, so it is a single lap. Warm-up and
  cool-down are split the same way when they pass 1 km.
- **The step index does not separate reps.** All reps share `wktStepIndex` 1 and all
  recoveries share 2. A rep boundary is a RECOVERY lap between ACTIVE laps, so a rep = a
  maximal run of consecutive ACTIVE laps with `wktStepIndex` 1, delimited by RECOVERY laps.
  (Index 3 is skipped on both runs; the cool-down is 4.)
- **Recovery laps against the spec's prescription:** the 4x4's recoveries are 180 s each,
  matching the spec's "3 min of easy jogging between reps". The 3x10's are 120 s each, but the
  spec prescribes "a 1 min jog between reps" for the 3x10: the owner's own structured workout
  uses 2 min. Wave 3's detection must not assume the prescribed recovery length, and whether
  the spec's 3x10 recovery becomes 2 min is the owner's decision before Wave 2.
- **Treadmill structured run:** 7 laps: WARMUP (index 0), four ACTIVE laps (index 1, cut by
  the 1 km auto-lap, the last one partial), COOLDOWN (index 2) and the 1 s stop lap.

Implication for Wave 3's work-lap detection (spec section 7: structured step first, then
shape, then HR fallback):
1. **Structured step first** works when `intensityType` is present: keep ACTIVE laps that
   have a `wktStepIndex`, drop the final lap with no `wktStepIndex`, and merge consecutive
   ACTIVE laps (with no RECOVERY lap between them) into one rep. Sum their durations to
   compare with the prescribed step (600 s or 240 s).
2. **Shape** is the fallback for runs with no `intensityType`. The three auto-lap runs
   have none, and their lap list is just 1 km auto-laps, so no rep structure can be read
   from it.
3. **HR fallback** remains the last resort.


## Fixtures written

All in `src/utils/garmin/__fixtures__/`, scrubbed: activity ids are 1000000001 to
1000000004, user ids are 1, GPS and polyline fields removed, names not present, other
measurements rounded.

| File | Source | Notes |
|---|---|---|
| `splits-outdoor.json` | probed outdoor run (15 laps) | Real field paths. Lap 1 is set to the brief's exact values, including `averagePower: 245` and `intensityType: "ACTIVE"`, which no real payload contains for this run kind (see section 1). No `wktStepIndex`. `eventDTOs` emptied. |
| `splits-treadmill.json` | **real** structured treadmill run (7 laps) | Real field set: no GPS, elevation or power keys. Lap 1 is pinned to the brief's values (duration 360, distance 1000, speed 2.778, HR 138/145, cadence 164) and keeps its real `intensityType` (WARMUP) and `wktStepIndex` (0). Later laps are the real laps, rounded. |
| `splits-3x10.json` | real 3x10 run (14 laps) | Every lap kept; durations to the nearest second, HR to the nearest 5, `intensityType` and `wktStepIndex` as observed. Start times re-based. |
| `splits-4x4.json` | real 4x4 run (13 laps) | Same treatment as the 3x10. |
| `race-predictions.json` | real shape | Times set to the brief's values. |
| `hr-settings.json` | the three HR endpoints | Top-level keys `heartRateZones`, `latestLactateThreshold`, `user-settings` (each the last path segment). Max HR 190, resting 50, LTHR 172 wherever those fields exist; the user-settings entry is cut down to the three HR fields (no profile PII). |
| `workout-accepted.json` | the `SPIKE_WORKOUT` payload | Contains no ids. |

There is no separate `splits-structured.json`: the 3x10, 4x4 and treadmill fixtures are
all structured-workout runs and cover that case.
