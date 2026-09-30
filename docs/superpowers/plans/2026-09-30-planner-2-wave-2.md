# Planner 2.0 — Wave 2 (the coach) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Turn the Wave 1 data path into the Morning Coach: every morning, once last night's sleep is in, build a brief, ask Claude for a seven-day plan, validate it, apply it to `planned_sessions`, reconcile Google Calendar, and push the day's focus — plus a Coach card and a **Re-plan now** button on `/plan`.

**Architecture:** `runMorningPlanner` (`src/utils/planner/agent/run.ts`) is one function behind two doors: the bearer-token route the GitHub Actions clock calls, and a Server Action behind the Re-plan button. It takes a lock row in `planner_runs`, applies the gates, syncs Garmin, and checks freshness. It then loads everything the brief needs, makes one structured Claude call (with one corrective retry), diffs the proposal against the saved plan, and applies the diff. After that it reconciles the calendar from row state and sends a push. Every exit writes its status to the lock row. The pure pieces (brief, validator, diff, prompt, call) take no database and are unit-tested. The stateful pieces (loaders, apply, reconcile, run) are tested against the local Supabase stack.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4, shadcn-ui, Supabase (`@supabase/ssr`, `@supabase/supabase-js`, RLS), vitest + @testing-library/react, date-fns + date-fns-tz, zod 4, `@anthropic-ai/sdk` (new), `web-push` (existing, via `src/utils/push/send.ts`).

