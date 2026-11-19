# Running Plan — Spike and Wave 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Pin Garmin's lap, race-predictor, heart-rate and workout endpoints with a throwaway
spike, then ship the running plan's data path. Wave 1 delivers:
- every new run's laps synced into `garmin_activity_laps` each morning;
- Garmin's race predictor stored on the daily metrics row;
- the Running Coach stage skeleton, which runs inside the morning job and records one
  `running_reviews` row per run.

**Architecture:**
- `syncGarmin` gains the race predictor and now returns the `GarminClient` it built.
- A new `syncLaps` fetches the `splits` endpoint for running activities whose
  `laps_synced_at` is NULL.
- A new `runRunningCoach` stage calls `syncLaps` and records its outcome.
- `runMorningPlanner` calls the stage between the freshness gate and the Morning Coach,
  and the stage can never fail the run.
- Every write runs under the owner's own session and RLS.
- The plan generator, the Running tab and the review agent belong to Waves 2–4, and each
  gets its own plan.

**Tech Stack:** Next.js 16 App Router, TypeScript strict, Supabase (Postgres + RLS,
`@supabase/supabase-js`), vitest, `garmin-auth` 0.7.x (already installed), date-fns.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §2, the decisions;
- §3, the architecture and time budget;
- §4, Garmin;
- §5, the data model;
- §11, statuses;
- §12, security.

This plan implements §14 steps 0 and 1 of that spec. Planner 2.0's spec
(`docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md`) is background for the
morning job this plan extends.

## Global Constraints

**Branch and order**
- Branch `running-plan`, cut from `main` at `b28941f`.
- Tasks run serially, one worker, in order.
- Task 1 is a throwaway spike on its own branch. Only its findings note and its fixtures
  return to `running-plan`.

**Gate after Task 1.** If the `splits` endpoint does not return `lapDTOs` from Vercel's IP
addresses, stop and report: Wave 1's premise fails. Two other failures don't stop the plan,
but they change its scope:
- **Race predictor fails:** drop its parts from Tasks 2, 4 and 5.
- **Workout writes fail:** Wave 4 is infeasible. Record it, and the owner decides about
  Wave 4 later.

**UI rules.** This wave has no UI. Mobile-first rules apply from Wave 2.

**Code rules**
- TypeScript strict. No `any` without a comment explaining the third-party type issue.
- **No new dependencies.** `garmin-auth` already exports `ACTIVITY_DETAIL_ENDPOINTS.splits`,
  `DAILY_ENDPOINTS.race_predictions`, and `GarminClient.post` / `delete`.

**Migrations**
- Idempotent: `CREATE TABLE IF NOT EXISTS`, `ADD COLUMN IF NOT EXISTS`, `CREATE INDEX IF NOT
  EXISTS`, and `DROP POLICY IF EXISTS` before every `CREATE POLICY`.
- They go in `supabase/migrations/`. **Never edit an applied migration.**
- Every new table has: RLS enabled; four ownership policies on `auth.uid() = user_id`;
  `GRANT` to `authenticated` and `service_role`; `REVOKE ALL FROM anon`; a header comment
  stating its RLS intent; and rows in `src/utils/ownership-rls.test.ts`.

**Data access**
- Every write takes `user_id` from the authenticated session, never from a body.
- Every update or delete by id also filters on `user_id`.
- **Nothing logged contains a token, an email, a Garmin payload, laps or HR.** Log a step name
  and a status code.

**Local stack**
- Supabase ports are remapped: API `55321`, database `55322`.
- Start the stack with
  `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`.
- Docker Desktop must be running: check `docker ps` first. Every stack-backed suite
  **self-skips** while it is down, so a green run without Docker proves nothing.
- `psql` is not on PATH. Query through
  `docker exec supabase_db_Sport-tracker psql -U postgres -c "..."`.

**Production**
- **Never deploy to production.** Task 9 lists the migrations the owner applies. Applying
  them is a separate, human-approved action (AGENTS.md, "Migrations: deploying to
  production").
- `.env.local` points at the **production** Supabase project, so tests and checks run
  against the local stack only.

**Commits and review**
- Commit after every task with a message file: `git commit -F "${TMPDIR:-/tmp}/msg.txt"`.
- roborev reviews every commit. Check `node .claude/hooks/roborev-open-findings.mjs` before
  the PR.
- `.gitattributes` normalises line endings to LF on commit, so no manual CRLF conversion is
  needed for tracked text files.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `docs/superpowers/spikes/2026-11-19-running-plan-garmin.md` (new) | Spike findings: lap fields, running sport keys, race-predictor shape, the HR endpoint, workout writes, backfill size | 1 |
| `src/utils/garmin/__fixtures__/splits-outdoor.json`, `splits-treadmill.json`, `race-predictions.json` (new) | Scrubbed payloads used by this wave's golden tests | 1 |
| `src/utils/garmin/__fixtures__/splits-structured.json`, `splits-4x4.json`, `splits-3x10.json`, `hr-settings.json`, `workout-accepted.json` (new, where they exist) | Scrubbed payloads Waves 2–4 need | 1 |
| `supabase/migrations/20261119000000_garmin_activity_laps.sql` (new) | One row per lap, with a composite FK to `garmin_activities` | 2 |
| `supabase/migrations/20261119000100_garmin_activities_lap_stamps.sql` (new) | `laps_synced_at`, `reviewed_at`, and the queue index | 2 |
| `supabase/migrations/20261119000200_garmin_daily_metrics_race_predictions.sql` (new) | Three race-predictor columns | 2 |
| `supabase/migrations/20261119000300_running_reviews.sql` (new) | One row per Running Coach stage run | 2 |
| `src/utils/ownership-rls.test.ts` | Two new tables in the ownership matrix; composite-FK and cascade tests | 3 |
| `src/utils/garmin/sports.ts` (new) | `RUNNING_SPORTS`, `TREADMILL_SPORTS`, `isRunningSport`, `isTreadmillSport` | 4 |
| `src/utils/garmin/sports.test.ts` (new) | Sport-key tests | 4 |
| `src/utils/garmin/types.ts` | `LapRow`; the race-predictor columns on `DailyMetricsRow` | 4 |
| `src/utils/garmin/mapping.ts` | `mapLaps`, `mapRacePredictions`, the `racePredictions` payload, `withoutFailedEndpoints(…, notFetched)`, a `Z`-tolerant `gmtToIso` | 4 |
| `src/utils/garmin/mapping.test.ts` | Golden tests for the new mappers | 4 |
| `src/utils/garmin/client.ts` | `errorStatus`, moved from `sync.ts` and exported | 5 |
| `src/utils/garmin/sync.ts` | Race predictor for today only; returns `client` on `synced` | 5 |
| `src/utils/garmin/sync.test.ts` | Race-predictor tests; the client is returned | 5 |
| `src/utils/planner/agent/run.test.ts` | `synced` mocks carry a `client` (Task 5); stage tests (Task 8) | 5, 8 |
| `src/utils/garmin/laps.ts` (new) | `syncLaps` and `LAP_SYNC_LIMIT` | 6 |
| `src/utils/garmin/laps.test.ts` (new) | Stubbed Garmin, real local database | 6 |
| `src/utils/running/coach/run.ts` (new) | `runRunningCoach`, `LAP_SYNC_SLICE_MS`, the status vocabulary | 7 |
| `src/utils/running/coach/run.test.ts` (new) | Stage tests against the local database | 7 |
| `src/utils/planner/agent/run.ts` | `PlannerDeps.runningCoach`; the stage called after the freshness gate | 8 |
| `AGENTS.md` | The project-structure tree gains `utils/running/coach/` | 9 |

---

### Task 1: Spike — laps, race predictor, HR and workout writes from Vercel (throwaway)

The spec's §14 step 0. Everything built here is deleted except the findings note and the
scrubbed fixtures.

**The owner is in the loop twice:**
1. Checking that the Preview environment can decrypt the stored Garmin credential.
2. Opening four probe URLs while signed in. The fourth creates a test workout on their Garmin
   account and deletes it again.

**Files:**
- Create (throwaway, on branch `spike/running-plan-garmin`): `src/app/api/spike/running/route.ts`
- Create (kept): `docs/superpowers/spikes/2026-11-19-running-plan-garmin.md`
- Create (kept): the fixture files listed in the File Structure table.

**Interfaces:**
- Produces:
  - the fixtures Task 4's golden tests import (`splits-outdoor.json`, `splits-treadmill.json`,
    `race-predictions.json`);
  - the findings note, which Task 4 reads for field paths and Task 9 for the backfill hand-over;
  - the optional fixtures, which later waves' plans import.

- [ ] **Step 1: Create the spike branch**

```bash
git checkout -b spike/running-plan-garmin running-plan
```

- [ ] **Step 2: Write the throwaway probe route**

`src/app/api/spike/running/route.ts`:

- **Auth:** it requires a signed-in full-tier session.
- **Credential:** it uses the owner's **stored** Garmin credential, the same one the morning
  job uses, through `SupabaseTokenStore`.
- **Tokens:** it writes the tokens back in a `finally` block, so a rotated refresh token is
  never lost.

That last point matters: losing a rotated refresh token would disconnect the production
morning job.

