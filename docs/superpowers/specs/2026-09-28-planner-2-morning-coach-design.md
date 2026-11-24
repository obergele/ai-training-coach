# Planner 2.0 — the Morning Coach

- **Date**: 2026-09-28
- **Feature**: a daily job that reads the owner's Garmin readiness and training history,
  rewrites the next seven days of the training plan with an AI coach, keeps Google
  Calendar in step, and sends a push notification with the day's focus.
- **Predecessors**: `docs/ai/feature-requests/2026-06-26-weekly-planner.md`,
  `docs/ai/feature-requests/2026-07-11-weekly-planner-google.md`,
  `docs/ai/feature-requests/2026-07-11-weekly-planner-logic.md`,
  `docs/ai/feature-requests/2026-08-18-arena-12-web-push.md`
- **Branch**: `planner-2-morning-coach`, cut from `arena-wave-8` at `4125f77`; rebase onto
  `main` once Wave 8 merges (this branch adds only documents until then).
- **Status**: design approved by the owner on 2026-09-28 in a brainstorming session.
  Pending roborev review of this document before an implementation plan is written
  (AGENTS.md, "Multi-agent wave workflow", rule 2).

## 1. Scope

Every morning, once last night's sleep has reached Garmin Connect, the app:

1. pulls the owner's daily readiness metrics and recent activities from Garmin into the
   database;
2. builds a compact brief from that data, the app's own logs, the owner's training
   profile, the saved plan and the calendar's busy blocks;
3. makes one structured call to Claude, which returns a full seven-day plan (today
   through today plus six), the day's focus and the push copy;
4. validates the plan against hard rules in code, diffs it against the saved plan,
   applies the diff to `planned_sessions`, reconciles Google Calendar (insert, update,
   delete), and sends a Web Push notification;
5. records the whole run — brief, output, changes, tokens, outcome — for the Plan page to
   show and for debugging.

The owner's standing goals, which the coach reads from settings rather than from code:
per seven days, three runs (one short easy, one interval, one long easy), at least one
gym session, one tennis session in addition to the fixed tennis practice every Tuesday
18:00–19:30. The practice is a commitment the coach plans around and never touches.

A **Re-plan now** button runs the same job on demand, including the Garmin fetch, for the
mornings the watch syncs late.

**Out of scope** (each is a later feature with its own design): WhatsApp or Telegram
delivery; turning Garmin activities into logged `sessions`; Garmin for the second account;
an in-app Garmin login; replying to the brief to adjust the plan; event-driven sync.

## 2. Decisions

Every one of these was taken with the owner on 2026-09-28. The "why" is recorded so a
later reader does not re-litigate it without new information.

| # | Decision | Why |
|---|---|---|
| 1 | **Garmin data comes through the unofficial Garmin Connect client**, not the official Health API (closed to individuals), an aggregator (paid, third party holds health data) or a manual check-in (not automatic). | Free, returns every metric wanted. Cost is brittleness to Garmin changes, accepted. |
| 2 | **All TypeScript, inside the app.** GitHub Actions is only the clock. | The auth library's maintainer ships a TypeScript twin (`garmin-auth` on npm, 0.7.1, 2026-09-12) carrying the client, the endpoint table and the payload parsers. A Python job would have to duplicate Google token refresh, AES token crypto and push, and could not serve the Re-plan button. Revised from an earlier "Python ingests, app plans" split once this was verified. |
| 3 | **Garmin activities are planner-only.** They land in their own table; `sessions` stays hand-logged. | Auto-logging touches the Arena's scoring trigger, activity-type mapping, load scales and de-duplication. Deferred until real data exists to look at. |
| 4 | **The coach is autonomous within guardrails.** It rewrites the plan and calendar every morning; hard rules live in code, not the prompt. | A propose-and-approve flow goes stale on the mornings nobody taps. Code rules are testable; prompt rules are not. |
| 5 | **The owner's rules live in a settings screen**, not a prompt file or constants. | Editable from the phone without a deploy; keyed by `user_id` like everything else; the prompt stays a stable, cacheable template. |
| 6 | **Poll for fresh data from 08:00 to 12:00 local, every 30 minutes; plan once, on the first slot that sees last night's sleep.** No planning on stale readiness, ever. If nothing fresh arrives by the last slot, the previous plan stands and one push says so. | Garmin only has last night's data after the watch syncs, which happens after waking. A fixed-time run would plan today on yesterday's readiness. |
| 7 | **One structured Claude call, code holds the pen.** No tool loop, no hosted agent. | The whole data set fits in one prompt; a tool loop buys flexibility that is not needed at several times the cost and much harder testing. The model never holds a tool and cannot write anything. |
| 8 | **The daily job runs as the owner's own user**, via a session token, under RLS. No second service-role holder. | AGENTS.md multi-user rule 7 names exactly one service-role route and says a second must argue its case. This design does not need one. |