**Spec:** `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md`. Read §3 (architecture), §5.2–5.3 (changed tables), §6 (agent contract), §7 (applying the plan), §8 (statuses) and §9.2 (Plan page) before Task 1. This plan implements §12 step 3. Wave 1 (`docs/superpowers/plans/2026-09-28-planner-2-wave-1.md`, merged as PR #29, clock fix PR #30) already shipped **every migration this wave needs**. Wave 2 adds no migration and needs no database deploy.

## Where this plan departs from the spec

Each of these is deliberate. The owner should confirm or reject them in review, not discover them in production.

| # | Spec says | This plan does | Why |
|---|---|---|---|
| D1 | Model `claude-opus-5` (§6.1) | `claude-opus-5-5`, in one constant (`PLANNER_MODEL`) | Opus 5.5 is the current Opus and is cheaper ($4/$20 per MTok against $5/$25). Its effort default is `medium`, so the call sets `effort: 'high'` explicitly, as the spec asks. Reverting is a one-line change. |
| D2 | Refusal → one retry, then `failed_final` (§6.1) | Same, **plus** `fallbacks: "default"` (beta `server-side-fallback-2026-07-01`) | A safety-classifier false positive on a health-data brief re-runs server-side on the recommended fallback model instead of costing the day's plan. |
| D3 | `maxDuration = 120`; request timeout 90 s; SDK default two retries (§3.2, §6.1) | `maxDuration = 300` on the route and the Plan page; SDK `maxRetries: 0`; each attempt's timeout is bounded by a run deadline (≤ 110 s, never past 260 s into the run); `max_tokens` 16000 | 90 s × 3 tries × 2 attempts cannot fit in 120 s, and a function killed mid-run strands its `running` lock for ten minutes. At `effort: 'high'`, thinking counts against `max_tokens`, so 8000 risks a truncated, unparseable plan. A transient Claude error is `failed_retryable`, and the next slot comes 30 minutes later: the spec's own failure matrix (§8) is the retry. Vercel Hobby with Fluid compute allows 300 s (spec §3.2). |
| D4 | Gates run after the Garmin sync; `already_planned` fires on a `done` run (§3.4) | `outside_window` and the final-for-the-day gate run **before** the sync; the final-for-the-day gate fires on **any** final status (`done`, `no_data`, `garmin_disconnected`, `failed_final`) | Otherwise every later slot of a `garmin_disconnected`, `no_data` or `failed_final` day would push the same bad news again. It also spares Garmin a dozen no-op syncs a day. |
| D5 | (silent) | Pushes go out on **scheduled** runs only; a manual Re-plan answers inline | The person who tapped the button is looking at the answer. |
| D6 | `started` = today's session whose start time has passed (§6.2) | `started` = today's session that starts **within 60 minutes** or earlier (`FREEZE_MINUTES`) | The validator forbids proposing a session today that starts within 60 minutes. Such a saved session could never be re-proposed, so the diff would cancel it half an hour before the athlete leaves. |
| D7 | Validate against calendar busy blocks (§6.4) | Busy blocks exclude events whose id belongs to one of the user's own `planned_sessions` rows, both in the brief and in the reconcile's collision check | From the second morning, every coach session is on the calendar. Without this, the coach's own events would be busy blocks, and re-proposing an unchanged session would "overlap" itself. |
| D8 | Commitment rows are never cancelled (§7.1) | A commitment row that matches no current commitment (the owner edited or removed it in Settings) is cancelled | Otherwise an edited commitment leaves a locked phantom session on the Plan page for good. |
| D9 | Output lengths in the schema (§6.3) | Lengths are clamped in code (`clampAgentPlan`) and described in the schema text; they are never a validation failure | Structured outputs does not enforce `maxLength`. A 64-character title should not cost the day's retry. |
| D10 | Retry: violations as a second user turn on the same conversation (§6.4) | Retry: one fresh user turn carrying the brief (cache-hit), the rejected plan and the violations | Echoing a parsed structured-output response, with thinking blocks and possible fallback blocks, back into a conversation has undocumented edge cases. A fresh turn has none, and the model sees exactly the same information. |
| D11 | Reconcile uses `updated_at > google_synced_at` (§7.2) | Same comparison, but the reconcile stamps `google_synced_at` with the **row's own `updated_at`** it just pushed, not the wall clock | That makes the comparison exact with no clock-skew window between Vercel and Postgres, and a row edited mid-reconcile is still caught next time. |
| D12 | Cancelled rows wait for the reconcile (§5.2) | A row being cancelled that has **no** calendar event is deleted at once (`retirePlanRows`); only rows with an event are marked `cancelled` | Without Google connected no reconcile ever runs, and cancelled rows would pile up forever. The reconcile's pass 3 does the same thing anyway. |
| D13 | (silent) | `clearPlan` retires rows like `persistPlanRows` instead of deleting every row | Deleting orphans the calendar events and wipes commitments. |
| D14 | Coach card shown when today has a run row (§9.2) | Also shown when Garmin is connected and no run exists yet | Otherwise Re-plan is unreachable on exactly the morning it exists for. |
| D15 | (silent) | A calendar event gone at update time (404/410) is re-inserted; a transient failure to **read** the calendar before planning is `failed_retryable` | Planning blind would put sessions over meetings. An expired or absent Google connection still plans (the spec's "Google failures never fail a run"). |
| D16 | Route returns its result as JSON (§3.2) | 200 for every status, **502** when the result carries `alert`: `failed_final`, a non-transient Claude API error (4xx other than 408/409/429), a failed apply, an unexpected exception | The workflow's `curl --fail` turns a 502 into GitHub's failure email: a second alarm for the owner that does not depend on push. |

The spec gets a short "Revised in Wave 2" note for D1, D3 and D4 in Task 16, so it stays the reference.

## Global Constraints

- Branch `planner-2-wave-2`, cut from `main` at `64eae0d` (PR #30 merged). Task 1 is the seed commit. Tasks 2–6 (Track A) and 7–10 (Track B) touch disjoint files and may run as two parallel agents in two worktrees, both branched from the seed commit. Tasks 11–17 are serial, after both tracks merge.
- **At most two implementation agents at once** (AGENTS.md, wave rule 3). roborev spawns up to four more per commit: run `roborev pause` for the parallel stretch, then `roborev resume` and `roborev review --branch` once both tracks have merged, **before** Task 11.
- **Track A needs no database.** Every Track A test is a pure unit test. Track B and the serial tasks use the local stack. Only one agent ever resets it, so the Wave 5 "two tracks resetting one database" failure cannot happen.
- Mobile-first. 360 px is the binding viewport. Touch targets ≥ 44 px (`h-11` / `min-h-11`). No horizontal overflow. All user-facing text in English.
- TypeScript strict. No `any` without a comment naming the third-party type issue.
- One new dependency: `@anthropic-ai/sdk` (spec §13). Nothing else.
- **No migrations in this wave.** If a task seems to need one, stop and report: the schema was frozen and deployed in Wave 1.
- Every write path takes `user_id` from `auth.getUser()` (cookie session) or `authenticateBearer` (bearer), never from a body. Every update or delete by id also filters `.eq('user_id', userId)`.
- Nothing logged contains a token, an email, a Garmin payload, the brief, the plan, or a Claude response. Log a step name and a status code.
- `ANTHROPIC_API_KEY` is server-only and read by the SDK from the environment. Never `NEXT_PUBLIC_`, never imported into a client component.
- Local Supabase: API `55321`, DB `55322`. Start with `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`. `psql` is not on PATH; use `docker exec supabase_db_Sport-tracker psql -U postgres -c "..."`. Stack-backed suites self-skip when the stack is down (`checkStackIsUp()` from `@/test/competition-fixtures`).
- `.env.local` points at **production**. Browser checks use `npm run dev:local`.
- **Never deploy.** Task 17 lists what the owner does; nothing in this plan pushes to production.
- Commit after every task with `git commit -F <message file>`, never an inline `-m` (the deploy guard matches phrases in command text). End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- The Write and Edit tools can emit CRLF. After writing a file run `perl -pi -e 's/\r$//' <file>` and check with `od -An -tx1 <file> | tr ' ' '\n' | grep -c '^0d$'` printing `0`.
- `vitest` runs one file with `npx vitest run <path>`; the full suite is `npm run test`.

## Execution shape

```
Task 1  seed: measure machine, install SDK + gate, freeze contracts        (serial)
        ├── Track A (worktree A, no DB)          ├── Track B (worktree B, local stack)
        │   2 window + freshness + fixtures      │   7  calendar.ts: ids, description, update, delete
        │   3 buildBrief (+ golden file)         │   8  Google access + naive-time helpers extracted
        │   4 validateAgentPlan + clamp          │   9  retirePlanRows, persistPlanRows, clearPlan
        │   5 diffPlan                           │   10 syncPlanToCalendar + the button
        │   6 prompt + planWithCoach             │
        └── merge A, merge B (disjoint files), roborev review --branch
Task 11 loadPlannerContext      Task 12 applyPlanDiff + sendPlannerPush
Task 13 runMorningPlanner       Task 14 route, replanNow, workflow
Task 15 Coach card + plan rows  Task 16 seed + docs      Task 17 verify + hand-over
```

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `package.json`, `package-lock.json` | `@anthropic-ai/sdk` | 1 |
| `src/utils/planner/agent/types.ts` (new) | Every cross-file contract: guardrail numbers, `agentPlanSchema`, `PlanRow`, `BriefInputs`, `Brief`, `PlanDiff`, `CoachResult`, run statuses. | 1 |
| `src/utils/planner/agent/types.test.ts` (new) | `zodOutputFormat` accepts the schema under Zod 4. | 1 |
| `src/utils/planner/schedule.ts` | `BusyInterval.eventId?`, `PlannedSlot.details?` (display-only). | 1 |
| `src/utils/planner/agent/window.ts` (new) | Window dates, time arithmetic, `isFrozen`, `commitmentSlots`. | 2 |
| `src/utils/planner/agent/freshness.ts` (new) | `isFreshReadiness`. | 2 |
| `src/utils/planner/agent/__fixtures__/fixtures.ts` (new) | Shared test data for Track A. | 2 |
| `src/utils/planner/agent/brief.ts` (new) | `buildBrief`: rows → the brief JSON. | 3 |
| `src/utils/planner/agent/__fixtures__/brief.golden.json` (new) | The brief's pinned shape. | 3 |
| `src/utils/planner/agent/validate.ts` (new) | `validateAgentPlan`, `clampAgentPlan`. | 4 |
| `src/utils/planner/agent/diff.ts` (new) | `diffPlan`. | 5 |
| `src/utils/planner/agent/prompt.ts` (new) | System prompt and the two user-turn builders. | 6 |
| `src/utils/planner/agent/call.ts` (new) | `anthropicTransport` (the only SDK caller) and `planWithCoach`. | 6 |
| `src/utils/google/calendar.ts` | Event ids on busy intervals; `description`; `updateCalendarEvent`; `deleteCalendarEvent`. | 7 |
| `src/utils/google/access-token.ts` (new) | `getValidAccessToken` (moved) and `getGoogleAccess`. | 8 |
| `src/utils/google/naive-time.ts` (new) | `toNaiveLocal`, `fetchNaiveBusyIntervals` (moved). | 8 |
| `src/app/plan/request-timezone.ts` (new) | `getRequestTimeZone`, `getRequestToday` (the `tz` cookie, moved). | 8 |
| `src/utils/planner/plan-rows.ts` (new) | `retirePlanRows`. | 9 |
| `src/app/plan/persist-plan.ts`, `src/app/plan/actions.ts` | Cancel instead of delete. | 9 |
| `src/utils/planner/calendar-sync.ts` (new) | `syncPlanToCalendar`, the three-pass reconcile. | 10 |
| `src/app/plan/google-actions.ts`, `push-to-google-button.tsx`, `weekly-planner.tsx`, `page.tsx` | The button runs the reconcile. | 10 |
| `src/utils/planner/agent/inputs.ts` (new) | `loadPlannerContext`: every read the brief needs. | 11 |
| `src/utils/planner/agent/apply.ts` (new) | `applyPlanDiff`. | 12 |
| `src/utils/planner/agent/push.ts` (new) | `sendPlannerPush`. | 12 |
| `src/utils/planner/agent/copy.ts` (new) | Every coach-owned sentence: pushes, Re-plan outcomes, status lines. | 13 |
| `src/utils/planner/agent/run.ts` (new) | `runMorningPlanner`. | 13 |
| `src/app/api/planner/run/route.ts` | Calls `runMorningPlanner`. | 14 |
| `src/app/plan/actions.ts` | `replanNow`. | 14 |
| `.github/workflows/morning-planner.yml` | Comment, timeouts. | 14 |
| `src/utils/planner/agent/summary.ts` (new) | `summarizeToday`: run rows → the Coach card's content. | 15 |
| `src/app/plan/coach-card.tsx` (new) | The Coach card and Re-plan button. | 15 |
| `src/app/plan/plan-slot-row.tsx` (new) | One plan row: title, intensity, source, notes. | 15 |
| `supabase/seed.sql` | Ada gets a coach plan and today's run. | 16 |
| `AGENTS.md`, `README.md`, the spec | `ANTHROPIC_API_KEY`, feature list, "Revised in Wave 2". | 16 |

---

### Task 1: Seed — measure the machine, install the SDK behind a gate, freeze the contracts

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `src/utils/planner/agent/types.ts`
- Create: `src/utils/planner/agent/types.test.ts`
- Modify: `src/utils/planner/schedule.ts:40-72`

**Interfaces:**
- Consumes: `TrainingProfile`, `Commitment` from `@/utils/planner/profile`.
- Produces: everything in `types.ts` below, verbatim. Both tracks import it, so **no track edits `types.ts`**. A track that finds a contract wrong stops and reports to the orchestrator. `BusyInterval` gains `eventId?: string`; `PlannedSlot` gains `details?: PlanSlotDetails`.

- [ ] **Step 1: Measure the machine (AGENTS.md wave rule 1)**

```bash
for i in 1 2 3; do s=$(date +%s%N); bash -lc true; e=$(date +%s%N); echo $(( (e-s)/1000000 ))ms; done
docker ps --format '{{.Names}}\t{{.Status}}'
roborev status
```
Expected: every spawn well under 2000 ms; no stray stacks from other projects and nothing crash-looping; roborev idle or near it. If a spawn is over 2 s, **stop and report** before dispatching anything.

- [ ] **Step 2: Install the SDK**

```bash
npm install @anthropic-ai/sdk
node -e "console.log(require('@anthropic-ai/sdk/package.json').version)"
```
Record the version in the commit message.

- [ ] **Step 3: Write `src/utils/planner/agent/types.ts`**

```ts
import { z } from 'zod'
import type { Commitment, TrainingProfile, WeeklyTarget } from '@/utils/planner/profile'
import type { BusyInterval } from '@/utils/planner/schedule'

/**
 * The Morning Coach's shared contracts (spec §5-§8). Frozen by Wave 2's seed
 * commit before either track branched: every name here is used by more than
 * one file, so changing one is a cross-track change.
 *
 * Database rows keep their snake_case column names, as elsewhere in the app.
 */

// ---------------------------------------------------------------------------
// Guardrail numbers (spec §6.4). The prompt quotes them; the validator
// enforces them. One source, so the two can never disagree.
// ---------------------------------------------------------------------------

export const PLAN_WINDOW_DAYS = 7
/** A session today starting sooner than this is frozen: never moved, never proposed. */
export const FREEZE_MINUTES = 60
export const MIN_SESSION_MINUTES = 20
export const MAX_SESSION_MINUTES = 240
export const MAX_SESSIONS_PER_DAY = 2
export const MAX_HARD_PER_DAY = 1
export const MAX_SESSIONS_PER_WINDOW = 10

/** Text caps (spec §6.3). Clamped in code by clampAgentPlan, never a violation. */
export const TEXT_LIMITS = {
    title: 60,
    notes: 400,
    headline: 80,
    guidance: 300,
    pushTitle: 40,
    pushBody: 140,
    changes: 300,
    rationale: 600,
} as const

export const INTENSITIES = ['easy', 'moderate', 'hard'] as const
export type Intensity = (typeof INTENSITIES)[number]
export type PlanSource = 'manual' | 'agent' | 'commitment'

// ---------------------------------------------------------------------------
// What the model returns (spec §6.3). Formats and ranges are checked by
// validateAgentPlan, not here: a structured-output schema that rejects a
// malformed date yields parsed_output = null, which says nothing the model
// can act on. The validator names the field.
// ---------------------------------------------------------------------------

export const agentPlanSchema = z.object({
    plan: z.array(
        z.object({
            date: z.string().describe('yyyy-MM-dd, from today to today + 6'),
            activity_type_id: z.string().describe('an id from activity_types'),
            start_time: z.string().describe('HH:mm, 24-hour, local time'),
            duration_minutes: z.number().int(),
            title: z.string().describe(`at most ${TEXT_LIMITS.title} characters`),
            intensity: z.enum(INTENSITIES),
            notes: z.string().describe(`the actual workout, at most ${TEXT_LIMITS.notes} characters`),
        }),
    ),
    today: z.object({
        headline: z.string().describe(`at most ${TEXT_LIMITS.headline} characters`),
        guidance: z.string().describe(`at most ${TEXT_LIMITS.guidance} characters`),
    }),
    push: z.object({
        title: z.string().describe(`at most ${TEXT_LIMITS.pushTitle} characters`),
        body: z.string().describe(`at most ${TEXT_LIMITS.pushBody} characters`),
    }),
    changes: z.string().describe(`at most ${TEXT_LIMITS.changes} characters`),
    rationale: z.string().describe(`at most ${TEXT_LIMITS.rationale} characters`),
})
export type AgentPlan = z.infer<typeof agentPlanSchema>
export type ProposedSession = AgentPlan['plan'][number]

// ---------------------------------------------------------------------------
// planned_sessions, as the coach reads and writes it.
// ---------------------------------------------------------------------------

export const PLAN_ROW_COLUMNS =
    'id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, status, google_event_id, updated_at, google_synced_at'

export type PlanRow = {
    id: string
    activity_type_id: string
    /** yyyy-MM-dd */
    planned_date: string
    /** HH:mm:ss as Postgres returns TIME, or null for an unplaced manual slot. */
    planned_time: string | null
    duration_minutes: number | null
    title: string | null
    notes: string | null
    intensity: Intensity | null
    source: PlanSource
    status: 'planned' | 'cancelled'
    google_event_id: string | null
    updated_at: string
    google_synced_at: string | null
}

/** A row to insert; user_id is added by the writer from the session. */
export type NewPlanRow = {
    activity_type_id: string
    planned_date: string
    /** HH:mm:00 */
    planned_time: string
    duration_minutes: number
    title: string | null
    notes: string | null
    intensity: Intensity | null
    source: 'agent' | 'commitment'
}

export type SessionPatch = {
    planned_time: string
    duration_minutes: number
    title: string
    notes: string
    intensity: Intensity
}

/** diffPlan's verdict. Row ids only; the writer looks rows up again. */
export type PlanDiff = {
    keep: string[]
    update: { id: string; patch: SessionPatch }[]
    cancel: string[]
    insert: NewPlanRow[]
}

/** What applyPlanDiff did, stored on the run as `changes`. */
export type AppliedChanges = {
    kept: string[]
    updated: string[]
    cancelled: string[]
    inserted: string[]
}

// ---------------------------------------------------------------------------
// The clock. Derived once per run from planner_settings.timezone, never from
// the request (spec §3.4).
// ---------------------------------------------------------------------------

export type PlannerClock = {
    /** yyyy-MM-dd, local */
    today: string
    /** HH:mm, local */
    localTime: string
    /** IANA name */
    timezone: string
}

// ---------------------------------------------------------------------------
// The brief (spec §6.2): its inputs, as the loader fetches them, and the JSON
// the model reads.
// ---------------------------------------------------------------------------

export type MetricsInput = {
    date: string
    resting_hr: number | null
    hrv_last_night: number | null
    hrv_weekly_avg: number | null
    hrv_status: string | null
    sleep_score: number | null
    sleep_minutes: number | null
    body_battery_wake: number | null
    stress_avg: number | null
    training_readiness: number | null
    training_status: string | null
    acute_load: number | null
    load_ratio: number | null
    vo2max: number | null
    steps: number | null
}

export type GarminActivityInput = {
    started_at: string
    sport: string | null
    duration_minutes: number | null
    distance_km: number | null
    avg_hr: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    training_load: number | null
}

export type AppSessionInput = {
    date: string
    activity_type_id: string
    duration_minutes: number
    distance_km: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    load: number
}

export type GymLogInput = {
    completed_at: string
    exercise_name: string
    exercise_type: 'sets_reps_kg' | 'sets_time'
    sets: number | null
    reps: number | null
    weight_kg: number | null
    duration_seconds: number | null
}

export type WeightInput = {
    date: string
    weight_kg: number
    muscle_mass_kg: number | null
    body_fat_mass_kg: number | null
}

export type ActivityTypeInput = { id: string; name: string; category: string }

export type BriefInputs = {
    clock: PlannerClock
    profile: TrainingProfile
    /** HH:mm */
    timeframe: { start: string; end: string }
    metrics: MetricsInput[]
    garminActivities: GarminActivityInput[]
    sessions: AppSessionInput[]
    gymLogs: GymLogInput[]
    weights: WeightInput[]
    /** status = 'planned', planned_date within the window. */
    planRows: PlanRow[]
    /** Naive local busy intervals for the window, as fetchNaiveBusyIntervals returns them. */
    busy: BusyInterval[]
    /** Calendar event ids the user's own planned_sessions rows hold, any status (deviation D7). */
    ownEventIds: string[]
    activityTypes: ActivityTypeInput[]
}

export type BriefReadiness = MetricsInput

export type Brief = {
    today: { date: string; weekday: string; local_time: string; timezone: string }
    profile: {
        weekly_targets: WeeklyTarget[]
        commitments: Commitment[]
        coach_notes: string
        timeframe: { start: string; end: string }
    }
    readiness: BriefReadiness[]
    garmin_activities: {
        date: string
        sport: string | null
        duration_minutes: number | null
        distance_km: number | null
        avg_hr: number | null
        aerobic_te: number | null
        anaerobic_te: number | null
        training_load: number | null
    }[]
    app_sessions: {
        date: string
        activity: string
        duration_minutes: number
        distance_km: number | null
        aerobic_te: number | null
        anaerobic_te: number | null
        load: number
    }[]
    gym_days: { date: string; exercises: { name: string; top_set: string }[] }[]
    weight: { date: string; weight_kg: number; muscle_mass_kg: number | null; body_fat_mass_kg: number | null }[]
    current_plan: {
        id: string
        date: string
        start_time: string | null
        duration_minutes: number | null
        activity_type_id: string
        title: string | null
        intensity: Intensity | null
        source: PlanSource
        locked: boolean
        started: boolean
    }[]
    calendar_busy: { date: string; start_time: string; end_time: string }[]
    activity_types: ActivityTypeInput[]
}

// ---------------------------------------------------------------------------
// Validation and the coach call.
// ---------------------------------------------------------------------------

export type ValidationResult = { ok: true } | { ok: false; violations: string[] }

export type CoachUsage = { model: string; inputTokens: number; outputTokens: number }

export type CoachResult =
    /** A valid plan. firstViolations is non-empty when it took the retry. */
    | ({ kind: 'ok'; plan: AgentPlan; firstViolations: string[] } & CoachUsage)
    /** Two unusable attempts (invalid, refused or unreadable): failed_final. */
    | ({ kind: 'invalid'; violations: string[] } & CoachUsage)
    /** 429, 5xx, timeout, connection, or no time left: failed_retryable. */
    | ({ kind: 'transient'; error: string } & CoachUsage)
    /** Any other error (bad request, bad key): failed_retryable, and the route alerts. */
    | ({ kind: 'error'; error: string } & CoachUsage)

// ---------------------------------------------------------------------------
// Runs (spec §8). 'busy' is an answer, never a stored status: the partial
// unique index refuses the INSERT that would have stored it.
// ---------------------------------------------------------------------------

export type StoredRunStatus =
    | 'running'
    | 'outside_window'
    | 'already_planned'
    | 'calendar_retry'
    | 'waiting_sync'
    | 'no_data'
    | 'garmin_disconnected'
    | 'failed_retryable'
    | 'failed_final'
    | 'done'

export type RunStatus = Exclude<StoredRunStatus, 'running'> | 'busy'
export type RunTrigger = 'schedule' | 'manual'

export type RunResult = {
    status: RunStatus
    runId?: string
    message?: string
    /** The route answers 502 so the workflow's failure email fires (deviation D16). */
    alert?: boolean
}

/** A run with one of these ends the day for scheduled slots (deviation D4). */
export const FINAL_STATUSES: readonly StoredRunStatus[] = ['done', 'no_data', 'garmin_disconnected', 'failed_final']
```

- [ ] **Step 4: Extend `BusyInterval` and `PlannedSlot` in `src/utils/planner/schedule.ts`**

Replace the `BusyInterval` type (around line 40) with:

```ts
export type BusyInterval = {
    start: string
    end: string
    /** The Google event behind this interval, when known. Lets the coach ignore its own events (Planner 2.0, deviation D7). */
    eventId?: string
}
```

Add above `PlannedSlot`:

```ts
/**
 * Display-only detail for a saved plan row (Planner 2.0 §9.2). The page sets
 * it from planned_sessions; the scheduler never does.
 */
export type PlanSlotDetails = {
    id: string
    title: string | null
    notes: string | null
    intensity: 'easy' | 'moderate' | 'hard' | null
    source: 'manual' | 'agent' | 'commitment'
}
```

and add one optional field at the end of `PlannedSlot`:

```ts
    /** Present only for rows read back from planned_sessions. */
    details?: PlanSlotDetails
```

- [ ] **Step 5: Write the SDK gate test `src/utils/planner/agent/types.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { agentPlanSchema } from './types'

// Spec §12 asked the spike to confirm zodOutputFormat accepts the project's
// Zod 4; the spike did not. This is that confirmation, kept as a test so a
// Zod or SDK upgrade that breaks it fails here and not at 08:07 some morning.
describe('agentPlanSchema as a structured-output format', () => {
    it('converts under Zod 4 without throwing', () => {
        expect(() => zodOutputFormat(agentPlanSchema)).not.toThrow()
    })

    it('produces a JSON schema whose top level names every output field', () => {
        const format = zodOutputFormat(agentPlanSchema) as unknown as { schema: { properties: Record<string, unknown> } }
        expect(Object.keys(format.schema.properties).sort()).toEqual(['changes', 'plan', 'push', 'rationale', 'today'])
    })
})
```

- [ ] **Step 6: Run it**

Run: `npx vitest run src/utils/planner/agent/types.test.ts`
Expected: PASS, 2 tests.

**Gate.** If the first test throws (Zod 4 not supported by this SDK version), **stop and report**: decision 7's structured call needs a different binding before any track starts. If only the second fails because the property is not called `schema`, print `zodOutputFormat(agentPlanSchema)`, fix the cast to the real property name, and note it in the commit message.

- [ ] **Step 7: Type-check the exact call Task 6 will make**

Create a throwaway `src/utils/planner/agent/sdk-probe.ts`:

```ts
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { agentPlanSchema } from './types'

const client = new Anthropic({ apiKey: 'probe', maxRetries: 0 })

export async function probe() {
    const response = await client.beta.messages.parse(
        {
            model: 'claude-opus-5-5',
            max_tokens: 16000,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            system: 'probe',
            messages: [{ role: 'user', content: [{ type: 'text', text: '{}', cache_control: { type: 'ephemeral' } }] }],
            output_config: { effort: 'high', format: zodOutputFormat(agentPlanSchema) },
        },
        { timeout: 1000 },
    )
    const u = response.usage
    return [response.parsed_output?.plan.length, response.stop_reason, response.model, u.input_tokens, u.output_tokens, u.cache_read_input_tokens, u.cache_creation_input_tokens]
}
```

Run: `npx tsc --noEmit -p .`
Expected: no errors in `sdk-probe.ts`.

If it does not compile, apply these rules in order, re-running `tsc` after each, and write down which one fired:
1. `format` rejected on the beta path → `grep -rl "OutputFormat" node_modules/@anthropic-ai/sdk/helpers/`. If `helpers/beta/zod` exports a `betaZodOutputFormat`, use it in place of `zodOutputFormat` for the beta call.
2. `fallbacks` or `betas` rejected → delete both lines and switch to `client.messages.parse`. Deviation D2 is then dropped: say so in the commit message and in Task 6's adapter comment.
3. `cache_control` on the text block rejected → remove it. The retry then pays full input price once, which is cents.
4. Anything else → stop and report the compiler output.

Delete `sdk-probe.ts` afterwards. Task 6's `anthropicTransport` must use whichever call shape compiled here.

- [ ] **Step 8: Type-check and lint the seed**

```bash
npx tsc --noEmit -p .
npm run lint
npx vitest run src/utils/planner
```
Expected: clean. The existing `schedule*.test.ts` suites still pass: both new fields are optional.

- [ ] **Step 9: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/types.ts src/utils/planner/agent/types.test.ts src/utils/planner/schedule.ts
git add package.json package-lock.json src/utils/planner/agent/types.ts src/utils/planner/agent/types.test.ts src/utils/planner/schedule.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): Wave 2 seed - coach contracts, SDK behind a Zod 4 gate

Adds @anthropic-ai/sdk <version> (spec 13). types.ts freezes every contract
both Wave 2 tracks share. BusyInterval carries the Google event id and
PlannedSlot carries display-only row detail; both optional.

SDK probe: <which call shape compiled; which fallback rule fired, or none>.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

(`$TMPDIR` is set in Git Bash; if not, use any scratch path outside the repo.)

---
## Track A — the coach's pure logic (no database)

Tasks 2–6, in order, in one worktree branched from the seed commit. Every file is new and lives under `src/utils/planner/agent/`, except the golden file and fixtures under its `__fixtures__/`. Track A never edits `types.ts`, `schedule.ts`, or anything Track B owns.

### Task 2: Window arithmetic, freshness, and the shared fixtures

**Files:**
- Create: `src/utils/planner/agent/window.ts`
- Create: `src/utils/planner/agent/window.test.ts`
- Create: `src/utils/planner/agent/freshness.ts`
- Create: `src/utils/planner/agent/freshness.test.ts`
- Create: `src/utils/planner/agent/__fixtures__/fixtures.ts`

**Interfaces:**
- Consumes: `PlanRow`, `PlannerClock`, `FREEZE_MINUTES`, `PLAN_WINDOW_DAYS` from `./types`; `Commitment` from `@/utils/planner/profile`.
- Produces:
  - `windowDates(today: string): string[]` — the seven `yyyy-MM-dd` dates from `today`.
  - `hhmm(time: string): string` — `'07:00:00'` or `'07:00'` → `'07:00'`.
  - `toMinutes(time: string): number`, `fromMinutes(total: number): string` (`HH:mm`).
  - `overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean` (half-open).
  - `isFrozen(row: Pick<PlanRow, 'planned_date' | 'planned_time'>, clock: PlannerClock): boolean`.
  - `type CommitmentSlot = { date: string; activity_type_id: string; start_time: string; duration_minutes: number; label: string }` and `commitmentSlots(commitments: Commitment[], today: string): CommitmentSlot[]`.
  - `isFreshReadiness(sleepEnd: string | null | undefined, clock: PlannerClock): boolean`.
  - Fixtures: `RUN`, `GYM`, `TENNIS`, `CLOCK`, `planRow()`, `proposed()`, `agentPlan()`, `metric()`, `baseInputs()`.

- [ ] **Step 1: Write the fixtures `src/utils/planner/agent/__fixtures__/fixtures.ts`**

```ts
import type { AgentPlan, BriefInputs, MetricsInput, PlanRow, PlannerClock, ProposedSession } from '../types'

/**
 * Shared Track A test data. Tuesday 6 October 2026, 09:00 in Helsinki
 * (06:00Z, EEST). The window runs Tuesday 6 to Monday 12 October; the
 * athlete's Tuesday tennis practice falls on day one.
 */

export const RUN = '00000000-0000-4000-8000-0000000000a1'
export const GYM = '00000000-0000-4000-8000-0000000000a2'
export const TENNIS = '00000000-0000-4000-8000-0000000000a3'

export const CLOCK: PlannerClock = { today: '2026-10-06', localTime: '09:00', timezone: 'Europe/Helsinki' }

export function planRow(overrides: Partial<PlanRow> = {}): PlanRow {
    return {
        id: 'row-1',
        activity_type_id: RUN,
        planned_date: '2026-10-07',
        planned_time: '07:00:00',
        duration_minutes: 45,
        title: 'Easy run',
        notes: 'Zone 2, conversational.',
        intensity: 'easy',
        source: 'agent',
        status: 'planned',
        google_event_id: null,
        updated_at: '2026-10-05T05:00:00+00:00',
        google_synced_at: null,
        ...overrides,
    }
}

export function proposed(overrides: Partial<ProposedSession> = {}): ProposedSession {
    return {
        date: '2026-10-07',
        activity_type_id: RUN,
        start_time: '07:00',
        duration_minutes: 45,
        title: 'Easy run',
        intensity: 'easy',
        notes: 'Zone 2, conversational.',
        ...overrides,
    }
}

export function agentPlan(plan: ProposedSession[] = [proposed()]): AgentPlan {
    return {
        plan,
        today: { headline: 'Easy day', guidance: 'HRV is below your weekly average; keep it light.' },
        push: { title: 'Easy day', body: 'Mobility only today; tennis tonight.' },
        changes: 'No changes.',
        rationale: 'Readiness dipped overnight, so the week starts gently.',
    }
}

export function metric(date: string, overrides: Partial<MetricsInput> = {}): MetricsInput {
    return {
        date,
        resting_hr: 46,
        hrv_last_night: 52,
        hrv_weekly_avg: 55,
        hrv_status: 'BALANCED',
        sleep_score: 78,
        sleep_minutes: 440,
        body_battery_wake: 72,
        stress_avg: 28,
        training_readiness: null,
        training_status: 'PRODUCTIVE_1',
        acute_load: 310,
        load_ratio: 0.95,
        vo2max: 51.2,
        steps: 8200,
        ...overrides,
    }
}

export function baseInputs(overrides: Partial<BriefInputs> = {}): BriefInputs {
    return {
        clock: CLOCK,
        profile: {
            timezone: 'Europe/Helsinki',
            coach_notes: 'Three runs a week: short easy, intervals, long easy.',
            weekly_targets: [
                { activity_type_id: RUN, per_week: 3 },
                { activity_type_id: GYM, per_week: 1 },
            ],
            commitments: [
                { activity_type_id: TENNIS, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' },
            ],
        },
        timeframe: { start: '06:00', end: '21:00' },
        metrics: [
            metric('2026-09-28'), // outside the seven readiness days: dropped
            metric('2026-10-06', { hrv_last_night: 41, hrv_status: 'LOW' }),
            metric('2026-10-05', { sleep_score: null, sleep_minutes: null }), // watch off: nulls stay nulls
        ],
        garminActivities: [
            { started_at: '2026-10-04T15:00:00Z', sport: 'running', duration_minutes: 50, distance_km: 9.1, avg_hr: 148, aerobic_te: 3.1, anaerobic_te: 0.4, training_load: 95 },
            { started_at: '2026-09-20T15:00:00Z', sport: 'running', duration_minutes: 40, distance_km: 7, avg_hr: 140, aerobic_te: 2.8, anaerobic_te: 0.1, training_load: 70 },
        ],
        sessions: [
            { date: '2026-10-03', activity_type_id: GYM, duration_minutes: 60, distance_km: null, aerobic_te: null, anaerobic_te: null, load: 40 },
        ],
        gymLogs: [
            { completed_at: '2026-10-03T14:00:00Z', exercise_name: 'Squat', exercise_type: 'sets_reps_kg', sets: 3, reps: 8, weight_kg: 60, duration_seconds: null },
            { completed_at: '2026-10-03T14:10:00Z', exercise_name: 'Squat', exercise_type: 'sets_reps_kg', sets: 2, reps: 5, weight_kg: 70, duration_seconds: null },
            { completed_at: '2026-10-03T14:30:00Z', exercise_name: 'Plank', exercise_type: 'sets_time', sets: 3, reps: null, weight_kg: null, duration_seconds: 45 },
        ],
        weights: [
            { date: '2026-09-01', weight_kg: 75.1, muscle_mass_kg: 35.2, body_fat_mass_kg: 11.4 },
            { date: '2026-09-08', weight_kg: 74.8, muscle_mass_kg: null, body_fat_mass_kg: null },
            { date: '2026-09-15', weight_kg: 74.9, muscle_mass_kg: 35.4, body_fat_mass_kg: 11.1 },
            { date: '2026-09-22', weight_kg: 74.6, muscle_mass_kg: 35.5, body_fat_mass_kg: 10.9 },
            { date: '2026-09-29', weight_kg: 74.4, muscle_mass_kg: 35.5, body_fat_mass_kg: 10.8 },
        ],
        planRows: [
            planRow({ id: 'row-1' }),
            planRow({
                id: 'row-c',
                activity_type_id: TENNIS,
                planned_date: '2026-10-06',
                planned_time: '18:00:00',
                duration_minutes: 90,
                title: 'Tennis practice',
                notes: null,
                intensity: null,
                source: 'commitment',
            }),
        ],
        busy: [
            { start: '2026-10-08T12:00:00', end: '2026-10-08T13:00:00', eventId: 'evt-meeting' },
            { start: '2026-10-07T07:00:00', end: '2026-10-07T07:45:00', eventId: 'evt-own' },
        ],
        ownEventIds: ['evt-own'],
        activityTypes: [
            { id: TENNIS, name: 'Tennis', category: 'TENNIS' },
            { id: RUN, name: 'Run', category: 'RUN' },
            { id: GYM, name: 'Gym', category: 'GYM' },
        ],
        ...overrides,
    }
}
```

- [ ] **Step 2: Write the failing tests `src/utils/planner/agent/window.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { commitmentSlots, fromMinutes, hhmm, isFrozen, overlaps, toMinutes, windowDates } from './window'
import { CLOCK, TENNIS } from './__fixtures__/fixtures'

describe('windowDates', () => {
    it('is today and the six days after it', () => {
        expect(windowDates('2026-10-06')).toEqual([
            '2026-10-06', '2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12',
        ])
    })

    it('crosses a month end', () => {
        expect(windowDates('2026-10-29').at(-1)).toBe('2026-11-04')
    })
})

describe('time arithmetic', () => {
    it('normalises Postgres TIME to HH:mm', () => {
        expect(hhmm('07:05:00')).toBe('07:05')
        expect(hhmm('07:05')).toBe('07:05')
    })

    it('round-trips minutes', () => {
        expect(toMinutes('18:30')).toBe(1110)
        expect(fromMinutes(1110)).toBe('18:30')
        expect(fromMinutes(65)).toBe('01:05')
    })

    it('treats touching intervals as not overlapping', () => {
        expect(overlaps(60, 120, 120, 180)).toBe(false)
        expect(overlaps(60, 121, 120, 180)).toBe(true)
    })
})

describe('isFrozen', () => {
    // CLOCK is 09:00 local on 2026-10-06; FREEZE_MINUTES is 60.
    it('freezes a session today that has already started', () => {
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: '08:00:00' }, CLOCK)).toBe(true)
    })

    it('freezes a session today starting within the next hour (deviation D6)', () => {
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: '09:59:00' }, CLOCK)).toBe(true)
    })

    it('does not freeze one exactly an hour away, or later', () => {
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: '10:00:00' }, CLOCK)).toBe(false)
    })

    it('never freezes another day or an unplaced slot', () => {
        expect(isFrozen({ planned_date: '2026-10-07', planned_time: '07:00:00' }, CLOCK)).toBe(false)
        expect(isFrozen({ planned_date: '2026-10-06', planned_time: null }, CLOCK)).toBe(false)
    })
})

describe('commitmentSlots', () => {
    it('places a weekly commitment on each matching weekday of the window', () => {
        const slots = commitmentSlots(
            [{ activity_type_id: TENNIS, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
            '2026-10-06',
        )
        expect(slots).toEqual([
            { date: '2026-10-06', activity_type_id: TENNIS, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' },
        ])
    })

    it('is empty with no commitments', () => {
        expect(commitmentSlots([], '2026-10-06')).toEqual([])
    })
})
```

- [ ] **Step 3: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/window.test.ts`
Expected: FAIL — `Failed to resolve import "./window"`.

- [ ] **Step 4: Write `src/utils/planner/agent/window.ts`**

```ts
import { addDays, format, getDay, parseISO } from 'date-fns'
import type { Commitment } from '@/utils/planner/profile'
import { FREEZE_MINUTES, PLAN_WINDOW_DAYS, type PlanRow, type PlannerClock } from './types'

/**
 * Calendar arithmetic for the coach. Everything here works on naive local
 * dates (yyyy-MM-dd) and times (HH:mm): the clock was converted from the
 * profile's timezone once, at the start of the run, and nothing downstream
 * needs to know which zone it was.
 */

export function windowDates(today: string): string[] {
    const start = parseISO(today)
    return Array.from({ length: PLAN_WINDOW_DAYS }, (_, offset) => format(addDays(start, offset), 'yyyy-MM-dd'))
}

export function hhmm(time: string): string {
    return time.slice(0, 5)
}

export function toMinutes(time: string): number {
    const [hours, minutes] = time.split(':').map(Number)
    return hours * 60 + minutes
}

export function fromMinutes(total: number): string {
    const hours = Math.floor(total / 60)
    const minutes = total % 60
    return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/** Half-open intervals: a session ending at 10:00 does not overlap one starting at 10:00. */
export function overlaps(aStart: number, aEnd: number, bStart: number, bEnd: number): boolean {
    return aStart < bEnd && bStart < aEnd
}

/**
 * A session the coach may no longer touch: today, and started or starting
 * within FREEZE_MINUTES. The validator refuses proposals inside that hour,
 * so a saved session there could never be re-proposed; freezing it is what
 * stops the diff from cancelling it (deviation D6).
 */
export function isFrozen(row: Pick<PlanRow, 'planned_date' | 'planned_time'>, clock: PlannerClock): boolean {
    if (row.planned_date !== clock.today || row.planned_time === null) return false
    return toMinutes(hhmm(row.planned_time)) < toMinutes(clock.localTime) + FREEZE_MINUTES
}

export type CommitmentSlot = {
    date: string
    activity_type_id: string
    start_time: string
    duration_minutes: number
    label: string
}

/** Each weekly commitment, placed on every date of the window whose weekday matches. */
export function commitmentSlots(commitments: Commitment[], today: string): CommitmentSlot[] {
    return windowDates(today).flatMap(date => {
        const weekday = getDay(parseISO(date))
        return commitments
            .filter(commitment => commitment.weekday === weekday)
            .map(commitment => ({
                date,
                activity_type_id: commitment.activity_type_id,
                start_time: commitment.start_time,
                duration_minutes: commitment.duration_minutes,
                label: commitment.label,
            }))
    })
}
```

- [ ] **Step 5: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/agent/window.test.ts`
Expected: PASS.

- [ ] **Step 6: Write the failing test `src/utils/planner/agent/freshness.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { isFreshReadiness } from './freshness'
import { CLOCK } from './__fixtures__/fixtures'

// The spike only observed the synced branch (spikes/2026-09-29 §4), so the
// stale and absent branches here are constructed, as that note requires.
describe('isFreshReadiness', () => {
    it('is fresh when last night ended this morning, local time', () => {
        expect(isFreshReadiness('2026-10-06T03:15:00Z', CLOCK)).toBe(true) // 06:15 Helsinki
    })

    it('judges the date in the profile timezone, not UTC', () => {
        expect(isFreshReadiness('2026-10-05T21:30:00Z', CLOCK)).toBe(true) // 00:30 on the 6th in Helsinki
    })

    it('is stale when the latest sleep ended yesterday', () => {
        expect(isFreshReadiness('2026-10-05T03:15:00Z', CLOCK)).toBe(false)
    })

    it('is stale when there is no sleep record, or an unreadable one', () => {
        expect(isFreshReadiness(null, CLOCK)).toBe(false)
        expect(isFreshReadiness(undefined, CLOCK)).toBe(false)
        expect(isFreshReadiness('not a date', CLOCK)).toBe(false)
    })
})
```

- [ ] **Step 7: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/freshness.test.ts`
Expected: FAIL — cannot resolve `./freshness`.

- [ ] **Step 8: Write `src/utils/planner/agent/freshness.ts`**

```ts
import { formatInTimeZone } from 'date-fns-tz'
import type { PlannerClock } from './types'

/**
 * Spec §4.4: today's readiness describes this morning once today's
 * garmin_daily_metrics row has a sleep_end on today's local date. Garmin
 * writes a night only after the watch syncs post-wake, so anything else
 * means planning would run on yesterday's numbers.
 */
export function isFreshReadiness(sleepEnd: string | null | undefined, clock: PlannerClock): boolean {
    if (!sleepEnd) return false
    const ended = new Date(sleepEnd)
    if (Number.isNaN(ended.getTime())) return false
    return formatInTimeZone(ended, clock.timezone, 'yyyy-MM-dd') === clock.today
}
```

- [ ] **Step 9: Run both, then commit**

Run: `npx vitest run src/utils/planner/agent/window.test.ts src/utils/planner/agent/freshness.test.ts`
Expected: PASS.

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/window.ts src/utils/planner/agent/window.test.ts src/utils/planner/agent/freshness.ts src/utils/planner/agent/freshness.test.ts src/utils/planner/agent/__fixtures__/fixtures.ts
git add src/utils/planner/agent/window.ts src/utils/planner/agent/window.test.ts src/utils/planner/agent/freshness.ts src/utils/planner/agent/freshness.test.ts src/utils/planner/agent/__fixtures__/fixtures.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): coach window arithmetic, freshness rule, shared fixtures

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 3: `buildBrief`

**Files:**
- Create: `src/utils/planner/agent/brief.ts`
- Create: `src/utils/planner/agent/brief.test.ts`
- Create (generated in Step 5, then reviewed): `src/utils/planner/agent/__fixtures__/brief.golden.json`

**Interfaces:**
- Consumes: `BriefInputs`, `Brief` from `./types`; `windowDates`, `hhmm`, `isFrozen` from `./window`; `WEEKDAY_LABELS` from `@/utils/planner/profile`.
- Produces: `buildBrief(inputs: BriefInputs): Brief` — pure and deterministic, with key order fixed by the object literals, so the golden file makes any change to the prompt-cache prefix visible in review.

- [ ] **Step 1: Write the failing tests `src/utils/planner/agent/brief.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { CLOCK, RUN, baseInputs, planRow } from './__fixtures__/fixtures'

describe('buildBrief', () => {
    it('matches the golden file (a changed brief shape is a visible diff in review)', async () => {
        await expect(JSON.stringify(buildBrief(baseInputs()), null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/brief.golden.json')
    })

    it('states today in the profile timezone', () => {
        expect(buildBrief(baseInputs()).today).toEqual({
            date: '2026-10-06', weekday: 'Tuesday', local_time: '09:00', timezone: 'Europe/Helsinki',
        })
    })

    it('keeps the last seven days of readiness, oldest first, with null metrics left null', () => {
        const readiness = buildBrief(baseInputs()).readiness
        expect(readiness.map(r => r.date)).toEqual(['2026-10-05', '2026-10-06'])
        expect(readiness[0].sleep_score).toBeNull()
    })

    it('marks commitments locked and near-term sessions started', () => {
        const brief = buildBrief(baseInputs({
            planRows: [
                planRow({ id: 'soon', planned_date: CLOCK.today, planned_time: '09:30:00' }),
                planRow({ id: 'later', planned_date: CLOCK.today, planned_time: '12:00:00' }),
                ...baseInputs().planRows,
            ],
        }))
        const byId = Object.fromEntries(brief.current_plan.map(r => [r.id, r]))
        expect(byId['soon']).toMatchObject({ started: true, locked: false })
        expect(byId['later']).toMatchObject({ started: false, locked: false })
        expect(byId['row-c']).toMatchObject({ locked: true, source: 'commitment' })
    })

    it('drops cancelled rows and rows outside the window', () => {
        const brief = buildBrief(baseInputs({
            planRows: [
                planRow({ id: 'gone', status: 'cancelled' }),
                planRow({ id: 'past', planned_date: '2026-10-05' }),
                planRow({ id: 'beyond', planned_date: '2026-10-13' }),
                planRow({ id: 'kept' }),
            ],
        }))
        expect(brief.current_plan.map(r => r.id)).toEqual(['kept'])
    })

    it("hides the athlete's own calendar events from the busy blocks (deviation D7)", () => {
        expect(buildBrief(baseInputs()).calendar_busy).toEqual([
            { date: '2026-10-08', start_time: '12:00', end_time: '13:00' },
        ])
    })

    it('dates Garmin activities in local time and keeps fourteen days', () => {
        expect(buildBrief(baseInputs()).garmin_activities.map(a => a.date)).toEqual(['2026-10-04'])
    })

    it('names app sessions by activity type', () => {
        expect(buildBrief(baseInputs()).app_sessions[0]).toMatchObject({ date: '2026-10-03', activity: 'Gym' })
    })

    it('reduces a gym day to each exercise at its top set', () => {
        expect(buildBrief(baseInputs()).gym_days).toEqual([
            { date: '2026-10-03', exercises: [{ name: 'Plank', top_set: '3×45 s' }, { name: 'Squat', top_set: '2×5 @ 70 kg' }] },
        ])
    })

    it('keeps the last four weigh-ins, oldest first', () => {
        expect(buildBrief(baseInputs()).weight.map(w => w.date)).toEqual(['2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'])
    })

    it('lists activity types in a stable order', () => {
        expect(buildBrief(baseInputs()).activity_types.map(t => t.name)).toEqual(['Gym', 'Run', 'Tennis'])
    })

    it('falls back to "Unknown" for a session whose type is gone', () => {
        const brief = buildBrief(baseInputs({ activityTypes: [{ id: RUN, name: 'Run', category: 'RUN' }] }))
        expect(brief.app_sessions[0].activity).toBe('Unknown')
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts`
Expected: FAIL — cannot resolve `./brief`.

- [ ] **Step 3: Write `src/utils/planner/agent/brief.ts`**

```ts
import { addDays, format, getDay, parseISO } from 'date-fns'
import { formatInTimeZone } from 'date-fns-tz'
import { WEEKDAY_LABELS } from '@/utils/planner/profile'
import { hhmm, isFrozen, windowDates } from './window'
import type { Brief, BriefInputs, GymLogInput } from './types'

/**
 * The single user message the coach reads (spec §6.2). Pure: a function of
 * rows the caller already fetched. Everything in it is the calling user's
 * own data.
 *
 * Determinism matters twice. The golden test pins the shape, so a change
 * here is a reviewable diff. And the retry turn re-sends this exact string
 * as a cached block, so it must serialise identically both times.
 * Every list is sorted explicitly with plain string comparison, never
 * localeCompare, which varies by runtime locale.
 */

const HISTORY_DAYS = 14
const READINESS_DAYS = 7
const WEIGHT_ENTRIES = 4

function byString<T>(key: (item: T) => string) {
    return (a: T, b: T) => {
        const ka = key(a)
        const kb = key(b)
        return ka < kb ? -1 : ka > kb ? 1 : 0
    }
}

function topSet(logs: GymLogInput[]): string {
    const timed = logs[0].exercise_type === 'sets_time'
    const best = [...logs].sort((a, b) =>
        timed
            ? (b.duration_seconds ?? 0) - (a.duration_seconds ?? 0)
            : (b.weight_kg ?? 0) - (a.weight_kg ?? 0) || (b.reps ?? 0) - (a.reps ?? 0),
    )[0]
    const sets = best.sets ?? 1
    if (timed) return `${sets}×${best.duration_seconds ?? 0} s`
    const reps = best.reps ?? 0
    return best.weight_kg === null ? `${sets}×${reps}` : `${sets}×${reps} @ ${best.weight_kg} kg`
}

export function buildBrief(inputs: BriefInputs): Brief {
    const { clock } = inputs
    const dates = windowDates(clock.today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    const today = parseISO(clock.today)
    const readinessFrom = format(addDays(today, -(READINESS_DAYS - 1)), 'yyyy-MM-dd')
    const historyFrom = format(addDays(today, -(HISTORY_DAYS - 1)), 'yyyy-MM-dd')
    const localDate = (iso: string) => formatInTimeZone(new Date(iso), clock.timezone, 'yyyy-MM-dd')
    const nameById = new Map(inputs.activityTypes.map(type => [type.id, type.name]))
    const ownEvents = new Set(inputs.ownEventIds)

    const gymByDate = new Map<string, Map<string, GymLogInput[]>>()
    for (const log of inputs.gymLogs) {
        const date = localDate(log.completed_at)
        if (date < historyFrom || date > clock.today) continue
        const exercises = gymByDate.get(date) ?? new Map<string, GymLogInput[]>()
        exercises.set(log.exercise_name, [...(exercises.get(log.exercise_name) ?? []), log])
        gymByDate.set(date, exercises)
    }

    return {
        today: {
            date: clock.today,
            weekday: WEEKDAY_LABELS[getDay(today)],
            local_time: clock.localTime,
            timezone: clock.timezone,
        },
        profile: {
            weekly_targets: inputs.profile.weekly_targets,
            commitments: inputs.profile.commitments,
            coach_notes: inputs.profile.coach_notes,
            timeframe: inputs.timeframe,
        },
        readiness: inputs.metrics
            .filter(m => m.date >= readinessFrom && m.date <= clock.today)
            .sort(byString(m => m.date))
            .map(m => ({
                date: m.date,
                resting_hr: m.resting_hr,
                hrv_last_night: m.hrv_last_night,
                hrv_weekly_avg: m.hrv_weekly_avg,
                hrv_status: m.hrv_status,
                sleep_score: m.sleep_score,
                sleep_minutes: m.sleep_minutes,
                body_battery_wake: m.body_battery_wake,
                stress_avg: m.stress_avg,
                training_readiness: m.training_readiness,
                training_status: m.training_status,
                acute_load: m.acute_load,
                load_ratio: m.load_ratio,
                vo2max: m.vo2max,
                steps: m.steps,
            })),
        garmin_activities: inputs.garminActivities
            .map(a => ({
                date: localDate(a.started_at),
                sport: a.sport,
                duration_minutes: a.duration_minutes,
                distance_km: a.distance_km,
                avg_hr: a.avg_hr,
                aerobic_te: a.aerobic_te,
                anaerobic_te: a.anaerobic_te,
                training_load: a.training_load,
                sortKey: a.started_at,
            }))
            .filter(a => a.date >= historyFrom && a.date <= clock.today)
            .sort(byString(a => a.sortKey))
            .map(({ sortKey: _sortKey, ...activity }) => activity),
        app_sessions: inputs.sessions
            .filter(s => s.date >= historyFrom && s.date <= clock.today)
            .sort(byString(s => s.date))
            .map(s => ({
                date: s.date,
                activity: nameById.get(s.activity_type_id) ?? 'Unknown',
                duration_minutes: s.duration_minutes,
                distance_km: s.distance_km,
                aerobic_te: s.aerobic_te,
                anaerobic_te: s.anaerobic_te,
                load: s.load,
            })),
        gym_days: [...gymByDate.entries()]
            .sort(byString(([date]) => date))
            .map(([date, exercises]) => ({
                date,
                exercises: [...exercises.entries()]
                    .sort(byString(([name]) => name))
                    .map(([name, logs]) => ({ name, top_set: topSet(logs) })),
            })),
        weight: [...inputs.weights]
            .sort(byString(w => w.date))
            .slice(-WEIGHT_ENTRIES)
            .map(w => ({
                date: w.date,
                weight_kg: w.weight_kg,
                muscle_mass_kg: w.muscle_mass_kg,
                body_fat_mass_kg: w.body_fat_mass_kg,
            })),
        current_plan: inputs.planRows
            .filter(r => r.status === 'planned' && r.planned_date >= first && r.planned_date <= last)
            .sort(byString(r => `${r.planned_date} ${r.planned_time ?? '99'} ${r.id}`))
            .map(r => ({
                id: r.id,
                date: r.planned_date,
                start_time: r.planned_time === null ? null : hhmm(r.planned_time),
                duration_minutes: r.duration_minutes,
                activity_type_id: r.activity_type_id,
                title: r.title,
                intensity: r.intensity,
                source: r.source,
                locked: r.source === 'commitment',
                started: isFrozen(r, clock),
            })),
        calendar_busy: inputs.busy
            .filter(b => !(b.eventId !== undefined && ownEvents.has(b.eventId)))
            .map(b => ({ date: b.start.slice(0, 10), start_time: b.start.slice(11, 16), end_time: b.end.slice(11, 16) }))
            .filter(b => b.date >= first && b.date <= last)
            .sort(byString(b => `${b.date} ${b.start_time} ${b.end_time}`)),
        activity_types: [...inputs.activityTypes]
            .sort(byString(t => t.name))
            .map(t => ({ id: t.id, name: t.name, category: t.category })),
    }
}
```

- [ ] **Step 4: Run the behaviour tests**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts -t "states today|readiness|locked|cancelled|calendar|Garmin|sessions|gym|weigh-ins|stable order|Unknown"`
Expected: PASS for all eleven named tests.

- [ ] **Step 5: Generate the golden file, then read it**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts`
Expected: PASS. Vitest writes `__fixtures__/brief.golden.json` on first run. Open it and check by eye that `readiness` has two entries, `calendar_busy` one, `current_plan` two, `gym_days` one, and that no field reads `undefined`. The golden file is the prompt-cache prefix: from here on, a change to it is a deliberate, reviewed change.

- [ ] **Step 6: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/brief.ts src/utils/planner/agent/brief.test.ts
git add src/utils/planner/agent/brief.ts src/utils/planner/agent/brief.test.ts src/utils/planner/agent/__fixtures__/brief.golden.json
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): buildBrief with a golden file pinning the brief's shape

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 4: `validateAgentPlan` and `clampAgentPlan`

**Files:**
- Create: `src/utils/planner/agent/validate.ts`
- Create: `src/utils/planner/agent/validate.test.ts`

**Interfaces:**
- Consumes: `AgentPlan`, `Brief`, `ValidationResult`, the guardrail constants and `TEXT_LIMITS` from `./types`; `windowDates`, `toMinutes`, `fromMinutes`, `overlaps`, `commitmentSlots` from `./window`; `DEFAULT_SESSION_DURATION_MINUTES` from `@/utils/planner/schedule`; `buildBrief` from `./brief` (tests only).
- Produces:
  - `validateAgentPlan(plan: AgentPlan, brief: Brief): ValidationResult` — pure. Each violation is a sentence addressed to the model, naming the offending entry as `plan[i] (date start)`.
  - `clampAgentPlan(plan: AgentPlan): AgentPlan` — cuts each text field to `TEXT_LIMITS`, ending in `…` when cut.

- [ ] **Step 1: Write the failing tests `src/utils/planner/agent/validate.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { clampAgentPlan, validateAgentPlan } from './validate'
import { CLOCK, GYM, RUN, agentPlan, baseInputs, planRow, proposed } from './__fixtures__/fixtures'
import type { ProposedSession } from './types'

const brief = buildBrief(baseInputs())

const VALID: ProposedSession[] = [
    proposed(), // Wed 07:00 run: sits on the athlete's own event, which D7 ignores
    proposed({ date: '2026-10-09', activity_type_id: GYM, start_time: '17:00', duration_minutes: 60, title: 'Full body', intensity: 'moderate' }),
    proposed({ date: '2026-10-10', start_time: '08:00', duration_minutes: 60, title: 'Intervals 6×3 min', intensity: 'hard' }),
]

function violationsOf(plan: ProposedSession[], b = brief): string[] {
    const result = validateAgentPlan(agentPlan(plan), b)
    return result.ok ? [] : result.violations
}

describe('validateAgentPlan', () => {
    it('accepts a plan that keeps every rule', () => {
        expect(validateAgentPlan(agentPlan(VALID), brief)).toEqual({ ok: true })
    })

    it('accepts an empty week (a sick week is the coach’s call)', () => {
        expect(validateAgentPlan(agentPlan([]), brief)).toEqual({ ok: true })
    })

    it('refuses a date outside today..today+6', () => {
        expect(violationsOf([proposed({ date: '2026-10-13' })])).toEqual([
            'plan[0] (2026-10-13 07:00): date must be between 2026-10-06 and 2026-10-12.',
        ])
    })

    it('refuses a malformed date or time', () => {
        expect(violationsOf([proposed({ date: '7 Oct' })])[0]).toContain('date must be between')
        expect(violationsOf([proposed({ start_time: '7:00' })])[0]).toContain('start_time must be HH:mm')
    })

    it('refuses an activity type the athlete does not have', () => {
        expect(violationsOf([proposed({ activity_type_id: 'not-mine' })])[0]).toContain('activity_type_id is not one of activity_types')
    })

    it('refuses a session that starts before or ends after the timeframe', () => {
        expect(violationsOf([proposed({ start_time: '05:30' })])[0]).toContain('must start at or after 06:00 and end by 21:00')
        expect(violationsOf([proposed({ start_time: '20:30', duration_minutes: 60 })])[0]).toContain('end by 21:00')
    })

    it('refuses an overlap with a calendar busy block', () => {
        expect(violationsOf([proposed({ date: '2026-10-08', start_time: '12:30' })])[0]).toContain('overlaps a calendar event 12:00–13:00')
    })

    it('refuses an overlap with a commitment', () => {
        expect(violationsOf([proposed({ date: CLOCK.today, start_time: '18:30' })])[0]).toContain('overlaps the commitment "Tennis practice" at 18:00')
    })

    it('refuses an overlap with a started session', () => {
        const withStarted = buildBrief(baseInputs({
            planRows: [...baseInputs().planRows, planRow({ id: 'now', planned_date: CLOCK.today, planned_time: '09:30:00', duration_minutes: 60 })],
        }))
        const result = violationsOf([proposed({ date: CLOCK.today, start_time: '10:00' })], withStarted)
        expect(result.some(v => v.includes('overlaps the session at 09:30'))).toBe(true)
    })

    it('refuses two proposals that overlap each other', () => {
        const result = violationsOf([proposed(), proposed({ activity_type_id: GYM, start_time: '07:30' })])
        expect(result).toEqual(['plan[1] (2026-10-07 07:30): overlaps plan[0] at 07:00.'])
    })

    it('refuses a session today that starts within the next hour', () => {
        expect(violationsOf([proposed({ date: CLOCK.today, start_time: '09:45' })])[0]).toContain("today's sessions must start at 10:00 or later")
    })

    it('refuses durations under 20 or over 240 minutes', () => {
        expect(violationsOf([proposed({ duration_minutes: 15 })])[0]).toContain('duration_minutes must be a whole number from 20 to 240')
        expect(violationsOf([proposed({ start_time: '08:00', duration_minutes: 250 })])[0]).toContain('from 20 to 240')
    })

    it('refuses more than two sessions on a day', () => {
        const day = '2026-10-09'
        const result = violationsOf([
            proposed({ date: day, start_time: '07:00' }),
            proposed({ date: day, start_time: '12:00', activity_type_id: GYM }),
            proposed({ date: day, start_time: '17:00' }),
        ])
        expect(result).toEqual(['2026-10-09 holds 3 sessions; the most is 2.'])
    })

    it('counts the commitment towards the day limit', () => {
        const result = violationsOf([
            proposed({ date: CLOCK.today, start_time: '10:30' }),
            proposed({ date: CLOCK.today, start_time: '13:00', activity_type_id: GYM }),
        ])
        expect(result).toEqual(['2026-10-06 holds 3 sessions; the most is 2.'])
    })

    it('refuses more than one hard session on a day', () => {
        const result = violationsOf([
            proposed({ date: '2026-10-09', start_time: '07:00', intensity: 'hard' }),
            proposed({ date: '2026-10-09', start_time: '17:00', activity_type_id: GYM, intensity: 'hard' }),
        ])
        expect(result).toEqual(['2026-10-09 holds 2 hard sessions; the most is 1.'])
    })

    it('refuses more than ten sessions in the window', () => {
        const days = ['2026-10-07', '2026-10-08', '2026-10-09', '2026-10-10', '2026-10-11', '2026-10-12']
        const plan = days.flatMap(date => [
            proposed({ date, start_time: '06:30', duration_minutes: 30 }),
            proposed({ date, start_time: '19:00', duration_minutes: 30, activity_type_id: GYM }),
        ])
        // 12 proposals + today's commitment = 13
        expect(violationsOf(plan)).toContain('The window holds 13 sessions; the most is 10.')
    })
})

describe('clampAgentPlan', () => {
    it('cuts over-long text to its limit, marked with an ellipsis', () => {
        const long = 'x'.repeat(70)
        const plan = clampAgentPlan({ ...agentPlan([proposed({ title: long })]), changes: 'y'.repeat(400) })
        expect(plan.plan[0].title).toHaveLength(60)
        expect(plan.plan[0].title.endsWith('…')).toBe(true)
        expect(plan.changes).toHaveLength(300)
    })

    it('leaves text within its limit untouched', () => {
        const plan = agentPlan([proposed({ title: 'Easy run' })])
        expect(clampAgentPlan(plan)).toEqual(plan)
    })

    it('keeps RUN ids and numbers as they were', () => {
        expect(clampAgentPlan(agentPlan([proposed()])).plan[0]).toMatchObject({ activity_type_id: RUN, duration_minutes: 45 })
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/validate.test.ts`
Expected: FAIL — cannot resolve `./validate`.

- [ ] **Step 3: Write `src/utils/planner/agent/validate.ts`**

```ts
import { DEFAULT_SESSION_DURATION_MINUTES } from '@/utils/planner/schedule'
import { commitmentSlots, fromMinutes, overlaps, toMinutes, windowDates } from './window'
import {
    FREEZE_MINUTES,
    MAX_HARD_PER_DAY,
    MAX_SESSION_MINUTES,
    MAX_SESSIONS_PER_DAY,
    MAX_SESSIONS_PER_WINDOW,
    MIN_SESSION_MINUTES,
    TEXT_LIMITS,
    type AgentPlan,
    type Brief,
    type ValidationResult,
} from './types'

/**
 * The hard rules (spec §6.4), in code because code rules are testable and
 * prompt rules are not. Every violation is a sentence the model can act on
 * in its one corrected attempt.
 *
 * Whether the week meets the targets is deliberately not a rule: a sick week
 * may legitimately hold nothing, and that judgement is the coach's.
 */

const DATE = /^\d{4}-\d{2}-\d{2}$/
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/

type Block = { date: string; start: number; end: number; what: string }

export function validateAgentPlan(plan: AgentPlan, brief: Brief): ValidationResult {
    const violations: string[] = []
    const dates = windowDates(brief.today.date)
    const inWindow = new Set(dates)
    const owned = new Set(brief.activity_types.map(type => type.id))
    const { start: tfStart, end: tfEnd } = brief.profile.timeframe
    const earliestToday = toMinutes(brief.today.local_time) + FREEZE_MINUTES
    const commitments = commitmentSlots(brief.profile.commitments, brief.today.date)
    const started = brief.current_plan.filter(row => row.started && row.start_time !== null)

    const fixed: Block[] = [
        ...brief.calendar_busy.map(busy => ({
            date: busy.date,
            start: toMinutes(busy.start_time),
            end: toMinutes(busy.end_time),
            what: `a calendar event ${busy.start_time}–${busy.end_time}`,
        })),
        ...commitments.map(slot => ({
            date: slot.date,
            start: toMinutes(slot.start_time),
            end: toMinutes(slot.start_time) + slot.duration_minutes,
            what: `the commitment "${slot.label}" at ${slot.start_time}`,
        })),
        ...started
            .filter(row => !row.locked)
            .map(row => ({
                date: row.date,
                start: toMinutes(row.start_time!),
                end: toMinutes(row.start_time!) + (row.duration_minutes ?? DEFAULT_SESSION_DURATION_MINUTES),
                what: `the session at ${row.start_time} that has started or starts within ${FREEZE_MINUTES} minutes`,
            })),
    ]

    const accepted: Block[] = []
    const perDay = new Map<string, { sessions: number; hard: number }>()
    const tally = (date: string, hard: boolean) => {
        const day = perDay.get(date) ?? { sessions: 0, hard: 0 }
        day.sessions += 1
        if (hard) day.hard += 1
        perDay.set(date, day)
    }
    for (const slot of commitments) tally(slot.date, false)
    for (const row of started.filter(row => !row.locked)) tally(row.date, row.intensity === 'hard')

    plan.plan.forEach((session, index) => {
        const label = `plan[${index}] (${session.date} ${session.start_time})`
        if (!DATE.test(session.date) || !inWindow.has(session.date)) {
            violations.push(`${label}: date must be between ${dates[0]} and ${dates[dates.length - 1]}.`)
            return
        }
        tally(session.date, session.intensity === 'hard')

        if (!owned.has(session.activity_type_id)) {
            violations.push(`${label}: activity_type_id is not one of activity_types.`)
        }
        const duration = session.duration_minutes
        if (!Number.isInteger(duration) || duration < MIN_SESSION_MINUTES || duration > MAX_SESSION_MINUTES) {
            violations.push(`${label}: duration_minutes must be a whole number from ${MIN_SESSION_MINUTES} to ${MAX_SESSION_MINUTES}.`)
        }
        if (!TIME.test(session.start_time)) {
            violations.push(`${label}: start_time must be HH:mm.`)
            return
        }

        const start = toMinutes(session.start_time)
        const end = start + duration
        if (start < toMinutes(tfStart) || end > toMinutes(tfEnd)) {
            violations.push(`${label}: must start at or after ${tfStart} and end by ${tfEnd}.`)
        }
        if (session.date === brief.today.date && start < earliestToday) {
            violations.push(`${label}: today's sessions must start at ${fromMinutes(earliestToday)} or later.`)
        }
        for (const block of [...fixed, ...accepted]) {
            if (block.date === session.date && overlaps(start, end, block.start, block.end)) {
                violations.push(`${label}: overlaps ${block.what}.`)
            }
        }
        accepted.push({ date: session.date, start, end, what: `plan[${index}] at ${session.start_time}` })
    })

    let total = 0
    for (const date of dates) {
        const day = perDay.get(date)
        if (!day) continue
        total += day.sessions
        if (day.sessions > MAX_SESSIONS_PER_DAY) {
            violations.push(`${date} holds ${day.sessions} sessions; the most is ${MAX_SESSIONS_PER_DAY}.`)
        }
        if (day.hard > MAX_HARD_PER_DAY) {
            violations.push(`${date} holds ${day.hard} hard sessions; the most is ${MAX_HARD_PER_DAY}.`)
        }
    }
    if (total > MAX_SESSIONS_PER_WINDOW) {
        violations.push(`The window holds ${total} sessions; the most is ${MAX_SESSIONS_PER_WINDOW}.`)
    }

    return violations.length === 0 ? { ok: true } : { ok: false, violations }
}

function cut(text: string, limit: number): string {
    return text.length <= limit ? text : `${text.slice(0, limit - 1).trimEnd()}…`
}

/** Deviation D9: text caps are enforced by cutting, never by failing the plan. */
export function clampAgentPlan(plan: AgentPlan): AgentPlan {
    return {
        plan: plan.plan.map(session => ({
            ...session,
            title: cut(session.title, TEXT_LIMITS.title),
            notes: cut(session.notes, TEXT_LIMITS.notes),
        })),
        today: {
            headline: cut(plan.today.headline, TEXT_LIMITS.headline),
            guidance: cut(plan.today.guidance, TEXT_LIMITS.guidance),
        },
        push: {
            title: cut(plan.push.title, TEXT_LIMITS.pushTitle),
            body: cut(plan.push.body, TEXT_LIMITS.pushBody),
        },
        changes: cut(plan.changes, TEXT_LIMITS.changes),
        rationale: cut(plan.rationale, TEXT_LIMITS.rationale),
    }
}
```

Note on `cut`: `slice(0, limit - 1).trimEnd()` can come out shorter than `limit - 1` when the cut lands on spaces, so the result is **at most** `limit`. The test uses `'x'.repeat(70)`, which has no spaces, so it is exactly 60.

- [ ] **Step 4: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/agent/validate.test.ts`
Expected: PASS, all tests. If "counts the commitment towards the day limit" fails with an extra overlap message, check that the two proposals avoid 18:00–19:30 and start at or after 10:00. They do: 10:30 for 45 minutes, and 13:00 for 45.

- [ ] **Step 5: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/validate.ts src/utils/planner/agent/validate.test.ts
git add src/utils/planner/agent/validate.ts src/utils/planner/agent/validate.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): validateAgentPlan guardrails and clampAgentPlan text caps

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 5: `diffPlan`

**Files:**
- Create: `src/utils/planner/agent/diff.ts`
- Create: `src/utils/planner/agent/diff.test.ts`

**Interfaces:**
- Consumes: `PlanRow`, `ProposedSession`, `PlanDiff`, `NewPlanRow`, `PlannerClock` from `./types`; `CommitmentSlot`, `commitmentSlots`, `hhmm`, `isFrozen`, `windowDates` from `./window`.
- Produces: `diffPlan(input: { saved: PlanRow[]; proposal: ProposedSession[]; commitments: CommitmentSlot[]; clock: PlannerClock }): PlanDiff` — pure. `saved` may contain anything; only `status = 'planned'` rows in the window are considered.

- [ ] **Step 1: Write the failing tests `src/utils/planner/agent/diff.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { diffPlan } from './diff'
import { commitmentSlots } from './window'
import { CLOCK, GYM, RUN, TENNIS, planRow, proposed } from './__fixtures__/fixtures'
import type { PlanRow, ProposedSession } from './types'

const TUESDAY_TENNIS = commitmentSlots(
    [{ activity_type_id: TENNIS, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
    CLOCK.today,
)
const TENNIS_ROW = planRow({
    id: 'row-c', activity_type_id: TENNIS, planned_date: '2026-10-06', planned_time: '18:00:00',
    duration_minutes: 90, title: 'Tennis practice', notes: null, intensity: null, source: 'commitment',
})

function diff(saved: PlanRow[], proposal: ProposedSession[], commitments = TUESDAY_TENNIS) {
    return diffPlan({ saved, proposal, commitments, clock: CLOCK })
}

describe('diffPlan', () => {
    it('keeps a session proposed exactly as saved', () => {
        expect(diff([planRow(), TENNIS_ROW], [proposed()])).toEqual({ keep: ['row-c', 'row-1'], update: [], cancel: [], insert: [] })
    })

    it('updates a matched session whose details changed', () => {
        const result = diff([planRow(), TENNIS_ROW], [proposed({ start_time: '07:30', notes: 'Strides at the end.' })])
        expect(result.update).toEqual([{
            id: 'row-1',
            patch: { planned_time: '07:30:00', duration_minutes: 45, title: 'Easy run', notes: 'Strides at the end.', intensity: 'easy' },
        }])
        expect(result.keep).toEqual(['row-c'])
    })

    it('cancels a saved session the proposal dropped', () => {
        expect(diff([planRow(), TENNIS_ROW], []).cancel).toEqual(['row-1'])
    })

    it('inserts a new proposal as an agent row', () => {
        const result = diff([TENNIS_ROW], [proposed({ date: '2026-10-09', activity_type_id: GYM, start_time: '17:00', duration_minutes: 60, title: 'Full body', intensity: 'moderate', notes: 'Squat, press, row.' })])
        expect(result.insert).toEqual([{
            activity_type_id: GYM, planned_date: '2026-10-09', planned_time: '17:00:00', duration_minutes: 60,
            title: 'Full body', notes: 'Squat, press, row.', intensity: 'moderate', source: 'agent',
        }])
    })

    it('injects a missing commitment', () => {
        expect(diff([], []).insert).toEqual([{
            activity_type_id: TENNIS, planned_date: '2026-10-06', planned_time: '18:00:00', duration_minutes: 90,
            title: 'Tennis practice', notes: null, intensity: null, source: 'commitment',
        }])
    })

    it('cancels a commitment row that no longer matches the profile (deviation D8)', () => {
        const stale = { ...TENNIS_ROW, id: 'row-old', planned_time: '17:00:00' }
        const result = diff([stale], [])
        expect(result.cancel).toEqual(['row-old'])
        expect(result.insert).toHaveLength(1)
    })

    it('cancels a duplicate commitment row', () => {
        expect(diff([TENNIS_ROW, { ...TENNIS_ROW, id: 'row-dup' }], []).cancel).toEqual(['row-dup'])
    })

    it('never touches a started session, even when the proposal omits it', () => {
        const soon = planRow({ id: 'soon', planned_date: CLOCK.today, planned_time: '09:30:00' })
        const result = diff([soon, TENNIS_ROW], [])
        expect(result.keep).toContain('soon')
        expect(result.cancel).toEqual([])
    })

    it('ignores rows before today, cancelled rows, and rows past the window', () => {
        const result = diff([
            planRow({ id: 'past', planned_date: '2026-10-05' }),
            planRow({ id: 'gone', status: 'cancelled' }),
            planRow({ id: 'beyond', planned_date: '2026-10-13' }),
            TENNIS_ROW,
        ], [])
        expect([...result.keep, ...result.cancel, ...result.update.map(u => u.id)]).toEqual(['row-c'])
    })

    it('matches two same-type sessions on one day by ordinal, in time order', () => {
        const morning = planRow({ id: 'am', planned_time: '07:00:00' })
        const evening = planRow({ id: 'pm', planned_time: '18:00:00', title: 'Strides' })
        const result = diff([evening, morning, TENNIS_ROW], [
            proposed({ start_time: '18:00', title: 'Strides' }),
            proposed({ start_time: '07:30' }),
        ])
        expect(result.update.map(u => u.id)).toEqual(['am'])
        expect(result.keep).toContain('pm')
    })

    it('leaves a matched manual row manual (the patch carries no source)', () => {
        const manual = planRow({ source: 'manual', title: null, notes: null, intensity: null })
        const result = diff([manual, TENNIS_ROW], [proposed()])
        expect(result.update[0].patch).not.toHaveProperty('source')
    })

    it('treats an unplaced manual slot as different from any timed proposal', () => {
        const unplaced = planRow({ source: 'manual', planned_time: null })
        expect(diff([unplaced, TENNIS_ROW], [proposed()]).update.map(u => u.id)).toEqual(['row-1'])
    })

    it('lists every category exactly once across a mixed diff', () => {
        const result = diff([planRow({ id: 'a' }), planRow({ id: 'b', activity_type_id: RUN, planned_date: '2026-10-08' }), TENNIS_ROW], [
            proposed(),
            proposed({ date: '2026-10-11', start_time: '09:00', duration_minutes: 90, title: 'Long run' }),
        ])
        expect(result).toEqual({
            keep: ['row-c', 'a'],
            update: [],
            cancel: ['b'],
            insert: [expect.objectContaining({ planned_date: '2026-10-11', source: 'agent' })],
        })
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/diff.test.ts`
Expected: FAIL — cannot resolve `./diff`.

- [ ] **Step 3: Write `src/utils/planner/agent/diff.ts`**

```ts
import { hhmm, isFrozen, windowDates, type CommitmentSlot } from './window'
import type { PlanDiff, PlanRow, PlannerClock, ProposedSession } from './types'

/**
 * Saved plan + validated proposal → the writes that turn one into the other
 * (spec §7.1). Pure; applyPlanDiff performs it.
 *
 * Order of business:
 *   1. commitment rows against the profile's commitments: keep the match,
 *      cancel what no longer matches (deviation D8), insert what is missing;
 *   2. every other frozen row is kept untouched (deviation D6);
 *   3. the rest are matched to proposals by date + activity type + ordinal,
 *      each side in time order: equal → keep, different → update, saved
 *      only → cancel, proposed only → insert as an agent row.
 *
 * Rows before today are never considered: yesterday's plan is history.
 */

function byTime(a: PlanRow, b: PlanRow): number {
    const ta = a.planned_time ?? '99'
    const tb = b.planned_time ?? '99'
    return ta < tb ? -1 : ta > tb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
    return groups
}

export function diffPlan(input: {
    saved: PlanRow[]
    proposal: ProposedSession[]
    commitments: CommitmentSlot[]
    clock: PlannerClock
}): PlanDiff {
    const { clock } = input
    const last = windowDates(clock.today).at(-1)!
    const saved = input.saved.filter(r => r.status === 'planned' && r.planned_date >= clock.today && r.planned_date <= last)
    const diff: PlanDiff = { keep: [], update: [], cancel: [], insert: [] }

    // 1. Commitments.
    const slotKey = (date: string, typeId: string, time: string) => `${date}|${typeId}|${time}`
    const wanted = new Map(input.commitments.map(slot => [slotKey(slot.date, slot.activity_type_id, slot.start_time), slot]))
    for (const row of saved.filter(r => r.source === 'commitment').sort(byTime)) {
        const key = slotKey(row.planned_date, row.activity_type_id, row.planned_time === null ? '' : hhmm(row.planned_time))
        if (wanted.has(key)) {
            diff.keep.push(row.id)
            wanted.delete(key)
        } else if (isFrozen(row, clock)) {
            diff.keep.push(row.id)
        } else {
            diff.cancel.push(row.id)
        }
    }
    for (const slot of wanted.values()) {
        diff.insert.push({
            activity_type_id: slot.activity_type_id,
            planned_date: slot.date,
            planned_time: `${slot.start_time}:00`,
            duration_minutes: slot.duration_minutes,
            title: slot.label,
            notes: null,
            intensity: null,
            source: 'commitment',
        })
    }

    // 2. Frozen sessions are untouchable.
    const open: PlanRow[] = []
    for (const row of saved.filter(r => r.source !== 'commitment').sort(byTime)) {
        if (isFrozen(row, clock)) diff.keep.push(row.id)
        else open.push(row)
    }

    // 3. Match by date + activity type + ordinal.
    const groupKey = (date: string, typeId: string) => `${date}|${typeId}`
    const savedGroups = groupBy(open, r => groupKey(r.planned_date, r.activity_type_id))
    const proposedGroups = groupBy(
        [...input.proposal].sort((a, b) => (a.start_time < b.start_time ? -1 : a.start_time > b.start_time ? 1 : 0)),
        s => groupKey(s.date, s.activity_type_id),
    )

    for (const [key, rows] of savedGroups) {
        const proposals = proposedGroups.get(key) ?? []
        rows.forEach((row, ordinal) => {
            const p = proposals[ordinal]
            if (!p) {
                diff.cancel.push(row.id)
                return
            }
            const unchanged =
                row.planned_time !== null &&
                hhmm(row.planned_time) === p.start_time &&
                row.duration_minutes === p.duration_minutes &&
                row.title === p.title &&
                row.notes === p.notes &&
                row.intensity === p.intensity
            if (unchanged) {
                diff.keep.push(row.id)
            } else {
                diff.update.push({
                    id: row.id,
                    patch: {
                        planned_time: `${p.start_time}:00`,
                        duration_minutes: p.duration_minutes,
                        title: p.title,
                        notes: p.notes,
                        intensity: p.intensity,
                    },
                })
            }
        })
    }

    for (const [key, proposals] of proposedGroups) {
        const taken = savedGroups.get(key)?.length ?? 0
        for (const p of proposals.slice(taken)) {
            diff.insert.push({
                activity_type_id: p.activity_type_id,
                planned_date: p.date,
                planned_time: `${p.start_time}:00`,
                duration_minutes: p.duration_minutes,
                title: p.title,
                notes: p.notes,
                intensity: p.intensity,
                source: 'agent',
            })
        }
    }

    return diff
}
```

- [ ] **Step 4: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/agent/diff.test.ts`
Expected: PASS. The `keep` arrays in the tests list commitment rows first because step 1 runs before step 3. If a test fails only on array order, fix the test's expected order to match that rule, not the code.

- [ ] **Step 5: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/diff.ts src/utils/planner/agent/diff.test.ts
git add src/utils/planner/agent/diff.ts src/utils/planner/agent/diff.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): diffPlan - keep, update, cancel, insert, commitment injection

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 6: The prompt and the Claude call

**Files:**
- Create: `src/utils/planner/agent/prompt.ts`
- Create: `src/utils/planner/agent/prompt.test.ts`
- Create: `src/utils/planner/agent/call.ts`
- Create: `src/utils/planner/agent/call.test.ts`

**Interfaces:**
- Consumes: `agentPlanSchema`, `AgentPlan`, `Brief`, `CoachResult`, `ValidationResult` and the guardrail constants from `./types`; `clampAgentPlan` from `./validate`; `@anthropic-ai/sdk` (the call shape that compiled in Task 1 Step 7).
- Produces:
  - `SYSTEM_PROMPT: string` (a constant), `briefMessage(brief: Brief): string`, `retryMessage(rejected: AgentPlan | null, violations: string[]): string`.
  - `PLANNER_MODEL = 'claude-opus-5-5'`, `ATTEMPT_TIMEOUT_MS = 110_000`, `MIN_ATTEMPT_MS = 30_000`.
  - `type CoachRequest = { brief: string; followUp: string | null }`
  - `type CoachReply = { parsed: AgentPlan | null; stopReason: string | null; model: string; inputTokens: number; outputTokens: number }`
  - `type CoachTransport = (request: CoachRequest, options: { timeoutMs: number }) => Promise<CoachReply>`
  - `anthropicTransport(client?: Anthropic): CoachTransport` — the only code in the app that calls the SDK. It creates its client lazily, so a missing key fails the run, not the import.
  - `planWithCoach(args: { transport: CoachTransport; brief: Brief; validate: (plan: AgentPlan) => ValidationResult; deadline: number; now?: () => number }): Promise<CoachResult>`.

- [ ] **Step 1: Write the failing prompt test `src/utils/planner/agent/prompt.test.ts`**

```ts
import { describe, it, expect } from 'vitest'
import { SYSTEM_PROMPT, briefMessage, retryMessage } from './prompt'
import { buildBrief } from './brief'
import { agentPlan, baseInputs } from './__fixtures__/fixtures'
import { FREEZE_MINUTES, MAX_HARD_PER_DAY, MAX_SESSIONS_PER_DAY, MAX_SESSIONS_PER_WINDOW, MAX_SESSION_MINUTES, MIN_SESSION_MINUTES } from './types'

describe('SYSTEM_PROMPT', () => {
    it('states every rule the validator enforces, with the validator’s own numbers', () => {
        expect(SYSTEM_PROMPT).toContain(`${FREEZE_MINUTES} minutes after today.local_time`)
        expect(SYSTEM_PROMPT).toContain(`${MIN_SESSION_MINUTES}–${MAX_SESSION_MINUTES} minutes`)
        expect(SYSTEM_PROMPT).toContain(`At most ${MAX_SESSIONS_PER_DAY} sessions on a day`)
        expect(SYSTEM_PROMPT).toContain(`at most ${MAX_HARD_PER_DAY} hard session`)
        expect(SYSTEM_PROMPT).toContain(`At most ${MAX_SESSIONS_PER_WINDOW} sessions across the seven days`)
    })

    it('carries nothing that varies per run (it is the cacheable prefix)', () => {
        expect(SYSTEM_PROMPT).not.toMatch(/\d{4}-\d{2}-\d{2}/)
    })
})

describe('briefMessage', () => {
    it('is the brief as compact JSON', () => {
        const brief = buildBrief(baseInputs())
        expect(JSON.parse(briefMessage(brief))).toEqual(brief)
        expect(briefMessage(brief)).not.toContain('\n')
    })
})

describe('retryMessage', () => {
    it('lists each violation and quotes the rejected plan', () => {
        const text = retryMessage(agentPlan(), ['plan[0] (2026-10-13 07:00): date must be between 2026-10-06 and 2026-10-12.'])
        expect(text).toContain('- plan[0] (2026-10-13 07:00): date must be between')
        expect(text).toContain('"title":"Easy run"')
    })

    it('says the response was unusable when there is no plan to quote', () => {
        const text = retryMessage(null, ['The response was declined.'])
        expect(text).toContain('could not be used')
        expect(text).not.toContain('The rejected plan')
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/prompt.test.ts`
Expected: FAIL — cannot resolve `./prompt`.

- [ ] **Step 3: Write `src/utils/planner/agent/prompt.ts`**

```ts
import {
    FREEZE_MINUTES,
    MAX_HARD_PER_DAY,
    MAX_SESSION_MINUTES,
    MAX_SESSIONS_PER_DAY,
    MAX_SESSIONS_PER_WINDOW,
    MIN_SESSION_MINUTES,
    TEXT_LIMITS,
    type AgentPlan,
    type Brief,
} from './types'

/**
 * The coach's standing instructions (spec §6.1). A constant: it is the
 * cacheable prefix of every call, so nothing here may vary between runs.
 * The rules it states are the ones validateAgentPlan enforces, quoted from
 * the same constants, so the model does not waste its one retry on them.
 */
export const SYSTEM_PROMPT = `You are the endurance coach for one athlete. Each morning you receive a JSON brief: today's date and local time, the athlete's training profile, the last seven days of Garmin readiness, fourteen days of training history, the saved plan for the next seven days, the busy blocks on their calendar, and their activity types. You return the whole plan for the seven days starting today, a focus for today, and a short phone notification.

How to coach
- Polarise the week: most sessions easy, one or two hard ones, never hard on consecutive days.
- Readiness decides today and tomorrow. When sleep, HRV or body battery are poor against the athlete's own recent days, make the day easier or a rest day rather than piling on. A null metric means the watch did not record it; do not guess it.
- Plan toward the weekly targets and the coach notes, but a week may fall short when readiness says so. Say so in changes.
- Keep continuity. Leave a saved session where it is unless you have a reason the athlete can read in changes. Re-proposing a saved session with identical date, activity, time, duration, title, notes and intensity keeps it as it is.
- Notes describe the actual workout: warm-up, main set with durations or distances and effort, cool-down. Plain text.

Rules the app enforces (a plan that breaks one is sent back)
- Every session is dated from today to six days after today, inclusive.
- activity_type_id is one of the ids in activity_types.
- A session starts at or after profile.timeframe.start and ends by profile.timeframe.end, local time, on the same day.
- No session overlaps a calendar_busy block, a commitment, a current_plan session marked started, or another session you propose.
- Today, nothing starts earlier than ${FREEZE_MINUTES} minutes after today.local_time.
- A session lasts ${MIN_SESSION_MINUTES}–${MAX_SESSION_MINUTES} minutes.
- At most ${MAX_SESSIONS_PER_DAY} sessions on a day and at most ${MAX_HARD_PER_DAY} hard session on a day, counting commitments and started sessions. At most ${MAX_SESSIONS_PER_WINDOW} sessions across the seven days, counting commitments.

Leave out of plan
- Commitments (profile.commitments, and current_plan rows with locked: true). The app keeps them.
- Sessions with started: true. The app keeps them.

Output
- plan: every other session you want in the seven days, start_time as HH:mm.
- today: headline (at most ${TEXT_LIMITS.headline} characters) and guidance (at most ${TEXT_LIMITS.guidance}): what to do today and why, in terms of this morning's readiness.
- push: title (at most ${TEXT_LIMITS.pushTitle}) and body (at most ${TEXT_LIMITS.pushBody}) for the phone notification: today's focus.
- changes (at most ${TEXT_LIMITS.changes}): what moved compared with current_plan and why, or "No changes."
- rationale (at most ${TEXT_LIMITS.rationale}): how readiness and recent load shaped the week.
Write in plain English, addressed to the athlete as "you".`

/** The brief as the model reads it. Compact JSON; the same string both attempts, so the retry is a cache hit. */
export function briefMessage(brief: Brief): string {
    return JSON.stringify(brief)
}

/**
 * The follow-up block of the retry turn (deviation D10): the rejected plan,
 * if there was one, and what was wrong with it.
 */
export function retryMessage(rejected: AgentPlan | null, violations: string[]): string {
    const listed = violations.map(v => `- ${v}`).join('\n')
    if (rejected === null) {
        return `Your previous response for this brief could not be used:\n${listed}\n\nReturn the plan for this brief.`
    }
    return `Your previous plan for this brief broke the app's rules:\n${listed}\n\nThe rejected plan:\n${JSON.stringify(rejected)}\n\nReturn a corrected plan. Change only what the rules require.`
}
```

- [ ] **Step 4: Run to confirm the prompt test passes**

Run: `npx vitest run src/utils/planner/agent/prompt.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing call test `src/utils/planner/agent/call.test.ts`**

```ts
import { describe, it, expect, vi } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { ATTEMPT_TIMEOUT_MS, PLANNER_MODEL, planWithCoach, type CoachReply, type CoachTransport } from './call'
import { buildBrief } from './brief'
import { agentPlan, baseInputs, proposed } from './__fixtures__/fixtures'
import type { AgentPlan, ValidationResult } from './types'

const brief = buildBrief(baseInputs())
const NOW = 1_000_000

function reply(parsed: AgentPlan | null, overrides: Partial<CoachReply> = {}): CoachReply {
    return { parsed, stopReason: 'end_turn', model: PLANNER_MODEL, inputTokens: 5000, outputTokens: 2000, ...overrides }
}

/**
 * The SDK's error constructors are not part of its documented surface, so
 * the tests build instances by prototype: instanceof and status are all
 * planWithCoach reads.
 */
function sdkError<T extends object>(ErrorClass: { prototype: T }, status?: number): T {
    return Object.assign(Object.create(ErrorClass.prototype) as T, { status, message: 'sdk error' })
}

const ok: (plan: AgentPlan) => ValidationResult = () => ({ ok: true })

function run(transport: CoachTransport, validate = ok, deadline = NOW + 250_000) {
    return planWithCoach({ transport, brief, validate, deadline, now: () => NOW })
}

describe('planWithCoach', () => {
    it('returns the first valid plan with its usage', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan()))
        const result = await run(transport)
        expect(result).toMatchObject({ kind: 'ok', firstViolations: [], model: PLANNER_MODEL, inputTokens: 5000, outputTokens: 2000 })
        expect(transport).toHaveBeenCalledTimes(1)
        expect(transport.mock.calls[0][0]).toEqual({ brief: JSON.stringify(brief), followUp: null })
    })

    it('bounds each attempt by the deadline and by the per-attempt cap', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan()))
        await run(transport, ok, NOW + 60_000)
        expect(transport.mock.calls[0][1]).toEqual({ timeoutMs: 60_000 })
        await run(transport, ok, NOW + 500_000)
        expect(transport.mock.calls[1][1]).toEqual({ timeoutMs: ATTEMPT_TIMEOUT_MS })
    })

    it('gives up as transient, without calling, when under 30 s remain', async () => {
        const transport = vi.fn<CoachTransport>()
        const result = await run(transport, ok, NOW + 29_000)
        expect(result).toMatchObject({ kind: 'transient' })
        expect(transport).not.toHaveBeenCalled()
    })

    it('retries once with the violations and the rejected plan, and sums usage', async () => {
        const bad = agentPlan([proposed({ date: '2026-10-13' })])
        const good = agentPlan()
        const transport = vi.fn<CoachTransport>()
            .mockResolvedValueOnce(reply(bad))
            .mockResolvedValueOnce(reply(good, { inputTokens: 1000, outputTokens: 1500 }))
        const validate = (plan: AgentPlan): ValidationResult =>
            plan.plan[0]?.date === '2026-10-13' ? { ok: false, violations: ['plan[0]: out of window.'] } : { ok: true }

        const result = await run(transport, validate)

        expect(result).toMatchObject({ kind: 'ok', firstViolations: ['plan[0]: out of window.'], inputTokens: 6000, outputTokens: 3500 })
        const followUp = transport.mock.calls[1][0].followUp!
        expect(followUp).toContain('- plan[0]: out of window.')
        expect(followUp).toContain('"date":"2026-10-13"')
        expect(transport.mock.calls[1][0].brief).toBe(JSON.stringify(brief))
    })

    it('fails final after two invalid attempts, reporting the second attempt’s violations', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan()))
        let call = 0
        const validate = (): ValidationResult => ({ ok: false, violations: [`attempt ${++call}`] })
        expect(await run(transport, validate)).toMatchObject({ kind: 'invalid', violations: ['attempt 2'] })
    })

    it('treats a refusal as a failed attempt and retries without a plan to quote', async () => {
        const transport = vi.fn<CoachTransport>()
            .mockResolvedValueOnce(reply(null, { stopReason: 'refusal' }))
            .mockResolvedValueOnce(reply(agentPlan()))
        const result = await run(transport)
        expect(result).toMatchObject({ kind: 'ok', firstViolations: ['The response was declined.'] })
        expect(transport.mock.calls[1][0].followUp).toContain('could not be used')
    })

    it('fails final when the plan is unreadable twice', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(null, { stopReason: 'max_tokens' }))
        const result = await run(transport)
        expect(result).toMatchObject({ kind: 'invalid' })
        if (result.kind === 'invalid') expect(result.violations[0]).toContain('max_tokens')
    })

    it('validates the clamped plan, not the raw one', async () => {
        const transport = vi.fn<CoachTransport>().mockResolvedValue(reply(agentPlan([proposed({ title: 'x'.repeat(90) })])))
        const validate = vi.fn<(plan: AgentPlan) => ValidationResult>().mockReturnValue({ ok: true })
        const result = await run(transport, validate)
        expect(validate.mock.calls[0][0].plan[0].title).toHaveLength(60)
        if (result.kind === 'ok') expect(result.plan.plan[0].title).toHaveLength(60)
    })

    it('classifies rate limits, overload and connection failures as transient', async () => {
        for (const error of [
            sdkError(Anthropic.RateLimitError, 429),
            sdkError(Anthropic.InternalServerError, 529),
            sdkError(Anthropic.APIConnectionTimeoutError),
            sdkError(Anthropic.APIConnectionError),
        ]) {
            const result = await run(vi.fn<CoachTransport>().mockRejectedValue(error))
            expect(result.kind).toBe('transient')
        }
    })

    it('classifies a bad request, a bad key, or a non-SDK throw as an error', async () => {
        for (const error of [sdkError(Anthropic.BadRequestError, 400), sdkError(Anthropic.AuthenticationError, 401), new TypeError('boom')]) {
            const result = await run(vi.fn<CoachTransport>().mockRejectedValue(error))
            expect(result.kind).toBe('error')
        }
    })

    it('never puts an error message in the result, only a class and a status', async () => {
        const result = await run(vi.fn<CoachTransport>().mockRejectedValue(sdkError(Anthropic.RateLimitError, 429)))
        expect(result).toMatchObject({ kind: 'transient', error: 'anthropic 429' })
    })
})
```

- [ ] **Step 6: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/call.test.ts`
Expected: FAIL — cannot resolve `./call`.

- [ ] **Step 7: Write `src/utils/planner/agent/call.ts`**

Use the call shape that compiled in Task 1 Step 7. The code below is the shape before any fallback rule fired. If rule 1 fired, swap in `betaZodOutputFormat`. If rule 2 fired, call `client.messages.parse` and drop `betas` and `fallbacks`. If rule 3 fired, drop the block's `cache_control`.

```ts
import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { SYSTEM_PROMPT, briefMessage, retryMessage } from './prompt'
import { clampAgentPlan } from './validate'
import { agentPlanSchema, type AgentPlan, type Brief, type CoachResult, type CoachUsage, type ValidationResult } from './types'

/**
 * One structured Claude call, code holds the pen (spec §2 decision 7).
 *
 * anthropicTransport is the only function in the app that talks to the SDK;
 * everything else sees CoachTransport, which is what the tests fake.
 *
 * Timing (deviation D3): the SDK retries nothing (maxRetries 0) and every
 * attempt's timeout is the smaller of ATTEMPT_TIMEOUT_MS and the time left
 * before the run's deadline. A transient failure becomes failed_retryable
 * and the next clock slot, 30 minutes later, is the retry - so a function
 * can never be killed mid-run by its own retries and strand its lock.
 *
 * Nothing here logs. An error becomes "anthropic <status>" or a class name,
 * never a message: a message could quote the request.
 */

export const PLANNER_MODEL = 'claude-opus-5-5'
export const PLANNER_MAX_TOKENS = 16000
export const ATTEMPT_TIMEOUT_MS = 110_000
export const MIN_ATTEMPT_MS = 30_000

export type CoachRequest = { brief: string; followUp: string | null }
export type CoachReply = {
    parsed: AgentPlan | null
    stopReason: string | null
    model: string
    inputTokens: number
    outputTokens: number
}
export type CoachTransport = (request: CoachRequest, options: { timeoutMs: number }) => Promise<CoachReply>

export function anthropicTransport(client?: Anthropic): CoachTransport {
    let anthropic = client
    return async (request, { timeoutMs }) => {
        // Lazy: a missing ANTHROPIC_API_KEY fails this run with kind 'error',
        // not the route's module import.
        anthropic ??= new Anthropic({ maxRetries: 0 })
        const response = await anthropic.beta.messages.parse(
            {
                model: PLANNER_MODEL,
                max_tokens: PLANNER_MAX_TOKENS,
                // Deviation D2: a classifier false positive re-runs server-side
                // on the recommended fallback model instead of costing the day.
                betas: ['server-side-fallback-2026-07-01'],
                fallbacks: 'default',
                system: SYSTEM_PROMPT,
                messages: [
                    {
                        role: 'user',
                        content: [
                            // The brief is cached, so the retry turn reads it back cheaply.
                            { type: 'text', text: request.brief, cache_control: { type: 'ephemeral' } },
                            ...(request.followUp === null ? [] : [{ type: 'text' as const, text: request.followUp }]),
                        ],
                    },
                ],
                // Opus 5.5 defaults to medium; the spec asks for high.
                output_config: { effort: 'high', format: zodOutputFormat(agentPlanSchema) },
            },
            { timeout: timeoutMs },
        )
        const usage = response.usage
        return {
            parsed: response.parsed_output ?? null,
            stopReason: response.stop_reason,
            model: response.model,
            inputTokens: usage.input_tokens + (usage.cache_read_input_tokens ?? 0) + (usage.cache_creation_input_tokens ?? 0),
            outputTokens: usage.output_tokens,
        }
    }
}

function classify(error: unknown): 'transient' | 'error' {
    // APIConnectionError (timeouts included) extends APIError with no status.
    if (error instanceof Anthropic.APIError) {
        const status = error.status
        if (status === undefined || status === 408 || status === 409 || status === 429 || status >= 500) return 'transient'
    }
    return 'error'
}

function describe(error: unknown): string {
    if (error instanceof Anthropic.APIConnectionTimeoutError) return 'anthropic timeout'
    if (error instanceof Anthropic.APIError) return `anthropic ${error.status ?? 'connection'}`
    return error instanceof Error ? error.name : 'unknown error'
}

export async function planWithCoach(args: {
    transport: CoachTransport
    brief: Brief
    validate: (plan: AgentPlan) => ValidationResult
    deadline: number
    now?: () => number
}): Promise<CoachResult> {
    const now = args.now ?? Date.now
    const brief = briefMessage(args.brief)
    let usage: CoachUsage = { model: PLANNER_MODEL, inputTokens: 0, outputTokens: 0 }
    let followUp: string | null = null
    let firstViolations: string[] = []

    for (let attempt = 1; attempt <= 2; attempt++) {
        const timeoutMs = Math.min(ATTEMPT_TIMEOUT_MS, args.deadline - now())
        if (timeoutMs < MIN_ATTEMPT_MS) {
            return { kind: 'transient', error: 'deadline: no time left for a Claude attempt', ...usage }
        }

        let reply: CoachReply
        try {
            reply = await args.transport({ brief, followUp }, { timeoutMs })
        } catch (error) {
            return { kind: classify(error), error: describe(error), ...usage }
        }
        usage = {
            model: reply.model,
            inputTokens: usage.inputTokens + reply.inputTokens,
            outputTokens: usage.outputTokens + reply.outputTokens,
        }

        let violations: string[]
        let rejected: AgentPlan | null = null
        if (reply.stopReason === 'refusal') {
            violations = ['The response was declined.']
        } else if (reply.parsed === null) {
            violations = [`The response could not be read as a plan (stop reason: ${reply.stopReason ?? 'unknown'}).`]
        } else {
            const plan = clampAgentPlan(reply.parsed)
            const verdict = args.validate(plan)
            if (verdict.ok) return { kind: 'ok', plan, firstViolations, ...usage }
            violations = verdict.violations
            rejected = plan
        }

        if (attempt === 2) return { kind: 'invalid', violations, ...usage }
        firstViolations = violations
        followUp = retryMessage(rejected, violations)
    }

    // Unreachable: the loop returns on every path of attempt 2.
    return { kind: 'error', error: 'coach loop fell through', ...usage }
}
```

- [ ] **Step 8: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/agent/call.test.ts src/utils/planner/agent/prompt.test.ts`
Expected: PASS. If an `sdkError(...)` case misclassifies, print `Object.getPrototypeOf(Anthropic.APIConnectionError.prototype) === Anthropic.APIError.prototype`. It should print `true`. If it prints `false` in this SDK version, add an explicit `error instanceof Anthropic.APIConnectionError` check at the top of `classify` and `describe`.

- [ ] **Step 9: Type-check and commit**

```bash
npx tsc --noEmit -p .
perl -pi -e 's/\r$//' src/utils/planner/agent/prompt.ts src/utils/planner/agent/prompt.test.ts src/utils/planner/agent/call.ts src/utils/planner/agent/call.test.ts
git add src/utils/planner/agent/prompt.ts src/utils/planner/agent/prompt.test.ts src/utils/planner/agent/call.ts src/utils/planner/agent/call.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): coach prompt and planWithCoach - one call, one corrected retry

Deadline-bounded attempts with SDK retries off (plan deviation D3); refusal
and unreadable output count as a failed attempt; text is clamped before it
is validated.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---
## Track B — calendar and plan rows (local stack)

Tasks 7–10, in order, in one worktree branched from the seed commit. Track B owns `src/utils/google/**`, `src/utils/planner/plan-rows.ts`, `src/utils/planner/calendar-sync.ts` and `src/app/plan/**`. It never edits `src/utils/planner/agent/**`, `types.ts` or `schedule.ts`. Start the local stack once at the beginning of the track; Track A never touches it.

### Task 7: Calendar writes — event ids, descriptions, update, delete

**Files:**
- Modify: `src/utils/google/calendar.ts`
- Modify: `src/utils/google/calendar.test.ts`

**Interfaces:**
- Consumes: `BusyInterval` (now with `eventId?`) from `@/utils/planner/schedule`.
- Produces:
  - `toBusyIntervals` sets `eventId: event.id` on every interval it returns.
  - `type CalendarEventInput = { summary: string; description?: string; startISO: string; endISO: string; timeZone: string }`
  - `insertCalendarEvent(accessToken: string, event: CalendarEventInput): Promise<{ id: string } | { error: string }>` (signature widened; unchanged for existing callers).
  - `type CalendarWriteResult = { ok: true } | { ok: false; status: number; error: string }`
  - `updateCalendarEvent(accessToken: string, eventId: string, event: CalendarEventInput): Promise<CalendarWriteResult>` — PATCH. Sends `description: ''` when none is given, so notes that were removed disappear from the event.
  - `deleteCalendarEvent(accessToken: string, eventId: string): Promise<CalendarWriteResult>` — DELETE; 404 and 410 count as `{ ok: true }` (spec §7.2).

- [ ] **Step 1: Update the existing `toBusyIntervals` expectations**

In `calendar.test.ts`, each interval expected from `toBusyIntervals` (lines ~33 and ~58) and from `fetchBusyIntervals` (line ~92) gains the id of the fixture event it came from. For example, an interval built from `timedEvent('e1', …)` becomes `{ start: …, end: …, eventId: 'e1' }`. Use the exact first argument each fixture passes to `timedEvent`.

- [ ] **Step 2: Add the failing tests to `calendar.test.ts`**

Extend the import on line 2 to `import { toBusyIntervals, fetchBusyIntervals, insertCalendarEvent, updateCalendarEvent, deleteCalendarEvent } from '@/utils/google/calendar'`, then append:

```ts
describe('insertCalendarEvent with a description', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    it('sends the description when one is given, and omits it otherwise', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, json: async () => ({ id: 'evt-1' }) })
        const base = { summary: 'Run', startISO: '2026-10-07T04:00:00.000Z', endISO: '2026-10-07T04:45:00.000Z', timeZone: 'Europe/Helsinki' }

        await insertCalendarEvent('t', { ...base, description: 'Zone 2.' })
        await insertCalendarEvent('t', base)

        expect(JSON.parse(mock.mock.calls[0][1].body).description).toBe('Zone 2.')
        expect(JSON.parse(mock.mock.calls[1][1].body)).not.toHaveProperty('description')
    })
})

describe('updateCalendarEvent', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    const event = { summary: 'Intervals', description: '6×3 min', startISO: '2026-10-08T15:00:00.000Z', endISO: '2026-10-08T16:00:00.000Z', timeZone: 'Europe/Helsinki' }

    it('PATCHes the event by id', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({ id: 'evt/1' }) })

        expect(await updateCalendarEvent('token-123', 'evt/1', event)).toEqual({ ok: true })
        const [url, init] = mock.mock.calls[0]
        expect(url).toBe('https://www.googleapis.com/calendar/v3/calendars/primary/events/evt%2F1')
        expect(init.method).toBe('PATCH')
        expect(init.headers.Authorization).toBe('Bearer token-123')
        expect(JSON.parse(init.body)).toMatchObject({ summary: 'Intervals', description: '6×3 min', start: { dateTime: event.startISO } })
    })

    it('clears the description when the row no longer has notes', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 200, json: async () => ({}) })
        await updateCalendarEvent('t', 'e', { ...event, description: undefined })
        expect(JSON.parse(mock.mock.calls[0][1].body).description).toBe('')
    })

    it('reports the status of a failure', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 404, json: async () => ({ error: { message: 'Not Found' } }) })
        expect(await updateCalendarEvent('t', 'gone', event)).toEqual({ ok: false, status: 404, error: 'Not Found' })
    })
})

describe('deleteCalendarEvent', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    it('DELETEs the event by id', async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock.mockResolvedValue({ ok: true, status: 204, json: async () => { throw new Error('no body') } })
        expect(await deleteCalendarEvent('t', 'evt-1')).toEqual({ ok: true })
        expect(mock.mock.calls[0][1].method).toBe('DELETE')
    })

    it.each([404, 410])('treats %i as already gone', async status => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status, json: async () => ({}) })
        expect(await deleteCalendarEvent('t', 'evt-1')).toEqual({ ok: true })
    })

    it('reports any other failure', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 500, json: async () => ({ error: { message: 'Backend Error' } }) })
        expect(await deleteCalendarEvent('t', 'evt-1')).toEqual({ ok: false, status: 500, error: 'Backend Error' })
    })
})
```

- [ ] **Step 3: Run to confirm the new tests fail**

Run: `npx vitest run src/utils/google/calendar.test.ts`
Expected: FAIL — the updated busy-interval expectations (no `eventId` yet), plus the two missing exports.

- [ ] **Step 4: Change `src/utils/google/calendar.ts`**

In `toBusyIntervals`, change the final `.map` to:

```ts
        .map(event => ({ start: event.start.dateTime!, end: event.end.dateTime!, eventId: event.id }))
```

Replace `insertCalendarEvent` and add the two writers below it:

```ts
export type CalendarEventInput = {
    summary: string
    /** The workout notes. Omitted on insert when absent; cleared on update. */
    description?: string
    startISO: string
    endISO: string
    timeZone: string
}

export type CalendarWriteResult = { ok: true } | { ok: false; status: number; error: string }

function eventBody(event: CalendarEventInput, mode: 'insert' | 'update'): Record<string, unknown> {
    return {
        summary: event.summary,
        ...(event.description ? { description: event.description } : mode === 'update' ? { description: '' } : {}),
        start: { dateTime: event.startISO, timeZone: event.timeZone },
        end: { dateTime: event.endISO, timeZone: event.timeZone },
    }
}

function eventUrl(eventId: string): string {
    return `${EVENTS_URL}/${encodeURIComponent(eventId)}`
}

async function failure(response: Response): Promise<CalendarWriteResult> {
    const data = await response.json().catch(() => null)
    return { ok: false, status: response.status, error: data?.error?.message ?? `status ${response.status}` }
}

/** Creates a new event on the user's primary Google Calendar. */
export async function insertCalendarEvent(
    accessToken: string,
    event: CalendarEventInput,
): Promise<{ id: string } | { error: string }> {
    const response = await fetch(EVENTS_URL, {
        method: 'POST',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody(event, 'insert')),
    })

    const data = await response.json()

    if (!response.ok) {
        return { error: data.error?.message ?? 'Failed to add event to Google Calendar.' }
    }

    return { id: data.id }
}

/** Rewrites an existing event's summary, description and times (PATCH: other fields are left alone). */
export async function updateCalendarEvent(
    accessToken: string,
    eventId: string,
    event: CalendarEventInput,
): Promise<CalendarWriteResult> {
    const response = await fetch(eventUrl(eventId), {
        method: 'PATCH',
        headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json',
        },
        body: JSON.stringify(eventBody(event, 'update')),
    })
    return response.ok ? { ok: true } : failure(response)
}

/** Deletes an event. 404 and 410 mean it is already gone, which is the outcome asked for. */
export async function deleteCalendarEvent(accessToken: string, eventId: string): Promise<CalendarWriteResult> {
    const response = await fetch(eventUrl(eventId), {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${accessToken}` },
    })
    if (response.ok || response.status === 404 || response.status === 410) return { ok: true }
    return failure(response)
}
```

- [ ] **Step 5: Run to confirm everything passes**

Run: `npx vitest run src/utils/google/calendar.test.ts`
Expected: PASS, old and new tests.

- [ ] **Step 6: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/google/calendar.ts src/utils/google/calendar.test.ts
git add src/utils/google/calendar.ts src/utils/google/calendar.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(calendar): event ids on busy intervals; description, update and delete

The calendar.events scope already granted covers PATCH and DELETE, so no
one reconnects Google (spec 7.2).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 8: Lift the Google helpers out of the Server Action file

`getValidAccessToken`, `toNaiveLocal`, `fetchNaiveBusyIntervals` and `getUserTimeZone` are private to `src/app/plan/google-actions.ts`, a cookie-bound `'use server'` file. The coach runs under a bearer client and needs the first three. This task moves them without changing behaviour.

**Files:**
- Create: `src/utils/google/access-token.ts`
- Create: `src/utils/google/access-token.test.ts`
- Create: `src/utils/google/naive-time.ts`
- Create: `src/utils/google/naive-time.test.ts`
- Create: `src/app/plan/request-timezone.ts`
- Create: `src/app/plan/request-timezone.test.ts`
- Modify: `src/app/plan/google-actions.ts` (delete the four local helpers, import the moved ones)

**Interfaces:**
- Produces:
  - `getValidAccessToken(supabase: SupabaseClient, userId: string, credentials: { refresh_token: string; access_token: string | null; access_token_expires_at: string | null }): Promise<string | null>` — moved verbatim; only the client type widens to `SupabaseClient` from `@supabase/supabase-js`.
  - `type GoogleAccess = { status: 'ok'; accessToken: string } | { status: 'not_connected' } | { status: 'expired' } | { status: 'error'; message: string }` and `getGoogleAccess(supabase: SupabaseClient, userId: string): Promise<GoogleAccess>`.
  - `toNaiveLocal(interval: BusyInterval, timeZone: string): BusyInterval` (keeps `eventId`) and `fetchNaiveBusyIntervals(accessToken: string, rangeStart: Date, rangeEnd: Date, timeZone: string): Promise<BusyInterval[]>`.
  - `getRequestTimeZone(): Promise<string>` (the `tz` cookie, UTC fallback, and UTC for an unknown zone) and `getRequestToday(): Promise<string>`.

- [ ] **Step 1: Write the failing unit tests**

`src/utils/google/naive-time.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { toNaiveLocal } from './naive-time'

describe('toNaiveLocal', () => {
    it('re-expresses a real interval as wall-clock time in the zone, keeping the event id', () => {
        expect(toNaiveLocal({ start: '2026-10-07T04:00:00Z', end: '2026-10-07T04:45:00Z', eventId: 'e1' }, 'Europe/Helsinki')).toEqual({
            start: '2026-10-07T07:00:00',
            end: '2026-10-07T07:45:00',
            eventId: 'e1',
        })
    })

    it('omits eventId when the interval had none', () => {
        expect(toNaiveLocal({ start: '2026-10-07T04:00:00Z', end: '2026-10-07T05:00:00Z' }, 'UTC')).toEqual({
            start: '2026-10-07T04:00:00',
            end: '2026-10-07T05:00:00',
        })
    })
})
```

`src/app/plan/request-timezone.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

const cookieValue = vi.fn<() => string | undefined>()
vi.mock('next/headers', () => ({
    cookies: async () => ({ get: (name: string) => (name === 'tz' && cookieValue() !== undefined ? { value: cookieValue() } : undefined) }),
}))

import { getRequestTimeZone } from './request-timezone'

beforeEach(() => cookieValue.mockReset())

describe('getRequestTimeZone', () => {
    it('reads the tz cookie', async () => {
        cookieValue.mockReturnValue('Europe/Helsinki')
        expect(await getRequestTimeZone()).toBe('Europe/Helsinki')
    })

    it('falls back to UTC with no cookie, or a zone the runtime does not know', async () => {
        cookieValue.mockReturnValue(undefined)
        expect(await getRequestTimeZone()).toBe('UTC')
        cookieValue.mockReturnValue('Mars/Olympus')
        expect(await getRequestTimeZone()).toBe('UTC')
    })
})
```

`src/utils/google/access-token.test.ts` (against the local stack):

```ts
import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { encryptToken } from './token-crypto'
import { getGoogleAccess } from './access-token'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch

describe.skipIf(!stackIsUp)('getGoogleAccess', () => {
    const admin = makeAdminClient()
    const email = `google-access-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    afterEach(async () => {
        vi.unstubAllGlobals()
        await user.from('google_calendar_credentials').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('is not_connected with no credential row', async () => {
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'not_connected' })
    })

    it('returns the cached access token while it is still valid', async () => {
        const { error } = await user.from('google_calendar_credentials').insert({
            user_id: userId,
            refresh_token: encryptToken('refresh-x'),
            access_token: encryptToken('access-x'),
            access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        })
        expect(error).toBeNull()
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'ok', accessToken: 'access-x' })
    })

    it('is expired when Google refuses the refresh', async () => {
        await user.from('google_calendar_credentials').insert({ user_id: userId, refresh_token: encryptToken('revoked') })
        vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
            const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
            if (url.startsWith('https://oauth2.googleapis.com/')) {
                return Promise.resolve(new Response(JSON.stringify({ error: 'invalid_grant' }), { status: 400 }))
            }
            return realFetch(input, init)
        })
        expect(await getGoogleAccess(user, userId)).toEqual({ status: 'expired' })
    })
})
```

- [ ] **Step 2: Run to confirm they fail**

Run: `npx vitest run src/utils/google/naive-time.test.ts src/app/plan/request-timezone.test.ts src/utils/google/access-token.test.ts`
Expected: FAIL — the three modules do not exist.

- [ ] **Step 3: Write the three modules**

`src/utils/google/naive-time.ts`:

```ts
import { format, parseISO } from 'date-fns'
import { fromZonedTime, toZonedTime } from 'date-fns-tz'
import type { BusyInterval } from '@/utils/planner/schedule'
import { fetchBusyIntervals } from './calendar'

/**
 * The planner reasons in "naive local" time: wall-clock strings with no
 * offset, in the user's zone. These convert Google's absolute intervals
 * into that frame. Moved from src/app/plan/google-actions.ts so the coach,
 * which has no cookie, can use them too.
 */

/** Converts a real (absolute) Google Calendar interval into the naive local frame `schedule.ts` operates in. */
export function toNaiveLocal(interval: BusyInterval, timeZone: string): BusyInterval {
    return {
        start: format(toZonedTime(parseISO(interval.start), timeZone), "yyyy-MM-dd'T'HH:mm:ss"),
        end: format(toZonedTime(parseISO(interval.end), timeZone), "yyyy-MM-dd'T'HH:mm:ss"),
        ...(interval.eventId === undefined ? {} : { eventId: interval.eventId }),
    }
}

/** Fetches Google Calendar busy intervals in `[rangeStart, rangeEnd)`, in the naive local frame. */
export async function fetchNaiveBusyIntervals(
    accessToken: string,
    rangeStart: Date,
    rangeEnd: Date,
    timeZone: string,
): Promise<BusyInterval[]> {
    const googleBusy = await fetchBusyIntervals(
        accessToken,
        fromZonedTime(rangeStart, timeZone).toISOString(),
        fromZonedTime(rangeEnd, timeZone).toISOString(),
    )
    return googleBusy.map(interval => toNaiveLocal(interval, timeZone))
}
```

`src/utils/google/access-token.ts`: move `getValidAccessToken` **verbatim** from `google-actions.ts` (the whole function and its doc comment), change its first parameter's type to `SupabaseClient` and export it. Then add `getGoogleAccess`. The file reads:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { parseISO } from 'date-fns'
import { refreshAccessToken } from './oauth'
import { decryptToken, encryptToken } from './token-crypto'

// <getValidAccessToken, moved verbatim from src/app/plan/google-actions.ts,
//  with `export` added and `supabase: SupabaseClient`>

export type GoogleAccess =
    | { status: 'ok'; accessToken: string }
    | { status: 'not_connected' }
    | { status: 'expired' }
    | { status: 'error'; message: string }

/**
 * The user's Google access, in one call, for callers that hold any
 * authenticated client: a cookie session or the coach's bearer session.
 * 'expired' covers a revoked refresh token and an undecryptable row alike -
 * both mean "reconnect Google". Nothing here logs a token.
 */
export async function getGoogleAccess(supabase: SupabaseClient, userId: string): Promise<GoogleAccess> {
    const { data, error } = await supabase
        .from('google_calendar_credentials')
        .select('refresh_token, access_token, access_token_expires_at')
        .eq('user_id', userId)
        .maybeSingle()
    if (error) return { status: 'error', message: `google_calendar_credentials read: ${error.code}` }
    if (!data) return { status: 'not_connected' }
    try {
        const accessToken = await getValidAccessToken(supabase, userId, data)
        return accessToken ? { status: 'ok', accessToken } : { status: 'expired' }
    } catch (err) {
        return { status: 'error', message: `google token refresh: ${err instanceof Error ? err.name : 'unknown'}` }
    }
}
```

(Replace the `// <getValidAccessToken …>` comment with the moved function. The placeholder names exactly one existing function to move unchanged, so it is not a gap.)

`src/app/plan/request-timezone.ts`:

```ts
import { cookies } from 'next/headers'
import { formatInTimeZone } from 'date-fns-tz'

/**
 * The browser's IANA timezone, which WeeklyPlanner writes to the `tz`
 * cookie. Used only by the manual planner's actions; the coach reads
 * planner_settings.timezone instead, because a cron call has no cookie.
 * Falls back to UTC with no cookie, or a zone this runtime cannot resolve.
 */
export async function getRequestTimeZone(): Promise<string> {
    const cookieStore = await cookies()
    const zone = cookieStore.get('tz')?.value
    if (!zone) return 'UTC'
    try {
        new Intl.DateTimeFormat('en', { timeZone: zone })
        return zone
    } catch {
        return 'UTC'
    }
}

/** Today's date (yyyy-MM-dd) in the request's timezone. */
export async function getRequestToday(): Promise<string> {
    return formatInTimeZone(new Date(), await getRequestTimeZone(), 'yyyy-MM-dd')
}
```

- [ ] **Step 4: Point `google-actions.ts` at the moved helpers**

In `src/app/plan/google-actions.ts`: delete the local `getValidAccessToken`, `getUserTimeZone`, `toNaiveLocal` and `fetchNaiveBusyIntervals`. Add:

```ts
import { getValidAccessToken } from '@/utils/google/access-token'
import { fetchNaiveBusyIntervals } from '@/utils/google/naive-time'
import { getRequestTimeZone } from './request-timezone'
```

Replace each `await getUserTimeZone()` with `await getRequestTimeZone()`. Remove imports that are now unused (`cookies`, `refreshAccessToken`, `decryptToken`, `encryptToken`, and `toZonedTime`/`fromZonedTime`/`format` if nothing else in the file uses them; `npm run lint` names any leftover).

- [ ] **Step 5: Run the tests, the planner suites and the type-check**

```bash
npx vitest run src/utils/google src/app/plan
npx tsc --noEmit -p .
npm run lint
```
Expected: all pass; `access-token.test.ts` ran (not skipped) with the stack up.

- [ ] **Step 6: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/google/access-token.ts src/utils/google/access-token.test.ts src/utils/google/naive-time.ts src/utils/google/naive-time.test.ts src/app/plan/request-timezone.ts src/app/plan/request-timezone.test.ts src/app/plan/google-actions.ts
git add src/utils/google/access-token.ts src/utils/google/access-token.test.ts src/utils/google/naive-time.ts src/utils/google/naive-time.test.ts src/app/plan/request-timezone.ts src/app/plan/request-timezone.test.ts src/app/plan/google-actions.ts
cat > "$TMPDIR/msg" <<'EOF'
refactor(calendar): lift Google access and naive-time helpers out of the action file

No behaviour change. The coach runs under a bearer client with no cookie
and needs the token refresh and the busy-interval conversion.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 9: Cancel instead of delete — `retirePlanRows`, `persistPlanRows`, `clearPlan`

**Files:**
- Create: `src/utils/planner/plan-rows.ts`
- Create: `src/utils/planner/plan-rows.test.ts`
- Modify: `src/app/plan/persist-plan.ts`
- Modify: `src/app/plan/actions.ts` (`savePlan`, `clearPlan`)
- Modify: `src/app/plan/google-actions.ts` (the one `persistPlanRows` call)
- Modify: `src/app/plan/page.tsx` (filter `status = 'planned'`)

**Interfaces:**
- Consumes: `getRequestToday`, `getRequestTimeZone` (Task 8).
- Produces:
  - `retirePlanRows(supabase: SupabaseClient, userId: string, rows: { id: string; google_event_id: string | null }[]): Promise<{ error?: string }>` — a row with a calendar event becomes `status = 'cancelled'` (the reconcile removes the event, then the row); a row without one is deleted at once (deviation D12).
  - `persistPlanRows(supabase: SupabaseClient, userId: string, slots: PlannedSlot[], today: string): Promise<ActionResult>` — retires this user's `planned` rows from `today` on whose source is not `commitment`, then inserts `slots` with `source = 'manual'` (spec §5.3).

- [ ] **Step 1: Write the failing tests `src/utils/planner/plan-rows.test.ts`**

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { persistPlanRows } from '@/app/plan/persist-plan'
import { retirePlanRows } from './plan-rows'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('plan rows: cancel instead of delete', () => {
    const admin = makeAdminClient()
    const email = `plan-rows-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''

    async function addRow(fields: Record<string, unknown>): Promise<string> {
        const { data, error } = await user
            .from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, planned_time: '07:00', duration_minutes: 45, ...fields })
            .select('id')
            .single()
        expect(error).toBeNull()
        return data!.id
    }

    async function rows() {
        const { data } = await user.from('planned_sessions').select('id, planned_date, source, status').eq('user_id', userId).order('planned_date')
        return data ?? []
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('marks a row with a calendar event cancelled and deletes one without', async () => {
        const withEvent = await addRow({ planned_date: '2026-10-07', google_event_id: 'evt-1' })
        const without = await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanRows(user, userId, [
            { id: withEvent, google_event_id: 'evt-1' },
            { id: without, google_event_id: null },
        ])).toEqual({})

        expect(await rows()).toEqual([{ id: withEvent, planned_date: '2026-10-07', source: 'manual', status: 'cancelled' }])
    })

    it('is a no-op for an empty list', async () => {
        expect(await retirePlanRows(user, userId, [])).toEqual({})
    })

    it('persistPlanRows keeps the past and commitments, retires the rest, inserts manual rows', async () => {
        const past = await addRow({ planned_date: '2026-10-05', source: 'agent' })
        const commitment = await addRow({ planned_date: '2026-10-06', planned_time: '18:00', source: 'commitment' })
        const synced = await addRow({ planned_date: '2026-10-07', source: 'agent', google_event_id: 'evt-2' })
        await addRow({ planned_date: '2026-10-08', source: 'manual' })

        const result = await persistPlanRows(user, userId, [
            { activityTypeId: runId, date: '2026-10-09', time: '08:00', durationMinutes: 50 },
        ], '2026-10-06')

        expect(result).toEqual({ success: true })
        const after = await rows()
        expect(after.map(r => [r.planned_date, r.source, r.status])).toEqual([
            ['2026-10-05', 'agent', 'planned'],
            ['2026-10-06', 'commitment', 'planned'],
            ['2026-10-07', 'agent', 'cancelled'],
            ['2026-10-09', 'manual', 'planned'],
        ])
        expect(after.find(r => r.id === past)).toBeDefined()
        expect(after.find(r => r.id === commitment)?.status).toBe('planned')
        expect(after.find(r => r.id === synced)?.status).toBe('cancelled')
    })

    it('persistPlanRows refuses an activity type the user does not own', async () => {
        const result = await persistPlanRows(user, userId, [
            { activityTypeId: '00000000-0000-4000-8000-00000000dead', date: '2026-10-09', time: '08:00' },
        ], '2026-10-06')
        expect(result).toEqual({ error: 'Invalid activity selection.' })
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/plan-rows.test.ts`
Expected: FAIL — cannot resolve `./plan-rows` (and `persistPlanRows` still has three parameters).

- [ ] **Step 3: Write `src/utils/planner/plan-rows.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Takes rows out of the plan (spec §5.2, deviation D12).
 *
 * A row with a calendar event is marked 'cancelled': it has to survive
 * until syncPlanToCalendar deletes the event, then the row. A row without
 * an event has nothing left to clean up and is deleted now - otherwise,
 * for a user with no Google connection, cancelled rows would accumulate
 * forever, since the reconcile never runs for them.
 *
 * Both statements filter on user_id as well as id (AGENTS.md multi-user
 * rule 3). Errors carry a step and a code, never a row.
 */
export async function retirePlanRows(
    supabase: SupabaseClient,
    userId: string,
    rows: { id: string; google_event_id: string | null }[],
): Promise<{ error?: string }> {
    const withEvent = rows.filter(row => row.google_event_id !== null).map(row => row.id)
    const withoutEvent = rows.filter(row => row.google_event_id === null).map(row => row.id)

    if (withEvent.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .update({ status: 'cancelled' })
            .in('id', withEvent)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions cancel: ${error.code}` }
    }

    if (withoutEvent.length > 0) {
        const { error } = await supabase
            .from('planned_sessions')
            .delete()
            .in('id', withoutEvent)
            .eq('user_id', userId)
        if (error) return { error: `planned_sessions delete: ${error.code}` }
    }

    return {}
}
```

- [ ] **Step 4: Rewrite `src/app/plan/persist-plan.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { MAX_WEEKLY_EFFORTS, type PlannedSlot } from '@/utils/planner/schedule'
import { retirePlanRows } from '@/utils/planner/plan-rows'
import type { ActionResult } from './action-types'

/**
 * Replaces the user's plan from `today` on with `slots`. Shared by
 * `savePlan` and `scheduleWithGoogle` so the latter doesn't have to
 * re-authenticate just to reuse this logic — callers already hold an
 * authenticated `supabase` + `userId`. Not a Server Action itself (no
 * `'use server'`): it takes a Supabase client instance, which isn't a valid
 * Server Action argument.
 *
 * Planner 2.0 (spec §5.3): rows are retired, not deleted, so their calendar
 * events can be removed by the reconcile; commitments and past rows are
 * left alone; new rows are marked source = 'manual'.
 */
export async function persistPlanRows(
    supabase: SupabaseClient,
    userId: string,
    slots: PlannedSlot[],
    today: string,
): Promise<ActionResult> {
    // Never trust the client payload: cap the count and confirm every referenced
    // activity type belongs to this user (the FK only checks existence).
    if (slots.length > MAX_WEEKLY_EFFORTS) {
        return { error: `You can plan at most ${MAX_WEEKLY_EFFORTS} sessions for the week.` }
    }

    if (slots.length > 0) {
        const requestedIds = [...new Set(slots.map(s => s.activityTypeId))]
        const { data: ownedTypes, error: typesError } = await supabase
            .from('activity_types')
            .select('id')
            .eq('user_id', userId)
            .in('id', requestedIds)

        if (typesError) return { error: typesError.message }

        const ownedIds = new Set((ownedTypes ?? []).map(t => t.id))
        if (!requestedIds.every(id => ownedIds.has(id))) {
            return { error: 'Invalid activity selection.' }
        }
    }

    const { data: current, error: readError } = await supabase
        .from('planned_sessions')
        .select('id, google_event_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', today)

    if (readError) return { error: readError.message }

    const retired = await retirePlanRows(supabase, userId, current ?? [])
    if (retired.error) return { error: 'Could not replace your saved plan. Try again.' }

    if (slots.length === 0) {
        return { success: true }
    }

    const rows = slots.map(slot => ({
        user_id: userId,
        activity_type_id: slot.activityTypeId,
        planned_date: slot.date,
        planned_time: slot.time,
        duration_minutes: slot.durationMinutes ?? null,
        source: 'manual',
    }))

    const { error: insertError } = await supabase.from('planned_sessions').insert(rows)
    if (insertError) return { error: insertError.message }

    return { success: true }
}
```

- [ ] **Step 5: Update the callers**

`src/app/plan/actions.ts` — add `import { retirePlanRows } from '@/utils/planner/plan-rows'` and `import { getRequestToday } from './request-timezone'`, then:

```ts
/**
 * Replaces the user's saved plan (from today on) with a freshly generated
 * schedule. Existing rows are retired, not deleted, so their calendar
 * events can follow.
 */
export async function savePlan(slots: PlannedSlot[]) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const result = await persistPlanRows(supabase, userData.user.id, slots, await getRequestToday())
    if (result.error) return result

    revalidatePath('/plan')
    return result
}

/** Clears the user's plan from today on. Commitments stay; see retirePlanRows. */
export async function clearPlan() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    const userId = userData.user.id

    const { data: current, error } = await supabase
        .from('planned_sessions')
        .select('id, google_event_id')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .neq('source', 'commitment')
        .gte('planned_date', await getRequestToday())

    if (error) return { error: error.message }

    const retired = await retirePlanRows(supabase, userId, current ?? [])
    if (retired.error) return { error: 'Could not clear your plan. Try again.' }

    revalidatePath('/plan')
    return { success: true }
}
```

`src/app/plan/google-actions.ts`, in `scheduleWithGoogle`: the new plan replaces rows from **today** in the request zone, whichever start (today or tomorrow) the user chose, so change the persist call to

```ts
    const saveResult = await persistPlanRows(supabase, userId, slots, format(baseDay, 'yyyy-MM-dd'))
```

(`baseDay` is already "today in the user's zone" in that function; make sure `format` is still imported from `date-fns`.)

`src/app/plan/page.tsx` — add `.eq('status', 'planned')` to the `planned_sessions` query, directly after `.eq('user_id', userId)`. Task 15 rewrites this query; this line keeps the page correct in between.

- [ ] **Step 6: Run the tests**

```bash
npx vitest run src/utils/planner/plan-rows.test.ts src/app/plan
npx tsc --noEmit -p .
```
Expected: PASS; `plan-rows.test.ts` ran against the stack.

- [ ] **Step 7: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/plan-rows.ts src/utils/planner/plan-rows.test.ts src/app/plan/persist-plan.ts src/app/plan/actions.ts src/app/plan/google-actions.ts src/app/plan/page.tsx
git add src/utils/planner/plan-rows.ts src/utils/planner/plan-rows.test.ts src/app/plan/persist-plan.ts src/app/plan/actions.ts src/app/plan/google-actions.ts src/app/plan/page.tsx
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): retire plan rows instead of deleting them

persistPlanRows and clearPlan leave commitments and past rows alone,
cancel rows that have a calendar event and delete those that do not
(spec 5.3, plan deviations D12/D13). The Plan page reads planned rows only.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 10: `syncPlanToCalendar`, and the button that runs it

**Files:**
- Create: `src/utils/planner/calendar-sync.ts`
- Create: `src/utils/planner/calendar-sync.test.ts`
- Modify: `src/app/plan/google-actions.ts` (replace `pushPlanToGoogle` with `syncPlanWithGoogle`)
- Modify: `src/app/plan/push-to-google-button.tsx`
- Modify: `src/app/plan/weekly-planner.tsx`
- Modify: `src/app/plan/weekly-planner.test.tsx`, `src/app/plan/weekly-planner-start-choice.test.tsx`
- Modify: `src/app/plan/page.tsx`

**Interfaces:**
- Consumes: `getGoogleAccess` (Task 8), `fetchNaiveBusyIntervals` (Task 8), `insertCalendarEvent`/`updateCalendarEvent`/`deleteCalendarEvent` (Task 7), `PLAN_ROW_COLUMNS`/`PlanRow` from `@/utils/planner/agent/types`.
- Produces:
  - `type CalendarSyncCounts = { inserted: number; updated: number; deleted: number; skipped: number }`
  - `type CalendarSyncResult = ({ status: 'synced' } & CalendarSyncCounts) | { status: 'not_connected' } | { status: 'expired' } | ({ status: 'error'; message: string } & CalendarSyncCounts)`
  - `syncPlanToCalendar(supabase: SupabaseClient, userId: string, opts: { today: string; timeZone: string }): Promise<CalendarSyncResult>` — no memory of any diff; derives its work from row state, so it is safe to run again after any failure (spec §7.2).
  - Server Action `syncPlanWithGoogle(): Promise<ActionResult & Partial<CalendarSyncCounts>>`.
  - `PushToGoogleButton` prop `onSyncCalendarAction: () => Promise<ActionResult & Partial<CalendarSyncCounts>>`; `WeeklyPlanner` prop renamed from `onPushToGoogleAction` to `onSyncCalendarAction`, same type.

- [ ] **Step 1: Write the failing tests `src/utils/planner/calendar-sync.test.ts`**

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach, afterEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { encryptToken } from '@/utils/google/token-crypto'
import { syncPlanToCalendar } from './calendar-sync'

process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 5).toString('base64')

const stackIsUp = await checkStackIsUp()
const realFetch = globalThis.fetch
const TODAY = '2026-10-06'
const ZONE = 'Europe/Helsinki'

type FakeEvent = { id: string; summary?: string; description?: string; start: { dateTime: string }; end: { dateTime: string } }

const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

/** An in-memory primary calendar behind googleapis.com. */
function fakeGoogle() {
    const events = new Map<string, FakeEvent>()
    const calls: { method: string; id: string | null; body?: Record<string, unknown> }[] = []
    let nextId = 1
    let postsAllowed = Infinity

    async function handle(url: URL, init?: RequestInit): Promise<Response> {
        const method = init?.method ?? 'GET'
        const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, unknown>) : undefined
        const match = /\/events\/([^/]+)$/.exec(url.pathname)
        const id = match ? decodeURIComponent(match[1]) : null
        calls.push({ method, id, body })
        if (method === 'GET') return json({ items: [...events.values()] })
        if (method === 'POST') {
            if (postsAllowed-- <= 0) return json({ error: { message: 'Backend Error' } }, 500)
            const created = { id: `evt-${nextId++}`, ...(body as Omit<FakeEvent, 'id'>) }
            events.set(created.id, created)
            return json(created)
        }
        if (method === 'PATCH' && id) {
            const existing = events.get(id)
            if (!existing) return json({ error: { message: 'Not Found' } }, 404)
            events.set(id, { ...existing, ...(body as Partial<FakeEvent>) })
            return json(events.get(id))
        }
        if (method === 'DELETE' && id) {
            return events.delete(id) ? new Response(null, { status: 204 }) : json({ error: { message: 'Gone' } }, 410)
        }
        return json({ error: { message: 'unrouted' } }, 500)
    }

    return {
        events,
        calls,
        writes: () => calls.filter(c => c.method !== 'GET'),
        failPostsAfter(n: number) { postsAllowed = n },
        install() {
            vi.stubGlobal('fetch', (input: RequestInfo | URL, init?: RequestInit) => {
                const url = new URL(typeof input === 'string' ? input : input instanceof URL ? input.href : input.url)
                if (url.hostname === 'www.googleapis.com') return handle(url, init)
                return realFetch(input, init)
            })
        },
    }
}

describe.skipIf(!stackIsUp)('syncPlanToCalendar', () => {
    const admin = makeAdminClient()
    const email = `calendar-sync-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''
    let google: ReturnType<typeof fakeGoogle>

    async function connectGoogle() {
        const { error } = await user.from('google_calendar_credentials').upsert({
            user_id: userId,
            refresh_token: encryptToken('refresh'),
            access_token: encryptToken('access'),
            access_token_expires_at: new Date(Date.now() + 3_600_000).toISOString(),
        }, { onConflict: 'user_id' })
        expect(error).toBeNull()
    }

    async function addRow(fields: Record<string, unknown>): Promise<string> {
        const { data, error } = await user
            .from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, duration_minutes: 45, ...fields })
            .select('id')
            .single()
        expect(error).toBeNull()
        return data!.id
    }

    async function row(id: string) {
        const { data } = await user.from('planned_sessions').select('*').eq('id', id).maybeSingle()
        return data
    }

    const sync = () => syncPlanToCalendar(user, userId, { today: TODAY, timeZone: ZONE })

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
        await user.from('planner_settings').upsert({ user_id: userId, session_duration_minutes: 60 }, { onConflict: 'user_id' })
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
        await connectGoogle()
        google = fakeGoogle()
        google.install()
    })

    afterEach(() => vi.unstubAllGlobals())

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('inserts manual and agent rows, stamps them with their own updated_at, and skips commitments', async () => {
        const agent = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run', notes: 'Zone 2.' })
        const manual = await addRow({ planned_date: '2026-10-08', planned_time: '18:00', source: 'manual' })
        await addRow({ planned_date: TODAY, planned_time: '18:00', source: 'commitment', title: 'Tennis practice' })

        expect(await sync()).toEqual({ status: 'synced', inserted: 2, updated: 0, deleted: 0, skipped: 0 })

        const agentRow = await row(agent)
        expect(agentRow!.google_event_id).toMatch(/^evt-/)
        expect(agentRow!.google_synced_at).toBe(agentRow!.updated_at)
        const agentEvent = google.events.get(agentRow!.google_event_id)!
        expect(agentEvent).toMatchObject({ summary: 'Easy run', description: 'Zone 2.', start: { dateTime: '2026-10-07T04:00:00.000Z' } })
        expect(google.events.get((await row(manual))!.google_event_id)!.summary).toBe('Run')
        expect(google.events.size).toBe(2)
    })

    it('is idempotent: a second run writes nothing', async () => {
        await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run' })
        await sync()
        const before = google.writes().length

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect(google.writes()).toHaveLength(before)
    })

    it('pushes an edited row as an update, exactly once', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run' })
        await sync()
        await user.from('planned_sessions').update({ title: 'Easy run + strides', planned_time: '07:30' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', updated: 1, inserted: 0 })
        const synced = await row(id)
        expect(google.events.get(synced!.google_event_id)).toMatchObject({ summary: 'Easy run + strides', start: { dateTime: '2026-10-07T04:30:00.000Z' } })
        expect(synced!.google_synced_at).toBe(synced!.updated_at)

        expect(await sync()).toMatchObject({ updated: 0 })
    })

    it('re-inserts a row whose event was deleted by hand', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', title: 'Easy run' })
        await sync()
        google.events.clear()
        await user.from('planned_sessions').update({ notes: 'Changed.' }).eq('id', id)

        expect(await sync()).toMatchObject({ status: 'synced', inserted: 1, updated: 0 })
        expect(google.events.size).toBe(1)
        expect((await row(id))!.google_event_id).toBe([...google.events.keys()][0])
    })

    it('deletes cancelled rows and their events; a vanished event counts as deleted', async () => {
        const synced = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const eventId = (await row(synced))!.google_event_id
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', synced)
        const bare = await addRow({ planned_date: '2026-10-08', planned_time: '07:00', source: 'agent', status: 'cancelled' })
        const vanished = await addRow({ planned_date: '2026-10-09', planned_time: '07:00', source: 'agent', status: 'cancelled', google_event_id: 'evt-never-existed' })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 2 })
        expect(google.events.has(eventId)).toBe(false)
        expect(await row(synced)).toBeNull()
        expect(await row(bare)).toBeNull()
        expect(await row(vanished)).toBeNull()
        expect(google.calls.filter(c => c.method === 'DELETE').map(c => c.id).sort()).toEqual([eventId, 'evt-never-existed'].sort())
    })

    it('skips a row that collides with someone else’s event, but not with the athlete’s own (deviation D7)', async () => {
        google.events.set('meeting', { id: 'meeting', summary: 'Dentist', start: { dateTime: '2026-10-09T05:00:00.000Z' }, end: { dateTime: '2026-10-09T06:00:00.000Z' } })
        const blocked = await addRow({ planned_date: '2026-10-09', planned_time: '08:30', source: 'agent' }) // 08:30-09:15 Helsinki = 05:30-06:15Z
        const first = await addRow({ planned_date: '2026-10-10', planned_time: '07:00', source: 'agent' })
        await sync()
        expect((await row(blocked))!.google_event_id).toBeNull()
        expect((await row(first))!.google_event_id).not.toBeNull()

        await addRow({ planned_date: '2026-10-10', planned_time: '07:15', source: 'manual' })
        expect(await sync()).toMatchObject({ inserted: 1, skipped: 1 })
    })

    it('reports not_connected when Google was never connected', async () => {
        await user.from('google_calendar_credentials').delete().eq('user_id', userId)
        expect(await sync()).toEqual({ status: 'not_connected' })
    })

    it('stops at the first Google failure and reports what it had done', async () => {
        await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await addRow({ planned_date: '2026-10-08', planned_time: '07:00', source: 'agent' })
        google.failPostsAfter(1)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar insert', inserted: 1, updated: 0, deleted: 0, skipped: 0 })
    })

    it('never touches rows before today', async () => {
        await addRow({ planned_date: '2026-10-05', planned_time: '07:00', source: 'agent' })
        expect(await sync()).toMatchObject({ inserted: 0 })
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/calendar-sync.test.ts`
Expected: FAIL — cannot resolve `./calendar-sync`.

- [ ] **Step 3: Write `src/utils/planner/calendar-sync.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, addMinutes, format, parseISO } from 'date-fns'
import { fromZonedTime } from 'date-fns-tz'
import { getGoogleAccess } from '@/utils/google/access-token'
import { deleteCalendarEvent, insertCalendarEvent, updateCalendarEvent, type CalendarEventInput } from '@/utils/google/calendar'
import { fetchNaiveBusyIntervals } from '@/utils/google/naive-time'
import { DEFAULT_SESSION_DURATION_MINUTES } from './schedule'
import { PLAN_ROW_COLUMNS, type PlanRow } from './agent/types'

/**
 * Makes Google Calendar match planned_sessions (spec §7.2). It has no memory
 * of the diff that changed the rows: every decision comes from row state,
 * which is what makes it safe to run again after any failure, and what lets
 * the Plan page's "Add to Google Calendar" button be this same function.
 *
 *   A. every cancelled row: delete its event (404/410 = already gone), then
 *      the row;
 *   B. every planned manual/agent row from today with an event and
 *      updated_at > google_synced_at: PATCH the event (an event deleted by
 *      hand is re-inserted instead, deviation D15);
 *   C. every planned manual/agent row from today with no event: insert one,
 *      unless it collides with someone else's event on the live calendar.
 *
 * Deletes run first so a moved session never collides with the event it is
 * leaving. Commitments get no event: they are on the calendar already.
 *
 * google_synced_at is stamped with the row's own updated_at, the version
 * the event now matches, never the wall clock (deviation D11): the
 * comparison in B is then exact, and a row edited mid-run is caught next time.
 *
 * Failure stops the run and reports the counts so far. A crash between an
 * insert and its stamp can leave one duplicate event; that needs a
 * transaction spanning Google and Postgres, which no one offers.
 */

export type CalendarSyncCounts = { inserted: number; updated: number; deleted: number; skipped: number }

export type CalendarSyncResult =
    | ({ status: 'synced' } & CalendarSyncCounts)
    | { status: 'not_connected' }
    | { status: 'expired' }
    | ({ status: 'error'; message: string } & CalendarSyncCounts)

export async function syncPlanToCalendar(
    supabase: SupabaseClient,
    userId: string,
    opts: { today: string; timeZone: string },
): Promise<CalendarSyncResult> {
    const access = await getGoogleAccess(supabase, userId)
    if (access.status === 'not_connected' || access.status === 'expired') return { status: access.status }

    const counts: CalendarSyncCounts = { inserted: 0, updated: 0, deleted: 0, skipped: 0 }
    const fail = (message: string): CalendarSyncResult => ({ status: 'error', message, ...counts })
    if (access.status === 'error') return fail(access.message)
    const token = access.accessToken

    try {
        // A. Cancelled rows.
        const { data: cancelled, error: cancelledError } = await supabase
            .from('planned_sessions')
            .select('id, google_event_id')
            .eq('user_id', userId)
            .eq('status', 'cancelled')
        if (cancelledError) return fail(`planned_sessions read: ${cancelledError.code}`)

        for (const row of cancelled ?? []) {
            if (row.google_event_id) {
                const removed = await deleteCalendarEvent(token, row.google_event_id)
                if (!removed.ok) return fail(`calendar delete: ${removed.status}`)
                counts.deleted += 1
            }
            const { error } = await supabase.from('planned_sessions').delete().eq('id', row.id).eq('user_id', userId)
            if (error) return fail(`planned_sessions delete: ${error.code}`)
        }

        // The live plan, and what it takes to describe it.
        const [rowsResult, typesResult, settingsResult] = await Promise.all([
            supabase
                .from('planned_sessions')
                .select(PLAN_ROW_COLUMNS)
                .eq('user_id', userId)
                .eq('status', 'planned')
                .in('source', ['manual', 'agent'])
                .gte('planned_date', opts.today)
                .order('planned_date')
                .order('planned_time'),
            supabase.from('activity_types').select('id, name').eq('user_id', userId),
            supabase.from('planner_settings').select('session_duration_minutes').eq('user_id', userId).maybeSingle(),
        ])
        if (rowsResult.error) return fail(`planned_sessions read: ${rowsResult.error.code}`)
        if (typesResult.error) return fail(`activity_types read: ${typesResult.error.code}`)
        if (settingsResult.error) return fail(`planner_settings read: ${settingsResult.error.code}`)

        const rows = (rowsResult.data ?? []) as PlanRow[]
        const nameById = new Map((typesResult.data ?? []).map(t => [t.id as string, t.name as string]))
        const defaultDuration = (settingsResult.data?.session_duration_minutes as number | undefined) ?? DEFAULT_SESSION_DURATION_MINUTES

        const describeRow = (row: PlanRow & { planned_time: string }) => {
            const naiveStart = `${row.planned_date}T${row.planned_time}`
            const naiveEnd = format(addMinutes(parseISO(naiveStart), row.duration_minutes ?? defaultDuration), "yyyy-MM-dd'T'HH:mm:ss")
            const event: CalendarEventInput = {
                summary: row.title ?? nameById.get(row.activity_type_id) ?? 'Training session',
                description: row.notes ?? undefined,
                startISO: fromZonedTime(naiveStart, opts.timeZone).toISOString(),
                endISO: fromZonedTime(naiveEnd, opts.timeZone).toISOString(),
                timeZone: opts.timeZone,
            }
            return { naiveStart, naiveEnd, event }
        }

        const stamp = async (id: string, fields: { google_event_id?: string | null; google_synced_at: string | null }) => {
            const { error } = await supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
            return error ? `planned_sessions stamp: ${error.code}` : null
        }

        // B. Updates. Rows with no event queue for C.
        const pending: (PlanRow & { planned_time: string })[] = []
        for (const row of rows) {
            if (row.planned_time === null) {
                counts.skipped += 1 // an unplaced manual slot has no time to put on a calendar
                continue
            }
            const timed = { ...row, planned_time: row.planned_time }
            if (row.google_event_id === null) {
                pending.push(timed)
                continue
            }
            const stale = row.google_synced_at === null || Date.parse(row.updated_at) > Date.parse(row.google_synced_at)
            if (!stale) continue

            const result = await updateCalendarEvent(token, row.google_event_id, describeRow(timed).event)
            if (result.ok) {
                const stampError = await stamp(row.id, { google_synced_at: row.updated_at })
                if (stampError) return fail(stampError)
                counts.updated += 1
            } else if (result.status === 404 || result.status === 410) {
                const stampError = await stamp(row.id, { google_event_id: null, google_synced_at: null })
                if (stampError) return fail(stampError)
                pending.push({ ...timed, google_event_id: null })
            } else {
                return fail(`calendar update: ${result.status}`)
            }
        }

        // C. Inserts, checked against the live calendar minus the athlete's own events.
        if (pending.length > 0) {
            const own = new Set(rows.map(r => r.google_event_id).filter((id): id is string => id !== null))
            const dates = pending.map(r => r.planned_date).sort()
            const busy = (
                await fetchNaiveBusyIntervals(token, parseISO(dates[0]), addDays(parseISO(dates[dates.length - 1]), 1), opts.timeZone)
            ).filter(b => !(b.eventId !== undefined && own.has(b.eventId)))

            for (const row of pending) {
                if (!nameById.has(row.activity_type_id)) {
                    counts.skipped += 1
                    continue
                }
                const { naiveStart, naiveEnd, event } = describeRow(row)
                const start = parseISO(naiveStart)
                const end = parseISO(naiveEnd)
                if (busy.some(b => start < parseISO(b.end) && end > parseISO(b.start))) {
                    counts.skipped += 1
                    continue
                }
                const created = await insertCalendarEvent(token, event)
                if ('error' in created) return fail('calendar insert')
                const stampError = await stamp(row.id, { google_event_id: created.id, google_synced_at: row.updated_at })
                if (stampError) return fail(stampError)
                counts.inserted += 1
            }
        }

        return { status: 'synced', ...counts }
    } catch (err) {
        return fail(`calendar: ${err instanceof Error ? err.name : 'unknown error'}`)
    }
}
```

- [ ] **Step 4: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/calendar-sync.test.ts`
Expected: PASS, all tests, against the stack.

Check the collision test's arithmetic by hand if it fails. The dentist is 08:00–09:00 Helsinki and `blocked` is 08:30–09:15, so they collide. `first` is 07:00–07:45 on the 10th and its event is the athlete's own. The later manual row is 07:15–08:00, which overlaps only that own event, so it inserts (1) while `blocked` is skipped again (1).

- [ ] **Step 5: Replace `pushPlanToGoogle` in `src/app/plan/google-actions.ts`**

Delete `pushPlanToGoogle` entirely, and the `MAX_WEEKLY_EFFORTS`, `insertCalendarEvent` and `PlannedSlot` imports if nothing else uses them. Add:

```ts
import { formatInTimeZone } from 'date-fns-tz'
import { syncPlanToCalendar, type CalendarSyncCounts } from '@/utils/planner/calendar-sync'
import type { ActionResult } from './action-types'

/**
 * "Add to Google Calendar": runs the same reconcile the Morning Coach runs
 * (spec §7.2) - inserts, updates and deletes until the calendar matches the
 * saved plan. Idempotent, so tapping it again after a failure is the retry.
 * Uses the browser's zone (the tz cookie), like the manual planner that
 * wrote the rows.
 */
export async function syncPlanWithGoogle(): Promise<ActionResult & Partial<CalendarSyncCounts>> {
    const timeZone = await getRequestTimeZone()
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }

    const result = await syncPlanToCalendar(supabase, userData.user.id, {
        today: formatInTimeZone(new Date(), timeZone, 'yyyy-MM-dd'),
        timeZone,
    })

    revalidatePath('/plan')
    switch (result.status) {
        case 'not_connected':
            return { error: 'Google Calendar is not connected.' }
        case 'expired':
            return { error: 'Google Calendar access has expired. Please reconnect.' }
        case 'error': {
            const { status: _status, message, ...counts } = result
            return {
                error: `Google Calendar sync stopped part-way (${message}). Changes already made are kept - tap again to finish.`,
                ...counts,
            }
        }
        case 'synced': {
            const { status: _status, ...counts } = result
            return { success: true, ...counts }
        }
    }
}
```

(`formatInTimeZone` may already be imported; keep one import.)

- [ ] **Step 6: Update the button, the planner and their tests**

`src/app/plan/push-to-google-button.tsx`, whole file:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CalendarSyncCounts } from '@/utils/planner/calendar-sync'
import type { ActionResult } from './action-types'

interface PushToGoogleButtonProps {
    onSyncCalendarAction: () => Promise<ActionResult & Partial<CalendarSyncCounts>>
}

function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? '' : 's'}`
}

export function PushToGoogleButton({ onSyncCalendarAction }: PushToGoogleButtonProps) {
    const [isPending, startTransition] = useTransition()
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)

    function handleSync() {
        setError(null)
        setMessage(null)
        startTransition(async () => {
            const res = await onSyncCalendarAction()
            if (res?.error) {
                setError(res.error)
                return
            }
            const inserted = res?.inserted ?? 0
            const updated = res?.updated ?? 0
            const deleted = res?.deleted ?? 0
            const skipped = res?.skipped ?? 0
            if (inserted + updated + deleted + skipped === 0) {
                setMessage('Google Calendar is already up to date.')
                return
            }
            const done = [
                inserted > 0 ? `${plural(inserted, 'event')} added` : null,
                updated > 0 ? `${updated} changed` : null,
                deleted > 0 ? `${deleted} removed` : null,
            ].filter(Boolean)
            let text = done.length > 0 ? `Google Calendar updated: ${done.join(', ')}.` : ''
            if (skipped > 0) {
                text += `${text ? ' ' : ''}${plural(skipped, 'session')} skipped because ${skipped === 1 ? 'it conflicts' : 'they conflict'} with an existing event or has no time.`
            }
            setMessage(text)
        })
    }

    return (
        <div className="space-y-2">
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
            {message && !error && <p className="text-sm text-muted-foreground">{message}</p>}
            <Button type="button" className="w-full h-11" onClick={handleSync} disabled={isPending}>
                <CalendarPlus className="h-4 w-4" />
                {isPending ? 'Updating…' : 'Add to Google Calendar'}
            </Button>
        </div>
    )
}
```

`src/app/plan/weekly-planner.tsx`: in `WeeklyPlannerProps` replace the `onPushToGoogleAction` member with

```ts
    onSyncCalendarAction: () => Promise<ActionResult & Partial<CalendarSyncCounts>>
```

(import `type CalendarSyncCounts` from `@/utils/planner/calendar-sync`), rename it in the destructuring, and change the button line to

```tsx
                    <PushToGoogleButton onSyncCalendarAction={onSyncCalendarAction} />
```

In both `weekly-planner.test.tsx` and `weekly-planner-start-choice.test.tsx`, rename `onPushToGoogleAction` to `onSyncCalendarAction` and make its mock resolve `{ success: true, inserted: 1 }`. In `weekly-planner.test.tsx`, the assertion `expect(onPushToGoogleAction).toHaveBeenCalledWith(existingPlan)` becomes `expect(onSyncCalendarAction).toHaveBeenCalledWith()`. Update the header comment that documents the old signature to `onSyncCalendarAction: () => Promise<{ error?: string; success?: boolean; inserted?: number; ... }>`.

`src/app/plan/page.tsx`: import `syncPlanWithGoogle` instead of `pushPlanToGoogle`, and pass `onSyncCalendarAction={syncPlanWithGoogle}`.

- [ ] **Step 7: Run everything this track touched**

```bash
npx vitest run src/utils/google src/utils/planner src/app/plan
npx tsc --noEmit -p .
npm run lint
```
Expected: all pass.

- [ ] **Step 8: Commit**

```bash
for f in src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts src/app/plan/google-actions.ts src/app/plan/push-to-google-button.tsx src/app/plan/weekly-planner.tsx src/app/plan/weekly-planner.test.tsx src/app/plan/weekly-planner-start-choice.test.tsx src/app/plan/page.tsx; do perl -pi -e 's/\r$//' "$f"; done
git add src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts src/app/plan/google-actions.ts src/app/plan/push-to-google-button.tsx src/app/plan/weekly-planner.tsx src/app/plan/weekly-planner.test.tsx src/app/plan/weekly-planner-start-choice.test.tsx src/app/plan/page.tsx
cat > "$TMPDIR/msg" <<'EOF'
feat(calendar): syncPlanToCalendar reconcile; Add to Google Calendar runs it

Three passes derived from row state - delete cancelled, update edited,
insert new - so any run after any failure converges (spec 7.2). Own events
never count as collisions (plan deviation D7); google_synced_at is stamped
with the row's updated_at (D11).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

## Merge point

- [ ] Merge Track A, then Track B, into `planner-2-wave-2` (`git merge --no-ff`). The file sets are disjoint, so both merges are clean. If either conflicts, a track edited a file it does not own: stop and find out which.
- [ ] `npm run lint && npx tsc --noEmit -p . && npm run test` on the merged branch. Expected: green, with the stack-backed suites run, not skipped.
- [ ] `roborev resume`, then `roborev review --branch --wait`, then `node .claude/hooks/roborev-open-findings.mjs`. **If anything is open and failing, stop and report to the owner** (they run `/roborev-fix`). Do not start Task 11 on top of an open finding.

---
## Serial tail — Tasks 11–17 (one agent, local stack)

### Task 11: `loadPlannerContext` — every read the brief needs

**Files:**
- Create: `src/utils/planner/agent/inputs.ts`
- Create: `src/utils/planner/agent/inputs.test.ts`

**Interfaces:**
- Consumes: `getGoogleAccess`, `GoogleAccess` (Task 8); `fetchNaiveBusyIntervals` (Task 8); `parseTrainingProfile` from `@/utils/planner/profile`; `windowDates` (Task 2); `PLAN_ROW_COLUMNS`, `BriefInputs`, `PlanRow`, `GymLogInput`, `PlannerClock` from `./types`.
- Produces:
  - `type PlannerContext = { inputs: BriefInputs; google: GoogleAccess['status']; warnings: string[] }`
  - `type LoadResult = { ok: true; context: PlannerContext } | { ok: false; error: string }`
  - `type LoadDeps = { getGoogleAccess: typeof getGoogleAccess; fetchNaiveBusyIntervals: typeof fetchNaiveBusyIntervals }`
  - `loadPlannerContext(supabase: SupabaseClient, userId: string, clock: PlannerClock, deps?: LoadDeps): Promise<LoadResult>` — reads run under the caller's session, so RLS scopes every row to the user. A Google read failure is `ok: false`, because planning blind would put sessions over meetings (D15). No Google connection, or an expired one, plans without busy blocks.

- [ ] **Step 1: Write the failing tests `src/utils/planner/agent/inputs.test.ts`**

```ts
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest'
import { parseISO } from 'date-fns'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, addSession, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadPlannerContext, type LoadDeps } from './inputs'
import type { PlannerClock } from './types'