```ts
import { NextResponse } from 'next/server'
import { GarminClient } from 'garmin-auth/client'
import { ACTIVITY_DETAIL_ENDPOINTS, DAILY_ENDPOINTS, buildRequest } from 'garmin-auth/endpoints'
import { createClient } from '@/utils/supabase/server'
import { getMyTier } from '@/utils/profile/get-tier'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { fetchDisplayName } from '@/utils/garmin/client'

export const runtime = 'nodejs'
export const maxDuration = 120

type Spec = Parameters<typeof buildRequest>[0]
type Ctx = Parameters<typeof buildRequest>[1]

async function attempt(name: string, run: () => Promise<unknown>) {
    const started = Date.now()
    try {
        const data = await run()
        return { name, ok: true, ms: Date.now() - started, data }
    } catch (err) {
        return { name, ok: false, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) }
    }
}

function getSpec(client: GarminClient, spec: Spec, ctx: Ctx) {
    const { url, params } = buildRequest(spec, ctx)
    const query = params
        ? '?' + new URLSearchParams(Object.entries(params).map(([k, v]) => [k, String(v)])).toString()
        : ''
    return client.connectapi<unknown>(`${url}${query}`)
}

/**
 * A best guess at a minimal structured running workout, modelled on
 * python-garminconnect's workout models. If Garmin rejects it, the error body
 * goes in the findings note and the note records the payload that was accepted.
 */
const SPIKE_WORKOUT = {
    workoutName: 'ST · spike test',
    sportType: { sportTypeId: 1, sportTypeKey: 'running' },
    workoutSegments: [{
        segmentOrder: 1,
        sportType: { sportTypeId: 1, sportTypeKey: 'running' },
        workoutSteps: [
            { type: 'ExecutableStepDTO', stepOrder: 1, stepType: { stepTypeId: 1, stepTypeKey: 'warmup' },
              endCondition: { conditionTypeId: 2, conditionTypeKey: 'time' }, endConditionValue: 300,
              targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' } },
            { type: 'RepeatGroupDTO', stepOrder: 2, stepType: { stepTypeId: 6, stepTypeKey: 'repeat' },
              numberOfIterations: 2, smartRepeat: false,
              workoutSteps: [
                  { type: 'ExecutableStepDTO', stepOrder: 3, stepType: { stepTypeId: 3, stepTypeKey: 'interval' },
                    endCondition: { conditionTypeId: 2, conditionTypeKey: 'time' }, endConditionValue: 240,
                    targetType: { workoutTargetTypeId: 4, workoutTargetTypeKey: 'heart.rate.zone' },
                    targetValueOne: 170, targetValueTwo: 180 },
                  { type: 'ExecutableStepDTO', stepOrder: 4, stepType: { stepTypeId: 4, stepTypeKey: 'recovery' },
                    endCondition: { conditionTypeId: 2, conditionTypeKey: 'time' }, endConditionValue: 180,
                    targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' } },
              ] },
            { type: 'ExecutableStepDTO', stepOrder: 5, stepType: { stepTypeId: 3, stepTypeKey: 'interval' },
              endCondition: { conditionTypeId: 3, conditionTypeKey: 'distance' }, endConditionValue: 1000,
              targetType: { workoutTargetTypeId: 6, workoutTargetTypeKey: 'pace.zone' },
              targetValueOne: 3.704, targetValueTwo: 3.571 },
            { type: 'ExecutableStepDTO', stepOrder: 6, stepType: { stepTypeId: 2, stepTypeKey: 'cooldown' },
              endCondition: { conditionTypeId: 2, conditionTypeKey: 'time' }, endConditionValue: 300,
              targetType: { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' } },
        ],
    }],
}

export async function GET(request: Request) {
    const supabase = await createClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
    if ((await getMyTier()) !== 'full') return NextResponse.json({ error: 'Forbidden' }, { status: 403 })

    const store = new SupabaseTokenStore(supabase, user.id)
    const tokens = await store.load()
    if (!tokens) return NextResponse.json({ error: 'No Garmin credential' }, { status: 409 })
    const client = new GarminClient()
    client.loads(tokens)
    const refreshBefore = client.di_refresh_token

    const params = new URL(request.url).searchParams
    const probe = params.get('probe') ?? 'profile'
    const today = new Date().toISOString().slice(0, 10)
    const results: unknown[] = []

    try {
        const display = await fetchDisplayName(client)

        if (probe === 'history') {
            const counts: Record<string, number> = {}
            const running: Record<string, unknown>[] = []
            let oldest: string | null = null
            for (let page = 0; page < 30; page++) {
                const query = new URLSearchParams({ startDate: '2010-01-01', endDate: today, start: String(page * 100), limit: '100' })
                const list = await client.connectapi<unknown>(`/activitylist-service/activities/search/activities?${query.toString()}`)
                if (!Array.isArray(list) || list.length === 0) break
                for (const item of list as Record<string, unknown>[]) {
                    const type = (item.activityType as Record<string, unknown> | undefined)?.typeKey
                    const key = typeof type === 'string' ? type : 'unknown'
                    counts[key] = (counts[key] ?? 0) + 1
                    const started = typeof item.startTimeGMT === 'string' ? item.startTimeGMT : null
                    if (started && (oldest === null || started < oldest)) oldest = started
                    if (key.includes('run')) {
                        running.push({
                            id: item.activityId, started, typeKey: key, name: item.activityName,
                            km: typeof item.distance === 'number' ? Math.round(item.distance / 100) / 10 : null,
                            min: typeof item.duration === 'number' ? Math.round(item.duration / 60) : null,
                            lapCount: item.lapCount ?? null,
                        })
                    }
                }
            }
            results.push({ name: 'history', counts, oldest, runningCount: running.length, running })
        }

        if (probe === 'splits') {
            const aids = (params.get('aids') ?? '').split(',').map(s => s.trim()).filter(Boolean)
            for (const aid of aids) {
                results.push(await attempt(`splits ${aid}`, () => getSpec(client, ACTIVITY_DETAIL_ENDPOINTS.splits, { aid })))
            }
        }

        if (probe === 'profile') {
            results.push(await attempt('race_predictions', () => getSpec(client, DAILY_ENDPOINTS.race_predictions, { display, cdate: today })))
            for (const path of [
                '/biometric-service/heartRateZones',
                '/biometric-service/biometric/latestLactateThreshold',
                '/userprofile-service/userprofile/user-settings',
            ]) {
                results.push(await attempt(path, () => client.connectapi<unknown>(path)))
            }
        }

        if (probe === 'workout') {
            const created = await attempt('workout create', () => client.post<unknown>('/workout-service/workout', SPIKE_WORKOUT))
            results.push(created)
            const id = created.ok ? (created.data as { workoutId?: number } | null)?.workoutId : undefined
            if (typeof id === 'number') {
                const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
                results.push(await attempt('workout schedule', () => client.post<unknown>(`/workout-service/schedule/${id}`, { date: tomorrow })))
                results.push(await attempt('workout delete', () => client.delete<unknown>(`/workout-service/workout/${id}`)))
            }
        }
    } catch (err) {
        results.push({ name: 'socialProfile', ok: false, error: err instanceof Error ? err.message : String(err) })
    } finally {
        // The stored credential is the production morning job's. A refresh here can rotate
        // the refresh token, and losing it would disconnect that job.
        await store.save(client.dumps())
    }

    return NextResponse.json({ probe, refreshTokenRotated: client.di_refresh_token !== refreshBefore, results })
}
```

Checks before pushing:

```bash
npx tsc --noEmit -p tsconfig.json
npm run lint
```

Expected: both pass.

- [ ] **Step 3: Push the branch and let Vercel build a preview**

```bash
git add src/app/api/spike/running/route.ts
printf 'spike(running): throwaway probe route for laps, race predictor, HR and workouts\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
git push -u origin spike/running-plan-garmin
```

- [ ] **Step 4: Owner — check the preview's environment**

In Vercel → Project → Settings → Environment Variables, the **Preview** environment needs two
variables:
- `TOKEN_ENCRYPTION_KEY`, with the same value as Production, so the stored credential can be
  decrypted;
- the production `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, so the
  owner can sign in with their real account.

If `TOKEN_ENCRYPTION_KEY` is missing from Preview, add it **for this spike only**, redeploy
the preview, and note in the findings that it must be removed again (Task 9).

**Call the probes outside 08:00–13:00 local time,** so the probe and the morning job can't
refresh the same token at the same moment.

- [ ] **Step 5: Owner — run the four probes**

Sign in on the preview URL, then open each URL and save its JSON response to the scratchpad:

1. `https://<preview-host>/api/spike/running?probe=history`. From its `running` list, pick the
   activity ids for:
   - (a) a recent outdoor run;
   - (b) a treadmill run;
   - (c) a run started from a structured Garmin workout, if any exists;
   - (d) a 4×4;
   - (e) a 3×10.

   For (d) and (e), prefer runs with a `lapCount` of 6 or more, which means manual laps.
2. `https://<preview-host>/api/spike/running?probe=splits&aids=<a>,<b>,<c>,<d>,<e>`, leaving
   out any that don't exist.
3. `https://<preview-host>/api/spike/running?probe=profile`
4. `https://<preview-host>/api/spike/running?probe=workout`. **This creates a workout named
   "ST · spike test" on the owner's Garmin account, schedules it for tomorrow and deletes
   it.** Afterwards, open Garmin Connect's calendar and confirm nothing was left behind. If
   the delete step failed, delete the workout there by hand.

If `workout create` fails, compare `SPIKE_WORKOUT` with the step and target constants in
python-garminconnect's `garminconnect/workout.py` (0.3.x), fix the payload, push, and run
probe 4 again. Two corrections at most; then record the failure.

- [ ] **Step 6: Write the findings note**

`docs/superpowers/spikes/2026-11-19-running-plan-garmin.md` must answer each of these with the
observed values:

1. **Laps from Vercel.**
   - Did `splits` return 200 with a `lapDTOs` array for every probed activity? Give a table:
     activity kind → status → lap count → milliseconds.
   - Give the JSON path of every field `mapLaps` reads: `lapIndex`, `startTimeGMT` (and its
     exact string format), `duration`, `movingDuration`, `distance`, `averageSpeed`,
     `averageHR`, `maxHR`, `averageRunCadence` (and whether it is steps per minute),
     `elevationGain`, `elevationLoss`, `averagePower`, `intensityType` (and the values seen),
     `wktStepIndex`.
   - Note which fields are absent on the treadmill run.
2. **Running sport keys.** Every `typeKey` containing "run", with its count. Which of these
   are treadmill runs? Compare against the spec's initial `RUNNING_SPORTS` list (§4.1) and
   list any additions or removals.
3. **Backfill size.** The total number of activities, the number of runs, the oldest
   `startTimeGMT`, and whether 30 pages of 100 reached the end of the history.
4. **Race predictor.** The status; whether the payload is an object or an array; the field
   names for 5K, 10K and the half; and the unit (seconds expected).
5. **Heart rate.** Which of the three candidate endpoints returned max HR, resting HR, LTHR
   or zones, with their paths. This feeds Wave 2 (spec §4.4).
