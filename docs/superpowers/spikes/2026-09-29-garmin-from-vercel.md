# Spike: the Garmin client from Vercel

Branch `spike/garmin-from-vercel`, throwaway probe route at `src/app/api/spike/garmin/route.ts`
(deleted with the branch). Five calls against the Vercel preview: `?date=<yesterday>`,
`?date=<today>`, `?date=<today>` again five minutes later, and two forced refreshes
(`?date=<today>&refresh=1`) — the second made with the pre-rotation refresh token still
in the env var.

## 1. Did every endpoint return 200?

Yes. `socialProfile` and all seven daily/discovery endpoints returned 200 on all five
calls; every call finished in well under 250 ms. Representative timings (the `?date=<today>`
call):

| endpoint | status | ms |
|---|---|---|
| socialProfile | 200 | not timed by the probe (called outside the `probe()` wrapper) |
| sleep | 200 | 166 |
| hrv | 200 | 59 |
| readiness | 200 | 107 |
| training-status | 200 | 218 |
| max-metrics | 200 | 44 |
| user-summary | 200 | 69 |
| activities | 200 | 243 |

## 2. Did a token refresh happen, and did it succeed?

The three unforced calls all saw `tokenRefreshed: false` — the token handed to the
preview stayed valid for the whole test window, so the refresh path went unexercised
by ordinary use. Forcing it (`?refresh=1`) worked from Vercel: `refresh.ok: true`,
`tokenRefreshed: true`, `refreshTokenRotated: true`, and no `DI refresh failed` error.
All seven endpoints still returned 200 immediately afterward.

## 3. Field paths this watch populates

- Sleep score: `dailySleepDTO.sleepScores.overall.value`
- Sleep duration: `dailySleepDTO.sleepTimeSeconds` (seconds, not minutes)
- Sleep start / end GMT (epoch ms): `dailySleepDTO.sleepStartTimestampGMT` / `dailySleepDTO.sleepEndTimestampGMT`
- HRV last night / weekly / status: `hrvSummary.lastNightAvg` / `hrvSummary.weeklyAvg` / `hrvSummary.status`
- Body battery at wake / low / high: `bodyBatteryAtWakeTime` / `bodyBatteryLowestValue` / `bodyBatteryHighestValue` (user-summary)
- Average stress: `averageStressLevel` (user-summary)
- Resting HR: `restingHeartRate` (user-summary)
- Steps: `totalSteps` (user-summary)
- VO2max: **not** at `max-metrics[0]` — this watch never fills `max-metrics` (always `[]`). It is at `training-status.mostRecentVO2Max.generic.vo2MaxPreciseValue` instead.
- Training status phrase: `mostRecentTrainingStatus.latestTrainingStatusData.<deviceId>.trainingStatusFeedbackPhrase`
- Acute load: `mostRecentTrainingStatus.latestTrainingStatusData.<deviceId>.acuteTrainingLoadDTO.dailyTrainingLoadAcute`
- Load ratio, two scales on the same object: `acuteTrainingLoadDTO.acwrPercent` (a percentage in the tens) and `acuteTrainingLoadDTO.dailyAcuteChronicWorkloadRatio` (a plain ratio, well under 10)
- Training readiness score and `validSleep`: **not populated at all** — `training_readiness` returns `[]` on both test days for this watch. Whatever reads a readiness score must handle a missing/empty response, not just a missing field on one.

## 4. The freshness signal

Only the "synced" branch was actually observed, not the "not yet synced" one. On every
one of the five calls — both `?date=<today>` calls, `?date=<yesterday>`, and both forced
refreshes — `dailySleepDTO.sleepEndTimestampGMT` was present and matched the requested
date's `calendarDate`; the endpoint was never queried for a date the watch hadn't synced
yet, so that branch (the field absent, or dated before the requested day) is **inferred**
from the endpoint's date-keyed request/response shape, not measured. The rule we're
proposing — "last night's sleep is in" = `dailySleepDTO.sleepEndTimestampGMT` present
**and** on today's local date, otherwise the watch hasn't synced — is therefore a
hypothesis this spike is consistent with, not one it confirmed both branches of. Task 8's
freshness test must cover the absent-or-stale case with a constructed fixture; it cannot
lean on this spike having observed it.

## 5. Activities list

`limit` needs raising above the endpoint's default of 20 to cover a 14-day range (Task 7
raises it to 100). All of `aerobicTrainingEffect`, `anaerobicTrainingEffect`,
`activityTrainingLoad`, `averageHR`, `maxHR`, `distance`, `duration`, `startTimeGMT`, and
`activityType.typeKey` are present on the one real activity observed. A
strength-training-style activity is not guaranteed to carry `distance`,
`aerobicTrainingEffect`, `anaerobicTrainingEffect` or `activityTrainingLoad` — the
`activities` fixture's second entry models that by omitting them.

## 6. Token refresh behaviour

`node_modules/garmin-auth/dist/client.js`'s `connectapi()` does one `fetch`, and on a 401
calls `refreshDiToken()` and retries once — with no lock around it. Two concurrent
`connectapi()` calls that both hit a 401 would each independently refresh, racing each
other; whichever refresh's resulting token isn't used for the immediately-following retry
would leave that request re-authenticated against a token that's about to be superseded
again. That's why Task 8 fetches the daily endpoints sequentially rather than
`Promise.all`-ing them, and the spike doesn't change that: the forced refresh **did**
rotate the refresh token (`refreshTokenRotated: true`, confirmed by comparing
`di_refresh_token` before and after), so a raced pair of refreshes is a real, not
theoretical, hazard.

The second forced-refresh call, made with the *old* (pre-rotation) refresh token still
sitting in the env var, also succeeded. Garmin rotates the refresh token on use but does
not immediately invalidate the one it replaced.

## Consequences for Wave 1

- **(a) Readiness stays null.** This watch never produces Training Readiness data; the
  mapped readiness score and `validSleep` fields default to null, not merely absent.
- **(b) VO2max falls back to training-status.** `max-metrics` is always `[]` for this
  watch, so VO2max is read from `training-status.mostRecentVO2Max.generic.vo2MaxPreciseValue`.
- **(c) Sequential fetch.** The daily endpoints are fetched one at a time, because a
  concurrent 401 can race an un-locked token refresh.
- **(d) Tokens must be persisted after every run.** A refresh rotates the refresh token,
  so the stored credential record needs updating after any sync that touched Garmin, not
  only on first connect.
- **(e) An old refresh token stays usable after rotation.** A run that refreshes but
  crashes before saving the new tokens is not fatal — the next run can still authenticate
  with the stale-but-still-valid refresh token.
- **(f) The freshness rule is a hypothesis, not a measured fact.** "Last night's sleep is
  in" = `dailySleepDTO.sleepEndTimestampGMT` present and on today's local date; the spike
  only ever observed the synced branch, so the absent-or-stale branch needs its own test
  fixture in Task 8, not a citation to this spike.

## Fixtures

Seven files under `src/utils/garmin/__fixtures__/`: `sleep.json`, `hrv.json`,
`readiness.json`, `training-status.json`, `max-metrics.json`, `user-summary.json`,
`activities.json`. Each holds the corresponding endpoint's `data` from the Vercel probe
(`activities` from the `?date=<yesterday>` call, the rest from `?date=<today>`), scrubbed:
every identifier and free-text name replaced with a placeholder, every other numeric
measurement shifted to a nearby round number, and the large intraday arrays (raw sleep
movement/levels/heart-rate/stress/body-battery streams, HRV readings, respiration lists)
dropped. They hold shapes and field paths, not the owner's actual readings.