const stackIsUp = await checkStackIsUp()
const CLOCK: PlannerClock = { today: '2026-10-06', localTime: '09:00', timezone: 'Europe/Helsinki' }

describe.skipIf(!stackIsUp)('loadPlannerContext', () => {
    const admin = makeAdminClient()
    const email = `planner-inputs-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''
    let tennisId = ''

    const notConnected: LoadDeps = {
        getGoogleAccess: async () => ({ status: 'not_connected' }),
        fetchNaiveBusyIntervals: vi.fn(),
    }

    async function insert(table: string, rows: Record<string, unknown>[]) {
        const { error } = await user.from(table).insert(rows.map(row => ({ user_id: userId, ...row })))
        expect(error).toBeNull()
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
        tennisId = await addActivityType(admin, userId, 'Tennis', 'TENNIS')

        const { error: settingsError } = await user.from('planner_settings').upsert({
            user_id: userId,
            timezone: 'Europe/Helsinki',
            coach_notes: 'Three runs.',
            weekly_targets: [{ activity_type_id: runId, per_week: 3 }],
            commitments: [{ activity_type_id: tennisId, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
            timeframe_start: '06:00',
            timeframe_end: '21:00',
        }, { onConflict: 'user_id' })
        expect(settingsError).toBeNull()

        const metric = (date: string, sleepEnd: string) => ({ date, sleep_end: sleepEnd, resting_hr: 45, load_ratio: 0.95, vo2max: 51.2, raw: {}, fetched_at: new Date().toISOString() })
        await insert('garmin_daily_metrics', [metric('2026-10-06', '2026-10-06T03:15:00Z'), metric('2026-09-20', '2026-09-20T03:15:00Z')])
        await insert('garmin_activities', [
            { garmin_activity_id: 101, started_at: '2026-10-04T15:00:00Z', sport: 'running', duration_minutes: 50, distance_km: 9.1, raw: {} },
            { garmin_activity_id: 102, started_at: '2026-09-01T15:00:00Z', sport: 'running', duration_minutes: 40, raw: {} },
        ])
        await addSession(admin, userId, runId, '2026-10-03')
        await addSession(admin, userId, runId, '2026-09-01')

        let { data: exercise } = await admin.from('gym_exercises').select('id, name').limit(1).maybeSingle()
        if (!exercise) {
            const created = await admin.from('gym_exercises').insert({ name: `Test squat ${Date.now()}`, exercise_type: 'sets_reps_kg' }).select('id, name').single()
            exercise = created.data
        }
        await insert('gym_logs', [{ exercise_id: exercise!.id, completed_at: '2026-10-03T14:00:00Z', sets: 3, reps: 8, weight_kg: 60 }])

        await insert('weight_logs', ['2026-09-01', '2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'].map(date => ({ date, weight_kg: 74.5 })))

        await insert('planned_sessions', [
            { activity_type_id: runId, planned_date: '2026-10-07', planned_time: '07:00', source: 'agent', google_event_id: 'evt-live' },
            { activity_type_id: runId, planned_date: '2026-10-08', planned_time: '07:00', source: 'agent', status: 'cancelled', google_event_id: 'evt-cancelled' },
            { activity_type_id: runId, planned_date: '2026-10-05', planned_time: '07:00', source: 'agent', google_event_id: 'evt-yesterday' },
            { activity_type_id: runId, planned_date: '2026-10-01', planned_time: '07:00', source: 'agent', google_event_id: 'evt-old' },
            { activity_type_id: runId, planned_date: '2026-10-13', planned_time: '07:00', source: 'agent' },
        ])
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('loads every input, each filtered to its window', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, notConnected)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const { inputs, google, warnings } = result.context

        expect(google).toBe('not_connected')
        expect(warnings).toEqual([])
        expect(inputs.clock).toEqual(CLOCK)
        expect(inputs.timeframe).toEqual({ start: '06:00', end: '21:00' })
        expect(inputs.profile.commitments).toHaveLength(1)
        expect(inputs.metrics.map(m => m.date)).toEqual(['2026-10-06'])
        expect(inputs.metrics[0]).toMatchObject({ load_ratio: 0.95, vo2max: 51.2 })
        expect(inputs.garminActivities.map(a => a.started_at.slice(0, 10))).toEqual(['2026-10-04'])
        expect(inputs.sessions.map(s => s.date)).toEqual(['2026-10-03'])
        expect(inputs.gymLogs).toHaveLength(1)
        expect(inputs.gymLogs[0]).toMatchObject({ sets: 3, reps: 8, weight_kg: 60, exercise_type: expect.any(String) })
        expect(inputs.weights.map(w => w.date).sort()).toEqual(['2026-09-08', '2026-09-15', '2026-09-22', '2026-09-29'])
        expect(inputs.planRows.map(r => r.planned_date)).toEqual(['2026-10-07'])
        expect(inputs.ownEventIds.sort()).toEqual(['evt-cancelled', 'evt-live', 'evt-yesterday'])
        expect(inputs.busy).toEqual([])
        expect(inputs.activityTypes.map(t => t.name).sort()).toEqual(['Run', 'Tennis'])
        expect(notConnected.fetchNaiveBusyIntervals).not.toHaveBeenCalled()
    })

    it('reads the calendar for the window when Google is connected', async () => {
        const fetchBusy = vi.fn().mockResolvedValue([{ start: '2026-10-08T12:00:00', end: '2026-10-08T13:00:00', eventId: 'm' }])
        const result = await loadPlannerContext(user, userId, CLOCK, {
            getGoogleAccess: async () => ({ status: 'ok', accessToken: 'tok' }),
            fetchNaiveBusyIntervals: fetchBusy,
        })
        expect(result.ok && result.context.inputs.busy).toHaveLength(1)
        expect(fetchBusy).toHaveBeenCalledWith('tok', parseISO('2026-10-06'), parseISO('2026-10-13'), 'Europe/Helsinki')
    })

    it('plans without busy blocks, and says so, when Google access has expired', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, { ...notConnected, getGoogleAccess: async () => ({ status: 'expired' }) })
        expect(result.ok && result.context.google).toBe('expired')
        expect(result.ok && result.context.warnings).toEqual(['google access expired: planned without calendar busy blocks'])
    })

    it('fails, rather than plan blind, when the calendar cannot be read', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, {
            getGoogleAccess: async () => ({ status: 'ok', accessToken: 'tok' }),
            fetchNaiveBusyIntervals: vi.fn().mockRejectedValue(new Error('Failed to fetch Google Calendar events: status 503')),
        })
        expect(result).toEqual({ ok: false, error: 'calendar read failed' })
    })

    it('treats an unparseable profile as empty and records a warning', async () => {
        await user.from('planner_settings').update({ commitments: [{ nonsense: true }] }).eq('user_id', userId)
        const result = await loadPlannerContext(user, userId, CLOCK, notConnected)
        expect(result.ok && result.context.inputs.profile.commitments).toEqual([])
        expect(result.ok && result.context.warnings[0]).toMatch(/^training profile did not parse/)
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/inputs.test.ts`
Expected: FAIL — cannot resolve `./inputs`.

- [ ] **Step 3: Write `src/utils/planner/agent/inputs.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { addDays, format, parseISO } from 'date-fns'
import { fromZonedTime } from 'date-fns-tz'
import { getGoogleAccess, type GoogleAccess } from '@/utils/google/access-token'
import { fetchNaiveBusyIntervals } from '@/utils/google/naive-time'
import { parseTrainingProfile } from '@/utils/planner/profile'
import type { BusyInterval } from '@/utils/planner/schedule'
import { windowDates } from './window'
import { PLAN_ROW_COLUMNS, type BriefInputs, type GymLogInput, type PlanRow, type PlannerClock } from './types'

/**
 * Every row the brief is built from (spec §6.2), read under the caller's
 * own session: the bearer client on a cron call, the cookie client on
 * Re-plan. RLS scopes each read to the user; the explicit user_id filters
 * say so at the call site.
 *
 * Numeric columns go through num(): PostgREST's JSON for NUMERIC is a
 * number today, and the brief's golden shape should not depend on that.
 */

export type PlannerContext = { inputs: BriefInputs; google: GoogleAccess['status']; warnings: string[] }
export type LoadResult = { ok: true; context: PlannerContext } | { ok: false; error: string }
export type LoadDeps = { getGoogleAccess: typeof getGoogleAccess; fetchNaiveBusyIntervals: typeof fetchNaiveBusyIntervals }

const DEFAULT_DEPS: LoadDeps = { getGoogleAccess, fetchNaiveBusyIntervals }
const HISTORY_DAYS = 14
const READINESS_DAYS = 7

function num(value: unknown): number | null {
    return value === null || value === undefined ? null : Number(value)
}

export async function loadPlannerContext(
    supabase: SupabaseClient,
    userId: string,
    clock: PlannerClock,
    deps: LoadDeps = DEFAULT_DEPS,
): Promise<LoadResult> {
    const dates = windowDates(clock.today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    const today = parseISO(clock.today)
    const historyFrom = format(addDays(today, -(HISTORY_DAYS - 1)), 'yyyy-MM-dd')
    const readinessFrom = format(addDays(today, -(READINESS_DAYS - 1)), 'yyyy-MM-dd')
    const historyFromInstant = fromZonedTime(`${historyFrom}T00:00:00`, clock.timezone).toISOString()
    const yesterday = format(addDays(today, -1), 'yyyy-MM-dd')

    const [settings, metrics, activities, sessions, gym, weights, planRows, ownEvents, types] = await Promise.all([
        supabase
            .from('planner_settings')
            .select('timezone, coach_notes, weekly_targets, commitments, timeframe_start, timeframe_end')
            .eq('user_id', userId)
            .maybeSingle(),
        supabase
            .from('garmin_daily_metrics')
            .select('date, resting_hr, hrv_last_night, hrv_weekly_avg, hrv_status, sleep_score, sleep_minutes, body_battery_wake, stress_avg, training_readiness, training_status, acute_load, load_ratio, vo2max, steps')
            .eq('user_id', userId)
            .gte('date', readinessFrom)
            .lte('date', clock.today),
        supabase
            .from('garmin_activities')
            .select('started_at, sport, duration_minutes, distance_km, avg_hr, aerobic_te, anaerobic_te, training_load')
            .eq('user_id', userId)
            .gte('started_at', historyFromInstant),
        supabase
            .from('sessions')
            .select('date, activity_type_id, duration_minutes, distance_km, aerobic_te, anaerobic_te, load')
            .eq('user_id', userId)
            .gte('date', historyFrom)
            .lte('date', clock.today),
        supabase
            .from('gym_logs')
            .select('completed_at, sets, reps, weight_kg, duration_seconds, gym_exercises(name, exercise_type)')
            .eq('user_id', userId)
            .gte('completed_at', historyFromInstant),
        supabase
            .from('weight_logs')
            .select('date, weight_kg, muscle_mass_kg, body_fat_mass_kg')
            .eq('user_id', userId)
            .order('date', { ascending: false })
            .limit(4),
        supabase
            .from('planned_sessions')
            .select(PLAN_ROW_COLUMNS)
            .eq('user_id', userId)
            .eq('status', 'planned')
            .gte('planned_date', first)
            .lte('planned_date', last),
        supabase
            .from('planned_sessions')
            .select('google_event_id')
            .eq('user_id', userId)
            .not('google_event_id', 'is', null)
            .gte('planned_date', yesterday),
        supabase.from('activity_types').select('id, name, category').eq('user_id', userId),
    ])

    const reads = {
        planner_settings: settings,
        garmin_daily_metrics: metrics,
        garmin_activities: activities,
        sessions,
        gym_logs: gym,
        weight_logs: weights,
        planned_sessions: planRows,
        planned_sessions_events: ownEvents,
        activity_types: types,
    }
    for (const [table, result] of Object.entries(reads)) {
        if (result.error) return { ok: false, error: `${table} read: ${result.error.code}` }
    }

    const warnings: string[] = []
    const settingsRow = settings.data
    const { profile, warning } = parseTrainingProfile(
        settingsRow
            ? { timezone: settingsRow.timezone, coach_notes: settingsRow.coach_notes, weekly_targets: settingsRow.weekly_targets, commitments: settingsRow.commitments }
            : null,
    )
    if (warning) warnings.push(warning)

    const gymLogs: GymLogInput[] = (gym.data ?? []).flatMap(row => {
        const exercise = Array.isArray(row.gym_exercises) ? row.gym_exercises[0] : row.gym_exercises
        if (!exercise) return []
        return [{
            completed_at: row.completed_at,
            exercise_name: exercise.name,
            exercise_type: exercise.exercise_type,
            sets: row.sets,
            reps: row.reps,
            weight_kg: num(row.weight_kg),
            duration_seconds: row.duration_seconds,
        }]
    })

    const access = await deps.getGoogleAccess(supabase, userId)
    if (access.status === 'error') return { ok: false, error: access.message }
    let busy: BusyInterval[] = []
    if (access.status === 'ok') {
        try {
            busy = await deps.fetchNaiveBusyIntervals(access.accessToken, parseISO(first), addDays(parseISO(last), 1), clock.timezone)
        } catch {
            return { ok: false, error: 'calendar read failed' }
        }
    }
    if (access.status === 'expired') warnings.push('google access expired: planned without calendar busy blocks')

    return {
        ok: true,
        context: {
            google: access.status,
            warnings,
            inputs: {
                clock,
                profile,
                timeframe: {
                    start: String(settingsRow?.timeframe_start ?? '09:00:00').slice(0, 5),
                    end: String(settingsRow?.timeframe_end ?? '22:00:00').slice(0, 5),
                },
                metrics: (metrics.data ?? []).map(m => ({ ...m, load_ratio: num(m.load_ratio), vo2max: num(m.vo2max) })),
                garminActivities: (activities.data ?? []).map(a => ({
                    ...a,
                    distance_km: num(a.distance_km),
                    aerobic_te: num(a.aerobic_te),
                    anaerobic_te: num(a.anaerobic_te),
                })),
                sessions: (sessions.data ?? []).map(s => ({
                    ...s,
                    distance_km: num(s.distance_km),
                    aerobic_te: num(s.aerobic_te),
                    anaerobic_te: num(s.anaerobic_te),
                })),
                gymLogs,
                weights: (weights.data ?? []).map(w => ({
                    date: w.date,
                    weight_kg: Number(w.weight_kg),
                    muscle_mass_kg: num(w.muscle_mass_kg),
                    body_fat_mass_kg: num(w.body_fat_mass_kg),
                })),
                planRows: (planRows.data ?? []) as PlanRow[],
                busy,
                ownEventIds: (ownEvents.data ?? []).map(r => r.google_event_id as string),
                activityTypes: (types.data ?? []).map(t => ({ id: t.id, name: t.name, category: t.category })),
            },
        },
    }
}
```

If `tsc` reports the embedded `gym_exercises` as an array-only or object-only type, keep the `Array.isArray` branch and cast the row once, with a comment: `// supabase-js infers embeds without generated types; PostgREST returns an object for a many-to-one`.

- [ ] **Step 4: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/agent/inputs.test.ts`
Expected: PASS, against the stack. If the `gym_exercises` insert fails on a missing NOT NULL column, the migration defines only `name`, `exercise_type`, and columns with defaults; read `supabase/migrations/*gym*` and add what it needs.

- [ ] **Step 5: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/inputs.ts src/utils/planner/agent/inputs.test.ts
git add src/utils/planner/agent/inputs.ts src/utils/planner/agent/inputs.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): loadPlannerContext - every read the brief needs, under RLS

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 12: `applyPlanDiff` and `sendPlannerPush`

**Files:**
- Create: `src/utils/planner/agent/apply.ts`
- Create: `src/utils/planner/agent/apply.test.ts`
- Create: `src/utils/planner/agent/push.ts`
- Create: `src/utils/planner/agent/push.test.ts`

**Interfaces:**
- Consumes: `retirePlanRows` (Task 9); `sendToSubscriptions` from `@/utils/push/send`; `PlanDiff`, `PlanRow`, `AppliedChanges` from `./types`.
- Produces:
  - `applyPlanDiff(supabase: SupabaseClient, userId: string, diff: PlanDiff, saved: PlanRow[]): Promise<{ ok: true; changes: AppliedChanges } | { ok: false; error: string }>` — cancels first (through `retirePlanRows`), then updates, then inserts. Each UPDATE bumps `updated_at` through the Wave 1 trigger, and that bump is how the reconcile sees it.
  - `PLANNER_PUSH_TAG = 'planner-brief'`, `PLANNER_PUSH_URL = '/plan'`.
  - `sendPlannerPush(supabase: SupabaseClient, userId: string, message: { title: string; body: string }): Promise<{ delivered: number; error?: string }>` — the user's own subscriptions, read under the session (spec §7.3). Dead endpoints (404/410) are deleted by id and user. It never throws.

- [ ] **Step 1: Write the failing tests**

`src/utils/planner/agent/apply.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { applyPlanDiff } from './apply'
import { PLAN_ROW_COLUMNS, type PlanRow } from './types'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('applyPlanDiff', () => {
    const admin = makeAdminClient()
    const email = `apply-diff-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''

    async function addRow(fields: Record<string, unknown>): Promise<PlanRow> {
        const { data, error } = await user
            .from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: runId, planned_time: '07:00', duration_minutes: 45, source: 'agent', ...fields })
            .select(PLAN_ROW_COLUMNS)
            .single()
        expect(error).toBeNull()
        return data as PlanRow
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
    })

    beforeEach(async () => {
        await user.from('planned_sessions').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('cancels, updates and inserts, and reports every id it touched', async () => {
        const kept = await addRow({ planned_date: '2026-10-07' })
        const edited = await addRow({ planned_date: '2026-10-08', title: 'Easy run' })
        const syncedGone = await addRow({ planned_date: '2026-10-09', google_event_id: 'evt-1' })
        const bareGone = await addRow({ planned_date: '2026-10-10' })

        const result = await applyPlanDiff(user, userId, {
            keep: [kept.id],
            update: [{ id: edited.id, patch: { planned_time: '07:30:00', duration_minutes: 50, title: 'Easy run + strides', notes: '6×20 s strides.', intensity: 'easy' } }],
            cancel: [syncedGone.id, bareGone.id],
            insert: [{ activity_type_id: runId, planned_date: '2026-10-11', planned_time: '09:00:00', duration_minutes: 90, title: 'Long run', notes: 'Easy.', intensity: 'easy', source: 'agent' }],
        }, [kept, edited, syncedGone, bareGone])

        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(result.changes.kept).toEqual([kept.id])
        expect(result.changes.updated).toEqual([edited.id])
        expect(result.changes.cancelled).toEqual([syncedGone.id, bareGone.id])
        expect(result.changes.inserted).toHaveLength(1)

        const { data } = await user.from('planned_sessions').select(PLAN_ROW_COLUMNS).eq('user_id', userId)
        const byId = new Map((data as PlanRow[]).map(r => [r.id, r]))
        expect(byId.get(edited.id)).toMatchObject({ planned_time: '07:30:00', title: 'Easy run + strides', intensity: 'easy' })
        expect(byId.get(edited.id)!.updated_at > edited.updated_at).toBe(true)
        expect(byId.get(syncedGone.id)?.status).toBe('cancelled')
        expect(byId.has(bareGone.id)).toBe(false)
        expect(byId.get(result.changes.inserted[0])).toMatchObject({ source: 'agent', status: 'planned', title: 'Long run' })
    })

    it('does nothing for an empty diff', async () => {
        expect(await applyPlanDiff(user, userId, { keep: [], update: [], cancel: [], insert: [] }, [])).toEqual({
            ok: true,
            changes: { kept: [], updated: [], cancelled: [], inserted: [] },
        })
    })
})
```

`src/utils/planner/agent/push.test.ts`:

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'

const sendToSubscriptions = vi.fn()
vi.mock('@/utils/push/send', () => ({ sendToSubscriptions: (...args: unknown[]) => sendToSubscriptions(...args) }))

import { PLANNER_PUSH_TAG, sendPlannerPush } from './push'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('sendPlannerPush', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const email = `planner-push-${stamp}@example.test`
    let userId = ''
    let user: SupabaseClient

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
    })

    beforeEach(async () => {
        sendToSubscriptions.mockReset()
        await user.from('push_subscriptions').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    const message = { title: 'Easy day', body: 'Mobility only.' }

    it('sends nothing without a subscription', async () => {
        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 0 })
        expect(sendToSubscriptions).not.toHaveBeenCalled()
    })

    it('pushes to the user’s own devices with the planner tag and deep link, and prunes dead ones', async () => {
        const { data } = await user.from('push_subscriptions').insert([
            { user_id: userId, endpoint: `https://push.example.test/${stamp}-a`, p256dh: 'k', auth: 'a' },
            { user_id: userId, endpoint: `https://push.example.test/${stamp}-b`, p256dh: 'k', auth: 'a' },
        ]).select('id, endpoint')
        const [live, dead] = data!
        sendToSubscriptions.mockResolvedValue([
            { subscriptionId: live.id, delivered: true, gone: false },
            { subscriptionId: dead.id, delivered: false, gone: true },
        ])

        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 1 })
        expect(sendToSubscriptions.mock.calls[0][1]).toEqual({ title: 'Easy day', body: 'Mobility only.', url: '/plan', tag: PLANNER_PUSH_TAG })
        const { data: left } = await user.from('push_subscriptions').select('id').eq('user_id', userId)
        expect(left!.map(r => r.id)).toEqual([live.id])
    })

    it('never throws: a VAPID misconfiguration becomes an error string', async () => {
        await user.from('push_subscriptions').insert({ user_id: userId, endpoint: `https://push.example.test/${stamp}-c`, p256dh: 'k', auth: 'a' })
        sendToSubscriptions.mockRejectedValue(new Error('VAPID configuration is incomplete, missing: VAPID_SUBJECT'))
        expect(await sendPlannerPush(user, userId, message)).toEqual({ delivered: 0, error: 'VAPID configuration is incomplete, missing: VAPID_SUBJECT' })
    })
})
```

- [ ] **Step 2: Run to confirm both fail**

Run: `npx vitest run src/utils/planner/agent/apply.test.ts src/utils/planner/agent/push.test.ts`
Expected: FAIL — cannot resolve `./apply` or `./push`.

- [ ] **Step 3: Write `src/utils/planner/agent/apply.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { retirePlanRows } from '@/utils/planner/plan-rows'
import type { AppliedChanges, PlanDiff, PlanRow } from './types'

/**
 * Performs diffPlan's verdict (spec §7.1). Cancels first, so a moved session
 * never briefly coexists with the row it replaces; then updates, each of
 * which bumps updated_at through the Wave 1 trigger (that bump is how the
 * calendar reconcile finds it); then inserts.
 *
 * Not atomic: a failure part-way leaves a partly applied plan, and the run
 * records failed_retryable. The next run diffs against whatever is there,
 * so it converges; nothing is lost that a re-plan cannot rebuild.
 */
export async function applyPlanDiff(
    supabase: SupabaseClient,
    userId: string,
    diff: PlanDiff,
    saved: PlanRow[],
): Promise<{ ok: true; changes: AppliedChanges } | { ok: false; error: string }> {
    const byId = new Map(saved.map(row => [row.id, row]))

    const retired = await retirePlanRows(
        supabase,
        userId,
        diff.cancel.map(id => ({ id, google_event_id: byId.get(id)?.google_event_id ?? null })),
    )
    if (retired.error) return { ok: false, error: retired.error }

    for (const { id, patch } of diff.update) {
        const { error } = await supabase.from('planned_sessions').update(patch).eq('id', id).eq('user_id', userId)
        if (error) return { ok: false, error: `planned_sessions update: ${error.code}` }
    }

    let inserted: string[] = []
    if (diff.insert.length > 0) {
        const { data, error } = await supabase
            .from('planned_sessions')
            .insert(diff.insert.map(row => ({ user_id: userId, status: 'planned', ...row })))
            .select('id')
        if (error) return { ok: false, error: `planned_sessions insert: ${error.code}` }
        inserted = (data ?? []).map(row => row.id as string)
    }

    return {
        ok: true,
        changes: {
            kept: diff.keep,
            updated: diff.update.map(u => u.id),
            cancelled: diff.cancel,
            inserted,
        },
    }
}
```

- [ ] **Step 4: Write `src/utils/planner/agent/push.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { sendToSubscriptions } from '@/utils/push/send'

/**
 * The coach's notification (spec §7.3): the user's own push_subscriptions,
 * read under their session - no service role, no RPC, because the
 * recipient is the caller. The service worker renders whatever tag and url
 * the payload carries, so public/sw.js does not change.
 *
 * Never throws. A misconfigured VAPID key or an unreadable table means no
 * push, recorded on the run; the same message is on the Plan page anyway.
 */

export const PLANNER_PUSH_TAG = 'planner-brief'
export const PLANNER_PUSH_URL = '/plan'

export async function sendPlannerPush(
    supabase: SupabaseClient,
    userId: string,
    message: { title: string; body: string },
): Promise<{ delivered: number; error?: string }> {
    const { data, error } = await supabase
        .from('push_subscriptions')
        .select('id, endpoint, p256dh, auth')
        .eq('user_id', userId)
    if (error) return { delivered: 0, error: `push_subscriptions read: ${error.code}` }
    if (!data || data.length === 0) return { delivered: 0 }

    let outcomes
    try {
        outcomes = await sendToSubscriptions(data, { ...message, url: PLANNER_PUSH_URL, tag: PLANNER_PUSH_TAG })
    } catch (err) {
        // configureVapid's message names missing variables, never values.
        return { delivered: 0, error: err instanceof Error ? err.message : 'push failed' }
    }

    const gone = outcomes.filter(outcome => outcome.gone).map(outcome => outcome.subscriptionId)
    if (gone.length > 0) {
        const { error: pruneError } = await supabase.from('push_subscriptions').delete().in('id', gone).eq('user_id', userId)
        if (pruneError) console.error('Failed to prune dead push subscriptions, code:', pruneError.code)
    }

    return { delivered: outcomes.filter(outcome => outcome.delivered).length }
}
```

- [ ] **Step 5: Run to confirm both pass**

Run: `npx vitest run src/utils/planner/agent/apply.test.ts src/utils/planner/agent/push.test.ts`
Expected: PASS, against the stack.

- [ ] **Step 6: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/apply.ts src/utils/planner/agent/apply.test.ts src/utils/planner/agent/push.ts src/utils/planner/agent/push.test.ts
git add src/utils/planner/agent/apply.ts src/utils/planner/agent/apply.test.ts src/utils/planner/agent/push.ts src/utils/planner/agent/push.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): applyPlanDiff and sendPlannerPush

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 13: `runMorningPlanner`

**Files:**
- Create: `src/utils/planner/agent/copy.ts`
- Create: `src/utils/planner/agent/run.ts`
- Create: `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes: everything above. `syncGarmin` and `SyncResult` from `@/utils/garmin/sync`; `getPlannerTimezone` from `@/utils/planner/settings`; `syncPlanToCalendar` and `CalendarSyncResult` (Task 10); `loadPlannerContext` and `LoadResult` (Task 11); `applyPlanDiff`, `sendPlannerPush` (Task 12); `buildBrief`, `diffPlan`, `planWithCoach`, `anthropicTransport`, `validateAgentPlan`, `commitmentSlots`, `isFreshReadiness` (Track A).
- Produces:
  - `PUSH_COPY`, `CALENDAR_LINE`, `replanMessage(result: RunResult): string` in `copy.ts`.
  - `RUN_BUDGET_MS = 280_000`, `APPLY_RESERVE_MS = 20_000`, `STALE_LOCK_MS = 600_000`, `WINDOW_OPENS = '08:00'`, `WINDOW_CLOSES = '12:30'`, `LAST_CALL = '11:30'`.
  - `type PlannerDeps = { now: () => Date; syncGarmin: typeof syncGarmin; loadContext: (supabase: SupabaseClient, userId: string, clock: PlannerClock) => Promise<LoadResult>; coach: (brief: Brief, deadline: number) => Promise<CoachResult>; syncCalendar: typeof syncPlanToCalendar; sendPush: typeof sendPlannerPush }`
  - `defaultPlannerDeps(): PlannerDeps`
  - `runMorningPlanner(supabase: SupabaseClient, userId: string, opts: { trigger: RunTrigger }, deps?: PlannerDeps): Promise<RunResult>` — every path finalises its lock row, except `busy`, which never stores one.

The flow, in order (spec §3.4 with deviations D4 and D5):

| # | Step | Outcome |
|---|---|---|
| 1 | Sweep `running` rows older than 10 min to `failed_retryable`; insert the lock row | 23505 → `busy` (no row) |
| 2 | Scheduled and local time outside 08:00–12:30 | `outside_window` |
| 3 | Scheduled and a final run exists today | latest `done` has `calendar_synced = false` → reconcile only → `calendar_retry` (or `already_planned` if Google is gone); otherwise `already_planned` |
| 4 | `syncGarmin` | `disconnected` → `garmin_disconnected` (push if scheduled); `error` → recorded as `sync_error`, continue |
| 5 | Freshness (`garmin_daily_metrics.sleep_end` for today) | not fresh → `no_data` + push if scheduled and ≥ 11:30, else `waiting_sync` |
| 6 | `loadContext` → `buildBrief` → `coach` | load failure / transient / error → `failed_retryable`; invalid → `failed_final` + push if scheduled |
| 7 | `diffPlan` → `applyPlanDiff` | failure → `failed_retryable` (alert) |
| 8 | `syncCalendar` (unless Google is not connected) → push if scheduled | `done` |

- [ ] **Step 1: Write `src/utils/planner/agent/copy.ts`**

```ts
import type { RunResult } from './types'

/** Every coach-owned sentence a person reads, in one place (AGENTS.md: user-facing text is English). */

export const PUSH_COPY = {
    noData: { title: 'No Garmin sync this morning', body: "Yesterday's plan stands. Tap Re-plan after syncing." },
    planningFailed: { title: 'No plan update today', body: "The coach's plan broke the app's rules twice. Yesterday's plan stands." },
    garminDisconnected: { title: 'Garmin connection expired', body: "Run scripts/garmin-login.py to reconnect. Yesterday's plan stands." },
} as const

/** Appended to the day's push when the calendar did not follow the plan (spec §8). */
export const CALENDAR_LINE = {
    reconnect: 'Calendar not updated — reconnect Google.',
    retry: 'Calendar not updated — will retry.',
} as const

/** The inline outcome under Re-plan now. */
export function replanMessage(result: RunResult): string {
    switch (result.status) {
        case 'done':
            return 'Plan updated.'
        case 'waiting_sync':
            return "Your watch hasn't synced last night's sleep yet. Sync it in Garmin Connect, then try again."
        case 'busy':
            return 'A plan is being made right now. Check back in a minute.'
        case 'garmin_disconnected':
            return 'Garmin connection expired. Run the login script, then try again.'
        case 'failed_final':
            return "The coach's plan broke the app's rules twice. Your plan is unchanged."
        case 'failed_retryable':
            return 'The coach could not finish. Your plan is unchanged; try again in a few minutes.'
        default:
            return 'Nothing to do right now.'
    }
}
```

- [ ] **Step 2: Write the failing tests `src/utils/planner/agent/run.test.ts`**

```ts
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadPlannerContext } from './inputs'
import { runMorningPlanner, type PlannerDeps } from './run'
import { CALENDAR_LINE, PUSH_COPY } from './copy'
import type { AgentPlan, CoachResult } from './types'

const stackIsUp = await checkStackIsUp()

/** Tuesday 6 October 2026 in Helsinki (UTC+3): local = Z + 3 h. */
const at = (localHHmm: string) => {
    const [h, m] = localHHmm.split(':').map(Number)
    return new Date(Date.UTC(2026, 9, 6, h - 3, m))
}

describe.skipIf(!stackIsUp)('runMorningPlanner', () => {
    const admin = makeAdminClient()
    const email = `morning-run-${Date.now()}@example.test`
    let userId = ''
    let user: SupabaseClient
    let runId = ''
    let tennisId = ''

    const plan = (): AgentPlan => ({
        plan: [{ date: '2026-10-07', activity_type_id: runId, start_time: '07:00', duration_minutes: 45, title: 'Easy run', intensity: 'easy', notes: 'Zone 2.' }],
        today: { headline: 'Easy day', guidance: 'HRV is low; tennis tonight is enough.' },
        push: { title: 'Easy day', body: 'Tennis tonight, easy run tomorrow.' },
        changes: 'Moved intervals to Friday.',
        rationale: 'HRV dipped overnight.',
    })
    const okCoach = (): CoachResult => ({ kind: 'ok', plan: plan(), firstViolations: [], model: 'claude-opus-5-5', inputTokens: 5000, outputTokens: 2000 })

    function deps(localTime: string, overrides: Partial<PlannerDeps> = {}) {
        const d = {
            now: () => at(localTime),
            syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'synced', daysUpserted: 2, activitiesUpserted: 0, warnings: [] }),
            loadContext: vi.fn<PlannerDeps['loadContext']>((s, u, c) =>
                loadPlannerContext(s, u, c, { getGoogleAccess: async () => ({ status: 'not_connected' }), fetchNaiveBusyIntervals: vi.fn() })),
            coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue(okCoach()),
            syncCalendar: vi.fn<PlannerDeps['syncCalendar']>().mockResolvedValue({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 }),
            sendPush: vi.fn<PlannerDeps['sendPush']>().mockResolvedValue({ delivered: 1 }),
            ...overrides,
        }
        return d
    }

    async function runs() {
        const { data } = await user.from('planner_runs').select('*').eq('user_id', userId).order('started_at')
        return data ?? []
    }
    async function planned() {
        const { data } = await user.from('planned_sessions').select('planned_date, planned_time, source, title').eq('user_id', userId).eq('status', 'planned').order('planned_date')
        return data ?? []
    }
    async function makeFresh() {
        const { error } = await user.from('garmin_daily_metrics').upsert(
            { user_id: userId, date: '2026-10-06', sleep_end: '2026-10-06T03:15:00Z', raw: {}, fetched_at: new Date().toISOString() },
            { onConflict: 'user_id,date' },
        )
        expect(error).toBeNull()
    }

    beforeAll(async () => {
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        userId = created.data.user!.id
        user = await signIn(email)
        runId = await addActivityType(admin, userId, 'Run', 'RUN')
        tennisId = await addActivityType(admin, userId, 'Tennis', 'TENNIS')
        const { error } = await user.from('planner_settings').upsert({
            user_id: userId,
            timezone: 'Europe/Helsinki',
            commitments: [{ activity_type_id: tennisId, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
            timeframe_start: '06:00',
            timeframe_end: '21:00',
        }, { onConflict: 'user_id' })
        expect(error).toBeNull()
    })

    beforeEach(async () => {
        await user.from('planner_runs').delete().eq('user_id', userId)
        await user.from('planned_sessions').delete().eq('user_id', userId)
        await user.from('garmin_daily_metrics').delete().eq('user_id', userId)
    })

    afterAll(async () => {
        if (userId) await admin.auth.admin.deleteUser(userId)
    })

    it('plans, applies, pushes and records a done run', async () => {
        await makeFresh()
        const d = deps('09:00')

        const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

        expect(result).toMatchObject({ status: 'done', message: 'Easy day' })
        expect(await planned()).toEqual([
            { planned_date: '2026-10-06', planned_time: '18:00:00', source: 'commitment', title: 'Tennis practice' },
            { planned_date: '2026-10-07', planned_time: '07:00:00', source: 'agent', title: 'Easy run' },
        ])
        const [row] = await runs()
        expect(row).toMatchObject({
            id: result.runId, status: 'done', trigger: 'schedule', run_date: '2026-10-06', local_time: '09:00:00',
            message_title: 'Easy day', message_body: 'Tennis tonight, easy run tomorrow.', push_sent: 1,
            calendar_synced: null, model: 'claude-opus-5-5', input_tokens: 5000, output_tokens: 2000, violations: null,
        })
        expect(row.brief.today.date).toBe('2026-10-06')
        expect(row.output.today.headline).toBe('Easy day')
        expect(row.changes.inserted).toHaveLength(2)
        expect(row.finished_at).not.toBeNull()
        expect(d.sendPush).toHaveBeenCalledWith(user, userId, { title: 'Easy day', body: 'Tennis tonight, easy run tomorrow.' })
        expect(d.syncCalendar).not.toHaveBeenCalled()
    })

    it('records outside_window for a scheduled slot before 08:00, touching nothing else', async () => {
        const d = deps('07:30')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'outside_window' })
        expect(d.syncGarmin).not.toHaveBeenCalled()
        expect((await runs()).map(r => r.status)).toEqual(['outside_window'])
    })

    it('lets a manual run ignore the window', async () => {
        await makeFresh()
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('07:30'))).toMatchObject({ status: 'done' })
    })

    it('answers busy, storing nothing, while another run holds the lock', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'running', started_at: at('08:59').toISOString() })
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('09:00'))).toEqual({ status: 'busy' })
        expect(await runs()).toHaveLength(1)
    })

    it('clears a lock older than ten minutes and proceeds', async () => {
        await makeFresh()
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'running', started_at: at('08:45').toISOString() })
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, deps('09:00'))).toMatchObject({ status: 'done' })
        expect((await runs()).map(r => r.status)).toEqual(['failed_retryable', 'done'])
    })

    it('waits for the watch before 11:30, spending nothing', async () => {
        const d = deps('09:00')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'waiting_sync' })
        expect(d.coach).not.toHaveBeenCalled()
        expect(d.sendPush).not.toHaveBeenCalled()
    })

    it('gives up as no_data from 11:30 with one push, and later slots stay quiet (deviation D4)', async () => {
        const d = deps('11:40')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'no_data' })
        expect(d.sendPush).toHaveBeenCalledWith(user, userId, PUSH_COPY.noData)

        const later = deps('12:10')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, later)).toMatchObject({ status: 'already_planned' })
        expect(later.sendPush).not.toHaveBeenCalled()
        expect(later.syncGarmin).not.toHaveBeenCalled()
    })

    it('reports a dead Garmin credential, pushing only on a scheduled run (deviation D5)', async () => {
        const disconnected = { syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'disconnected', reason: 'rejected' }) }
        const manual = deps('09:00', disconnected)
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, manual)).toMatchObject({ status: 'garmin_disconnected' })
        expect(manual.sendPush).not.toHaveBeenCalled()

        await user.from('planner_runs').delete().eq('user_id', userId)
        const scheduled = deps('09:00', disconnected)
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, scheduled)).toMatchObject({ status: 'garmin_disconnected' })
        expect(scheduled.sendPush).toHaveBeenCalledWith(user, userId, PUSH_COPY.garminDisconnected)
    })

    it('plans on fresh data even when this slot’s Garmin sync failed, and records the failure', async () => {
        await makeFresh()
        const d = deps('09:00', { syncGarmin: vi.fn<PlannerDeps['syncGarmin']>().mockResolvedValue({ status: 'error', message: 'sleep 2026-10-06: 503' }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        expect((await runs())[0].sync_error).toBe('sleep 2026-10-06: 503')
    })

    it('stops scheduled slots after a done run, but a manual Re-plan runs again', async () => {
        await makeFresh()
        await runMorningPlanner(user, userId, { trigger: 'schedule' }, deps('09:00'))

        const slot = deps('09:30')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, slot)).toMatchObject({ status: 'already_planned' })
        expect(slot.coach).not.toHaveBeenCalled()

        const tap = deps('09:40')
        expect(await runMorningPlanner(user, userId, { trigger: 'manual' }, tap)).toMatchObject({ status: 'done' })
        expect(tap.coach).toHaveBeenCalledTimes(1)
        expect(tap.sendPush).not.toHaveBeenCalled()
    })

    it('retries only the calendar when the done run left it behind', async () => {
        await user.from('planner_runs').insert({ user_id: userId, run_date: '2026-10-06', trigger: 'schedule', status: 'done', calendar_synced: false, started_at: at('08:30').toISOString() })
        const d = deps('09:00')

        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'calendar_retry' })
        expect(d.syncCalendar).toHaveBeenCalledTimes(1)
        expect(d.coach).not.toHaveBeenCalled()
        expect((await runs()).map(r => [r.status, r.calendar_synced])).toEqual([['done', true], ['calendar_retry', true]])
    })

    it('fails final after an invalid plan: alert, push, plan untouched', async () => {
        await makeFresh()
        const d = deps('09:00', {
            coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'invalid', violations: ['plan[0]: overlaps.'], model: 'claude-opus-5-5', inputTokens: 9000, outputTokens: 4000 }),
        })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'failed_final', alert: true })
        expect(d.sendPush).toHaveBeenCalledWith(user, userId, PUSH_COPY.planningFailed)
        expect(await planned()).toEqual([])
        expect((await runs())[0]).toMatchObject({ violations: ['plan[0]: overlaps.'], input_tokens: 9000 })
    })

    it('treats a transient Claude failure as retryable at the next slot, silently', async () => {
        await makeFresh()
        const transient = { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'transient', error: 'anthropic 529', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0 }) }
        const first = deps('09:00', transient)
        const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, first)
        expect(result).toMatchObject({ status: 'failed_retryable' })
        expect(result.alert).toBeUndefined()
        expect(first.sendPush).not.toHaveBeenCalled()

        const next = deps('09:30')
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, next)).toMatchObject({ status: 'done' })
    })

    it('alerts on a non-transient Claude error', async () => {
        await makeFresh()
        const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ kind: 'error', error: 'anthropic 401', model: 'claude-opus-5-5', inputTokens: 0, outputTokens: 0 }) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'failed_retryable', alert: true })
    })

    it('marks the calendar unsynced and says so in the push when Google fails', async () => {
        await makeFresh()
        const d = deps('09:00', {
            loadContext: (s, u, c) => loadPlannerContext(s, u, c, { getGoogleAccess: async () => ({ status: 'ok', accessToken: 't' }), fetchNaiveBusyIntervals: async () => [] }),
            syncCalendar: vi.fn<PlannerDeps['syncCalendar']>().mockResolvedValue({ status: 'error', message: 'calendar insert', inserted: 0, updated: 0, deleted: 0, skipped: 0 }),
        })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'done' })
        const [row] = await runs()
        expect(row.calendar_synced).toBe(false)
        expect(row.message_body).toBe(`Tennis tonight, easy run tomorrow. ${CALENDAR_LINE.retry}`)
        expect(row.error).toBe('calendar insert')
    })

    it('finalises the lock and alerts when something throws', async () => {
        await makeFresh()
        const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockRejectedValue(new RangeError('boom')) })
        expect(await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)).toMatchObject({ status: 'failed_retryable', alert: true })
        expect((await runs())[0]).toMatchObject({ status: 'failed_retryable', error: 'unexpected: RangeError' })
    })
})
```

- [ ] **Step 3: Run to confirm it fails**

Run: `npx vitest run src/utils/planner/agent/run.test.ts`
Expected: FAIL — cannot resolve `./run`.

- [ ] **Step 4: Write `src/utils/planner/agent/run.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone } from 'date-fns-tz'
import { syncGarmin } from '@/utils/garmin/sync'
import { syncPlanToCalendar, type CalendarSyncResult } from '@/utils/planner/calendar-sync'
import { getPlannerTimezone } from '@/utils/planner/settings'
import { applyPlanDiff } from './apply'
import { buildBrief } from './brief'
import { anthropicTransport, planWithCoach } from './call'
import { CALENDAR_LINE, PUSH_COPY } from './copy'
import { diffPlan } from './diff'
import { isFreshReadiness } from './freshness'
import { loadPlannerContext, type LoadResult } from './inputs'
import { sendPlannerPush } from './push'
import { validateAgentPlan } from './validate'
import { commitmentSlots } from './window'
import {
    FINAL_STATUSES,
    type AgentPlan,
    type AppliedChanges,
    type Brief,
    type CoachResult,
    type PlannerClock,
    type RunResult,
    type RunTrigger,
    type StoredRunStatus,
} from './types'

/**
 * The Morning Coach (spec §3.4): one function behind the clock's route and
 * the Re-plan button. Runs as the user, under RLS, with whatever client the
 * caller authenticated (spec §2 decision 8).
 *
 * Every path out finalises the planner_runs row that is also the lock,
 * except 'busy', which by construction never got a row. A thrown error is
 * caught at the bottom, recorded as failed_retryable, and alerts.
 *
 * Nothing here logs more than a step and a code; the brief and the plan
 * live on the run row under RLS and nowhere else (spec §10.8).
 */

export const RUN_BUDGET_MS = 280_000
export const APPLY_RESERVE_MS = 20_000
export const STALE_LOCK_MS = 10 * 60_000
export const WINDOW_OPENS = '08:00'
export const WINDOW_CLOSES = '12:30'
export const LAST_CALL = '11:30'

export type PlannerDeps = {
    now: () => Date
    syncGarmin: typeof syncGarmin
    loadContext: (supabase: SupabaseClient, userId: string, clock: PlannerClock) => Promise<LoadResult>
    coach: (brief: Brief, deadline: number) => Promise<CoachResult>
    syncCalendar: typeof syncPlanToCalendar
    sendPush: typeof sendPlannerPush
}

export function defaultPlannerDeps(): PlannerDeps {
    const transport = anthropicTransport()
    return {
        now: () => new Date(),
        syncGarmin,
        loadContext: (supabase, userId, clock) => loadPlannerContext(supabase, userId, clock),
        coach: (brief, deadline) => planWithCoach({ transport, brief, validate: plan => validateAgentPlan(plan, brief), deadline }),
        syncCalendar: syncPlanToCalendar,
        sendPush: sendPlannerPush,
    }
}

type FinalStatus = Exclude<StoredRunStatus, 'running'>

type RunUpdate = {
    sync_error?: string | null
    brief?: Brief
    output?: AgentPlan
    violations?: string[] | null
    changes?: AppliedChanges
    message_title?: string | null
    message_body?: string | null
    calendar_synced?: boolean | null
    push_sent?: number
    model?: string
    input_tokens?: number
    output_tokens?: number
    error?: string | null
}

async function finalize(supabase: SupabaseClient, userId: string, runId: string, status: FinalStatus, fields: RunUpdate, finishedAt: Date) {
    const { error } = await supabase
        .from('planner_runs')
        .update({ status, finished_at: finishedAt.toISOString(), ...fields })
        .eq('id', runId)
        .eq('user_id', userId)
    if (error) console.error('planner_runs finalize failed:', error.code)
}

async function acquireLock(
    supabase: SupabaseClient,
    userId: string,
    clock: PlannerClock,
    trigger: RunTrigger,
    startedAt: Date,
): Promise<{ runId: string } | { result: RunResult }> {
    // A running row older than STALE_LOCK_MS is a function that died (spec §3.4 step 1).
    const staleBefore = new Date(startedAt.getTime() - STALE_LOCK_MS).toISOString()
    const { error: sweepError } = await supabase
        .from('planner_runs')
        .update({ status: 'failed_retryable', error: 'stale lock: the run holding it never finished', finished_at: startedAt.toISOString() })
        .eq('user_id', userId)
        .eq('run_date', clock.today)
        .eq('status', 'running')
        .lt('started_at', staleBefore)
    if (sweepError) console.error('planner_runs stale-lock sweep failed:', sweepError.code)

    const { data, error } = await supabase
        .from('planner_runs')
        .insert({ user_id: userId, run_date: clock.today, trigger, status: 'running', local_time: clock.localTime, started_at: startedAt.toISOString() })
        .select('id')
        .single()
    if (error?.code === '23505') return { result: { status: 'busy' } }
    if (error || !data) {
        console.error('planner_runs insert failed:', error?.code)
        return { result: { status: 'failed_retryable', alert: true, message: `planner_runs insert: ${error?.code ?? 'no row'}` } }
    }
    return { runId: data.id as string }
}

type FinalRun = { id: string; status: StoredRunStatus; calendar_synced: boolean | null }

async function finalRunsToday(supabase: SupabaseClient, userId: string, today: string, currentRunId: string): Promise<{ runs: FinalRun[] } | { error: string }> {
    const { data, error } = await supabase
        .from('planner_runs')
        .select('id, status, calendar_synced')
        .eq('user_id', userId)
        .eq('run_date', today)
        .in('status', [...FINAL_STATUSES])
        .neq('id', currentRunId)
        .order('started_at', { ascending: false })
    if (error) return { error: `planner_runs read: ${error.code}` }
    return { runs: (data ?? []) as FinalRun[] }
}

async function readFreshness(supabase: SupabaseClient, userId: string, clock: PlannerClock): Promise<{ fresh: boolean } | { error: string }> {
    const { data, error } = await supabase
        .from('garmin_daily_metrics')
        .select('sleep_end')
        .eq('user_id', userId)
        .eq('date', clock.today)
        .maybeSingle()
    if (error) return { error: `garmin_daily_metrics read: ${error.code}` }
    return { fresh: isFreshReadiness((data?.sleep_end as string | null | undefined) ?? null, clock) }
}

function withCalendarLine(body: string, calendar: CalendarSyncResult | null): string {
    if (calendar?.status === 'expired') return `${body} ${CALENDAR_LINE.reconnect}`
    if (calendar?.status === 'error') return `${body} ${CALENDAR_LINE.retry}`
    return body
}

export async function runMorningPlanner(
    supabase: SupabaseClient,
    userId: string,
    opts: { trigger: RunTrigger },
    deps: PlannerDeps = defaultPlannerDeps(),
): Promise<RunResult> {
    const startedAt = deps.now()
    const deadline = startedAt.getTime() + RUN_BUDGET_MS - APPLY_RESERVE_MS
    const timezone = await getPlannerTimezone(supabase, userId)
    const clock: PlannerClock = {
        today: formatInTimeZone(startedAt, timezone, 'yyyy-MM-dd'),
        localTime: formatInTimeZone(startedAt, timezone, 'HH:mm'),
        timezone,
    }
    const scheduled = opts.trigger === 'schedule'

    const lock = await acquireLock(supabase, userId, clock, opts.trigger, startedAt)
    if ('result' in lock) return lock.result
    const { runId } = lock

    const finish = async (status: FinalStatus, fields: RunUpdate = {}, extra: Pick<RunResult, 'message' | 'alert'> = {}): Promise<RunResult> => {
        await finalize(supabase, userId, runId, status, fields, deps.now())
        return { status, runId, ...extra }
    }
    // Deviation D5: the person who tapped Re-plan is looking at the answer.
    const push = async (message: { title: string; body: string }): Promise<number> =>
        scheduled ? (await deps.sendPush(supabase, userId, message)).delivered : 0

    try {
        // 2. Window (scheduled only).
        if (scheduled && (clock.localTime < WINDOW_OPENS || clock.localTime > WINDOW_CLOSES)) {
            return await finish('outside_window')
        }

        // 3. Final for the day (scheduled only; deviation D4).
        if (scheduled) {
            const final = await finalRunsToday(supabase, userId, clock.today, runId)
            if ('error' in final) return await finish('failed_retryable', { error: final.error })
            if (final.runs.length > 0) {
                const latestDone = final.runs.find(run => run.status === 'done')
                if (latestDone && latestDone.calendar_synced === false) {
                    const calendar = await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
                    if (calendar.status === 'synced') {
                        const { error } = await supabase.from('planner_runs').update({ calendar_synced: true }).eq('id', latestDone.id).eq('user_id', userId)
                        if (error) console.error('planner_runs calendar flag failed:', error.code)
                        return await finish('calendar_retry', { calendar_synced: true })
                    }
                    if (calendar.status === 'error') return await finish('calendar_retry', { calendar_synced: false, error: calendar.message })
                    // not_connected / expired: nothing a retry can fix this morning.
                }
                return await finish('already_planned')
            }
        }

        // 4. Garmin.
        const sync = await deps.syncGarmin(supabase, userId, { today: clock.today, now: startedAt })
        if (sync.status === 'disconnected') {
            const sent = await push(PUSH_COPY.garminDisconnected)
            return await finish('garmin_disconnected', {
                error: `garmin ${sync.reason}`,
                message_title: PUSH_COPY.garminDisconnected.title,
                message_body: PUSH_COPY.garminDisconnected.body,
                push_sent: sent,
            })
        }
        const syncError = sync.status === 'error' ? sync.message : null

        // 5. Freshness.
        const fresh = await readFreshness(supabase, userId, clock)
        if ('error' in fresh) return await finish('failed_retryable', { sync_error: syncError, error: fresh.error })
        if (!fresh.fresh) {
            if (scheduled && clock.localTime >= LAST_CALL) {
                const sent = await push(PUSH_COPY.noData)
                return await finish('no_data', {
                    sync_error: syncError,
                    message_title: PUSH_COPY.noData.title,
                    message_body: PUSH_COPY.noData.body,
                    push_sent: sent,
                })
            }
            return await finish('waiting_sync', { sync_error: syncError })
        }

        // 6. Plan.
        const loaded = await deps.loadContext(supabase, userId, clock)
        if (!loaded.ok) return await finish('failed_retryable', { sync_error: syncError, error: loaded.error })
        const { inputs, google, warnings } = loaded.context
        const brief = buildBrief(inputs)

        const coach = await deps.coach(brief, deadline)
        const usage = { model: coach.model, input_tokens: coach.inputTokens, output_tokens: coach.outputTokens }
        if (coach.kind === 'transient' || coach.kind === 'error') {
            return await finish('failed_retryable', { sync_error: syncError, brief, error: coach.error, ...usage }, coach.kind === 'error' ? { alert: true } : {})
        }
        if (coach.kind === 'invalid') {
            const sent = await push(PUSH_COPY.planningFailed)
            return await finish('failed_final', {
                sync_error: syncError,
                brief,
                violations: coach.violations,
                message_title: PUSH_COPY.planningFailed.title,
                message_body: PUSH_COPY.planningFailed.body,
                push_sent: sent,
                ...usage,
            }, { alert: true })
        }

        // 7. Apply.
        const violations = coach.firstViolations.length > 0 ? coach.firstViolations : null
        const diff = diffPlan({
            saved: inputs.planRows,
            proposal: coach.plan.plan,
            commitments: commitmentSlots(inputs.profile.commitments, clock.today),
            clock,
        })
        const applied = await applyPlanDiff(supabase, userId, diff, inputs.planRows)
        if (!applied.ok) {
            return await finish('failed_retryable', { sync_error: syncError, brief, output: coach.plan, violations, error: applied.error, ...usage }, { alert: true })
        }

        // 8. Calendar, push, done. Google failures never fail the run (spec §8).
        const calendar = google === 'not_connected' ? null : await deps.syncCalendar(supabase, userId, { today: clock.today, timeZone: timezone })
        const body = withCalendarLine(coach.plan.push.body, calendar)
        const sent = await push({ title: coach.plan.push.title, body })
        // On a done run, `error` carries the non-fatal notes: a calendar
        // failure and any loader warning (e.g. an unparseable profile, spec §5.2).
        const notes = [calendar?.status === 'error' ? calendar.message : null, ...warnings].filter((note): note is string => note !== null)

        return await finish('done', {
            sync_error: syncError,
            brief,
            output: coach.plan,
            violations,
            changes: applied.changes,
            message_title: coach.plan.push.title,
            message_body: body,
            calendar_synced: calendar === null ? null : calendar.status === 'synced',
            push_sent: sent,
            error: notes.length > 0 ? notes.join('; ') : null,
            ...usage,
        }, { message: coach.plan.today.headline })
    } catch (err) {
        const message = `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
        console.error('Morning planner run failed:', message)
        await finalize(supabase, userId, runId, 'failed_retryable', { error: message }, deps.now())
        return { status: 'failed_retryable', runId, alert: true }
    }
}
```

- [ ] **Step 5: Run to confirm it passes**

Run: `npx vitest run src/utils/planner/agent/run.test.ts`
Expected: PASS, every test, against the stack.

Checks for likely first-run failures:
- `local_time` comes back as `'09:00:00'`, which is how Postgres returns TIME. The test already expects that.
- "retries only the calendar" orders rows by `started_at`. The seeded done row starts at 08:30 and the new run at 09:00.
- In "clears a lock older than ten minutes", the stale row started 15 minutes earlier. If the sweep does not fire, compare the `lt('started_at', …)` value with what the row stores (both are UTC ISO strings).

- [ ] **Step 6: Commit**

```bash
perl -pi -e 's/\r$//' src/utils/planner/agent/copy.ts src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
git add src/utils/planner/agent/copy.ts src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): runMorningPlanner - lock, gates, plan, apply, calendar, push