6. **Workout writes** (Wave 4's feasibility).
   - The status of create, schedule and delete.
   - The accepted payload, or the error bodies.
   - Whether the HR-range target (`heart.rate.zone` with bpm values) and the pace target were
     accepted as written.
7. **Tokens.** Whether `refreshTokenRotated` was ever true, and the confirmation that the
   morning job still synced the next morning.
8. **Shapes.** Whether the 4×4 and 3×10 runs have manual laps, with their lap durations.
   This feeds `detectSessionShape` in Wave 3.

- [ ] **Step 7: Write the scrubbed fixtures**

Copy each payload into `src/utils/garmin/__fixtures__/<name>.json`, then scrub it: replace
activity ids, `activityName`, device ids, user ids and GPS coordinates with placeholders, and
round every other measurement to a nearby round number.

**Then set these exact values.** Task 4's tests assert them:

- **`splits-outdoor.json`, lap 1:**
  - `lapIndex: 1`
  - `startTimeGMT` set to 2026-11-10 06:00:00 UTC, **in the exact string format the real
    payload uses**
  - `duration: 330.0`, `movingDuration: 328.0`, `distance: 1000.0`, `averageSpeed: 3.03`
  - `averageHR: 142`, `maxHR: 151`, `averageRunCadence: 168.0`
  - `elevationGain: 4.0`, `elevationLoss: 3.0`, `averagePower: 245`
  - `intensityType: "ACTIVE"`
  - no `wktStepIndex`

  Keep at least three laps.
- **`splits-treadmill.json`, lap 1:**
  - `lapIndex: 1`
  - `duration: 360.0`, `movingDuration: 360.0`, `distance: 1000.0`, `averageSpeed: 2.778`
  - `averageHR: 138`, `maxHR: 145`, `averageRunCadence: 164.0`

  Remove `elevationGain`, `elevationLoss` and `averagePower` from lap 1 even if the real
  payload has them; the test pins that missing fields map to `null`.
- **`race-predictions.json`:** keep the real shape, with `time5K: 1500`, `time10K: 3150`,
  `timeHalfMarathon: 7020` and `timeMarathon: 14700`, under the real field names.
- **Optional fixtures**, scrubbed the same way, for later waves: `splits-structured.json`,
  `splits-4x4.json`, `splits-3x10.json`, `hr-settings.json` (max HR 190, resting 50, LTHR 172
  where present), and `workout-accepted.json` (the payload Garmin accepted).

If a field path in the note differs from the expected one, the fixture keeps the real path.
Task 4 then reads that path.

- [ ] **Step 8: Bring only the note and fixtures back, then delete the spike**

The findings commit **only adds** the note and fixtures. If it also deleted the probe route,
cherry-picking it onto `running-plan`, where the route never existed, would conflict. The
route disappears with the spike branch.

```bash
git add docs/superpowers/spikes/2026-11-19-running-plan-garmin.md src/utils/garmin/__fixtures__
printf 'docs(running): record the Garmin spike findings and scrubbed fixtures\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
git checkout running-plan
git cherry-pick spike/running-plan-garmin
git push origin --delete spike/running-plan-garmin
git branch -D spike/running-plan-garmin
```

`git log --stat -1` on `running-plan` must list only the note and fixture files.

- [ ] **Step 9: Gate**

Act on the findings:

| Finding | Action |
|---|---|
| Item 1 is a failure | **Stop** and report to the owner. Wave 1's premise fails. |
| Item 4 is a failure | Skip the race-predictor parts of Tasks 2, 4 and 5: the `20261119000200` migration, `mapRacePredictions`, and the `racePredictions` endpoint. Continue. |
| Item 6 is a failure | Note "Wave 4 infeasible as specified" in the hand-over (Task 9). Continue. |
| Item 2 changes the sport list | Task 4 uses the list from the note. |

---

### Task 2: Migrations — two new tables, two extended tables

**Files:**
- Create: `supabase/migrations/20261119000000_garmin_activity_laps.sql`
- Create: `supabase/migrations/20261119000100_garmin_activities_lap_stamps.sql`
- Create: `supabase/migrations/20261119000200_garmin_daily_metrics_race_predictions.sql`
- Create: `supabase/migrations/20261119000300_running_reviews.sql`

**Interfaces:**
- Produces, for every later task:
  - `garmin_activity_laps`, with columns exactly as in spec §5.1;
  - `garmin_activities.laps_synced_at` and `garmin_activities.reviewed_at`;
  - `garmin_daily_metrics.race_pred_5k_seconds`, `race_pred_10k_seconds` and
    `race_pred_half_seconds`;
  - `running_reviews`, whose `status` CHECK allows `no_plan`, `nothing_to_review`,
    `skipped_budget`, `done`, `failed_retryable` and `failed_final`.

- [ ] **Step 1: Write `20261119000000_garmin_activity_laps.sql`**

```sql
-- garmin_activity_laps: one row per lap of a Garmin activity. Filled by the
-- Running Coach stage's lap sync and by the one-time history backfill
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §4.2, §4.5, §5.1).
--
-- RLS intent: ownership-based; written by the lap sync under the user's own
-- session, read by the Running Coach under the same. The composite foreign key
-- also stops a lap of one user from pointing at another user's activity: the
-- pair (user_id, garmin_activity_id) must exist in garmin_activities as one row.

CREATE TABLE IF NOT EXISTS public.garmin_activity_laps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    garmin_activity_id BIGINT NOT NULL,
    lap_index INTEGER NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE,
    duration_seconds NUMERIC(8, 1),
    moving_seconds NUMERIC(8, 1),
    distance_m NUMERIC(8, 1),
    avg_speed_mps NUMERIC(6, 3),
    avg_hr INTEGER,
    max_hr INTEGER,
    avg_cadence INTEGER,
    elevation_gain_m NUMERIC(6, 1),
    elevation_loss_m NUMERIC(6, 1),
    avg_power INTEGER,
    intensity_type TEXT,
    wkt_step_index INTEGER,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    fetched_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (user_id, garmin_activity_id, lap_index),
    CONSTRAINT garmin_activity_laps_activity_fkey
        FOREIGN KEY (user_id, garmin_activity_id)
        REFERENCES public.garmin_activities (user_id, garmin_activity_id)
        ON DELETE CASCADE
);

ALTER TABLE public.garmin_activity_laps ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activity_laps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activity_laps TO service_role;
REVOKE ALL ON public.garmin_activity_laps FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can view their own Garmin laps"
    ON public.garmin_activity_laps FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can insert their own Garmin laps"
    ON public.garmin_activity_laps FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can update their own Garmin laps"
    ON public.garmin_activity_laps FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can delete their own Garmin laps"
    ON public.garmin_activity_laps FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 2: Write `20261119000100_garmin_activities_lap_stamps.sql`**

```sql
-- garmin_activities gains two stamps for the running plan
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.2):
--   laps_synced_at  NULL = the lap sync has not fetched this activity's laps yet
--   reviewed_at     NULL = the Running Coach has not reviewed this run yet
-- The activity sync's upsert never names either column, and a PostgREST
-- merge-duplicates upsert leaves unnamed columns alone, so re-syncing the
-- activity list never resets them.
--
-- RLS intent: unchanged. The table's four ownership policies cover the new
-- columns; nothing here adds a grant or a policy.

ALTER TABLE public.garmin_activities ADD COLUMN IF NOT EXISTS laps_synced_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.garmin_activities ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

-- The lap sync's queue: a user's activities without laps, newest first.
CREATE INDEX IF NOT EXISTS garmin_activities_laps_pending_idx
    ON public.garmin_activities (user_id, started_at DESC)
    WHERE laps_synced_at IS NULL;
```

- [ ] **Step 3: Write `20261119000200_garmin_daily_metrics_race_predictions.sql`**

```sql
-- garmin_daily_metrics gains Garmin's race predictor, in whole seconds
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §4.3). The sync
-- fetches it for today only; yesterday's row keeps whatever an earlier
-- morning stored.
--
-- RLS intent: unchanged. The table's four ownership policies cover the new
-- columns.

ALTER TABLE public.garmin_daily_metrics ADD COLUMN IF NOT EXISTS race_pred_5k_seconds INTEGER;
ALTER TABLE public.garmin_daily_metrics ADD COLUMN IF NOT EXISTS race_pred_10k_seconds INTEGER;
ALTER TABLE public.garmin_daily_metrics ADD COLUMN IF NOT EXISTS race_pred_half_seconds INTEGER;
```

- [ ] **Step 4: Write `20261119000300_running_reviews.sql`**

```sql
-- running_reviews: one row per run of the Running Coach stage of the morning
-- job (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.1, §11).
-- Wave 1 writes only 'no_plan' rows (laps synced, no plan yet); the full
-- status vocabulary is fixed here so later waves add no constraint change.
--
-- RLS intent: ownership-based; written by the stage under the user's own
-- session (bearer route or cookie session), read by the Running tab under the
-- same. The brief, signals and output are health data and live here under RLS
-- and nowhere else.

CREATE TABLE IF NOT EXISTS public.running_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    planner_run_id UUID REFERENCES public.planner_runs(id) ON DELETE SET NULL,
    run_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN (
        'no_plan', 'nothing_to_review', 'skipped_budget', 'done', 'failed_retryable', 'failed_final'
    )),
    activities JSONB NOT NULL DEFAULT '[]'::jsonb,
    signals JSONB,
    brief JSONB,
    output JSONB,
    violations JSONB,
    applied JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary TEXT,
    warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    error TEXT,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS running_reviews_user_date_idx
    ON public.running_reviews (user_id, run_date DESC, started_at DESC);

ALTER TABLE public.running_reviews ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_reviews TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_reviews TO service_role;
REVOKE ALL ON public.running_reviews FROM anon;

DROP POLICY IF EXISTS "Users can view their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can view their own running reviews"
    ON public.running_reviews FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can insert their own running reviews"
    ON public.running_reviews FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can update their own running reviews"
    ON public.running_reviews FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can delete their own running reviews"
    ON public.running_reviews FOR DELETE
    USING (auth.uid() = user_id);
```

- [ ] **Step 5: Replay every migration from scratch**

```bash
docker ps --format '{{.Names}}' | grep -c Sport-tracker
npx supabase db reset
```

Expected:
- The first command prints a non-zero count. If it prints 0, start Docker Desktop and the
  stack first (see Global Constraints).
- The reset finishes with no error and lists all four new files.

- [ ] **Step 6: Prove the schema and the idempotence**

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "\d public.garmin_activity_laps" | grep -E "garmin_activity_laps_activity_fkey|lap_index"
docker exec supabase_db_Sport-tracker psql -U postgres -c "select column_name from information_schema.columns where table_name = 'garmin_activities' and column_name in ('laps_synced_at','reviewed_at') order by 1"
for f in supabase/migrations/2026111900*.sql; do docker exec -i supabase_db_Sport-tracker psql -U postgres -v ON_ERROR_STOP=1 -q < "$f" || echo "NOT IDEMPOTENT: $f"; done
```

Expected:
- The first command shows the FK constraint and the `lap_index` column.
- The second lists `laps_synced_at` and `reviewed_at`.
- The loop prints no `NOT IDEMPOTENT` line. Each file applies a second time without error.

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261119000000_garmin_activity_laps.sql supabase/migrations/20261119000100_garmin_activities_lap_stamps.sql supabase/migrations/20261119000200_garmin_daily_metrics_race_predictions.sql supabase/migrations/20261119000300_running_reviews.sql
printf 'feat(running): laps table, activity stamps, race predictor columns, running_reviews\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 3: The ownership RLS suite covers both new tables

**Files:**
- Modify: `src/utils/ownership-rls.test.ts`

**Interfaces:**
- Consumes: Task 2's tables.
- Produces: `garmin_activity_laps` and `running_reviews` in `OWNED_TABLES`, which AGENTS.md
  multi-user rule 1 requires.

- [ ] **Step 1: Add the two tables to the matrix**

In `src/utils/ownership-rls.test.ts`:

1. Replace each of the three occurrences of `fifteen` with `seventeen`: lines 42, 46 and 57.
2. Extend `OWNED_TABLES`:

```ts
const OWNED_TABLES = [
    'sessions', 'activity_types', 'weekly_goals', 'weight_logs', 'gym_logs',
    'home_logs', 'planned_sessions', 'google_calendar_credentials',
    'planner_settings', 'profiles', 'push_subscriptions',
    'garmin_credentials', 'garmin_daily_metrics', 'garmin_activities', 'planner_runs',
    'garmin_activity_laps', 'running_reviews',
] as const
```

3. Add to `TOUCH`, after `planner_runs`:

```ts
    garmin_activity_laps: { avg_hr: 199 },
    running_reviews: { summary: 'HACKED' },
```

4. Directly after the `planner_runs` comment line above `OWNED_TABLES`, add one comment line:
   `// garmin_activity_laps and running_reviews arrived with the running plan's Wave 1.`

- [ ] **Step 2: Build the fixture rows**

In `beforeAll`, directly after `await insertOwnedRow('planner_runs', { … })`, add user A's rows.
The lap points at A's activity, `stamp`, which the `garmin_activities` fixture just created:

```ts
        await insertOwnedRow('garmin_activity_laps', {
            user_id: userAId,
            garmin_activity_id: stamp,
            lap_index: 1,
            distance_m: 1000,
        })
        await insertOwnedRow('running_reviews', {
            user_id: userAId,
            run_date: '2026-01-10',
            status: 'no_plan',
        })
```

After `bWrite.planner_runs = …`, add user B's rows. B's lap needs a parent activity that
outlives the `garmin_activities` owner-write test, which inserts and then deletes its own
row. So the service role creates a dedicated one first:

```ts
        // B's lap needs a parent activity of B's own that no other test deletes.
        const bLapParent = await admin.from('garmin_activities').insert({
            user_id: userBId, garmin_activity_id: stamp + 3, started_at: '2026-02-04T07:00:00Z',
        })
        expect(bLapParent.error).toBeNull()
        bWrite.garmin_activity_laps = {
            user_id: userBId, garmin_activity_id: stamp + 3, lap_index: 1, distance_m: 1000,
        }
        bWrite.running_reviews = { user_id: userBId, run_date: '2026-02-02', status: 'no_plan' }
```

After `anonWrite.planner_runs = …`, add:

```ts
        anonWrite.garmin_activity_laps = {
            user_id: userAId, garmin_activity_id: stamp, lap_index: 99,
        }
        anonWrite.running_reviews = { user_id: userAId, run_date: '2026-03-03', status: 'no_plan' }
```