## 3. Architecture

Three pieces:

```
GitHub Actions (cron :07/:37 + external dispatch     Plan page: "Re-plan now"
                :22/:52, 05:00-10:59 UTC)
  sign in as owner -> POST /api/planner/run               Server Action
                 \                                          /
                  v                                        v
            runMorningPlanner(supabase-as-user, userId, { trigger })
                  |
                  |-- 1. syncGarmin           (tokens, metrics, activities)
                  |-- 2. gates                (window, already planned, fresh?)
                  |-- 3. buildBrief -> Claude -> validateAgentPlan (retry once)
                  |-- 4. applyPlanDiff        (planned_sessions)
                  |-- 5. syncPlanToCalendar   (Google, idempotent reconcile)
                  |-- 6. sendPush             (own subscriptions)
                  `-- 7. planner_runs row     (every exit path writes one)
```

### 3.1 The clock

`.github/workflows/morning-planner.yml`, `schedule: '7,37 5-10 * * *'` plus
`workflow_dispatch`, and an external timer (cron-job.org) that calls the
`workflow_dispatch` API at `22,52 5-10 * * *` UTC. *Revised 2026-09-30: the first
version used `*/30` and GitHub's schedule alone; see "GitHub facts" below.* The slots
run from 07:07 to 12:52 Europe/Helsinki in winter and 08:07 to 13:52 in summer, which
spans the 08:00–12:00 window in both daylight-saving states bar its first seven minutes
in summer (harmless: planning waits for the watch's post-wake sync); the route's
local-time gate discards the slots that fall outside. A few no-op calls a day is the
cost; it is free.

Steps: sign in to Supabase Auth with the owner's email and password (password grant against
`/auth/v1/token`), then `POST $APP_URL/api/planner/run` with `Authorization: Bearer
<access_token>` and body `{"trigger":"schedule"}`. Both are `curl`. The workflow prints
the route's JSON status and nothing else; the token is never echoed. `concurrency: {
group: morning-planner, cancel-in-progress: false }` so a delayed slot queues behind the
running one instead of overlapping it.

GitHub facts that matter: the repo is private on a free account, which includes 2,000
runner minutes a month; this job uses about 180 with both clocks firing. Scheduled runs
are not only late at busy hours, they are dropped: in the first two mornings after merge
(2026-09-29/30) the `*/30` schedule started 1 of 17 slots, and that one at least 45 minutes
late. Hence two clocks. GitHub documents the start of the hour as its high-load time, so the
schedule moved to minutes 7 and 37. `workflow_dispatch` events do not go through the
schedule queue, so the external timer at minutes 22 and 52 is the dependable clock and
GitHub's schedule the backup; the offset means either one alone still gives a slot every
30 minutes. The external timer holds a fine-grained GitHub token limited to this
repository's Actions (read and write) and nothing else; it never sees the owner's app
login, which stays in GitHub secrets. Duplicate calls are harmless: the Garmin sync
upserts, the concurrency group queues the second run, and Wave 2's run lock and
`already_planned` gate stop a second plan. GitHub disables schedules on a repository with
no activity for 60 days; this repository will not hit that, but it is the first thing to
check if the brief ever stops.

### 3.2 The route

`src/app/api/planner/run/route.ts`, `runtime = 'nodejs'`, `maxDuration = 120`. Vercel's
Hobby plan with Fluid compute allows 300 s; a full run is 30–45 s (Garmin 3–8 s, Claude
10–25 s, calendar 1–3 s).

*Revised in Wave 2 (plan deviation D3): maxDuration = 300 on the route and on the Plan page, because two Claude attempts cannot fit in 120 s.*

- **Excluded from the middleware matcher**, like `api/push/send`, because a cookie-less
  request would otherwise be redirected to `/login`. The route authenticates itself: it
  reads the bearer token, builds a Supabase client with that token as the `Authorization`
  header, and calls `auth.getUser()`. No token, or an invalid one, is 401.
- **Requires the full tier**, read from `profiles` under the same session. A competitor
  account gets 403. This is the same rule the middleware applies to `/plan`.
- Calls `runMorningPlanner` and returns its result as JSON: `{ status, runId?, message? }`.

*Revised in Wave 2 (final review): the route accepts only `trigger: 'schedule'`, the default when the body is empty. `'manual'` is 400: a manual run skips the window and once-a-day gates, and Re-plan already runs through `replanNow` (§3.3) as the signed-in user.*

### 3.3 Re-plan now

`replanNow()` in `src/app/plan/actions.ts`, a Server Action with `maxDuration = 120` set on
the page segment. It authenticates the normal way and calls `runMorningPlanner` with
`trigger: 'manual'`. A manual run skips the time-window gate and the already-planned
gate, but **still requires fresh data**: if Garmin has no sleep for last night, the action
returns `waiting_sync` and the card says the watch has not synced.

*Revised in Wave 2 (plan deviation D3): the Plan page segment sets maxDuration = 300, like the route, because Re-plan runs the same coach with the same two-attempt budget.*

### 3.4 `runMorningPlanner`

`src/utils/planner/agent/run.ts`. Takes an authenticated Supabase client, the user id and
`{ trigger: 'schedule' | 'manual' }`. Every exit path writes or finalises a `planner_runs`
row.

1. **Lock.** Insert a `planner_runs` row with `status = 'running'`. A partial unique index
   on `(user_id, run_date) WHERE status = 'running'` makes a second concurrent run fail
   with 23505; it returns `busy`. A `running` row older than ten minutes is a crashed
   function: it is set to `failed_retryable` before the insert is attempted.
2. **Sync Garmin** (§4). On an invalid credential: `garmin_disconnected`, final for the
   day. On a transient error the run records it (`sync_error` on the row, a status code
   and endpoint name) and **continues with the data already in the database**: if that
   data is fresh — an earlier slot synced but did not finish — planning proceeds;
   otherwise the freshness gate below answers `waiting_sync` and the next slot tries
   Garmin again.
3. **Gates**, in order, each writing its status and stopping:
   - scheduled trigger and local time outside 08:00–12:30 → `outside_window` (the
     owner-facing window is 08:00–12:00; the extra half hour lets a GitHub slot that
     starts late still count as the day's last slot);
   - scheduled trigger and a `done` run exists for today → `already_planned`, unless that
     run has `calendar_synced = false` and Google is connected, in which case only
     `syncPlanToCalendar` runs and the flag is updated (`calendar_retry`);
   - no fresh readiness (§4.4) → `waiting_sync`; on a scheduled trigger at local time
     11:30 or later this becomes `no_data`, final for the day, and one push goes out:
     "No Garmin sync this morning. Yesterday's plan stands. Tap Re-plan after syncing."

   *Revised in Wave 2 (plan deviation D4): the window and final-for-the-day gates run before the Garmin sync, and the latter fires on any final status, so a bad morning is pushed once.*
4. **Plan** (§6): brief, Claude, validate, one retry.
5. **Apply** (§7): database diff, calendar reconcile, push.
6. **Finalise**: `done`, with `calendar_synced`, `push_sent`, tokens and timings.

Local time comes from `planner_settings.timezone`, never from the request. The `tz`
cookie the manual planner uses does not exist on a cron call.

## 4. Garmin

### 4.1 What Garmin allows, verified 2026-09-28

- Garmin has no personal-use API; the official Health API is granted to legal entities
  only.
- Garmin changed its login flow in March 2026. The old `garth` layer is deprecated and
  cannot log in. `python-garminconnect` 0.3.x (latest 0.3.16, 2026-09-18) implements the
  new flow itself: mobile SSO with the Android app's client id, exchanged for **DI OAuth
  tokens** (`di_token`, `di_refresh_token`, `di_client_id`).
- `garmin-auth` on npm (0.7.1, 2026-09-12, `github.com/drkostas/garmin-auth`,
  `typescript/`) is a TypeScript port of that client: bearer-authenticated `connectapi`
  GETs with the native Android headers, a one-time refresh through
  `diauth.garmin.com` on 401, the `DAILY_ENDPOINTS` / `RANGE_ENDPOINTS` /
  `DISCOVERY_ENDPOINTS` table, `parseSleep`, `parseHrv`, `parseTrainingReadiness`,
  `parseDailyHealth`, and a `TokenStore` interface (`load`, `save`, `delete`).
- **Garmin blocks the login and MFA exchange from cloud IP ranges** (Vercel, GitHub
  Actions, AWS). The ecosystem works around it with a Cloudflare Worker proxy. Token
  refresh and the data endpoints are what that library runs from Vercel.
- **The refresh token may rotate**: the client replaces `di_refresh_token` when the
  refresh response carries one. Tokens must be persisted after every run.

### 4.2 Consequences

- The **one-time login happens on the owner's laptop**, on a residential IP, using the
  Python client (`scripts/garmin-login.py`, run with `uv run` or a throwaway venv; it is
  not a project dependency). It prompts for the MFA code, obtains the DI tokens, and
  posts them to the app (`POST /api/garmin/tokens`, authenticated with the owner's
  session token obtained the same way the workflow obtains one). The route encrypts and
  stores them; it is excluded from the middleware matcher and authenticates the bearer
  token exactly like the planner route (§3.2), so the encryption key never leaves the
  server. Repeat only if Garmin revokes the refresh token; the coach's push and the
  Settings card both say when that has happened.
- **No Cloudflare Worker** in this feature. The default Worker in that library belongs to
  someone else and would receive the owner's Garmin password; deploying our own is a
  separate component with its own secrets. Both are unnecessary for one user.
- The app's `SupabaseTokenStore implements TokenStore` reads and writes
  `garmin_credentials` under the user's session, encrypting with the existing
  `token-crypto.ts` (AES-256-GCM, `TOKEN_ENCRYPTION_KEY`). `delete()` marks the row
  `invalid` rather than removing it, so the Settings card can explain what happened.

### 4.3 `syncGarmin`

`src/utils/garmin/sync.ts`. Loads tokens, validates them with the library's lightweight
profile call (which also refreshes), then fetches for **yesterday and today**: sleep,
HRV, training readiness, training status, max metrics (VO2max), the user summary
(steps, stress, resting HR, body battery high/low/at wake), and the body-battery range;
plus the activity list for the **last 14 days**. Upserts one `garmin_daily_metrics` row
per date and one `garmin_activities` row per Garmin activity id, both carrying the raw
JSON. Persists the tokens. Records `last_synced_at` or `last_error` (a status code and
endpoint name, never a payload) on the credential row.

Exact JSON field paths are **pinned by the spike** (§12), not by this document: they
depend on the watch model and Garmin's current payloads. The columns below are the
contract; the mapping is an implementation detail with golden-file tests.

### 4.4 Freshness

Today's readiness is fresh when today's `garmin_daily_metrics` row has a `sleep_end`
timestamp on today's local date. Garmin writes a night's sleep only after the watch has
synced post-wake, so this is the signal that the numbers describe *this* morning. The
spike confirms which field carries it.

## 5. Data model

Every new table: RLS enabled; SELECT/INSERT/UPDATE/DELETE policies on
`auth.uid() = user_id` (UPDATE with both USING and WITH CHECK); `GRANT` to
`authenticated` and `service_role`; `REVOKE ALL FROM anon`; idempotent DDL; added to
`OWNED_TABLES` and `TOUCH` in `src/utils/ownership-rls.test.ts`. One migration per table
or table change, each with the RLS-intent header comment.

### 5.1 New tables

**`garmin_credentials`** — one row per user.

| column | type | notes |
|---|---|---|
| `id` | uuid pk | |
| `user_id` | uuid, unique, fk auth.users cascade | |
| `tokens_encrypted` | text | the DI token JSON, AES-256-GCM via `token-crypto.ts`; null once the row is `invalid` or disconnected |
| `status` | text not null, `connected` / `invalid` | |
| `connected_at` | timestamptz not null | |
| `last_synced_at` | timestamptz | |
| `last_error` | text | status code and endpoint name only |
| `updated_at` | timestamptz not null | |

**`garmin_daily_metrics`** — one row per user and calendar date, unique `(user_id, date)`.

| column | type |
|---|---|
| `date` | date |
| `resting_hr` | int |
| `hrv_last_night`, `hrv_weekly_avg` | int |
| `hrv_status` | text |
| `sleep_score` | int |
| `sleep_minutes` | int |
| `sleep_start`, `sleep_end` | timestamptz |
| `body_battery_wake`, `body_battery_low`, `body_battery_high` | int |
| `stress_avg` | int |
| `steps` | int |
| `vo2max` | numeric(4,1) |
| `training_status` | text |
| `acute_load` | int |
| `load_ratio` | numeric(4,2) |
| `training_readiness` | int |
| `raw` | jsonb not null |
| `fetched_at` | timestamptz not null |

Every metric column is nullable: a day the watch was off has a row with nulls, and the
brief says so rather than the coach guessing.

**`garmin_activities`** — one row per Garmin activity, unique `(user_id, garmin_activity_id)`.

| column | type |
|---|---|
| `garmin_activity_id` | bigint |
| `started_at` | timestamptz |
| `sport` | text (Garmin's `typeKey`) |
| `name` | text |
| `duration_minutes` | int |
| `distance_km` | numeric(6,2) |
| `avg_hr`, `max_hr` | int |
| `aerobic_te`, `anaerobic_te` | numeric(2,1) |
| `training_load` | int |
| `raw` | jsonb not null |

**`planner_runs`** — one row per attempt.

| column | type |
|---|---|
| `run_date` | date (local) |
| `trigger` | text, `schedule` / `manual` |
| `status` | text, one of §8's statuses |
| `local_time` | time |
| `brief` | jsonb |
| `output` | jsonb |
| `violations` | jsonb |
| `changes` | jsonb |
| `message_title`, `message_body` | text |
| `calendar_synced` | boolean |
| `push_sent` | int |
| `model` | text |
| `input_tokens`, `output_tokens` | int |
| `error` | text |
| `started_at`, `finished_at` | timestamptz |

Partial unique index: `(user_id, run_date) WHERE status = 'running'`.

### 5.2 Changed tables

**`planned_sessions`** gains:

| column | type | notes |
|---|---|---|
| `title` | text | e.g. "Intervals 6×3 min" |
| `notes` | text | the workout, shown in the app and as the calendar event description |
| `intensity` | text, `easy` / `moderate` / `hard` | |
| `source` | text not null default `manual`, `manual` / `agent` / `commitment` | |
| `status` | text not null default `planned`, `planned` / `cancelled` | cancelled rows are invisible to the UI and the brief; the calendar reconcile removes their events and then the rows |
| `updated_at` | timestamptz not null default now() | bumped by a trigger on every UPDATE **except** one that changes only `google_event_id` and/or `google_synced_at`, otherwise the reconcile's own bookkeeping would mark every row as changed again |
| `google_synced_at` | timestamptz | last time the calendar event matched the row |

**`planner_settings`** gains:

| column | type | notes |
|---|---|---|
| `timezone` | text not null default `UTC` | IANA name, set from the browser by the settings form |
| `coach_notes` | text not null default `''` | free text the coach reads verbatim |
| `weekly_targets` | jsonb not null default `[]` | `[{ activity_type_id, per_week }]` |
| `commitments` | jsonb not null default `[]` | `[{ activity_type_id, weekday, start_time, duration_minutes, label }]` |

Both JSON shapes are validated by Zod in the Server Action before they are written and
again when read into the brief; a row that fails to parse is treated as empty and the run
records a warning.

### 5.3 What reads `planned_sessions` today

The Plan page query, `persistPlanRows`, `pushPlanToGoogle` and the planner tests. All of
them must filter `status = 'planned'` after this change. `persistPlanRows` stops deleting
every row: it cancels rows from today onward whose source is not `commitment` and inserts
the new ones with source `manual`. `pushPlanToGoogle` is replaced by `syncPlanToCalendar`
(§7.2).

## 6. The agent contract

### 6.1 The call

- Model `claude-opus-5`, via `client.messages.parse` with
  `output_config: { effort: 'high', format: zodOutputFormat(AgentPlanSchema) }`.
  Adaptive thinking by default (the `thinking` parameter is omitted). `max_tokens` 8000,
  request timeout 90 s, the SDK's default two retries on 429/5xx.

  *Revised in Wave 2 (plan deviations D1-D3): model claude-opus-5-5, fallbacks: "default", SDK retries off with deadline-bounded attempts, max_tokens 16000.*
- The system prompt is a constant in `src/utils/planner/agent/prompt.ts`; the brief is the
  single user message, as JSON. The system prompt carries: the role (an endurance coach
  for one athlete); principles (polarised weeks, one quality session at a time, back off
  on poor readiness rather than pile on, keep continuity — a day moves only for a reason
  the athlete can read); the hard rules code enforces, stated so the model does not waste
  the retry on them; and the output rules (whole window, no commitments, no started
  sessions, notes describe the actual workout).
- Refusal stop reason, or `parsed_output` null: treated as a validation failure — one
  retry, then `failed_final`.
- Cost: roughly 5K input and 2K output tokens per planned day; on the order of one to
  three USD a month.

### 6.2 The brief

Built by `buildBrief` in `src/utils/planner/agent/brief.ts`, a pure function of rows the
caller already fetched. Everything in it is the owner's own data.

```
{
  today: { date, weekday, local_time, timezone },
  profile: { weekly_targets, commitments, coach_notes, timeframe },
  readiness: [ { date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status,
                 sleep_score, sleep_minutes, body_battery_wake, stress_avg,
                 training_readiness, training_status, acute_load, load_ratio,
                 vo2max, steps } ]                       // last 7 days, oldest first
  hrv_check: { state, last_night, mean, sd, threshold, nights }  // HRV-guided run moves spec §4
  garmin_activities: [ { date, sport, duration_minutes, distance_km, avg_hr,
                         aerobic_te, anaerobic_te, training_load } ]   // 14 days
  app_sessions:      [ { date, activity, duration_minutes, distance_km,
                         aerobic_te, anaerobic_te, load } ]            // 14 days
  gym_days:          [ { date, exercises: [ { name, top_set } ] } ]    // 14 days
  weight:            [ { date, weight_kg, muscle_mass_kg, body_fat_mass_kg } ] // last 4
  current_plan:      [ { id, date, start_time, duration_minutes, activity_type_id,
                         title, intensity, source, locked, started } ] // window
  calendar_busy:     [ { date, start_time, end_time } ]                // window, local
  activity_types:    [ { id, name, category } ]
}
```

`locked` is true for commitments; `started` for today's sessions whose start time has
passed. Both are re-injected by code and must not appear in the output.

`hrv_check` (added 2026-11-24) judges last night's HRV against the 30 nights before it. The
loader reads `garmin_daily_metrics` for today and those 30 days; `readiness` still keeps the
last 7.

### 6.3 The output

```
{
  plan: [ { date, activity_type_id, start_time: 'HH:mm', duration_minutes,
            title (<=60), intensity: 'easy'|'moderate'|'hard', notes (<=400) } ],
  today: { headline (<=80), guidance (<=300) },
  push:  { title (<=40), body (<=140) },
  changes:   string (<=300),
  rationale: string (<=600)
}
```

### 6.4 Guardrails

`validateAgentPlan` in `src/utils/planner/agent/validate.ts`, pure, returns
`{ ok: true } | { ok: false, violations: string[] }`. It refuses a plan when any session:

- falls outside `[today, today + 6]`;
- names an activity type the user does not own;
- starts before the planner timeframe opens or ends after it closes;
- overlaps a calendar busy block, a commitment, a started session, or another proposed
  session;
- is today and starts less than 60 minutes from now;
- lasts under 20 or over 240 minutes;

or when any day holds more than two sessions or more than one `hard`, or the window
holds more than ten. Whether the week meets the targets is not a rule: a sick week may
legitimately hold nothing, and that judgement is the coach's.

Violations go back to the model as a second user turn listing them, for one corrected
attempt on the same conversation. A second failure ends the day as `failed_final`, the
saved plan untouched, with a push saying no plan update happened.

## 7. Applying the plan

### 7.1 Database diff

`diffPlan` in `src/utils/planner/agent/diff.ts`, pure. Input: the saved window rows with
`status = 'planned'`, the validated proposal, the commitments. Rows are matched by
`date + activity_type_id + ordinal` (the ordinal separates two same-type sessions on one
day, which is rare and allowed).

- matched and every field equal → keep;
- matched and any of start time, duration, title, notes, intensity differ → update
  (bumps `updated_at`, clears nothing — the calendar reconcile sees the timestamp);
- saved but not proposed, and not a commitment or started → set `status = 'cancelled'`;
- proposed but not saved → insert with `source = 'agent'`;
- each commitment in the window without a `planned` row → insert with `source =
  'commitment'`.

Rows dated before today are never read or written. The diff's summary (kept, updated,
cancelled, inserted, with ids) is stored on the run.

### 7.2 Calendar reconcile

`syncPlanToCalendar` in `src/utils/planner/calendar-sync.ts` has no memory of the diff. It
derives its work from row state, which is what makes it safe to run again after any
failure, and what lets the existing **Add to Google Calendar** button become this
function:

1. every `planned` row from today onward with source `manual` or `agent` and no
   `google_event_id` → insert an event, store the id and `google_synced_at`;
2. every such row with an event id and `updated_at > google_synced_at` → update the event;
3. every `cancelled` row with an event id → delete the event (404 and 410 count as
   already gone), then delete the row; a `cancelled` row without an event id is deleted
   directly.

Commitments get no event: the practice is on the owner's calendar already, and creating
a second one would be the duplicate. The event summary is the row's title (falling back
to the activity name), the description is the notes. Insertions keep the existing
collision check against the live calendar, so a manually built plan behaves as it does
today; agent rows were validated against the same busy blocks minutes earlier.

`calendar.ts` gains `updateCalendarEvent` (PATCH) and `deleteCalendarEvent` (DELETE);
`insertCalendarEvent` gains an optional description. The granted scope
`calendar.events` already covers all three, so nobody has to reconnect Google.

### 7.3 Push

`sendToSubscriptions` from `src/utils/push/send.ts`, unchanged, with the user's own
`push_subscriptions` rows read under the session, payload `{ title, body, url: '/plan',
tag: 'planner-brief' }`. The service worker renders whatever tag and url the payload
carries, so `public/sw.js` does not change. Dead endpoints (404/410) are deleted by id.
No subscription means no push and nothing else changes: the same message is on the Plan
page.

## 8. Run statuses and the failure matrix

| status | final for the day? | meaning |
|---|---|---|
| `running` | — | in progress; the lock |
| `busy` | no | another run holds the lock |
| `outside_window` | no | scheduled slot outside 08:00–12:00 local |
| `already_planned` | yes | a `done` run exists today (scheduled trigger only) |
| `calendar_retry` | no | only the calendar reconcile ran, because today's run had `calendar_synced = false` |
| `waiting_sync` | no | no fresh readiness yet; nothing spent |
| `no_data` | yes | last scheduled slot, still no fresh readiness; one push sent |
| `garmin_disconnected` | yes | tokens rejected after refresh; credential marked invalid; push says to run the login script |
| `failed_retryable` | no | Claude transient error (429, 5xx, timeout), or a crashed `running` row; the next slot retries from the top. A transient Garmin error is not a status: it is recorded on the row and the run continues (§3.4 step 2) |
| `failed_final` | yes | validation failed twice; plan untouched; push says so |
| `done` | yes | planned and applied; `calendar_synced` says whether the calendar followed |

Google failures never fail a run: the plan is in the database, `calendar_synced` is false,
the push gets a trailing line ("Calendar not updated — reconnect Google" or "— will
retry"), and later slots that morning run only the reconcile.

## 9. UI

Mobile first, as always: 44 px targets, no horizontal overflow, verified on a phone
viewport before desktop.

### 9.1 Settings

Two new cards, rendered only for the full tier:

- **Training profile.** Timezone (a select, defaulting to the browser's), coach notes
  (textarea), weekly targets (rows: activity type, count per 7 days; add and remove),
  fixed commitments (rows: activity type, weekday, start time, duration, label; add and
  remove). One Server Action, `saveTrainingProfile`, validates with Zod and upserts
  `planner_settings`.
- **Garmin.** Status (connected since, last sync, last error, or "not connected"), the
  one-line instruction for the login script, and **Disconnect**, which marks the credential
  row invalid and clears the tokens.

### 9.2 Plan page

- **Coach card**, shown whenever today has a run row: the headline and guidance; the
  changes line; the rationale behind a tap; a status line ("Planned 08:31 from this
  morning's data", "Waiting for Garmin sync", "No Garmin data today — yesterday's plan
  stands", "Planning failed — yesterday's plan stands", "Garmin connection expired");
  and the **Re-plan now** button with a pending state and an inline outcome.
- **Plan rows** show title, an intensity badge, time and duration, the notes behind a
  tap, and a small source badge. Commitment rows render locked.
- The **manual planner** stays beneath, unchanged in behaviour except that saving cancels
  rather than deletes (§5.3), and **Add to Google Calendar** runs the reconcile.

## 10. Security and privacy

Mapped to AGENTS.md's multi-user rules:

1. Four new tables, four policies each, `anon` revoked, in the RLS suite.
2. Every write path takes `user_id` from `auth.getUser()`: the route from the bearer
   token, the actions from the cookie session, `syncGarmin` and the token route the same.
3. Updates and deletes by id also filter by `user_id`.
4. `anon` has no DML anywhere new.
5. No new `SECURITY DEFINER` functions.
6. No cross-user read is added. The coach only ever sees the calling user's rows.
7. **No new service-role holder.** The daily job authenticates as the owner.
8. Nothing logged contains a token, an email, a Garmin payload, the brief or the plan.
   Log lines name a step and a status code. The brief is health data: it lives in
   `planner_runs` under RLS and nowhere else.

Secrets: `GARMIN` tokens encrypted at rest with the existing key; the owner's app
password in GitHub Actions secrets (rotate by changing it in Supabase and in GitHub);
`ANTHROPIC_API_KEY` in Vercel, server-only. Rotating `TOKEN_ENCRYPTION_KEY` now
invalidates Garmin as well as Google connections; the AGENTS.md environment table says so.

The route is reachable by any authenticated full-tier user (today, one person), bounded to
one Claude call per slot by the lock and the already-planned gate, and to one per tap of
Re-plan.

## 11. Testing and verification

Unit, under vitest, next to the source:

- `brief.test.ts` — window bounds, `locked`/`started` flags, null metric days, JSON
  shape is stable (a golden file, so a prompt-cache-breaking change is visible in review).
- `validate.test.ts` — one test per guardrail, plus a valid plan.
- `diff.test.ts` — keep / update / cancel / insert / commitment injection / past rows
  untouched / ordinal matching.
- `run.test.ts` — gates and statuses with a mocked Anthropic client and a Garmin client
  fed by an injected fetch, the way `send.test.ts` mocks web-push; the retry turn; the
  refusal path; the lock conflict.
- `calendar.test.ts` — update and delete with fetch mocks beside the existing insert test;
  404/410 on delete is success.
- `calendar-sync.test.ts` — the three reconcile passes and their idempotence.
- `garmin/sync.test.ts` — payload mapping against golden files recorded by the spike.
- `settings` form tests for the two cards, in the style of `display-name-form.test.tsx`.

Integration, self-skipping without Docker: the four new tables in
`ownership-rls.test.ts`; every migration replays on a local reset.

Build: `npm run lint`, `npm run build` (a real build, because vitest cannot see the
server-to-client boundary), `npm run test`.

Manual, on production after deploy, in this order: run the login script; watch the
Settings card show "connected"; tap Re-plan and read the run row; next morning, read the
scheduled run rows and the push; edit coach notes and Re-plan again.

## 12. Build order

1. **Spike, throwaway, half a day.** Log in locally with the Python client; load the
   token JSON into the TypeScript client on a Vercel preview route; confirm the refresh
   and every needed endpoint succeed from Vercel's IPs; record which sleep and HRV fields
   this watch produces and which field marks last night as synced; confirm
   `@anthropic-ai/sdk`'s `zodOutputFormat` accepts the project's Zod 4. Output: a
   findings note under `docs/superpowers/spikes/`, plus the golden payloads. Nothing built
   in the spike is kept.
2. **Wave 1 — data flows.** Migrations and RLS tests; the credential store, token route
   and login script; `syncGarmin`; both Settings cards; the clock workflow calling a route
   that only syncs. Done when metrics arrive daily and the Settings card shows it.
3. **Wave 2 — the coach.** Brief, prompt, call, validator, diff, reconcile with calendar
   update and delete, push, run records, gates; the Coach card and Re-plan; the workflow
   calling the full route.
4. **Later, each its own brainstorm.** Garmin activities as draft sessions; replying to
   the brief; a second user.

Process: this spec and the implementation plan are committed and reviewed by roborev
before any implementation agent is dispatched; findings are fixed by the owner running
`/roborev-fix`. At most two implementation agents at once.

## 13. Dependencies

Two new npm packages, each explained as AGENTS.md requires:

- **`garmin-auth`** — the Garmin Connect client, endpoint table, parsers and token-store
  interface for the post-March-2026 auth flow. Nothing in the project covers this. It
  pulls in `pg`, which we do not use; the alternative of vendoring the six source files
  is kept in reserve if the package stops being maintained.
- **`@anthropic-ai/sdk`** — the Claude API client with `messages.parse` and
  `zodOutputFormat`. Raw `fetch` would mean re-implementing retries, typed errors and
  structured-output parsing.

Python appears only in `scripts/garmin-login.py`, run by hand on the owner's machine. It
is not a build or runtime dependency and has no place in `package.json` or CI.

## 14. Environment and secrets

| where | name | purpose |
|---|---|---|
| Vercel, server-only | `ANTHROPIC_API_KEY` | the planner's Claude calls |
| Vercel, existing | `TOKEN_ENCRYPTION_KEY` | now also protects Garmin tokens |
| GitHub Actions secrets | `PLANNER_EMAIL`, `PLANNER_PASSWORD` | the owner's app login for the clock |
| GitHub Actions variables | `APP_URL`, `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | not secret; the publishable key already ships to browsers |