Every path finalises its planner_runs row. Window and final-for-the-day
gates run before the Garmin sync and cover every final status (plan
deviation D4); pushes go out on scheduled runs only (D5).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 14: The route, Re-plan now, and the clock

**Files:**
- Modify: `src/app/api/planner/run/route.ts`
- Modify: `src/app/api/planner/run/route.test.ts`
- Modify: `src/app/plan/action-types.ts`
- Modify: `src/app/plan/actions.ts` (add `replanNow`)
- Create: `src/app/plan/replan-action.test.ts`
- Modify: `.github/workflows/morning-planner.yml`

**Interfaces:**
- Consumes: `runMorningPlanner` (Task 13), `replanMessage` (Task 13), `getMyTier` from `@/utils/profile/get-tier`.
- Produces:
  - `POST /api/planner/run` → `{ status, runId?, message? }`, HTTP 502 when `alert`, otherwise 200 (D16). `maxDuration = 300` (D3).
  - `type ReplanResult = { status: RunStatus; message: string } | { error: string }` in `action-types.ts`.
  - Server Action `replanNow(): Promise<ReplanResult>`.

- [ ] **Step 1: Rewrite the route test `src/app/api/planner/run/route.test.ts`**

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const authenticateBearer = vi.fn()
const requireFullTier = vi.fn()
const runMorningPlanner = vi.fn()