- [ ] **Step 3: Add the composite-FK and cascade tests**

Next to the existing `PG_PERMISSION_DENIED` constant, add:

```ts
const PG_FOREIGN_KEY_VIOLATION = '23503'
```

Directly before the `// ─── 20260820010000: the sessions_own_activity_type trigger` comment,
add:

```ts
    // ─── 20261119000000: garmin_activity_laps' composite foreign key ──────
    //
    // The FK is on (user_id, garmin_activity_id), not on the activity id alone.
    // A lap that claims its own user_id but points at another user's activity
    // therefore has no parent row and fails on the constraint. This is the
    // check RLS alone cannot make, because the lap's own user_id is the
    // caller's.

    describe('garmin_activity_laps composite foreign key', () => {
        it('rejects a lap that points at another user\'s activity', async () => {
            requireFixture('garmin_activities')
            const { error } = await userB.from('garmin_activity_laps').insert({
                user_id: userBId, garmin_activity_id: stamp, lap_index: 7,
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('deletes an activity\'s laps with the activity', async () => {
            const parent = await admin.from('garmin_activities').insert({
                user_id: userBId, garmin_activity_id: stamp + 4, started_at: '2026-02-05T07:00:00Z',
            })
            expect(parent.error).toBeNull()
            const lap = await userB.from('garmin_activity_laps')
                .insert({ user_id: userBId, garmin_activity_id: stamp + 4, lap_index: 1 })
                .select('id').single()
            expect(lap.error).toBeNull()

            const deleted = await userB.from('garmin_activities').delete()
                .eq('user_id', userBId).eq('garmin_activity_id', stamp + 4)
            expect(deleted.error).toBeNull()

            const after = await admin.from('garmin_activity_laps').select('id').eq('id', lap.data!.id)
            expect(after.data).toEqual([])
        })
    })
```

- [ ] **Step 4: Run the suite**

```bash
docker ps --format '{{.Names}}' | grep -c Sport-tracker
npx vitest run src/utils/ownership-rls.test.ts
```

Expected:
- A non-zero container count.
- Every test passes, including the generated `garmin_activity_laps` and `running_reviews`
  blocks and both new FK tests.
- **No test is skipped.** A skipped suite means the stack is down.

- [ ] **Step 5: Commit**

```bash
git add src/utils/ownership-rls.test.ts
printf 'test(running): ownership matrix covers garmin_activity_laps and running_reviews\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 4: Pure mappers — running sports, laps, race predictor

**Files:**
- Create: `src/utils/garmin/sports.ts`, `src/utils/garmin/sports.test.ts`
- Modify: `src/utils/garmin/types.ts`, `src/utils/garmin/mapping.ts`, `src/utils/garmin/mapping.test.ts`

**Interfaces:**
- Consumes: Task 1's fixtures and the field paths in its findings note.
- Produces:
  - `RUNNING_SPORTS: readonly string[]`
  - `TREADMILL_SPORTS: readonly string[]`
  - `isRunningSport(sport: string | null): boolean`
  - `isTreadmillSport(sport: string | null): boolean`
  - `type LapRow`
  - `mapLaps(userId: string, garminActivityId: number, payload: unknown, fetchedAt: string): LapRow[]`
  - `mapRacePredictions(payload: unknown): RacePredictionColumns`
  - `type RacePredictionColumns`
  - `DailyPayloads.racePredictions?: unknown`
  - `withoutFailedEndpoints(row, failed, notFetched?)`

  `mapDailyMetrics` also fills the three `race_pred_*` columns.

- [ ] **Step 1: Write the failing sports test**

`src/utils/garmin/sports.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { RUNNING_SPORTS, TREADMILL_SPORTS, isRunningSport, isTreadmillSport } from './sports'

describe('running sports', () => {
    it('counts every running typeKey, outdoor and indoor', () => {
        for (const sport of ['running', 'treadmill_running', 'indoor_running', 'trail_running', 'track_running', 'virtual_run']) {
            expect(isRunningSport(sport), sport).toBe(true)
        }
    })

    it('does not count other sports or a missing key', () => {
        expect(isRunningSport('strength_training')).toBe(false)
        expect(isRunningSport('cycling')).toBe(false)
        expect(isRunningSport(null)).toBe(false)
    })

    it('treats only indoor running as treadmill', () => {
        expect(isTreadmillSport('treadmill_running')).toBe(true)
        expect(isTreadmillSport('indoor_running')).toBe(true)
        expect(isTreadmillSport('running')).toBe(false)
        expect(isTreadmillSport(null)).toBe(false)
    })

    it('keeps every treadmill sport inside the running list', () => {
        for (const sport of TREADMILL_SPORTS) expect(RUNNING_SPORTS).toContain(sport)
    })
})
```

If the findings note (item 2) changed the list, change the first test's array to the note's
list before going on.

- [ ] **Step 2: Run it to see it fail**

Run: `npx vitest run src/utils/garmin/sports.test.ts`
Expected: FAIL, because `./sports` cannot be resolved.

- [ ] **Step 3: Write `sports.ts`**

```ts
/**
 * Garmin activityType.typeKeys that count as running (running plan spec §4.1),
 * pinned against the owner's history by the spike
 * (docs/superpowers/spikes/2026-11-19-running-plan-garmin.md §2).
 */
export const RUNNING_SPORTS = [
    'running',
    'treadmill_running',
    'indoor_running',
    'trail_running',
    'track_running',
    'virtual_run',
] as const

/** Indoor running: pace from the watch is unreliable, HR carries the judgement (spec §7.3). */
export const TREADMILL_SPORTS = ['treadmill_running', 'indoor_running'] as const

export function isRunningSport(sport: string | null): boolean {
    return sport !== null && (RUNNING_SPORTS as readonly string[]).includes(sport)
}

export function isTreadmillSport(sport: string | null): boolean {
    return sport !== null && (TREADMILL_SPORTS as readonly string[]).includes(sport)
}
```

If the note changed the list, use the note's list here.

- [ ] **Step 4: Run the sports test**

Run: `npx vitest run src/utils/garmin/sports.test.ts`
Expected: PASS, 4 tests.

- [ ] **Step 5: Add the row types**

In `src/utils/garmin/types.ts`, add three fields to `DailyMetricsRow`, between
`training_readiness` and `raw`:

```ts
    race_pred_5k_seconds: number | null
    race_pred_10k_seconds: number | null
    race_pred_half_seconds: number | null
```

Append this at the end of the file:

```ts
/** One garmin_activity_laps row as the lap sync writes it (running plan spec §5.1). */
export type LapRow = {
    user_id: string
    garmin_activity_id: number
    lap_index: number
    started_at: string | null
    duration_seconds: number | null
    moving_seconds: number | null
    distance_m: number | null
    avg_speed_mps: number | null
    avg_hr: number | null
    max_hr: number | null
    avg_cadence: number | null
    elevation_gain_m: number | null
    elevation_loss_m: number | null
    avg_power: number | null
    intensity_type: string | null
    wkt_step_index: number | null
    raw: Record<string, unknown>
    fetched_at: string
}
```

- [ ] **Step 6: Write the failing mapping tests**

In `src/utils/garmin/mapping.test.ts`:

1. Add two fixture imports next to the existing ones:

```ts
import splitsOutdoor from './__fixtures__/splits-outdoor.json'
import splitsTreadmill from './__fixtures__/splits-treadmill.json'
import racePredictions from './__fixtures__/race-predictions.json'
```

2. Extend the `./mapping` import to
   `{ mapActivities, mapDailyMetrics, mapLaps, mapRacePredictions, withoutFailedEndpoints, type DailyPayloads }`.
3. Append these tests to the file:

```ts
describe('mapLaps', () => {
    const outdoor = mapLaps('user-1', 4242, splitsOutdoor, FETCHED)
    const treadmill = mapLaps('user-1', 4343, splitsTreadmill, FETCHED)

    it('maps every lap of the payload', () => {
        expect(outdoor.length).toBe((splitsOutdoor as { lapDTOs: unknown[] }).lapDTOs.length)
        expect(outdoor.length).toBeGreaterThanOrEqual(3)
    })

    it('reads an outdoor lap\'s fields at the pinned paths', () => {
        expect(outdoor[0]).toMatchObject({
            user_id: 'user-1',
            garmin_activity_id: 4242,
            lap_index: 1,
            started_at: '2026-11-10T06:00:00.000Z',
            duration_seconds: 330,
            moving_seconds: 328,
            distance_m: 1000,
            avg_speed_mps: 3.03,
            avg_hr: 142,
            max_hr: 151,
            avg_cadence: 168,
            elevation_gain_m: 4,
            elevation_loss_m: 3,
            avg_power: 245,
            intensity_type: 'ACTIVE',
            wkt_step_index: null,
            fetched_at: FETCHED,
        })
    })

    it('maps a treadmill lap\'s missing elevation and power to null', () => {
        expect(treadmill[0]).toMatchObject({
            lap_index: 1,
            distance_m: 1000,
            avg_speed_mps: 2.778,
            avg_hr: 138,
            avg_cadence: 164,
            elevation_gain_m: null,
            elevation_loss_m: null,
            avg_power: null,
        })
    })

    it('keeps the raw lap', () => {
        expect(outdoor[0].raw).toEqual((splitsOutdoor as { lapDTOs: Record<string, unknown>[] }).lapDTOs[0])
    })

    it('returns nothing for a payload without laps', () => {
        expect(mapLaps('user-1', 1, { lapDTOs: [] }, FETCHED)).toEqual([])
        expect(mapLaps('user-1', 1, null, FETCHED)).toEqual([])
        expect(mapLaps('user-1', 1, { something: 'else' }, FETCHED)).toEqual([])
    })

    it('falls back to 1-based positions when lap indexes are missing or repeat', () => {
        const missing = mapLaps('user-1', 1, { lapDTOs: [{ distance: 1000 }, { distance: 1000 }] }, FETCHED)
        expect(missing.map(lap => lap.lap_index)).toEqual([1, 2])
        const repeated = mapLaps('user-1', 1, { lapDTOs: [{ lapIndex: 1 }, { lapIndex: 1 }, { lapIndex: 2 }] }, FETCHED)
        expect(repeated.map(lap => lap.lap_index)).toEqual([1, 2, 3])
    })

    it('reads wktStepIndex when the run came from a structured workout', () => {
        const [lap] = mapLaps('user-1', 1, { lapDTOs: [{ lapIndex: 1, wktStepIndex: 2, intensityType: 'INTERVAL' }] }, FETCHED)
        expect(lap.wkt_step_index).toBe(2)
        expect(lap.intensity_type).toBe('INTERVAL')
    })

    it('accepts a start time that already ends in Z', () => {
        const [lap] = mapLaps('user-1', 1, { lapDTOs: [{ lapIndex: 1, startTimeGMT: '2026-11-10T06:00:00.0Z' }] }, FETCHED)
        expect(lap.started_at).toBe('2026-11-10T06:00:00.000Z')
    })
})