Documentation this feature owns: the AGENTS.md environment table (the two new rows and
the rotation note), the routes table (`/api/planner/run`, `/api/garmin/tokens`), a note
under multi-user rule 7 that the daily job runs as the user and is not a second
exception, and the README feature list.

## 15. Assumptions to confirm during the spike or Wave 1

- The Tuesday practice is already on the owner's Google Calendar, so it appears as a busy
  block and needs no event from us. If it is not, the commitment is still enforced and
  the owner adds the calendar entry by hand once.
- Supabase Auth's password-grant rate limit tolerates up to twenty-four sign-ins a day:
  one per slot of either clock, minutes 07/22/37/52 of 05–10 UTC (§3.1).
- The watch produces `hrvSummary` and a sleep record with an end timestamp; if HRV is
  absent the brief carries nulls and the coach is told.
- Vercel's project has Fluid compute on (the default), so `maxDuration = 120` is honoured
  on the Hobby plan.

## 16. References

Read on 2026-09-28; they are the evidence behind §4.1 and the runtime decision.

- `garmin-auth` (TypeScript client, endpoint table, parsers, token store):
  https://github.com/drkostas/garmin-auth — `typescript/src/client.ts`, `auth.ts`,
  `endpoints.ts`, `storage.ts`; `docs/troubleshooting.md` ("Garmin's SSO endpoints block
  requests from common cloud IP ranges"); `worker/README.md` ("Garmin blocks the login and
  token exchange from cloud provider IP ranges (Vercel, GitHub Actions, AWS)").
- `python-garminconnect` 0.3.x, the reference client the TypeScript port follows:
  https://github.com/cyberjunky/python-garminconnect and
  https://pypi.org/project/garminconnect/ (0.3.16, 2026-09-18).
- `garth`, deprecated after Garmin's March 2026 change: https://github.com/matin/garth.
- Why Garmin has no personal API (ghurt, updated 2026-07-15):
  https://ghurt.org/garmin-api-for-personal-use.
- Vercel function duration limits (Hobby 300 s with Fluid compute):
  https://vercel.com/docs/functions/configuring-functions/duration.