vi.mock('@/utils/supabase/bearer', () => ({
    authenticateBearer: (...args: unknown[]) => authenticateBearer(...args),
    requireFullTier: (...args: unknown[]) => requireFullTier(...args),
}))
vi.mock('@/utils/planner/agent/run', () => ({ runMorningPlanner: (...args: unknown[]) => runMorningPlanner(...args) }))

import { POST, maxDuration } from './route'

function post(body: unknown = { trigger: 'schedule' }) {
    return POST(new Request('http://x/api/planner/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify(body),
    }))
}

/** A request with no body at all: the clock's curl always sends one, but the route must not depend on it. */
function postWithoutBody() {
    return POST(new Request('http://x/api/planner/run', {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
    }))
}

beforeEach(() => {
    vi.clearAllMocks()
    authenticateBearer.mockResolvedValue({ supabase: { tag: 'bearer-client' }, user: { id: 'user-1' } })
    requireFullTier.mockResolvedValue(true)
    runMorningPlanner.mockResolvedValue({ status: 'done', runId: 'run-1', message: 'Easy day' })
})

describe('POST /api/planner/run', () => {
    it('allows the full Hobby-plan duration (plan deviation D3)', () => {
        expect(maxDuration).toBe(300)
    })

    it('returns the authenticator’s 401 untouched', async () => {
        authenticateBearer.mockResolvedValue(NextResponse.json({ error: 'Not signed in' }, { status: 401 }))
        expect((await post()).status).toBe(401)
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })

    it('answers 403 for a competitor', async () => {
        requireFullTier.mockResolvedValue(false)
        expect((await post()).status).toBe(403)
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })

    it('answers 400 for an unknown trigger', async () => {
        expect((await post({ trigger: 'cron' })).status).toBe(400)
    })

    it('runs the coach as the bearer user and returns its result', async () => {
        const res = await post({ trigger: 'manual' })
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ status: 'done', runId: 'run-1', message: 'Easy day' })
        expect(runMorningPlanner).toHaveBeenCalledWith({ tag: 'bearer-client' }, 'user-1', { trigger: 'manual' })
    })

    it('defaults to the schedule trigger when the request has no body', async () => {
        expect((await postWithoutBody()).status).toBe(200)
        expect(runMorningPlanner).toHaveBeenCalledWith(expect.anything(), 'user-1', { trigger: 'schedule' })
    })

    it('defaults to the schedule trigger for an empty JSON object', async () => {
        await post({})
        expect(runMorningPlanner).toHaveBeenCalledWith(expect.anything(), 'user-1', { trigger: 'schedule' })
    })

    it('answers 200 for every outcome the clock should just record', async () => {
        for (const status of ['outside_window', 'already_planned', 'waiting_sync', 'no_data', 'busy', 'garmin_disconnected', 'failed_retryable']) {
            runMorningPlanner.mockResolvedValue({ status })
            expect((await post()).status).toBe(200)
        }
    })

    it('answers 502 when the run asks for an alert, so the workflow fails and GitHub emails (plan deviation D16)', async () => {
        runMorningPlanner.mockResolvedValue({ status: 'failed_final', runId: 'run-2', alert: true })
        const res = await post()
        expect(res.status).toBe(502)
        expect(await res.json()).toEqual({ status: 'failed_final', runId: 'run-2' })
    })
})
```

- [ ] **Step 2: Run to confirm it fails**

Run: `npx vitest run src/app/api/planner/run/route.test.ts`
Expected: FAIL — `maxDuration` is 120, and the route still calls `syncGarmin`.

- [ ] **Step 3: Rewrite `src/app/api/planner/run/route.ts`**

```ts
import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateBearer, requireFullTier } from '@/utils/supabase/bearer'
import { runMorningPlanner } from '@/utils/planner/agent/run'