describe('mapRacePredictions', () => {
    it('reads the 5K, 10K and half predictions in seconds', () => {
        expect(mapRacePredictions(racePredictions)).toEqual({
            race_pred_5k_seconds: 1500,
            race_pred_10k_seconds: 3150,
            race_pred_half_seconds: 7020,
        })
    })

    it('accepts the payload as an array and as nothing', () => {
        expect(mapRacePredictions([{ time5K: 1490 }])).toEqual({
            race_pred_5k_seconds: 1490, race_pred_10k_seconds: null, race_pred_half_seconds: null,
        })
        expect(mapRacePredictions(undefined)).toEqual({
            race_pred_5k_seconds: null, race_pred_10k_seconds: null, race_pred_half_seconds: null,
        })
    })

    it('lands on the daily row and its raw block', () => {
        const row = mapDailyMetrics('user-1', '2026-09-29', { racePredictions }, FETCHED)
        expect(row.race_pred_half_seconds).toBe(7020)
        expect(row.raw.race_predictions).toEqual(racePredictions)
    })
})

describe('withoutFailedEndpoints with endpoints that were not fetched', () => {
    const row = mapDailyMetrics('user-1', '2026-09-28', { sleep, hrv, readiness, trainingStatus, maxMetrics, userSummary }, FETCHED)

    it('drops a not-fetched endpoint\'s columns but keeps raw', () => {
        const payload = withoutFailedEndpoints(row, new Set<keyof DailyPayloads>(), new Set<keyof DailyPayloads>(['racePredictions']))
        expect(payload).not.toHaveProperty('race_pred_5k_seconds')
        expect(payload).not.toHaveProperty('race_pred_half_seconds')
        expect(payload).toHaveProperty('raw')
        expect(payload).toHaveProperty('sleep_score')
    })

    it('still drops raw when an endpoint failed', () => {
        const payload = withoutFailedEndpoints(row, new Set<keyof DailyPayloads>(['racePredictions']))
        expect(payload).not.toHaveProperty('race_pred_10k_seconds')
        expect(payload).not.toHaveProperty('raw')
    })
})
```

If `race-predictions.json` uses different field names (findings item 4), keep the expected
seconds and change only the array-form test's key to the real 5K field name.

- [ ] **Step 7: Run them to see them fail**

Run: `npx vitest run src/utils/garmin/mapping.test.ts`
Expected: FAIL, because `mapLaps` and `mapRacePredictions` are not exported. The existing tests
in the file still compile and run.

- [ ] **Step 8: Implement the mappers**

In `src/utils/garmin/mapping.ts`:

1. Extend the type import to `import type { ActivityRow, DailyMetricsRow, LapRow } from './types'`.
2. Add `racePredictions?: unknown` to `DailyPayloads`.
3. Replace `gmtToIso` with this version, which accepts a trailing `Z`:

```ts
/** "2026-09-27 05:12:34" or "2026-11-10T06:00:00.0" (GMT, with or without a Z) → ISO. Anything else → null. */
function gmtToIso(value: unknown): string | null {
    const text = str(value)
    if (!text) return null
    const normalised = text.replace(' ', 'T')
    const iso = normalised.endsWith('Z') ? normalised : `${normalised}Z`
    const ms = Date.parse(iso)
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null
}
```

4. Add after `mapActivities`:

```ts
export type RacePredictionColumns = Pick<
    DailyMetricsRow,
    'race_pred_5k_seconds' | 'race_pred_10k_seconds' | 'race_pred_half_seconds'
>

/** Garmin's latest race predictions → three whole-second columns (running plan spec §4.3). */
export function mapRacePredictions(payload: unknown): RacePredictionColumns {
    const source = Array.isArray(payload) ? payload[0] : payload
    return {
        race_pred_5k_seconds: int(get(source, ['time5K'])),
        race_pred_10k_seconds: int(get(source, ['time10K'])),
        race_pred_half_seconds: int(get(source, ['timeHalfMarathon'])),
    }
}

/**
 * Garmin's splits payload → one row per lap (running plan spec §4.2). Paths
 * pinned by the spike (docs/superpowers/spikes/2026-11-19-running-plan-garmin.md
 * §1). A lap without an index, or a payload whose indexes repeat, falls back
 * to 1-based positions for every lap: the upsert's unique key
 * (user_id, garmin_activity_id, lap_index) must never meet the same index twice
 * in one statement.
 */
export function mapLaps(userId: string, garminActivityId: number, payload: unknown, fetchedAt: string): LapRow[] {
    const laps = get(payload, ['lapDTOs'])
    if (!Array.isArray(laps)) return []
    const indexes = laps.map(lap => int(get(lap, ['lapIndex'])))
    const usable = indexes.every(index => index !== null) && new Set(indexes).size === indexes.length
    return laps.map((lap, position) => ({
        user_id: userId,
        garmin_activity_id: garminActivityId,
        lap_index: usable ? (indexes[position] as number) : position + 1,
        started_at: gmtToIso(get(lap, ['startTimeGMT'])),
        duration_seconds: round(num(get(lap, ['duration'])), 1),
        moving_seconds: round(num(get(lap, ['movingDuration'])), 1),
        distance_m: round(num(get(lap, ['distance'])), 1),
        avg_speed_mps: round(num(get(lap, ['averageSpeed'])), 3),
        avg_hr: int(get(lap, ['averageHR'])),
        max_hr: int(get(lap, ['maxHR'])),
        avg_cadence: int(get(lap, ['averageRunCadence'])),
        elevation_gain_m: round(num(get(lap, ['elevationGain'])), 1),
        elevation_loss_m: round(num(get(lap, ['elevationLoss'])), 1),
        avg_power: int(get(lap, ['averagePower'])),
        intensity_type: str(get(lap, ['intensityType'])),
        wkt_step_index: int(get(lap, ['wktStepIndex'])),
        raw: (lap !== null && typeof lap === 'object' ? lap : {}) as Record<string, unknown>,
        fetched_at: fetchedAt,
    }))
}
```

If the findings note pins a different path for any field, use that path here. The expected
values in Step 6 stay the same, because the fixture carries them under the real path.

5. In `mapDailyMetrics`:
   - add `if (payloads.racePredictions !== undefined) raw.race_predictions = payloads.racePredictions`
     next to the other `raw.*` lines;
   - in the returned object, add `...mapRacePredictions(payloads.racePredictions),` directly
     after `training_readiness: readinessScore(payloads.readiness),`.
6. In `COLUMNS_BY_ENDPOINT`, add:

```ts
    racePredictions: ['race_pred_5k_seconds', 'race_pred_10k_seconds', 'race_pred_half_seconds'],
```

7. Replace `withoutFailedEndpoints` with this version. The documentation comment gains one
   paragraph, and the signature gains `notFetched`:

```ts
/**
 * A daily row is upserted with `onConflict: 'user_id,date'`, which is a
 * PostgREST merge-duplicates upsert: whatever columns the payload carries
 * replace the stored values, and whatever it omits are left alone. Sending
 * every column with `null` for a failed endpoint therefore erases data an
 * earlier, successful slot already stored for that same date. Dropping the
 * failed endpoints' own columns instead means a transient failure loses
 * nothing but what it failed to fetch — a brand-new row still gets nulls
 * from the table's own column defaults.
 *
 * `vo2max` reads both `maxMetrics` and `trainingStatus` (mapDailyMetrics'
 * fallback), so either failing taints it. `raw` mixes every endpoint's
 * payload, so any failure at all taints it.
 *
 * `notFetched` names endpoints this sync deliberately skipped — the race
 * predictor on yesterday's row (running plan spec §4.3). Their columns are
 * dropped for the same reason, but nothing failed, so `raw` is kept.
 */
export function withoutFailedEndpoints(
    row: DailyMetricsRow,
    failed: ReadonlySet<keyof DailyPayloads>,
    notFetched: ReadonlySet<keyof DailyPayloads> = new Set(),
): Partial<DailyMetricsRow> {
    const dropped = new Set<keyof DailyMetricsRow>()
    for (const endpoint of [...failed, ...notFetched]) {
        for (const column of COLUMNS_BY_ENDPOINT[endpoint]) dropped.add(column)
    }
    if (failed.has('maxMetrics') || failed.has('trainingStatus')) dropped.add('vo2max')
    if (failed.size > 0) dropped.add('raw')

    const result: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
        if (dropped.has(key as keyof DailyMetricsRow)) continue
        result[key] = value
    }
    return result as Partial<DailyMetricsRow>
}
```

- [ ] **Step 9: Run the whole mapping and sports suites**

Run: `npx vitest run src/utils/garmin/mapping.test.ts src/utils/garmin/sports.test.ts`
Expected: PASS, with every existing test still green. If an existing test asserts a daily
row's full key set, add the three `race_pred_*` keys to its expectation. That is the only
existing assertion that may change.

- [ ] **Step 10: Commit**

```bash
git add src/utils/garmin/sports.ts src/utils/garmin/sports.test.ts src/utils/garmin/types.ts src/utils/garmin/mapping.ts src/utils/garmin/mapping.test.ts
printf 'feat(garmin): lap and race-predictor mappers, running sport keys\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 5: `syncGarmin` fetches the race predictor and returns its client

**Files:**
- Modify: `src/utils/garmin/client.ts`, `src/utils/garmin/sync.ts`, `src/utils/garmin/sync.test.ts`, `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes:
  - `mapDailyMetrics`, `withoutFailedEndpoints(row, failed, notFetched)` and
    `DailyPayloads.racePredictions` (Task 4);
  - the `race-predictions.json` fixture (Task 1).
- Produces:
  - `errorStatus(err: unknown): string`, exported from `client.ts`;
  - `SyncResult`'s `synced` arm gains `client: GarminClient`;
  - today's `garmin_daily_metrics` row carries the race predictor.

- [ ] **Step 1: Write the failing sync tests**

In `src/utils/garmin/sync.test.ts`:

1. Add two imports:

```ts
import racePredictions from './__fixtures__/race-predictions.json'
import { GarminClient } from 'garmin-auth/client'
```

2. In the `happy` route, add one line before `return null`:

```ts
    if (p.includes('/racepredictions/latest/')) return json(racePredictions)
```

3. Directly after the `'is idempotent: …'` test, add:

```ts
    it('stores the race predictor on today\'s row only, and leaves yesterday\'s stored value alone', async () => {
        // Yesterday's row was written by an earlier morning, when yesterday was "today".
        const seeded = await admin.from('garmin_daily_metrics').update({ race_pred_half_seconds: 7777 })
            .eq('user_id', userId).eq('date', '2026-09-28')
        expect(seeded.error).toBeNull()

        stubGarmin(happy)
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')

        const rows = await admin.from('garmin_daily_metrics')
            .select('date, race_pred_5k_seconds, race_pred_10k_seconds, race_pred_half_seconds')
            .eq('user_id', userId).order('date')
        expect(rows.data).toEqual([
            { date: '2026-09-28', race_pred_5k_seconds: null, race_pred_10k_seconds: null, race_pred_half_seconds: 7777 },
            { date: '2026-09-29', race_pred_5k_seconds: 1500, race_pred_10k_seconds: 3150, race_pred_half_seconds: 7020 },
        ])
    })

    it('treats a failed race predictor as a warning and keeps today\'s stored predictions', async () => {
        stubGarmin((url, init) => (url.pathname.includes('/racepredictions/') ? json({ message: 'boom' }, 500) : happy(url, init)))
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        if (result.status !== 'synced') return
        expect(result.warnings).toEqual(['race_predictions 2026-09-29: 500'])
        const row = await admin.from('garmin_daily_metrics').select('race_pred_half_seconds')
            .eq('user_id', userId).eq('date', '2026-09-29').single()
        expect(row.data!.race_pred_half_seconds).toBe(7020)
    })

    it('returns the client it synced with, for the lap sync to reuse', async () => {
        stubGarmin(happy)
        const result = await syncGarmin(user, userId, { today: '2026-09-29' })
        expect(result.status).toBe('synced')
        if (result.status !== 'synced') return
        expect(result.client).toBeInstanceOf(GarminClient)
        expect(result.client.di_refresh_token).toBe('refresh')
    })
