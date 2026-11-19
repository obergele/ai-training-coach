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

**Caveat that matters for Task 4.** All three activities the owner probed turned out to be
plain outdoor runs with automatic 1 km laps. No treadmill, structured-workout, 4x4 or 3x10
run was probed, so those cases are *not* yet verified against a real payload (see §1 and
§8). The splits fixtures that Task 4 imports are described under "Fixtures".

## 1. Laps from Vercel

All four probes returned `ok: true`. The HTTP status itself is not in the probe wrapper;
`ok: true` means `connectapi` did not throw, so the response was a 2xx with a JSON body.

Endpoint: `ACTIVITY_DETAIL_ENDPOINTS.splits` (the activity splits endpoint, one request per
activity). The payload is an object `{ activityId, lapDTOs, eventDTOs }`.

| Activity kind | Result | Laps | ms |
|---|---|---|---|
| Outdoor run, about 14 km, recent | ok | 15 | 80 |
| Outdoor run, about 5 km, September | ok | 6 | 93 |
| Outdoor run, about 5 km, July | ok | 6 | 178 |

The three activities were classified as outdoor runs, not as the kinds the brief hoped for:
all have `activityType.typeKey` `running` (so not treadmill), carry a default
"<place> Running" name (so not started from a named structured workout), and have a lap
shape of exactly 1000 m laps followed by one partial lap (automatic 1 km laps, not manual
laps). The two shorter runs have 5 full 1 km laps plus a short final lap.

`lapDTOs[i]` keys seen on every lap of all three payloads:
`startTimeGMT, startLatitude, startLongitude, distance, duration, movingDuration,
elapsedDuration, elevationGain, elevationLoss, maxElevation, minElevation, averageSpeed,
averageMovingSpeed, maxSpeed, calories, bmrCalories, averageHR, maxHR, averageRunCadence,
maxRunCadence, averageTemperature, maxTemperature, minTemperature, strideLength,
endLatitude, endLongitude, maxVerticalSpeed, lapIndex, lengthDTOs, connectIQMeasurement,
messageIndex`.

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
| average power | `averagePower` | no such key | **absent on every lap of all three activities** |
| intensity type | `intensityType` | no such key | **absent on every lap of all three activities** |
| workout step index | `wktStepIndex` | no such key | **absent on every lap of all three activities** |

So `averagePower`, `intensityType` and `wktStepIndex` are not visible in these payloads.
The brief expected them at lap level; the real paths could not be confirmed. The most
likely reason is that these three runs were not driven by a structured workout and the
watch recorded no running power, but that is unproven. `mapLaps` must treat all three as
optional and map a missing one to `null`.

Treadmill: no treadmill run was probed, so there is no list of treadmill-absent fields from
real data. Expect `startLatitude`, `startLongitude`, `endLatitude`, `endLongitude`, the
elevation fields and the temperature fields to be missing or zero (unverified).

Other payload facts:
- `eventDTOs` is a sibling array of timer events (3 to 45 entries); `mapLaps` does not use it.
- `lengthDTOs` and `connectIQMeasurement` are empty arrays on every lap.
- Laps are not summed to the activity: the last lap is a partial lap and can be short
  (tens of seconds) or, in one case, a longer stop-and-go lap.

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

`refreshTokenRotated` was `false` on all four probes (history, splits, profile, workout),
so no refresh happened and the stored credential was written back unchanged.

Next-morning sync: to be confirmed on 2026-11-20.

If `TOKEN_ENCRYPTION_KEY` had to be added to the Preview environment for the spike, remove
it again (Task 9).

## 8. Shapes (4x4 and 3x10)

Not answerable from lap data: neither a 4x4 nor a 3x10 run was among the three probed
activities, so there are no real lap durations for them.

What the history probe does show: the history contains runs whose names match the
Norwegian 3x10 pattern (3 runs) and the VO2 4x4 pattern (2 runs). Their `lapCount` values
are 13-15 for each, against 6-9 for plain 5-8 km runs. That is consistent with manual laps
(extra laps from work/recovery presses) but does not prove it, because a 9 km run with
automatic 1 km laps has 9-10 laps and the probed 14 km run has 15. A follow-up `splits`
probe on one 3x10 and one 4x4 run would settle it; their ids are in the local
`probe-history.json`.

For `detectSessionShape` (Wave 3) the only lap durations observed are from automatic laps:
full 1 km laps of roughly 350-420 s at easy pace, with a short final lap. Until a real
4x4/3x10 payload is probed, shape detection should rely on the lap `distance` pattern
(many exact 1000 m laps means automatic laps, so no shape can be read from them) and fall
back to the activity name and the structured-workout fields.

## Fixtures written

All in `src/utils/garmin/__fixtures__/`, scrubbed: activity ids are 1000000001 and
1000000002, user ids are 1, GPS and polyline fields removed, names not present, other
measurements rounded.

| File | Source | Notes |
|---|---|---|
| `splits-outdoor.json` | probed outdoor run (15 laps) | Real field paths. Lap 1 is set to the brief's exact values, including `averagePower: 245` and `intensityType: "ACTIVE"`, which the real payload does **not** contain (see §1). No `wktStepIndex`. `eventDTOs` emptied. |
| `splits-treadmill.json` | **derived** from a probed 6-lap outdoor payload | No treadmill run was probed. GPS, elevation and temperature fields removed from all laps, lap 1 set to the brief's values with no `elevationGain`, `elevationLoss` or `averagePower`. Treat as a synthetic treadmill shape, not an observation. |
| `race-predictions.json` | real shape | Times set to the brief's values. |
| `hr-settings.json` | the three HR endpoints | Top-level keys `heartRateZones`, `latestLactateThreshold`, `user-settings` (each the last path segment). Max HR 190, resting 50, LTHR 172 wherever those fields exist; the user-settings entry is cut down to the three HR fields (no profile PII). |
| `workout-accepted.json` | the `SPIKE_WORKOUT` payload | Contains no ids. |

Skipped: `splits-4x4.json`, `splits-3x10.json` and `splits-structured.json`, because none
of those kinds was among the three probed activities.