/**
 * The Morning Coach's entry point (spec §3.2). Called by the GitHub Actions
 * clock with the owner's own access token; runs the whole coach as that
 * user, under RLS.
 *
 * 200 with a status for every outcome the clock should simply record; 502
 * when the run asks for an alert (failed_final, a non-transient Claude
 * error, a failed apply, an unexpected throw), so the workflow's curl
 * --fail turns it into GitHub's failure email (plan deviation D16).
 *
 * Excluded from the middleware matcher (no cookie), authenticated by the
 * bearer token, full-tier only. Nothing here is logged that contains a token
 * or a payload.
 */

export const runtime = 'nodejs'
/** A full run with one corrective Claude retry needs more than 120 s (plan deviation D3). */
export const maxDuration = 300

const bodySchema = z.object({
    trigger: z.enum(['schedule', 'manual']).default('schedule'),
})

async function parseBody(request: Request): Promise<unknown> {
    try {
        const text = await request.text()
        return text.length === 0 ? {} : JSON.parse(text)
    } catch {
        return null
    }
}

export async function POST(request: Request) {
    const auth = await authenticateBearer(request)
    if (auth instanceof NextResponse) return auth
    const { supabase, user } = auth

    if (!(await requireFullTier(supabase, user.id))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const parsed = bodySchema.safeParse(await parseBody(request))
    if (!parsed.success) {
        return NextResponse.json({ error: 'trigger must be "schedule" or "manual"' }, { status: 400 })
    }

    const result = await runMorningPlanner(supabase, user.id, { trigger: parsed.data.trigger })
    return NextResponse.json(
        { status: result.status, runId: result.runId, message: result.message },
        { status: result.alert ? 502 : 200 },
    )
}
```

(`NextResponse.json` drops `undefined` members, which is why the 502 test expects no `message` key.)

- [ ] **Step 4: Run the route test**

Run: `npx vitest run src/app/api/planner/run/route.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing action test `src/app/plan/replan-action.test.ts`**

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUser = vi.fn()
const getMyTier = vi.fn()
const runMorningPlanner = vi.fn()
const revalidatePath = vi.fn()
const client = { auth: { getUser: (...args: unknown[]) => getUser(...args) } }

vi.mock('@/utils/supabase/server', () => ({ createClient: async () => client }))
vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: (...args: unknown[]) => getMyTier(...args) }))
vi.mock('@/utils/planner/agent/run', () => ({ runMorningPlanner: (...args: unknown[]) => runMorningPlanner(...args) }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))