```

The token-rotation tests later in the file rotate the refresh token. These three tests sit
before them, so the stored refresh token is still `refresh`.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/garmin/sync.test.ts`
Expected: the three new tests FAIL. The race-predictor columns stay null, there is no
warning, and `client` is undefined. The existing tests still pass.

- [ ] **Step 3: Move `statusOf` to `client.ts` as `errorStatus`**

Add to `src/utils/garmin/client.ts`:

```ts
/**
 * The HTTP status at the end of a GarminClient error message
 * ("connectapi <path> → <status>"), or 'error' when there is none. Used for
 * warnings, which name an endpoint and a status and never a payload.
 */
export function errorStatus(err: unknown): string {
    const match = err instanceof Error ? /(\d{3})$/.exec(err.message.trim()) : null
    return match ? match[1] : 'error'
}
```

In `src/utils/garmin/sync.ts`:
- delete the local `statusOf` function;
- change the import to `import { activitiesRangePath, errorStatus, fetchDisplayName, garminGet } from './client'`;
- replace every `statusOf(` with `errorStatus(`.

- [ ] **Step 4: Fetch the race predictor for today only, and return the client**

In `src/utils/garmin/sync.ts`:

1. Change the `SyncResult` union's first arm to:

```ts
    | { status: 'synced'; daysUpserted: number; activitiesUpserted: number; warnings: string[]; client: GarminClient }
```

2. Replace `DailyEndpointName`, `DAILY` and `fetchDay` with:

```ts
type DailyEndpointName = 'sleep' | 'hrv' | 'readiness' | 'trainingStatus' | 'maxMetrics' | 'userSummary' | 'racePredictions'

/**
 * `todayOnly` endpoints describe "now", not a date: the race predictor is
 * Garmin's latest estimate. Fetching it for yesterday would stamp today's
 * value onto yesterday's row, so it is fetched for today only and yesterday's
 * columns are left alone (running plan spec §4.3).
 */
const DAILY: Record<DailyEndpointName, { spec: (typeof DAILY_ENDPOINTS)[string]; label: string; todayOnly?: boolean }> = {
    sleep: { spec: DAILY_ENDPOINTS.sleep_data, label: 'sleep' },
    hrv: { spec: DAILY_ENDPOINTS.hrv_data, label: 'hrv' },
    readiness: { spec: DAILY_ENDPOINTS.training_readiness, label: 'readiness' },
    trainingStatus: { spec: DAILY_ENDPOINTS.training_status, label: 'training_status' },
    maxMetrics: { spec: DAILY_ENDPOINTS.max_metrics, label: 'max_metrics' },
    userSummary: { spec: DAILY_ENDPOINTS.user_summary, label: 'user_summary' },
    racePredictions: { spec: DAILY_ENDPOINTS.race_predictions, label: 'race_predictions', todayOnly: true },
}

/**
 * The daily endpoints for one date, one after another — deliberately not
 * in parallel. GarminClient refreshes the DI token inside each request on a
 * 401, with no lock, and the refresh token can rotate; concurrent requests
 * meeting an expired token would race refreshes on one stale refresh token
 * and most would lose. Sequential costs about two seconds a day and cannot race.
 */
async function fetchDay(
    client: GarminClient,
    display: string,
    cdate: string,
    isToday: boolean,
): Promise<{ payloads: DailyPayloads; warnings: string[]; failed: Set<DailyEndpointName>; notFetched: Set<DailyEndpointName> }> {
    const payloads: DailyPayloads = {}
    const warnings: string[] = []
    const failed = new Set<DailyEndpointName>()
    const notFetched = new Set<DailyEndpointName>()
    for (const name of Object.keys(DAILY) as DailyEndpointName[]) {
        if (DAILY[name].todayOnly && !isToday) {
            notFetched.add(name)
            continue
        }
        try {
            payloads[name] = await garminGet<unknown>(client, DAILY[name].spec, { display, cdate })
        } catch (err) {
            warnings.push(`${DAILY[name].label} ${cdate}: ${errorStatus(err)}`)
            failed.add(name)
        }
    }
    return { payloads, warnings, failed, notFetched }
}
```

3. In `syncGarmin`'s date loop:
   - change `const day = await fetchDay(client, display, cdate)` to
     `const day = await fetchDay(client, display, cdate, cdate === opts.today)`;
   - change `const payload = withoutFailedEndpoints(row, day.failed)` to
     `const payload = withoutFailedEndpoints(row, day.failed, day.notFetched)`.
4. Change the final return to
   `return { status: 'synced', daysUpserted, activitiesUpserted, warnings, client }`.
5. Update the file's top comment. The phrase "fetch yesterday's and today's daily metrics"
   becomes "fetch yesterday's and today's daily metrics (the race predictor for today only)",
   and add the sentence: "On success it returns the client, so the Running Coach stage's lap
   sync reuses its refreshed tokens instead of loading a second copy."

- [ ] **Step 5: Keep `run.test.ts` compiling against the new `SyncResult`**

In `src/utils/planner/agent/run.test.ts`:
- add `import { GarminClient } from 'garmin-auth/client'`;
- in both `mockResolvedValue({ status: 'synced', … })` calls (lines 37 and 284), add
  `client: new GarminClient()` to the object.

- [ ] **Step 6: Run the Garmin and planner suites**

```bash
docker ps --format '{{.Names}}' | grep -c Sport-tracker
npx vitest run src/utils/garmin src/utils/planner/agent/run.test.ts
npx tsc --noEmit -p tsconfig.json
```

Expected:
- Every test passes, the three new ones included, and none is skipped.
- `tsc` reports no errors.

- [ ] **Step 7: Commit**

```bash
git add src/utils/garmin/client.ts src/utils/garmin/sync.ts src/utils/garmin/sync.test.ts src/utils/planner/agent/run.test.ts
printf 'feat(garmin): race predictor for today; syncGarmin returns its client\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 6: `syncLaps`

**Files:**
- Create: `src/utils/garmin/laps.ts`, `src/utils/garmin/laps.test.ts`

**Interfaces:**
- Consumes:
  - `mapLaps` and `RUNNING_SPORTS` (Task 4);
  - `errorStatus` and `garminGet` (Task 5);
  - `SupabaseTokenStore` (existing);
  - the `splits-outdoor.json` fixture.
- Produces:
  - `LAP_SYNC_LIMIT = 10`
  - `type LapSyncResult = { synced: number; warnings: string[]; error: string | null }`
  - `syncLaps(supabase: SupabaseClient, userId: string, client: GarminClient, opts: { deadline: number; now?: () => Date; limit?: number }): Promise<LapSyncResult>`

- [ ] **Step 1: Write the failing tests**

`src/utils/garmin/laps.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import splitsOutdoor from './__fixtures__/splits-outdoor.json'
import { SupabaseTokenStore } from './token-store'
import { syncLaps } from './laps'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch
const LAPS_PER_RUN = (splitsOutdoor as { lapDTOs: unknown[] }).lapDTOs.length

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** Garmin answers `splits` per activity id from `byAid`; unlisted ids get the outdoor fixture. Records every requested id. */
function stubSplits(byAid: Record<number, () => Response> = {}): number[] {
    const requested: number[] = []
    vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
        const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
        if (url.hostname.endsWith('garmin.com')) {
            const match = /\/activity-service\/activity\/(\d+)\/splits$/.exec(url.pathname)
            if (match) {
                const aid = Number(match[1])
                requested.push(aid)
                return Promise.resolve(byAid[aid] ? byAid[aid]() : json(splitsOutdoor))
            }
            return Promise.resolve(new Response('{"error":"unrouted"}', { status: 500 }))
        }
        return realFetch(input, init)
    })
    return requested
}

describe.skipIf(!stackIsUp)('syncLaps', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `garmin-laps-${stamp}@example.test`
    const tokens = { di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }
    let userId = ''
    let user: SupabaseClient
    let next = stamp * 10

    function newClient(): GarminClient {
        const client = new GarminClient()
        client.loads(JSON.stringify(tokens))
        return client
    }

    async function seedActivity(sport: string, startedAt: string): Promise<number> {
        const id = next++
        const { error } = await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: id, started_at: startedAt, sport,
        })
        expect(error).toBeNull()
        return id
    }

    async function stampOf(id: number): Promise<string | null> {
        const { data } = await admin.from('garmin_activities').select('laps_synced_at')
            .eq('user_id', userId).eq('garmin_activity_id', id).single()
        return (data?.laps_synced_at as string | null) ?? null
    }

    async function lapCount(id: number): Promise<number> {
        const { data } = await admin.from('garmin_activity_laps').select('id')
            .eq('user_id', userId).eq('garmin_activity_id', id)
        return data?.length ?? 0
    }

    const later = () => Date.now() + 60_000

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        await new SupabaseTokenStore(user, userId).connect(tokens)
    })

    afterEach(async () => {
        vi.unstubAllGlobals()
        // Each test starts with an empty queue: whatever a test left unsynced is marked done.
        await admin.from('garmin_activities').update({ laps_synced_at: new Date().toISOString() })
            .eq('user_id', userId).is('laps_synced_at', null)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('syncs running activities only, newest first, at most the limit, then the rest on the next run', async () => {
        const oldest = await seedActivity('running', '2026-11-01T06:00:00Z')
        const middle = await seedActivity('running', '2026-11-02T06:00:00Z')
        const treadmill = await seedActivity('treadmill_running', '2026-11-03T06:00:00Z')
        const strength = await seedActivity('strength_training', '2026-11-04T06:00:00Z')

        const first = stubSplits()
        const result = await syncLaps(user, userId, newClient(), { deadline: later(), limit: 2 })
        expect(result).toEqual({ synced: 2, warnings: [], error: null })
        expect(first).toEqual([treadmill, middle])
        expect(await lapCount(treadmill)).toBe(LAPS_PER_RUN)
        expect(await stampOf(oldest)).toBeNull()
        expect(await stampOf(strength)).toBeNull()

        vi.unstubAllGlobals()
        const second = stubSplits()
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(second).toEqual([oldest])
        expect(await lapCount(oldest)).toBe(LAPS_PER_RUN)
        expect(await stampOf(oldest)).not.toBeNull()

        vi.unstubAllGlobals()
        const third = stubSplits()
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 0, warnings: [], error: null })
        expect(third).toEqual([])
    })

    it('stamps an activity whose payload has no laps', async () => {
        const id = await seedActivity('running', '2026-11-05T06:00:00Z')
        stubSplits({ [id]: () => json({ lapDTOs: [] }) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(await stampOf(id)).not.toBeNull()
        expect(await lapCount(id)).toBe(0)
    })

    it('leaves an activity for next time on a 500, with a warning', async () => {
        const id = await seedActivity('running', '2026-11-06T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'boom' }, 500) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({
            synced: 0, warnings: [`laps ${id}: 500`], error: null,
        })
        expect(await stampOf(id)).toBeNull()
    })

    it('stamps an activity Garmin no longer has (404), with a warning', async () => {
        const id = await seedActivity('running', '2026-11-07T06:00:00Z')
        stubSplits({ [id]: () => json({ message: 'gone' }, 404) })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({
            synced: 1, warnings: [`laps ${id}: 404`], error: null,
        })
        expect(await stampOf(id)).not.toBeNull()
    })

    it('stops at the deadline and says so', async () => {
        const id = await seedActivity('running', '2026-11-08T06:00:00Z')
        const requested = stubSplits()
        expect(await syncLaps(user, userId, newClient(), { deadline: Date.now() - 1 })).toEqual({
            synced: 0, warnings: ['laps: out of time'], error: null,
        })
        expect(requested).toEqual([])
        expect(await stampOf(id)).toBeNull()
    })

    it('upserts: syncing the same activity twice does not duplicate its laps', async () => {
        const id = await seedActivity('running', '2026-11-09T06:00:00Z')
        stubSplits()
        await syncLaps(user, userId, newClient(), { deadline: later() })
        await admin.from('garmin_activities').update({ laps_synced_at: null }).eq('user_id', userId).eq('garmin_activity_id', id)
        await syncLaps(user, userId, newClient(), { deadline: later() })
        expect(await lapCount(id)).toBe(LAPS_PER_RUN)
    })

    it('is not undone when the activity list is re-synced', async () => {
        const id = await seedActivity('running', '2026-11-10T06:00:00Z')
        stubSplits()
        await syncLaps(user, userId, newClient(), { deadline: later() })
        const stamped = await stampOf(id)
        expect(stamped).not.toBeNull()

        // The activity sync's own upsert: it never names laps_synced_at.
        const upsert = await user.from('garmin_activities').upsert(
            { user_id: userId, garmin_activity_id: id, started_at: '2026-11-10T06:00:00Z', sport: 'running', name: 'renamed', raw: {}, fetched_at: new Date().toISOString() },
            { onConflict: 'user_id,garmin_activity_id' },
        )
        expect(upsert.error).toBeNull()
        expect(await stampOf(id)).toBe(stamped)
    })

    it('persists a rotated refresh token', async () => {
        const id = await seedActivity('running', '2026-11-11T06:00:00Z')
        let splitsCalls = 0
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
            if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json({ access_token: 'access-9', refresh_token: 'refresh-9' }))
            if (url.hostname.endsWith('garmin.com')) {
                if (url.pathname.endsWith(`/${id}/splits`) && splitsCalls++ === 0) return Promise.resolve(json({ message: 'expired' }, 401))
                return Promise.resolve(json(splitsOutdoor))
            }
            return realFetch(input, init)
        })
        expect(await syncLaps(user, userId, newClient(), { deadline: later() })).toEqual({ synced: 1, warnings: [], error: null })
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual({
            di_token: 'access-9', di_refresh_token: 'refresh-9', di_client_id: 'client',
        })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/garmin/laps.test.ts`
Expected: FAIL, because `./laps` cannot be resolved. If the suite reports *skipped*, the stack
is down: start it and rerun.

- [ ] **Step 3: Write `laps.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { ACTIVITY_DETAIL_ENDPOINTS } from 'garmin-auth/endpoints'
import { errorStatus, garminGet } from './client'
import { mapLaps } from './mapping'
import { RUNNING_SPORTS } from './sports'
import { SupabaseTokenStore } from './token-store'

/**
 * The lap sync (running plan spec §4.2). Fetches the `splits` of running
 * activities whose laps have not been synced, newest first, at most `limit`
 * per run and never past `deadline`. Everything it does not reach waits for
 * the next morning.
 *
 * - Sequential, never parallel: GarminClient refreshes on a 401 inside each
 *   request with no lock (see `fetchDay` in sync.ts).
 * - An activity whose payload has no laps is stamped, so it never re-enters
 *   the queue. So is a 404: Garmin no longer has the activity.
 * - Any other failure leaves `laps_synced_at` NULL and becomes a warning
 *   naming the activity id and a status. It never contains the payload.
 * - Tokens are persisted on every path out, because a refresh during the
 *   fetches can rotate the refresh token.
 */

export const LAP_SYNC_LIMIT = 10

export type LapSyncResult = { synced: number; warnings: string[]; error: string | null }

export async function syncLaps(
    supabase: SupabaseClient,
    userId: string,
    client: GarminClient,
    opts: { deadline: number; now?: () => Date; limit?: number },
): Promise<LapSyncResult> {
    const now = opts.now ?? (() => new Date())
    const warnings: string[] = []

    const { data, error } = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id')
        .eq('user_id', userId)
        .is('laps_synced_at', null)
        .in('sport', [...RUNNING_SPORTS])
        .order('started_at', { ascending: false })
        .limit(opts.limit ?? LAP_SYNC_LIMIT)
    if (error) return { synced: 0, warnings, error: `garmin_activities read: ${error.code}` }

    let synced = 0
    let failure: string | null = null
    for (const row of data ?? []) {
        if (now().getTime() >= opts.deadline) {
            warnings.push('laps: out of time')
            break
        }
        const aid = Number(row.garmin_activity_id)
        const fetchedAt = now().toISOString()

        let payload: unknown = null
        try {
            payload = await garminGet<unknown>(client, ACTIVITY_DETAIL_ENDPOINTS.splits, { aid })
        } catch (err) {
            const status = errorStatus(err)
            warnings.push(`laps ${aid}: ${status}`)
            if (status !== '404') continue
        }

        const laps = mapLaps(userId, aid, payload, fetchedAt)
        if (laps.length > 0) {
            const { error: upsertError } = await supabase
                .from('garmin_activity_laps')
                .upsert(laps, { onConflict: 'user_id,garmin_activity_id,lap_index' })
            if (upsertError) {
                failure = `garmin_activity_laps upsert: ${upsertError.code}`
                break
            }
        }
        const { error: stampError } = await supabase
            .from('garmin_activities')
            .update({ laps_synced_at: fetchedAt })
            .eq('user_id', userId)
            .eq('garmin_activity_id', aid)
        if (stampError) {
            failure = `garmin_activities stamp: ${stampError.code}`
            break
        }
        synced += 1
    }

    try {
        await new SupabaseTokenStore(supabase, userId).save(client.dumps())
    } catch (err) {
        return { synced, warnings, error: failure ?? (err instanceof Error ? err.message : 'token persist failed') }
    }
    return { synced, warnings, error: failure }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/garmin/laps.test.ts`
Expected: PASS, 8 tests, none skipped.

- [ ] **Step 5: Commit**

```bash
git add src/utils/garmin/laps.ts src/utils/garmin/laps.test.ts
printf 'feat(garmin): syncLaps fetches splits for new runs, newest first\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 7: The Running Coach stage (Wave 1 skeleton)

**Files:**
- Create: `src/utils/running/coach/run.ts`, `src/utils/running/coach/run.test.ts`

**Interfaces:**
- Consumes: `syncLaps` and `LapSyncResult` (Task 6); `running_reviews` (Task 2).
- Produces:
  - `LAP_SYNC_SLICE_MS = 20_000`
  - `RUNNING_REVIEW_STATUSES`
  - `type RunningReviewStatus`
  - `type RunningCoachArgs = { client: GarminClient | null; plannerRunId: string; today: string; now: () => Date }`
  - `type RunningCoachResult = { status: RunningReviewStatus; reviewId: string | null; summary: string | null; warnings: string[] }`
  - `type RunningCoachDeps = { syncLaps: typeof syncLaps }`
  - `runRunningCoach(supabase, userId, args, deps?): Promise<RunningCoachResult>`

  `runRunningCoach` never throws. Wave 2 extends the same function, which is why `summary` is
  already in its result.

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/run.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { GarminClient } from 'garmin-auth/client'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import type { syncLaps } from '@/utils/garmin/laps'
import { LAP_SYNC_SLICE_MS, runRunningCoach } from './run'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('runRunningCoach (Wave 1)', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `running-coach-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient
    let plannerRunId = ''
    const start = new Date('2026-11-19T07:30:00.000Z')
    const now = () => start

    const lapsReturning = (result: Awaited<ReturnType<typeof syncLaps>>) =>
        vi.fn<typeof syncLaps>().mockResolvedValue(result)

    async function reviewRow(id: string) {
        const { data, error } = await admin.from('running_reviews')
            .select('user_id, planner_run_id, run_date, status, warnings, error, started_at, finished_at')
            .eq('id', id).single()
        expect(error).toBeNull()
        return data!
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        const run = await admin.from('planner_runs')
            .insert({ user_id: userId, run_date: '2026-11-19', trigger: 'manual', status: 'running' })
            .select('id').single()
        expect(run.error).toBeNull()
        plannerRunId = run.data!.id as string
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('syncs laps within a 20-second slice and records a no_plan row', async () => {
        const client = new GarminClient()
        const laps = lapsReturning({ synced: 2, warnings: ['laps 7: 500'], error: null })

        const result = await runRunningCoach(user, userId, { client, plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })

        expect(laps).toHaveBeenCalledWith(user, userId, client, { deadline: start.getTime() + LAP_SYNC_SLICE_MS, now })
        expect(result).toMatchObject({ status: 'no_plan', summary: null, warnings: ['laps 7: 500'] })
        expect(result.reviewId).not.toBeNull()
        expect(await reviewRow(result.reviewId!)).toEqual({
            user_id: userId,
            planner_run_id: plannerRunId,
            run_date: '2026-11-19',
            status: 'no_plan',
            warnings: ['laps 7: 500'],
            error: null,
            started_at: '2026-11-19T07:30:00+00:00',
            finished_at: '2026-11-19T07:30:00+00:00',
        })
    })

    it('skips the lap sync without a client and says why', async () => {
        const laps = lapsReturning({ synced: 0, warnings: [], error: null })
        const result = await runRunningCoach(user, userId, { client: null, plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })
        expect(laps).not.toHaveBeenCalled()
        expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: skipped, the Garmin sync did not complete'] })
    })

    it('turns a lap sync error into a warning, not a failure', async () => {
        const laps = lapsReturning({ synced: 1, warnings: [], error: 'garmin_activity_laps upsert: XX000' })
        const result = await runRunningCoach(user, userId, { client: new GarminClient(), plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })
        expect(result).toMatchObject({ status: 'no_plan', warnings: ['laps: garmin_activity_laps upsert: XX000'] })
    })

    it('never throws: an exception is recorded as failed_retryable', async () => {
        const laps = vi.fn<typeof syncLaps>().mockRejectedValue(new TypeError('boom'))
        const result = await runRunningCoach(user, userId, { client: new GarminClient(), plannerRunId, today: '2026-11-19', now }, { syncLaps: laps })
        expect(result.status).toBe('failed_retryable')
        const row = await reviewRow(result.reviewId!)
        expect(row).toMatchObject({ status: 'failed_retryable', error: 'unexpected: TypeError' })
    })

    it('still returns a result when its own row cannot be written', async () => {
        const laps = lapsReturning({ synced: 0, warnings: [], error: null })
        // A planner run id that does not exist: the insert fails on the foreign key.
        const result = await runRunningCoach(user, userId, {
            client: new GarminClient(), plannerRunId: crypto.randomUUID(), today: '2026-11-19', now,
        }, { syncLaps: laps })
        expect(result).toEqual({ status: 'no_plan', reviewId: null, summary: null, warnings: [] })
    })
})
```

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/running/coach/run.test.ts`
Expected: FAIL, because `./run` cannot be resolved.

- [ ] **Step 3: Write `run.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { GarminClient } from 'garmin-auth/client'
import { syncLaps } from '@/utils/garmin/laps'

/**
 * The Running Coach stage of the morning job (running plan spec §3, §7, §11).
 *
 * Wave 1 is the skeleton: it syncs laps for new runs within its slice and
 * records one running_reviews row, always `no_plan`, because no running plan
 * can exist yet. Wave 2 adds the plan read, reconcile and summary; Wave 3 adds
 * the review. All of them extend this same function.
 *
 * It never throws (spec §3.3). Every failure is a warning or a status on its
 * row, and the Morning Coach runs after it regardless. Nothing logged carries
 * laps, HR or a payload: a step name and a code only.
 */

export const LAP_SYNC_SLICE_MS = 20_000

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
    now: () => Date
}

export type RunningCoachResult = {
    status: RunningReviewStatus
    reviewId: string | null
    /** The review's assessment, for the Morning Coach brief. Always null in Wave 1. */
    summary: string | null
    warnings: string[]
}

export type RunningCoachDeps = { syncLaps: typeof syncLaps }

type ReviewRecord = {
    planner_run_id: string
    run_date: string
    status: RunningReviewStatus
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

export async function runRunningCoach(
    supabase: SupabaseClient,
    userId: string,
    args: RunningCoachArgs,
    deps: RunningCoachDeps = { syncLaps },
): Promise<RunningCoachResult> {
    const startedAt = args.now()
    const warnings: string[] = []
    let status: RunningReviewStatus = 'no_plan'
    let error: string | null = null

    try {
        if (args.client) {
            const laps = await deps.syncLaps(supabase, userId, args.client, {
                deadline: startedAt.getTime() + LAP_SYNC_SLICE_MS,
                now: args.now,
            })
            warnings.push(...laps.warnings)
            if (laps.error) warnings.push(`laps: ${laps.error}`)
        } else {
            warnings.push('laps: skipped, the Garmin sync did not complete')
        }
    } catch (err) {
        status = 'failed_retryable'
        error = `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
        console.error('Running Coach stage failed:', error)
    }

    const reviewId = await recordReview(supabase, userId, {
        planner_run_id: args.plannerRunId,
        run_date: args.today,
        status,
        warnings,
        error,
        started_at: startedAt.toISOString(),
        finished_at: args.now().toISOString(),
    })
    return { status, reviewId, summary: null, warnings }
}
```

- [ ] **Step 4: Run the tests**

Run: `npx vitest run src/utils/running/coach/run.test.ts`
Expected: PASS, 5 tests, none skipped.

- [ ] **Step 5: Commit**

```bash
git add src/utils/running/coach/run.ts src/utils/running/coach/run.test.ts
printf 'feat(running): Running Coach stage skeleton syncs laps and records its run\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 8: The morning job runs the stage

**Files:**
- Modify: `src/utils/planner/agent/run.ts`, `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes: `runRunningCoach` and `RunningCoachResult` (Task 7); `SyncResult.client` (Task 5).
- Produces: `PlannerDeps.runningCoach: typeof runRunningCoach`. The stage runs after the
  freshness gate and before `loadContext`. A rejecting stage never changes the run's outcome.

- [ ] **Step 1: Write the failing tests**

In `src/utils/planner/agent/run.test.ts`:

1. Add this mock to the object `deps()` returns, after `sendPush`:

```ts
            runningCoach: vi.fn<PlannerDeps['runningCoach']>().mockResolvedValue({ status: 'no_plan', reviewId: null, summary: null, warnings: [] }),
```

2. Add these tests at the end of the `describe` block that holds the other
   `runMorningPlanner` tests. They use the same `user`, `userId` and `deps()` helpers as the
   tests around them:

```ts
    it('runs the Running Coach stage with the synced client, before the coach plans', async () => {
        const client = new GarminClient()
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: [], client }),
        })
        const result = await runMorningPlanner(user, userId, { trigger: 'manual' }, d)
        expect(result.status).toBe('done')
        expect(d.runningCoach).toHaveBeenCalledTimes(1)
        expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client, plannerRunId: result.runId }))
        const stageOrder = vi.mocked(d.runningCoach).mock.invocationCallOrder[0]
        const coachOrder = vi.mocked(d.coach).mock.invocationCallOrder[0]
        expect(stageOrder).toBeLessThan(coachOrder)
    })

    it('hands the stage no client when the Garmin sync errored', async () => {
        const d = deps('09:00', {
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'error', message: 'refresh: 503' }),
        })
        const result = await runMorningPlanner(user, userId, { trigger: 'manual' }, d)
        expect(result.status).toBe('done')
        expect(d.runningCoach).toHaveBeenCalledWith(user, userId, expect.objectContaining({ client: null }))
    })

    it('still plans when the stage rejects', async () => {
        const d = deps('09:00', {
            runningCoach: vi.fn<PlannerDeps['runningCoach']>().mockRejectedValue(new Error('boom')),
        })
        const result = await runMorningPlanner(user, userId, { trigger: 'manual' }, d)
        expect(result.status).toBe('done')
        expect(d.coach).toHaveBeenCalledTimes(1)
    })
```

3. Find the existing test that expects `status: 'waiting_sync'` (search the file for
   `'waiting_sync'`). Add one assertion at its end:

```ts
        expect(d.runningCoach).not.toHaveBeenCalled()
```

If that test names its deps something other than `d`, use its name.

If any test before these three leaves today's `done` run in place so that a manual run would
fail, check how the neighbouring tests clear `planner_runs` (their `beforeEach`) and rely on
that. The new tests use the `manual` trigger, which skips the `already_planned` gate.

- [ ] **Step 2: Run them to see them fail**

Run: `npx vitest run src/utils/planner/agent/run.test.ts`
Expected:
- The two tests that inspect `runningCoach` calls FAIL, because it is never called.
- "still plans when the stage rejects" passes already, which is fine: it guards the wiring
  added next.
- The amended waiting_sync test passes.

- [ ] **Step 3: Wire the stage into `runMorningPlanner`**

In `src/utils/planner/agent/run.ts`:

1. Add the import:

```ts
import { runRunningCoach } from '@/utils/running/coach/run'
```

2. Add to `PlannerDeps`:

```ts
    runningCoach: typeof runRunningCoach
```

3. Add to `defaultPlannerDeps()`'s returned object:

```ts
        runningCoach: runRunningCoach,
```

4. Insert between the freshness block, which ends with
   `return await finish('waiting_sync', { sync_error: syncError })` and its closing `}`, and
   the `// 6. Plan.` comment:

```ts
        // 5b. The Running Coach stage (running plan spec §3). It syncs laps and,
        // from Wave 3, reviews runs. It never fails this run: the stage catches
        // its own errors, and a rejection is logged by name and ignored here
        // (spec §3.3). Wave 2 hands its summary to the brief.
        await deps
            .runningCoach(supabase, userId, {
                client: sync.status === 'synced' ? sync.client : null,
                plannerRunId: runId,
                today: clock.today,
                now: deps.now,
            })
            .catch((err: unknown) => {
                console.error('Running Coach stage rejected:', err instanceof Error ? err.name : 'unknown')
                return null
            })
```

- [ ] **Step 4: Run the planner suite and type-check**

```bash
npx vitest run src/utils/planner
npx tsc --noEmit -p tsconfig.json
```

Expected: everything passes and `tsc` is clean. If the "runs 'Re-plan…'" test in
`coach-card.test.tsx` fails only under the full suite, rerun it on its own before suspecting
this change: it is a known flake.

- [ ] **Step 5: Commit**

```bash
git add src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
printf 'feat(planner): the morning job runs the Running Coach stage before planning\n' > "${TMPDIR:-/tmp}/msg.txt"
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 9: Documentation, verification and hand-over

**Files:**
- Modify: `AGENTS.md`

- [ ] **Step 1: Update the project-structure tree**

In `AGENTS.md`, replace these two lines:

```
    ├── garmin/                # Garmin Connect sync: token store, client helpers, mappers
    ├── planner/agent/          # Morning Coach: brief, prompt, Claude call, validator, diff, run
```

with:

```
    ├── garmin/                # Garmin Connect sync: token store, client helpers, mappers, lap sync
    ├── planner/agent/          # Morning Coach: brief, prompt, Claude call, validator, diff, run
    ├── running/coach/          # Running Coach stage of the morning job (running plan spec)
```

Commit:

```bash
git add AGENTS.md
printf 'docs(running): project structure names the Running Coach stage\n' > "${TMPDIR:-/tmp}/msg.txt"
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
- The reset replays every migration.
- Lint is clean.
- The build succeeds. It is a real `next build`, which type-checks the server–client
  boundary vitest can't.
- Every test passes. `ownership-rls`, `sync`, `laps` and `running/coach/run` show as run, not
  skipped.

- [ ] **Step 3: Check roborev**

```bash
node .claude/hooks/roborev-open-findings.mjs
```

Expected: no open failing review for this repository. If any are listed, stop and report them
to the owner, who runs `/roborev-fix`. Don't open a PR over open findings.

- [ ] **Step 4: Hand-over to the owner**

Report these points:

1. **The production deploy order.** This order is required, not a preference:
   1. `syncGarmin` now upserts the three `race_pred_*` columns.
   2. If the code reaches production before migration `20261119000200`, every morning's daily
      upsert fails, and the Morning Coach stops on stale data.
   3. So the four migrations go to production **first**, with the owner's explicit approval,
      following AGENTS.md's deploy sequence (show the SQL, run `migration list --linked` and
      the dry run, then ask). **Only then** is the PR merged.
2. **The migrations to apply**, in order:
   - `20261119000000_garmin_activity_laps.sql`
   - `20261119000100_garmin_activities_lap_stamps.sql`
   - `20261119000200_garmin_daily_metrics_race_predictions.sql`
   - `20261119000300_running_reviews.sql`
3. **The backfill is ready to run** after that deploy, outside this feature (spec §4.5). It
   must:
   - write running activities into `garmin_activities` through `mapActivities`;
   - write their laps into `garmin_activity_laps` through `mapLaps`;
   - set `laps_synced_at` **and** `reviewed_at` on every activity it writes.

   Its size is in the spike note's item 3.
4. **Vercel cleanup.** Remove `TOKEN_ENCRYPTION_KEY` from the Preview environment if it was
   added only for the spike.
5. **Spike outcomes** that change later waves:
   - the HR endpoint (feeds Wave 2);
   - the workout-write result: whether Wave 4 is feasible;
   - whether the owner's earlier 4×4 and 3×10 runs have manual laps (feeds Wave 3).
6. **The next plan.** Wave 2's plan is written next, from spec §6, §8 and §9, against what
   this wave shipped.

---

## Self-review notes (already applied)

- **Spec coverage, Wave 1** (spec §14 step 1):

  | Spec item | Task |
  |---|---|
  | `garmin_activity_laps` | 2, 3 |
  | `running_reviews` | 2, 3, 7 |
  | `laps_synced_at` and `reviewed_at` | 2, 6 |
  | Race-predictor columns and fetch | 2, 4, 5 |
  | `mapLaps` | 4 |
  | `syncLaps` | 6 |
  | Stage skeleton recording `no_plan` | 7, 8 |
  | The spike's eight questions | 1 |

  Two spec items are deliberately left out:
  - **The HR-input fetch (§4.4)** belongs to Wave 2, because it writes `running_plans.hr`, a
    table that doesn't exist yet. The spike pins its endpoint now.
  - **`REVIEW_SLICE_MS` and `COACH_RESERVE_MS` (§3.2)** belong to Wave 3, with the review they
    budget.
- **Type consistency.** These names are the same everywhere they are used:
  - `LapSyncResult`, `syncLaps(…, { deadline, now, limit })`
  - `RunningCoachArgs`, `RunningCoachResult`, `PlannerDeps.runningCoach`
  - `SyncResult.client`, `errorStatus`
  - `withoutFailedEndpoints(row, failed, notFetched)`
- **The deploy-order hazard** in Task 9, item 1 was found by tracing what the new upsert
  columns do against an un-migrated production database.
- **Fixture dependence.** Every expected value in Task 4 is one the spike is told to set
  exactly (Task 1, Step 7). The field paths are the only thing the spike can change, and Task
  4 says how to follow it.