import { replanNow } from './actions'

beforeEach(() => {
    vi.clearAllMocks()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    getMyTier.mockResolvedValue('full')
    runMorningPlanner.mockResolvedValue({ status: 'done', runId: 'r', message: 'Easy day' })
})

describe('replanNow', () => {
    it('runs the coach manually as the signed-in user and refreshes the page', async () => {
        expect(await replanNow()).toEqual({ status: 'done', message: 'Plan updated.' })
        expect(runMorningPlanner).toHaveBeenCalledWith(client, 'user-1', { trigger: 'manual' })
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('explains waiting_sync in words', async () => {
        runMorningPlanner.mockResolvedValue({ status: 'waiting_sync', runId: 'r' })
        const result = await replanNow()
        expect(result).toMatchObject({ status: 'waiting_sync' })
        expect('message' in result && result.message).toContain("hasn't synced")
    })

    it('refuses a signed-out caller and a competitor without running anything', async () => {
        getUser.mockResolvedValue({ data: { user: null } })
        expect(await replanNow()).toEqual({ error: 'Not authenticated' })
        getUser.mockResolvedValue({ data: { user: { id: 'user-2' } } })
        getMyTier.mockResolvedValue('competitor')
        expect(await replanNow()).toEqual({ error: 'The coach is not available on this account.' })
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })
})
```

- [ ] **Step 6: Run to confirm it fails**

Run: `npx vitest run src/app/plan/replan-action.test.ts`
Expected: FAIL — `replanNow` is not exported.

- [ ] **Step 7: Add `ReplanResult` and `replanNow`**

Append to `src/app/plan/action-types.ts`:

```ts
import type { RunStatus } from '@/utils/planner/agent/types'

/** What Re-plan now returns to the Coach card. */
export type ReplanResult = { status: RunStatus; message: string } | { error: string }
```

(Put the `import type` at the top of the file.)

Append to `src/app/plan/actions.ts`, adding imports for `getMyTier` from `@/utils/profile/get-tier`, `runMorningPlanner` from `@/utils/planner/agent/run`, `replanMessage` from `@/utils/planner/agent/copy`, and `type ReplanResult` from `./action-types`:

```ts
/**
 * Re-plan now (spec §3.3): the Morning Coach on demand, including the
 * Garmin fetch, for the mornings the watch syncs late. Skips the window and
 * already-planned gates; still refuses stale readiness. Runs inside this
 * page's function, whose maxDuration is set on page.tsx.
 */
export async function replanNow(): Promise<ReplanResult> {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    // The middleware already keeps competitors off /plan; this keeps the action honest on its own.
    if ((await getMyTier()) !== 'full') return { error: 'The coach is not available on this account.' }

    const result = await runMorningPlanner(supabase, userData.user.id, { trigger: 'manual' })
    revalidatePath('/plan')
    return { status: result.status, message: replanMessage(result) }
}
```

- [ ] **Step 8: Update the workflow `.github/workflows/morning-planner.yml`**

Replace the header comment's second sentence group, from "Until Wave 2 adds the route's local-time gate" through "the gate will then discard the slots outside the owner's actual morning.", with:

```yaml
# The route's local-time gate discards the slots outside the owner's
# 08:00-12:30 morning; the rest run the Morning Coach, which plans once, on
# the first slot that sees last night's sleep.
```

Replace "A duplicate call is harmless: the sync upserts, and the concurrency group below queues a second run behind the first." with:

```yaml
# A duplicate call is harmless: the concurrency group below queues it, the
# route's run lock answers "busy" to an overlap, and once the day is planned
# every later slot answers "already_planned".
```

Change `timeout-minutes: 5` to `timeout-minutes: 8`. On the route `curl`, add `--max-time 330` after `-sS --fail`. Replace the comment above it with:

```yaml
          # --fail turns the route's 502 (a run that asks for an alert:
          # failed_final, a non-transient Claude error, an unexpected throw)
          # into a failed step, so GitHub's failure email is the alarm.
          # 200s are recorded and forgotten. --max-time covers the route's
          # 300 s maxDuration plus network.
```

- [ ] **Step 9: Run, type-check, commit**

```bash
npx vitest run src/app/api/planner/run/route.test.ts src/app/plan
npx tsc --noEmit -p .
npm run lint
for f in src/app/api/planner/run/route.ts src/app/api/planner/run/route.test.ts src/app/plan/action-types.ts src/app/plan/actions.ts src/app/plan/replan-action.test.ts .github/workflows/morning-planner.yml; do perl -pi -e 's/\r$//' "$f"; done
git add src/app/api/planner/run/route.ts src/app/api/planner/run/route.test.ts src/app/plan/action-types.ts src/app/plan/actions.ts src/app/plan/replan-action.test.ts .github/workflows/morning-planner.yml
cat > "$TMPDIR/msg" <<'EOF'
feat(planner): the run route calls the coach; Re-plan now; clock timeouts

The route answers 502 only when a run asks for an alert (plan deviation
D16) and allows 300 s (D3); the workflow's step timeout and curl max-time
follow.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 15: The Coach card and richer plan rows

**Files:**
- Create: `src/utils/planner/agent/summary.ts`
- Create: `src/utils/planner/agent/summary.test.ts`
- Create: `src/app/plan/coach-card.tsx`
- Create: `src/app/plan/coach-card.test.tsx`
- Create: `src/app/plan/plan-slot-row.tsx`
- Create: `src/app/plan/plan-slot-row.test.tsx`
- Modify: `src/app/plan/weekly-planner.tsx` (render rows with `PlanSlotRow`)
- Modify: `src/app/plan/page.tsx`

**Interfaces:**
- Consumes: `agentPlanSchema`, `StoredRunStatus` (Task 1); `ReplanResult`, `replanNow` (Task 14); `PlannedSlot.details` (Task 1); `getPlannerTimezone`.
- Produces:
  - `type CardRun = { id: string; status: StoredRunStatus; output: unknown; started_at: string; finished_at: string | null; calendar_synced: boolean | null }`
  - `type CoachSummary = { headline: string | null; guidance: string | null; changes: string | null; rationale: string | null; statusLine: string; tone: 'ok' | 'waiting' | 'problem' }`
  - `summarizeToday(runs: CardRun[], timezone: string): CoachSummary | null` — `null` when today holds only noise (`outside_window`, `already_planned`, `calendar_retry`) or nothing.
  - `<CoachCard summary={CoachSummary | null} onReplanAction={() => Promise<ReplanResult>} />`
  - `<PlanSlotRow slot={PlannedSlot} activityName={string} />` — renders an `<li>`.

- [ ] **Step 1: Write the failing tests**

`src/utils/planner/agent/summary.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { summarizeToday, type CardRun } from './summary'
import { agentPlan } from './__fixtures__/fixtures'

const ZONE = 'Europe/Helsinki'
const run = (overrides: Partial<CardRun>): CardRun => ({
    id: 'r', status: 'done', output: null, started_at: '2026-10-06T05:30:00Z', finished_at: '2026-10-06T05:31:00Z', calendar_synced: true, ...overrides,
})

describe('summarizeToday', () => {
    it('is null with no runs, or only noise', () => {
        expect(summarizeToday([], ZONE)).toBeNull()
        expect(summarizeToday([run({ status: 'outside_window' }), run({ status: 'already_planned' })], ZONE)).toBeNull()
    })

    it('shows the latest done run’s words and when it planned, in local time', () => {
        const summary = summarizeToday([run({ output: agentPlan() }), run({ id: 'n', status: 'already_planned', started_at: '2026-10-06T06:00:00Z' })], ZONE)
        expect(summary).toEqual({
            headline: 'Easy day',
            guidance: 'HRV is below your weekly average; keep it light.',
            changes: 'No changes.',
            rationale: 'Readiness dipped overnight, so the week starts gently.',
            statusLine: "Planned 08:31 from this morning's data",
            tone: 'ok',
        })
    })

    it('flags a calendar that did not follow', () => {
        expect(summarizeToday([run({ output: agentPlan(), calendar_synced: false })], ZONE)).toMatchObject({
            statusLine: "Planned 08:31 from this morning's data · calendar not updated",
            tone: 'problem',
        })
    })

    it.each([
        ['waiting_sync', 'Waiting for Garmin sync', 'waiting'],
        ['running', 'Planning now…', 'waiting'],
        ['no_data', "No Garmin data today — yesterday's plan stands", 'problem'],
        ['failed_final', "Planning failed — yesterday's plan stands", 'problem'],
        ['failed_retryable', 'Planning failed — will retry', 'problem'],
        ['garmin_disconnected', 'Garmin connection expired', 'problem'],
    ] as const)('%s reads "%s"', (status, statusLine, tone) => {
        expect(summarizeToday([run({ status })], ZONE)).toMatchObject({ statusLine, tone, headline: null })
    })

    it('keeps the morning plan’s words when a later re-plan failed', () => {
        const summary = summarizeToday([
            run({ output: agentPlan() }),
            run({ id: 'late', status: 'failed_retryable', started_at: '2026-10-06T07:00:00Z' }),
        ], ZONE)
        expect(summary).toMatchObject({ headline: 'Easy day', statusLine: "The latest re-plan failed — this morning's plan stands" })
    })

    it('ignores a done run whose output does not parse', () => {
        expect(summarizeToday([run({ output: { nope: true } })], ZONE)).toMatchObject({ headline: null, statusLine: "Planned 08:31 from this morning's data" })
    })
})
```

`src/app/plan/coach-card.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { CoachCard } from './coach-card'
import type { CoachSummary } from '@/utils/planner/agent/summary'

const summary: CoachSummary = {
    headline: 'Easy day',
    guidance: 'HRV is low; keep it light.',
    changes: 'Moved intervals to Friday.',
    rationale: 'HRV dipped overnight.',
    statusLine: "Planned 08:31 from this morning's data",
    tone: 'ok',
}

describe('CoachCard', () => {
    it('shows the headline, guidance, changes and status', () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn()} />)
        expect(screen.getByText('Easy day')).toBeInTheDocument()
        expect(screen.getByText('HRV is low; keep it light.')).toBeInTheDocument()
        expect(screen.getByText('Moved intervals to Friday.')).toBeInTheDocument()
        expect(screen.getByText("Planned 08:31 from this morning's data")).toBeInTheDocument()
        expect(screen.getByText('HRV dipped overnight.').closest('details')).not.toBeNull()
    })

    it('says so when there is no run yet, and still offers Re-plan', () => {
        render(<CoachCard summary={null} onReplanAction={vi.fn()} />)
        expect(screen.getByText('No plan from the coach yet today.')).toBeInTheDocument()
        expect(screen.getByRole('button', { name: /re-plan now/i })).toBeInTheDocument()
    })

    it('runs Re-plan, shows the pending state, then the outcome', async () => {
        let resolve: (value: { status: 'waiting_sync'; message: string }) => void = () => {}
        const onReplanAction = vi.fn(() => new Promise<{ status: 'waiting_sync'; message: string }>(r => { resolve = r }))
        render(<CoachCard summary={summary} onReplanAction={onReplanAction} />)

        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        expect(screen.getByRole('button', { name: /re-planning/i })).toBeDisabled()

        resolve({ status: 'waiting_sync', message: "Your watch hasn't synced last night's sleep yet." })
        await waitFor(() => expect(screen.getByText("Your watch hasn't synced last night's sleep yet.")).toBeInTheDocument())
        expect(screen.getByRole('button', { name: /re-plan now/i })).toBeEnabled()
    })

    it('shows an action error', async () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn().mockResolvedValue({ error: 'Not authenticated' })} />)
        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        await waitFor(() => expect(screen.getByText('Not authenticated')).toBeInTheDocument())
    })

    it('keeps the button a 44 px touch target', () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn()} />)
        expect(screen.getByRole('button', { name: /re-plan now/i }).className).toContain('h-11')
    })
})
```

`src/app/plan/plan-slot-row.test.tsx`:

```tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { PlanSlotRow } from './plan-slot-row'
import type { PlannedSlot } from '@/utils/planner/schedule'

function renderRow(slot: PlannedSlot, activityName = 'Run') {
    return render(<ul><PlanSlotRow slot={slot} activityName={activityName} /></ul>)
}

describe('PlanSlotRow', () => {
    it('renders a freshly scheduled manual slot as before: name and time', () => {
        renderRow({ activityTypeId: 'run', date: '2026-10-07', time: '07:00:00' })
        expect(screen.getByText('Run')).toBeInTheDocument()
        expect(screen.getByText('07:00')).toBeInTheDocument()
    })

    it('marks an unplaceable slot', () => {
        renderRow({ activityTypeId: 'run', date: '2026-10-07', time: null, unplaceable: true })
        expect(screen.getByText('No free slot')).toBeInTheDocument()
    })

    it('shows a coach row’s title, intensity, source, time, duration and activity', () => {
        renderRow({
            activityTypeId: 'run', date: '2026-10-09', time: '07:00:00', durationMinutes: 60,
            details: { id: 'r1', title: 'Intervals 6×3 min', notes: '15 min warm-up.', intensity: 'hard', source: 'agent' },
        })
        expect(screen.getByText('Intervals 6×3 min')).toBeInTheDocument()
        expect(screen.getByText('hard')).toBeInTheDocument()
        expect(screen.getByText('Coach')).toBeInTheDocument()
        expect(screen.getByText('07:00 · 60 min · Run')).toBeInTheDocument()
        expect(screen.getByText('15 min warm-up.').closest('details')).not.toBeNull()
    })

    it('renders a commitment locked', () => {
        renderRow({
            activityTypeId: 'tennis', date: '2026-10-06', time: '18:00:00', durationMinutes: 90,
            details: { id: 'c1', title: 'Tennis practice', notes: null, intensity: null, source: 'commitment' },
        }, 'Tennis')
        expect(screen.getByLabelText('Fixed commitment')).toBeInTheDocument()
        expect(screen.getByText('Fixed')).toBeInTheDocument()
        expect(screen.queryByText('easy')).not.toBeInTheDocument()
    })
})
```

- [ ] **Step 2: Run to confirm they fail**

Run: `npx vitest run src/utils/planner/agent/summary.test.ts src/app/plan/coach-card.test.tsx src/app/plan/plan-slot-row.test.tsx`
Expected: FAIL — three missing modules. Check that `@testing-library/user-event` is in `devDependencies` (`grep user-event package.json`). If it is not, write the two click tests with `fireEvent.click` from `@testing-library/react` instead of adding a dependency.

- [ ] **Step 3: Write `src/utils/planner/agent/summary.ts`**

```ts
import { formatInTimeZone } from 'date-fns-tz'
import { agentPlanSchema, type StoredRunStatus } from './types'

/**
 * Today's planner_runs rows → what the Coach card says (spec §9.2). The words
 * come from the latest done run; the status line from the latest run that is
 * not bookkeeping. A run whose output does not parse contributes no words,
 * never a crash.
 */

export type CardRun = {
    id: string
    status: StoredRunStatus
    output: unknown
    started_at: string
    finished_at: string | null
    calendar_synced: boolean | null
}

export type CoachSummary = {
    headline: string | null
    guidance: string | null
    changes: string | null
    rationale: string | null
    statusLine: string
    tone: 'ok' | 'waiting' | 'problem'
}

const BOOKKEEPING: readonly StoredRunStatus[] = ['outside_window', 'already_planned', 'calendar_retry']

export function summarizeToday(runs: CardRun[], timezone: string): CoachSummary | null {
    const newestFirst = [...runs].sort((a, b) => (a.started_at < b.started_at ? 1 : a.started_at > b.started_at ? -1 : 0))
    const statusRun = newestFirst.find(run => !BOOKKEEPING.includes(run.status))
    if (!statusRun) return null

    const latestDone = newestFirst.find(run => run.status === 'done')
    const parsed = latestDone ? agentPlanSchema.safeParse(latestDone.output) : null
    const plan = parsed?.success ? parsed.data : null
    const at = (iso: string | null) => (iso ? formatInTimeZone(new Date(iso), timezone, 'HH:mm') : '')

    let statusLine: string
    let tone: CoachSummary['tone']
    switch (statusRun.status) {
        case 'done':
            statusLine = `Planned ${at(statusRun.finished_at)} from this morning's data${statusRun.calendar_synced === false ? ' · calendar not updated' : ''}`
            tone = statusRun.calendar_synced === false ? 'problem' : 'ok'
            break
        case 'running':
            statusLine = 'Planning now…'
            tone = 'waiting'
            break
        case 'waiting_sync':
            statusLine = 'Waiting for Garmin sync'
            tone = 'waiting'
            break
        case 'no_data':
            statusLine = "No Garmin data today — yesterday's plan stands"
            tone = 'problem'
            break
        case 'failed_final':
            statusLine = "Planning failed — yesterday's plan stands"
            tone = 'problem'
            break
        case 'failed_retryable':
            statusLine = latestDone ? "The latest re-plan failed — this morning's plan stands" : 'Planning failed — will retry'
            tone = 'problem'
            break
        case 'garmin_disconnected':
            statusLine = 'Garmin connection expired'
            tone = 'problem'
            break
        default:
            statusLine = ''
            tone = 'ok'
    }

    return {
        headline: plan?.today.headline ?? null,
        guidance: plan?.today.guidance ?? null,
        changes: plan?.changes ?? null,
        rationale: plan?.rationale ?? null,
        statusLine,
        tone,
    }
}
```

- [ ] **Step 4: Write `src/app/plan/coach-card.tsx`**

```tsx
'use client'

import { useState, useTransition } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { cn } from '@/lib/utils'
import type { CoachSummary } from '@/utils/planner/agent/summary'
import type { ReplanResult } from './action-types'

interface CoachCardProps {
    summary: CoachSummary | null
    onReplanAction: () => Promise<ReplanResult>
}

/** The Morning Coach's card on /plan (spec §9.2): today's focus, the status, and Re-plan now. */
export function CoachCard({ summary, onReplanAction }: CoachCardProps) {
    const [isPending, startTransition] = useTransition()
    const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null)

    function handleReplan() {
        setOutcome(null)
        startTransition(async () => {
            const result = await onReplanAction()
            if ('error' in result) setOutcome({ text: result.error, ok: false })
            else setOutcome({ text: result.message, ok: result.status === 'done' })
        })
    }

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">Coach</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
                {summary?.headline && <p className="font-semibold leading-snug">{summary.headline}</p>}
                {summary?.guidance && <p className="text-sm">{summary.guidance}</p>}
                {summary?.changes && <p className="text-sm text-muted-foreground">{summary.changes}</p>}
                {summary?.rationale && (
                    <details className="text-sm">
                        <summary className="flex min-h-11 cursor-pointer items-center font-medium">Why this plan</summary>
                        <p className="pb-2 text-muted-foreground">{summary.rationale}</p>
                    </details>
                )}
                <p className={cn('text-xs', summary?.tone === 'problem' ? 'text-destructive' : 'text-muted-foreground')}>
                    {summary?.statusLine ?? 'No plan from the coach yet today.'}
                </p>
                <Button type="button" variant="outline" className="h-11 w-full" onClick={handleReplan} disabled={isPending}>
                    <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
                    {isPending ? 'Re-planning…' : 'Re-plan now'}
                </Button>
                {outcome && (
                    <p role="status" className={cn('text-sm', outcome.ok ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                        {outcome.text}
                    </p>
                )}
            </CardContent>
        </Card>
    )
}
```

- [ ] **Step 5: Write `src/app/plan/plan-slot-row.tsx`**

```tsx
import { Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PlannedSlot } from '@/utils/planner/schedule'

/**
 * One row of the "Next 7 days" list. A slot the manual scheduler just built
 * has no details and renders exactly as before; a saved row carries its
 * title, intensity, source and notes (spec §9.2).
 *
 * Laid out for 360 px: the title truncates, the badges never wrap under it,
 * and time/duration/activity sit on their own line.
 */

const INTENSITY_STYLE = {
    easy: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
    moderate: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
    hard: 'bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100',
} as const

const SOURCE_LABEL = { agent: 'Coach', manual: 'Manual', commitment: 'Fixed' } as const

export function PlanSlotRow({ slot, activityName }: { slot: PlannedSlot; activityName: string }) {
    const details = slot.details
    const time = slot.time ? slot.time.slice(0, 5) : null

    if (!details) {
        return (
            <li className="flex items-center justify-between text-sm">
                <span>{activityName}</span>
                {slot.unplaceable ? (
                    <span className="text-destructive">No free slot</span>
                ) : (
                    time && <span className="text-muted-foreground">{time}</span>
                )}
            </li>
        )
    }

    const title = details.title ?? activityName
    const meta = [time, slot.durationMinutes ? `${slot.durationMinutes} min` : null, title !== activityName ? activityName : null]
        .filter(Boolean)
        .join(' · ')

    const header = (
        <div className="flex min-w-0 flex-1 flex-col py-1">
            <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                    {details.source === 'commitment' && (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Fixed commitment" />
                    )}
                    <span className="truncate font-medium">{title}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                    {details.intensity && (
                        <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', INTENSITY_STYLE[details.intensity])}>
                            {details.intensity}
                        </span>
                    )}
                    <span className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground">{SOURCE_LABEL[details.source]}</span>
                </span>
            </div>
            {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
        </div>
    )

    return (
        <li className="text-sm">
            {details.notes ? (
                <details>
                    <summary className="flex min-h-11 cursor-pointer list-none items-center">{header}</summary>
                    <p className="whitespace-pre-line pb-2 text-muted-foreground">{details.notes}</p>
                </details>
            ) : (
                <div className="flex min-h-11 items-center">{header}</div>
            )}
        </li>
    )
}
```

- [ ] **Step 6: Use `PlanSlotRow` in `src/app/plan/weekly-planner.tsx`**

Import `{ PlanSlotRow } from './plan-slot-row'`. Replace the inner `daySlots.map(...)` block (the `<li key={`${slot.activityTypeId}-${i}`} …>…</li>` inside `<ul className="mt-1 space-y-1">`) with:

```tsx
                                        {daySlots.map((slot, i) => (
                                            <PlanSlotRow
                                                key={slot.details?.id ?? `${slot.activityTypeId}-${i}`}
                                                slot={slot}
                                                activityName={nameById.get(slot.activityTypeId) ?? 'Unknown'}
                                            />
                                        ))}
```

The no-details branch of `PlanSlotRow` reproduces the old `<li>` markup exactly, so the existing WeeklyPlanner tests still pass.

- [ ] **Step 7: Rewrite `src/app/plan/page.tsx`**

```tsx
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'
import { formatInTimeZone } from 'date-fns-tz'
import { getPlannerTimezone } from '@/utils/planner/settings'
import { summarizeToday, type CardRun } from '@/utils/planner/agent/summary'
import type { PlannedSlot } from '@/utils/planner/schedule'
import { WeeklyPlanner } from './weekly-planner'
import { CoachCard } from './coach-card'
import { savePlan, clearPlan, saveTimeframe, replanNow } from './actions'
import { scheduleWithGoogle, syncPlanWithGoogle, disconnectGoogle } from './google-actions'

/** Re-plan now runs the whole Morning Coach inside this page's function (spec §3.3, plan deviation D3). */
export const maxDuration = 300

export default async function PlanPage() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        redirect('/login')
    }

    const userId = userData.user.id
    // "Today" is the profile's day, the same one the coach plans from.
    const timezone = await getPlannerTimezone(supabase, userId)
    const todayStr = formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd')

    const { data: activityTypes } = await supabase
        .from('activity_types')
        .select('id, name')
        .eq('user_id', userId)
        .order('name')

    // History feeds the scheduler's weekday/time preferences (last 6 months).
    const sixMonthsAgo = new Date()
    sixMonthsAgo.setMonth(sixMonthsAgo.getMonth() - 6)

    const { data: history } = await supabase
        .from('sessions')
        .select('activity_type_id, date, time, duration_minutes, load')
        .eq('user_id', userId)
        .gte('date', sixMonthsAgo.toISOString().split('T')[0])
        .order('date', { ascending: false })

    const { data: existingPlan } = await supabase
        .from('planned_sessions')
        .select('id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, updated_at')
        .eq('user_id', userId)
        .eq('status', 'planned')
        .gte('planned_date', todayStr)
        .order('planned_date')
        .order('planned_time')

    const { data: credentials } = await supabase
        .from('google_calendar_credentials')
        .select('user_id')
        .eq('user_id', userId)
        .maybeSingle()

    const { data: settings } = await supabase
        .from('planner_settings')
        .select('timeframe_start, timeframe_end')
        .eq('user_id', userId)
        .maybeSingle()

    const { data: runs } = await supabase
        .from('planner_runs')
        .select('id, status, output, started_at, finished_at, calendar_synced')
        .eq('user_id', userId)
        .eq('run_date', todayStr)

    const { data: garmin } = await supabase
        .from('garmin_credentials')
        .select('status')
        .eq('user_id', userId)
        .maybeSingle()

    const summary = summarizeToday((runs ?? []) as CardRun[], timezone)
    // Deviation D14: with Garmin connected, Re-plan is reachable before the first run of the day.
    const showCoach = summary !== null || garmin?.status === 'connected'

    const plan: PlannedSlot[] = (existingPlan ?? []).map(p => ({
        activityTypeId: p.activity_type_id,
        date: p.planned_date,
        time: p.planned_time,
        durationMinutes: p.duration_minutes ?? undefined,
        details: { id: p.id, title: p.title, notes: p.notes, intensity: p.intensity, source: p.source },
    }))
    // WeeklyPlanner copies its prop into state once; a new key remounts it after a re-plan.
    const planKey = (existingPlan ?? []).map(p => `${p.id}:${p.updated_at}`).join(',')

    return (
        <div className="p-4 max-w-lg mx-auto pb-24 space-y-6">
            <h1 className="text-2xl font-bold tracking-tight">Weekly Planner</h1>
            {showCoach && <CoachCard summary={summary} onReplanAction={replanNow} />}
            <WeeklyPlanner
                key={planKey}
                activityTypes={activityTypes || []}
                history={history || []}
                existingPlan={plan}
                onSaveAction={savePlan}
                onClearAction={clearPlan}
                googleConnected={Boolean(credentials)}
                timeframe={{
                    startTime: (settings?.timeframe_start ?? '09:00:00').slice(0, 5),
                    endTime: (settings?.timeframe_end ?? '22:00:00').slice(0, 5),
                }}
                onSaveTimeframeAction={saveTimeframe}
                onSyncCalendarAction={syncPlanWithGoogle}
                onScheduleWithGoogleAction={scheduleWithGoogle}
                onDisconnectGoogleAction={disconnectGoogle}
            />
        </div>
    )
}
```

- [ ] **Step 8: Run the UI tests, then a real build**

```bash
npx vitest run src/utils/planner/agent/summary.test.ts src/app/plan
npx tsc --noEmit -p .
npm run lint
npm run build
```
Expected: all green. The build matters here. `PlannedSlot.details` crosses the Server→Client boundary, and vitest cannot see that boundary (see the memory note "RSC boundary is untested"). Every value in `details` must be serialisable: strings, nulls and a literal union, so it is.

- [ ] **Step 9: Commit**

```bash
for f in src/utils/planner/agent/summary.ts src/utils/planner/agent/summary.test.ts src/app/plan/coach-card.tsx src/app/plan/coach-card.test.tsx src/app/plan/plan-slot-row.tsx src/app/plan/plan-slot-row.test.tsx src/app/plan/weekly-planner.tsx src/app/plan/page.tsx; do perl -pi -e 's/\r$//' "$f"; done
git add src/utils/planner/agent/summary.ts src/utils/planner/agent/summary.test.ts src/app/plan/coach-card.tsx src/app/plan/coach-card.test.tsx src/app/plan/plan-slot-row.tsx src/app/plan/plan-slot-row.test.tsx src/app/plan/weekly-planner.tsx src/app/plan/page.tsx
cat > "$TMPDIR/msg" <<'EOF'
feat(plan): Coach card with Re-plan now; plan rows show title, intensity, source

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 16: Seed data and documentation

**Files:**
- Modify: `supabase/seed.sql`
- Modify: `AGENTS.md`
- Modify: `README.md`
- Modify: `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md`

- [ ] **Step 1: Seed Ada's coach plan and this morning's run**

Check first that Ada's activity type ids in `seed.sql` are `a0000000-0000-4000-8000-000000000001` (Run), `…002` (Gym) and `…003` (Tennis): `grep -n "a0000000-0000-4000-8000-00000000000" supabase/seed.sql | head`. If the names differ, use the ids whose names match. Then append:

```sql
-- ---------------------------------------------------------------------------
-- Planner 2.0 Wave 2: a coach-written week and this morning's done run for
-- Ada, so /plan renders the Coach card, intensity and source badges, notes
-- behind a tap, and a locked commitment. Dates are relative, so the
-- fixture never rots. Re-plan locally answers "Garmin connection expired"
-- (no credentials are seeded), which exercises the card's outcome line
-- without spending anything.
-- ---------------------------------------------------------------------------

INSERT INTO public.planned_sessions
    (id, user_id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source)
VALUES
    ('b0000000-0000-4000-8000-000000000001', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001',
     CURRENT_DATE + 1, '07:00', 45, 'Easy run', 'Zone 2, conversational. 10 min easy, 25 min steady, 10 min easy.', 'easy', 'agent'),
    ('b0000000-0000-4000-8000-000000000002', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000002',
     CURRENT_DATE + 2, '17:30', 60, 'Full body strength', 'Squat 4×6, bench 4×6, row 3×8, plank 3×45 s.', 'moderate', 'agent'),
    ('b0000000-0000-4000-8000-000000000003', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000001',
     CURRENT_DATE + 4, '07:00', 60, 'Intervals 6×3 min', '15 min warm-up, 6×3 min hard with 2 min easy, 10 min cool-down.', 'hard', 'agent'),
    ('b0000000-0000-4000-8000-000000000004', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000003',
     CURRENT_DATE + ((9 - EXTRACT(DOW FROM CURRENT_DATE)::int) % 7), '18:00', 90, 'Tennis practice', NULL, NULL, 'commitment')
ON CONFLICT (id) DO NOTHING;

INSERT INTO public.planner_runs
    (id, user_id, run_date, trigger, status, local_time, output, changes, message_title, message_body,
     calendar_synced, push_sent, model, input_tokens, output_tokens, started_at, finished_at)
VALUES (
    'c0000000-0000-4000-8000-000000000001',
    '11111111-1111-4111-8111-111111111111',
    (now() AT TIME ZONE 'Europe/Helsinki')::date,
    'schedule', 'done', '08:37',
    '{"plan":[{"date":"2026-01-01","activity_type_id":"a0000000-0000-4000-8000-000000000001","start_time":"07:00","duration_minutes":45,"title":"Easy run","intensity":"easy","notes":"Zone 2."}],
      "today":{"headline":"Easy start to the week","guidance":"HRV is below your weekly average after a short night. Keep today to mobility; tennis practice tonight is enough load."},
      "push":{"title":"Easy start","body":"Mobility today, tennis tonight, easy run tomorrow."},
      "changes":"Moved intervals from tomorrow to later in the week.",
      "rationale":"Overnight HRV dropped to LOW and sleep was short, so the hard session moves back and the week opens with easy volume."}'::jsonb,
    '{"kept":[],"updated":[],"cancelled":[],"inserted":["b0000000-0000-4000-8000-000000000001","b0000000-0000-4000-8000-000000000002","b0000000-0000-4000-8000-000000000003"]}'::jsonb,
    'Easy start', 'Mobility today, tennis tonight, easy run tomorrow.',
    NULL, 0, 'claude-opus-5-5', 5200, 1900,
    now() - interval '61 minutes', now() - interval '60 minutes'
)
ON CONFLICT (id) DO NOTHING;
```

(The stored `plan` inside `output` is illustrative. The card reads only `today`, `changes` and `rationale`, and the date inside it is never displayed.)

Run `npx supabase db reset`. Expected: every migration replays and the seed loads without error.

- [ ] **Step 2: AGENTS.md**

In the Environment Variables table, add after `SUPABASE_SECRET_KEY`:

```markdown
| `ANTHROPIC_API_KEY` | The Morning Coach's Claude calls (Planner 2.0 Wave 2, `src/utils/planner/agent/call.ts`, the only SDK caller). Server-only; read by `@anthropic-ai/sdk` from the environment. Never `NEXT_PUBLIC_`. Unset, every run records `failed_retryable` and the route answers 502. |
```

In the Routes table, change the `/api/planner/run` row's purpose to: "`POST`, bearer token, full tier: runs the Morning Coach (`runMorningPlanner`) — called by the GitHub Actions clock; `maxDuration` 300 (Planner 2.0)". In the Project Structure tree, under `utils/`, add a line `├── planner/agent/          # Morning Coach: brief, prompt, Claude call, validator, diff, run`.

- [ ] **Step 3: README.md**

In the feature list, add: "**Morning Coach** — every morning after the watch syncs, rewrites the next seven days of the plan from Garmin readiness with Claude, keeps Google Calendar in step, and sends a push with the day's focus. **Re-plan now** on `/plan` runs it on demand." In the Garmin connection section (§5), add a step before "GitHub": "Set `ANTHROPIC_API_KEY` in Vercel (Production, server-only) and redeploy."

- [ ] **Step 4: Mark the spec's revised decisions**

In the spec, append one line at the end of each section named, in the style of the existing "Revised 2026-09-30" note in §3.1:

- §3.2, after the first paragraph: `*Revised in Wave 2 (plan deviation D3): maxDuration = 300 on the route and on the Plan page, because two Claude attempts cannot fit in 120 s.*`
- §3.3, after its first paragraph (which gives the page segment `maxDuration = 120`): `*Revised in Wave 2 (plan deviation D3): the Plan page segment sets maxDuration = 300, like the route, because Re-plan runs the same coach with the same two-attempt budget.*`
- §3.4, after the gates list: `*Revised in Wave 2 (plan deviation D4): the window and final-for-the-day gates run before the Garmin sync, and the latter fires on any final status, so a bad morning is pushed once.*`
- §6.1, after the first bullet: `*Revised in Wave 2 (plan deviations D1-D3): model claude-opus-5-5, fallbacks: "default", SDK retries off with deadline-bounded attempts, max_tokens 16000.*`

- [ ] **Step 5: Commit**

```bash
for f in supabase/seed.sql AGENTS.md README.md docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md; do perl -pi -e 's/\r$//' "$f"; done
git add supabase/seed.sql AGENTS.md README.md docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md
cat > "$TMPDIR/msg" <<'EOF'
docs(planner): seed a coach week for Ada; ANTHROPIC_API_KEY; spec revisions

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
git commit -F "$TMPDIR/msg"
```

---

### Task 17: Verification, one live call, review, hand-over

**Files:**
- Create: `src/utils/planner/agent/live.test.ts` (opt-in, skipped by default)

This task proves the branch and prepares the owner's steps. It never deploys.

- [ ] **Step 1: The full gate**

```bash
npm run lint
npm run build
npm run test
npx supabase db reset
```
Expected: lint 0 errors; build succeeds; every suite passes. The summary must show the stack-backed files ran, not skipped: `access-token`, `plan-rows`, `calendar-sync`, `inputs`, `apply`, `push`, `run`, plus Wave 1's. The reset replays cleanly.

- [ ] **Step 2: Browser check, phone viewport first**

`npm run dev:local`. Use Chrome DevTools MCP `emulate` at 360×740; `resize_page` does not change `innerWidth` (memory note "Browser checks via Chrome DevTools MCP"). Signed in as `ada@arena.test`, on `/plan`:
1. The Coach card shows "Easy start to the week", the guidance, the changes line, "Why this plan" (tap it: the rationale opens), and "Planned HH:MM from this morning's data".
2. Tap **Re-plan now**. The button reads "Re-planning…", then the outcome line reads "Garmin connection expired. Run the login script, then try again." No Garmin credentials are seeded, so this spends nothing.
3. "Next 7 days" shows the three coach rows with their intensity badges and a "Coach" badge. Tennis practice shows a lock and "Fixed". Tapping "Intervals 6×3 min" reveals its notes.
4. `document.documentElement.scrollWidth <= innerWidth`: no horizontal overflow.

Then check at 1280 px. Linus (`linus@arena.test`) is redirected away from `/plan` as before.

- [ ] **Step 3: One live Claude call — only with the owner's explicit yes**

This is the only proof that the API accepts the schema, the `fallbacks` parameter and the cached block. It costs about USD 0.05–0.20. **Ask the owner first and wait for a yes.** Then create `src/utils/planner/agent/live.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { anthropicTransport, planWithCoach } from './call'
import { buildBrief } from './brief'
import { validateAgentPlan } from './validate'
import { baseInputs } from './__fixtures__/fixtures'

// Opt-in: spends real money. Run with PLANNER_LIVE=1 and a key in the
// environment (or an `ant auth login` profile). Skipped everywhere else.
describe.skipIf(process.env.PLANNER_LIVE !== '1')('coach, live', () => {
    it('returns a plan that passes the guardrails', async () => {
        const brief = buildBrief(baseInputs())
        const result = await planWithCoach({
            transport: anthropicTransport(),
            brief,
            validate: plan => validateAgentPlan(plan, brief),
            deadline: Date.now() + 250_000,
        })
        // Print only what is safe: the kind, the counts, the model.
        console.log(JSON.stringify({ kind: result.kind, model: result.model, inputTokens: result.inputTokens, outputTokens: result.outputTokens, sessions: result.kind === 'ok' ? result.plan.plan.length : null, firstViolations: result.kind === 'ok' ? result.firstViolations : null }))
        expect(result.kind).toBe('ok')
    }, 300_000)
})
```

Run: `PLANNER_LIVE=1 npx vitest run src/utils/planner/agent/live.test.ts`
Expected: PASS, and a logged line with `"kind":"ok"`, a model id, token counts on the order of 5K in and 2–6K out, and a session count. Fixtures only: no owner data is sent. If it fails with a 400, read the error class and status from the result and fix the adapter in `call.ts` (Task 6's gate rules apply). Commit `live.test.ts`; it stays skipped by default.

- [ ] **Step 4: roborev**

```bash
node .claude/hooks/roborev-open-findings.mjs
```
Expected: nothing open and failing for this repository. If anything is open, **stop and report**; the owner runs `/roborev-fix`.

- [ ] **Step 5: PR**

Push `planner-2-wave-2` and open a PR against `main` linking the spec and this plan. Put the deviations table (D1–D16) in the description, and check off AGENTS.md's Definition of Done. End the description with the attribution line the session's system reminder requires. Write the body to a file and pass it with `--body-file`.

- [ ] **Step 6: Owner — production, each step its own decision**

1. **No database deploy.** Wave 2 adds no migration; confirm with `npx supabase migration list --linked` (read-only) that local and remote match.
2. **Vercel.** Add `ANTHROPIC_API_KEY` (Production, server-only). Merge the PR; Vercel deploys `main`.
3. **First run by hand.** On `/plan`, tap **Re-plan now** after the watch has synced. Read the Coach card, then the `planner_runs` row (status `done`, tokens, `calendar_synced`). Check the calendar: the coach's sessions appear with their notes, and the Tuesday practice is not duplicated. Existing manual rows from today on are matched or cancelled by the first plan; that is intended (spec §7.1).
4. **Next morning.** The first scheduled slot after the watch syncs sends the push and writes a `done` row; later slots write `already_planned`. A GitHub failure email means a 502: read that run's `planner_runs.error`.
5. **Cost.** After a week, the Anthropic console should show one or two planning calls a day (two only when the corrective retry fires), on the order of USD 1–3 a month (spec §6.1).

---

## Self-review notes (already applied)

- **Spec coverage.** §3.2 route → Task 14; §3.3 Re-plan → Task 14 + 15; §3.4 run → Task 13; §4.4 freshness → Task 2; §5.3 readers filter `status = 'planned'` → Tasks 9, 10, 11, 15; §6.1 call → Task 6; §6.2 brief → Tasks 3, 11; §6.3 output → Task 1 (schema) + Task 4 (clamp); §6.4 guardrails and retry → Tasks 4, 6; §7.1 diff → Tasks 5, 12; §7.2 reconcile, `updateCalendarEvent`, `deleteCalendarEvent`, description → Tasks 7, 10; §7.3 push → Task 12; §8 statuses and Google-never-fails → Task 13; §9.2 Coach card, plan rows, manual planner cancels, button reconciles → Tasks 9, 10, 15; §10 security → Global Constraints and every stack-backed test runs as the user; §11 tests → every task (`calendar.test.ts`, `calendar-sync.test.ts`, `brief.test.ts` golden, `validate.test.ts`, `diff.test.ts`, `run.test.ts`); §12 step 3 → this plan; §14 `ANTHROPIC_API_KEY` → Task 16.
- **Not in this plan, by the spec's own scope:** §9.1 Settings (Wave 1, shipped); every §1 "out of scope" item.
- **Type consistency.** `PlanRow`/`PLAN_ROW_COLUMNS` (Task 1) are read by Tasks 10, 11, 12. `BriefInputs` (Task 1) is produced by Task 11 and consumed by Task 3. `CoachResult` (Task 1) is produced by Task 6 and switched on by Task 13. `CalendarSyncResult` (Task 10) is consumed by Task 13. `LoadResult` (Task 11) is consumed by Task 13's `PlannerDeps`. `RunResult`/`RunStatus` (Task 1) are consumed by Tasks 13, 14, 15. `ReplanResult` (Task 14) is consumed by Task 15. `PlannedSlot.details` (Task 1) is set in Task 15's page and read by `PlanSlotRow`.
- **Two tracks, disjoint by construction.** Track A creates files only under `src/utils/planner/agent/` (not `types.ts`). Track B touches only `src/utils/google/**`, `src/utils/planner/plan-rows.ts`, `src/utils/planner/calendar-sync.ts` and `src/app/plan/**`. The one cross-track import, `calendar-sync.ts` → `agent/types.ts`, reads the frozen seed file.
