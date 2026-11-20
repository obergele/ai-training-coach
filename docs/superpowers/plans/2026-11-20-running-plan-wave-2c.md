# Running Plan — Wave 2c: the Morning Coach schedules the runs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The Morning Coach places the running plan's runs on days. Each morning it is briefed on the
runs the plan prescribes for the weeks the seven-day window touches. It places each one in its own
week, or softens it to an easy run on a poor-readiness day. It may leave a run out if it gives a
reason, and it never adds one. Code checks every placement and writes each run's title, notes and
length from its workout. A run that moves day is an update of its session, so the calendar event
moves with it.

**Architecture:**
- **The link (Task 1).** A planned session already has `running_workout_id` (Wave 2a's migration
  `20261119000600`). The coach's plan item gains the same field, nullable, in both the zod parser
  and the hand-written structured-output schema.
- **Reading the plan (Task 2).** A new loader, `running-inputs.ts`, reads the running plan beside
  the Morning Coach's other inputs. It never fails the run: a failed read leaves `running` null and
  adds a warning (spec §3.3).
- **The brief (Task 3).** A pure `buildRunningBrief` turns the workouts into §8's `running` block.
  `buildBrief` drops the RUN and TREADMILL weekly targets while a plan exists.
- **Checking and writing (Tasks 4–6).** These are pure. §8's validator rules 1–5 go in
  `running-rules.ts`. The stamp in `running-stamp.ts` writes each run's title, notes and length from
  its workout. The diff matches a run by `running_workout_id`, so moving a run is an update.
- **Teaching and wiring (Tasks 7–8).** The system prompt gains a "Running plan" section, and
  `runMorningPlanner` stamps runs before the diff.
- **The reconcile (Task 9).** Wave 2a's matching ruling 3a is revisited, as its carry-forward asks.
- **Hand-over (Task 10).** One line on the Running tab, the README, and the full verification.

There is no migration, no new route and no new dependency.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), Zod 4, `@anthropic-ai/sdk` (structured outputs, unchanged transport),
date-fns 4, vitest with jsdom and Testing Library. All already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §2, the decisions. 1 and 2 are the ones this wave builds: the plan prescribes and the Morning
  Coach schedules, and the coach may soften a run but never add one;
- §3 and §3.3, the architecture and failure isolation;
- §5.1 `running_workouts` and §5.2 `planned_sessions.running_workout_id`;
- §7.2 step 1, the match: Task 9 changes it;
- **§8, all of it: this wave builds it**;
- §12 and §13 ("Morning Coach: the new validator rules; the updated brief golden file; the diff by
  `running_workout_id`, including a date move; the title, notes and duration overwrite").

Also read the Morning Coach's own design: `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md`.
Read §6 (the brief, the prompt and the validator) and §7.1 (the diff). Read the decisions of the
earlier waves too: Wave 2a's D1–D14 (`docs/superpowers/plans/2026-11-19-running-plan-wave-2a.md`) and
Wave 2b's B1–B18 (`docs/superpowers/plans/2026-11-20-running-plan-wave-2b.md`). This plan's decisions
are numbered **C1–C17**, so the three sets never collide.

**Scope.** This plan implements §14 step 2's last item, "the Morning Coach integration (§8)". It
also picks up the carry-forward items addressed to 2c. Wave 2a's carry-forward asks that matching
ruling 3a be revisited once sessions carry `running_workout_id`; that is Task 9. Wave 2b's
carry-forward says nothing on the tab changes; the one exception is C15. Wave 3 (the review) and
Wave 4 (the watch) are out of scope.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-2c`.
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **Stop and report the findings to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start.

## Decisions this plan makes

The spec is binding; where it is silent or ambiguous, this plan decides. Code comments cite these
numbers.

- **C1 — Scope.** See "Scope" above. No migration, no new route, no new dependency, no seed change.
  §8 needs none: `planned_sessions.running_workout_id` and its one-live-session index shipped in
  Wave 2a. The seed's two coach-written run sessions for Ada stay unlinked. They are never looked
  at through the Morning Coach locally, because Re-plan stops at the Garmin step with no credentials.
- **C2 — When `running` is null.** `running` is null exactly when the owner has no `running_plans`
  row, or when the running reads fail. A failed read is a warning on the loader, so it lands in a
  done run's `error` field. It never fails the run (spec §3.3). Rules 1–5 apply only while
  `running` is not null. While it is null, every `running_workout_id` must be null, and the RUN and
  TREADMILL weekly targets stay in the brief.

  *Accepted consequence:* on a morning whose running reads fail, the coach plans runs from the
  weekly targets. The diff then cancels the linked run sessions in the window (C9). The next good
  morning replaces those runs with linked ones again. A read failing on one table while the
  others succeed is unlikely, since every read shares one session.
- **C3 — A run whose session has passed is moved, never inserted beside it.** The loader also
  reads every planned session dated before today that holds a workout still planned in a window
  week. The diff matches such a row by `running_workout_id` like any other. If the coach places
  that run again, the row's date moves forward. If the coach does not, the row stays where it is,
  as history.

  *Why:* a past session keeps `status = 'planned'`, and the partial unique index allows one live
  session per workout. Inserting a second session for that workout would fail `applyPlanDiff`
  with 23505 on every morning that tried, and every such run would end `failed_retryable`. The
  owner simply skipping Tuesday's session would trigger it.
- **C4 — A started session keeps its run.** A workout held by a session the coach may not touch
  (`started: true`, Morning Coach deviation D6) is left out of `prescribed`, so the coach cannot
  place that run twice. As a second guard, the diff ignores a proposal for that workout instead of
  inserting a second live session.
- **C5 — Softening means easy.** A run's intensity is either its prescribed one or `easy`. This
  narrows §8's rule 4 ("no higher than prescribed"), because §8's apply step only renders an easy
  variant. A 4×4 placed as `moderate` would store an intensity its notes contradict.

  A softened run keeps the coach's duration, which rule 5 allows to be at most `est_minutes`. Its
  title becomes `Easy N min`. Its notes start with `Softened by your coach from <workout title>.`,
  followed by an easy sentence. That sentence is steered by the workout's own easy target: its
  steady part, else its warm-up (the HR cap, the E range or a belt speed). An `easy`-intensity run
  cannot be softened, so it is placed as prescribed or left out (rule 5, as written).
- **C6 — The race is placed as prescribed.** It goes on `fixed_date`, at its prescribed intensity
  and length, and is never softened; the coach leaves it out with a reason if it must. The race is
  listed in `prescribed` only once `fixed_date` falls inside the window. Before that it has no
  date it may take, and listing it would invite a violation.
- **C7 — A run's length is its estimate within the session bounds.** That is `est_minutes` clamped
  to `MIN_SESSION_MINUTES`–`MAX_SESSION_MINUTES` (20–240), and `prescribed.est_minutes` is already
  the clamped value. *Why:* a 5K raced in 17 minutes has `est_minutes` 17, and rule 5 together with
  the 20-minute floor could never both be met. Every morning of race week would end `failed_final`.
- **C8 — Which activity type a run uses.** A treadmill run that is not the race gets the owner's
  first `TREADMILL` type by name. Every other run gets the first `RUN` type, and so does the race,
  which is always outdoors (§8). "By name" uses plain string comparison, as the brief sorts
  activity types. A run whose category has no type is left out of `prescribed`, and the Running
  tab's warning (Wave 2b) already says so.
- **C9 — The diff matches runs by workout.** A saved run session (one with a `running_workout_id`)
  is matched by that id, never by date + type + ordinal. If it is proposed unchanged it is kept;
  otherwise it is updated, with `planned_date` and `activity_type_id` in the patch. An update never
  changes `running_workout_id`. A run session in the window whose run is not proposed is cancelled.
  That happens when the coach left the run out, when it is no longer
  prescribed (C2), or when the run was already done: earlier on its session's day, or on an
  earlier day (C18). Unlinked rows and unlinked proposals keep the date + type + ordinal path. While
  a plan exists, no RUN or TREADMILL proposal is unlinked, so a manual run row is cancelled and the
  coach's linked run replaces it. The WeeklyPlanner's manual save still replaces the whole plan
  from today. The next morning re-links the runs.
- **C10 — The code writes the run's text after validation.** The validator judges what the coach
  returned. The stamp then writes each run's title, notes and duration, and the diff compares the
  stamped proposal with the saved rows. A run re-proposed unchanged is therefore kept, whatever
  title the coach typed. `planner_runs.output` keeps the coach's words as returned, which is what
  it has always recorded. The Coach card reads only the headline, guidance, changes and rationale
  from it.
- **C11 — Matching ruling 3a, revisited** (Wave 2a carry-forward; the first half revised by C18).
  As built, the week fallback still refused a workout linked to a session dated *after* the run, so
  an extra run never took a later run's place; C18 now lets a run that covers the workout take it.
  A link dated *before* the run no longer blocks: that session passed without its run, and a
  later run in its week may be it. Under the old rule, once the coach linked every run, any run
  done a day late could claim nothing.

  *Accepted gap:* say the coach has already moved a run's session to a later day when the run's
  laps sync a day late. That run then comes in unplanned. This is rare, because the Morning Coach
  waits for fresh sleep data, which arrives in the same overnight watch sync as the run.
- **C12 — `last_review` is read from the table:** the latest `running_reviews.summary` of today
  that is not null. It is not passed from the stage's result, so a Re-plan after the morning
  review still sees it. It stays null until Wave 3 writes summaries.
- **C13 — The current week sets `phase` and `environment`.** They come from this week's slot-2
  workout, else its lowest slot. Both are null when the plan has no workout this week, because it
  starts next week.
- **C14 — The schema field.** `agentPlanSchema`'s `running_workout_id` defaults to null on parse.
  Outputs stored before Wave 2c have no such key: the seed's run, and any production run of the day
  the branch merges. They still parse, so the Coach card keeps its words. The structured-output
  schema requires the field and writes it as `anyOf: [{type:'string'},{type:'null'}]`. The
  claude-api reference lists `anyOf` and the `null` type among the keywords structured outputs
  honours, and lists no type arrays.
- **C15 — "Not scheduled yet" is for planned runs only.** On the Running tab, a done or missed run
  with no planned session shows no day line. A run done before its session (earlier that day, or on
  an earlier day, C18) has that session cancelled (C9), and a run the coach left out may still be
  run and matched; reading "Not scheduled yet" under a ✓ would be wrong. It is the only change to
  the tab.
- **C16 — A save on the Running tab reaches the sessions at the next Morning Coach run.** A
  regeneration keeps workout ids, so links survive. Each morning stamps the runs again, and the
  diff updates any session whose title, notes or length changed. A slot the regeneration deletes
  sets its session's link to null, and the next run cancels that session (C9). Wave 2c adds no
  re-plan to the tab's saves.
- **C17 — No deploy order.** There is no migration, so the branch merges once reviewed. From the
  next morning after the merge, a production `running_plans` row means the Morning Coach schedules
  that plan's runs. The first such morning cancels the coach's existing unlinked run sessions in
  the window, and the linked runs replace them (C9).
- **C18 — A run done early counts** (owner decision 2026-11-20, after the final review). A run done
  on an earlier day than its workout's session takes that workout through the week fallback, as
  long as it covers at least `EARLY_RUN_MIN_COMPLETION` (0.8) of the prescribed distance. 0.8 is
  §7.3's `cut_short` line. The workout is completed, and the next Morning Coach run cancels its
  later session (C9). Below the line the run cannot take a later-scheduled workout: an extra short
  run never takes a later run's place, and the scheduled run stays. The race and the time trial keep
  their own guards. *Why:* without it, Saturday's long run done on Friday came in unplanned and the
  long run ended the week missed.

## Global Constraints

**Branch and order**
- Branch `running-plan-wave-2c`, cut from `main` at `e7b4351` (PR #40's merge).
- Tasks run serially, one implementation agent, in order: each builds on the ones before it.
  roborev's per-commit workers run alongside; check `roborev status` before starting (AGENTS.md
  rule 3).

**UI rules** (Task 10 only)
- Mobile first: 360 px, 44 × 44 px touch targets, no horizontal overflow.
- `src/components/ui/` is shadcn's: never edit it.

**Code rules**
- TypeScript strict. No `any`.
- **No new dependencies. No migrations.** If a task seems to need either, stop and ask.
- Pure modules take dates as `yyyy-MM-dd` strings and never read the clock.
- Lists that reach the brief are sorted with plain string comparison, never `localeCompare`
  (`brief.ts`'s rule: the retry re-sends the same string as a cached block).
- The system prompt is a constant with nothing per-run in it: it is the cacheable prefix.
- Files stay under ~300 lines (AGENTS.md).

**Data access**
- Every read and write runs under the caller's own session and names `user_id`. Every update or
  delete by id also filters on `user_id`.
- **Nothing logged contains a token, an email, a brief, a plan, laps or HR.** A failed step reads
  `'<table> <step>: <code>'`.

**Local stack**
- Ports are remapped: API `55321`, database `55322`. Start it with
  `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`.
- Docker Desktop must be running: check `docker ps` first. Every stack-backed suite
  **self-skips** while it is down, so a green run without Docker proves nothing.
- `.env.local` points at **production**. Tests and the browser check use the local stack only;
  run the app with `npm run dev:local`, never `npm run dev`.

**Production**
- **Never deploy, never call the Anthropic API.** Every coach in a test is a fake.

**Commits and review**
- Commit after every task with a message file: `git commit -F "${TMPDIR:-/tmp}/msg.txt"`. Every
  message ends with the line `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- roborev reviews every commit. Check `node .claude/hooks/roborev-open-findings.mjs </dev/null`
  before the PR.
- `.gitattributes` normalises line endings to LF on commit.
- The coach-card test `runs Re-plan…` is flaky under full-suite load; rerun it in isolation before
  suspecting your change.

---

## File Structure

| File | Responsibility | Task |
|---|---|---|
| `src/utils/planner/agent/types.ts` | `PlanRow.running_workout_id`; the plan item's field; the running input and brief types; `NewPlanRow` / `SessionPatch` gain run fields | 1, 2, 3, 6 |
| `src/utils/planner/agent/plan-schema.ts`, `plan-schema.test.ts` | The structured-output field, `anyOf` string or null | 1 |
| `src/utils/planner/agent/__fixtures__/fixtures.ts` | Defaults for the new fields; running fixtures | 1, 2, 3 |
| `src/utils/planner/agent/running-inputs.ts`, `running-inputs.test.ts` (new) | `loadRunningInput`: the plan, the window's workouts, today's review, earlier run sessions | 2 |
| `src/utils/planner/agent/inputs.ts`, `inputs.test.ts` | The loader carries `running` and `earlierRunRows` | 2 |
| `src/utils/planner/agent/running-brief.ts`, `running-brief.test.ts` (new) | `sessionMinutes`, `runActivityTypeId`, `withoutRunTargets`, `buildRunningBrief`, `INTENSITY_RANK`, `RUN_CATEGORIES` | 3 |
| `src/utils/planner/agent/brief.ts`, `brief.test.ts`, `__fixtures__/brief.golden.json`, `__fixtures__/brief-running.golden.json` (new) | The brief gains `running` and each `current_plan` row's link | 3 |
| `src/utils/planner/agent/running-rules.ts`, `running-rules.test.ts` (new) | `runViolations`: §8's rules 1–5 with C2, C5, C6 | 4 |
| `src/utils/planner/agent/validate.ts` | Appends the run violations | 4 |
| `src/utils/running/plan/render.ts`, `render.test.ts` | `renderSoftened` | 5 |
| `src/utils/planner/agent/running-stamp.ts`, `running-stamp.test.ts` (new) | `stampRunSessions` | 5 |
| `src/utils/planner/agent/diff.ts`, `diff.test.ts` | Runs matched by workout; earlier sessions moved | 6 |
| `src/utils/planner/agent/prompt.ts`, `prompt.test.ts` | The "Running plan" section | 7 |
| `src/utils/planner/agent/run.ts`, `run.test.ts` | Stamp before the diff; earlier sessions to the diff | 1, 8 |
| `src/utils/running/coach/reconcile.ts`, `reconcile.test.ts` | Ruling 3a revisited (C11) | 9 |
| `src/app/plan/running/this-week.tsx`, `this-week.test.tsx` | "Not scheduled yet" only for planned runs (C15) | 10 |
| `README.md` | The Morning Coach schedules the plan's runs | 10 |

---

### Task 1: The link on the plan item and on the saved row

**Files:**
- Modify: `src/utils/planner/agent/types.ts`
- Modify: `src/utils/planner/agent/plan-schema.ts`
- Modify: `src/utils/planner/agent/plan-schema.test.ts`
- Modify: `src/utils/planner/agent/__fixtures__/fixtures.ts`
- Modify: `src/utils/planner/agent/run.test.ts` (one literal)

**Interfaces:**
- Produces:
  - `PlanRow.running_workout_id: string | null`;
  - `PLAN_ROW_COLUMNS`, which now ends in `, running_workout_id`;
  - `ProposedSession.running_workout_id: string | null` (via `agentPlanSchema`, default null on parse);
  - `PLAN_JSON_SCHEMA`'s plan item, which requires `running_workout_id`;
  - fixtures: `planRow()` and `proposed()` default `running_workout_id: null`.

- [ ] **Step 1: Write the failing tests.** Replace `src/utils/planner/agent/plan-schema.test.ts`
  with:

```ts
import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { PLAN_JSON_SCHEMA } from './plan-schema'
import { INTENSITIES, agentPlanSchema } from './types'
import { agentPlan, proposed } from './__fixtures__/fixtures'

type JsonSchema = {
    type?: string
    properties?: Record<string, JsonSchema>
    required?: readonly string[]
    additionalProperties?: boolean
    items?: JsonSchema
    enum?: readonly string[]
    anyOf?: readonly JsonSchema[]
    description?: string
}

const schema = PLAN_JSON_SCHEMA as unknown as JsonSchema
const ALLOWED_KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf', 'description'])

function walk(node: JsonSchema, visit: (node: JsonSchema, path: string) => void, path = '$') {
    visit(node, path)
    for (const [key, child] of Object.entries(node.properties ?? {})) walk(child, visit, `${path}.${key}`)
    if (node.items) walk(node.items, visit, `${path}[]`)
    node.anyOf?.forEach((child, index) => walk(child, visit, `${path}|${index}`))
}

/** The keys a zod object declares, for comparing against the hand-written schema. */
function keysOf(object: z.ZodObject<z.ZodRawShape>): string[] {
    return Object.keys(object.shape).sort()
}

describe('PLAN_JSON_SCHEMA', () => {
    it('declares the same fields, all required, as the parser at every level', () => {
        const planItem = agentPlanSchema.shape.plan.element
        const cases: [JsonSchema, string[]][] = [
            [schema, keysOf(agentPlanSchema)],
            [schema.properties!.plan.items!, keysOf(planItem)],
            [schema.properties!.today, keysOf(agentPlanSchema.shape.today)],
            [schema.properties!.push, keysOf(agentPlanSchema.shape.push)],
        ]
        for (const [node, expected] of cases) {
            expect(Object.keys(node.properties!).sort()).toEqual(expected)
            expect([...node.required!].sort()).toEqual(expected)
        }
    })

    it('restricts intensity to the real enum, not a description', () => {
        const intensity = schema.properties!.plan.items!.properties!.intensity
        expect(intensity).toEqual({ type: 'string', enum: [...INTENSITIES] })
    })

    it('asks for whole minutes in plain words, with no transformer noise', () => {
        expect(schema.properties!.plan.items!.properties!.duration_minutes).toEqual({
            type: 'integer',
            description: 'whole minutes, 20 to 240',
        })
    })

    it('asks for running_workout_id as a string or null through anyOf (running plan spec §8, plan decision C14)', () => {
        expect(schema.properties!.plan.items!.properties!.running_workout_id).toEqual({
            anyOf: [{ type: 'string' }, { type: 'null' }],
            description: 'the workout_id from running.prescribed for a run; null for every other session',
        })
    })

    it('closes every object and uses only keywords structured outputs honours', () => {
        walk(schema, (node, path) => {
            for (const key of Object.keys(node)) expect(ALLOWED_KEYWORDS.has(key), `${path}.${key}`).toBe(true)
            if (node.type === 'object') expect(node.additionalProperties, path).toBe(false)
            if (node.description !== undefined) expect(node.description, path).not.toMatch(/[{}]/)
        })
        expect(schema.description).toBeUndefined()
    })
})

describe('agentPlanSchema', () => {
    it('reads a plan stored before Wave 2c, with no running_workout_id, as null (plan decision C14)', () => {
        const stored = {
            ...agentPlan(),
            plan: [{ date: '2026-10-07', activity_type_id: 'run', start_time: '07:00', duration_minutes: 45, title: 'Easy run', intensity: 'easy', notes: 'Zone 2.' }],
        }
        expect(agentPlanSchema.parse(stored).plan[0].running_workout_id).toBeNull()
    })

    it('keeps the running_workout_id the model returned', () => {
        expect(agentPlanSchema.parse(agentPlan([proposed({ running_workout_id: 'w-1' })])).plan[0].running_workout_id).toBe('w-1')
    })
})
```

- [ ] **Step 2: Run the tests and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/plan-schema.test.ts`
Expected: FAIL. The new `running_workout_id` tests fail (property undefined / not in the schema),
and the fixture call `proposed({ running_workout_id: 'w-1' })` is a type error under `tsc`.

- [ ] **Step 3: Add the field to the parser and the saved row.** In `src/utils/planner/agent/types.ts`:

  1. In `agentPlanSchema`'s plan item, after `notes`, add:

```ts
            // Running plan spec §8. Plan decision C14: an output stored before Wave 2c has no
            // such key, and reads as null, so the Coach card still parses it.
            running_workout_id: z
                .string()
                .nullable()
                .default(null)
                .describe('the workout_id from running.prescribed for a run; null for every other session'),
```

  2. Replace `PLAN_ROW_COLUMNS` and add the field to `PlanRow`:

```ts
export const PLAN_ROW_COLUMNS =
    'id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, status, google_event_id, updated_at, google_synced_at, running_workout_id'
```

```ts
    google_synced_at: string | null
    /** The running workout this session places (running plan spec §8), or null. */
    running_workout_id: string | null
}
```

- [ ] **Step 4: Add the field to the structured-output schema.** In
  `src/utils/planner/agent/plan-schema.ts`:

  1. In the file comment, change the keyword list to `(type, properties, required,
     additionalProperties, items, enum, anyOf, description)`.
  2. In the plan item's `properties`, after `notes`, add:

```ts
                    // Running plan spec §8. anyOf rather than a type array: structured outputs lists
                    // anyOf and the null type among the keywords it honours, and no type arrays
                    // (plan decision C14).
                    running_workout_id: {
                        anyOf: [{ type: 'string' }, { type: 'null' }],
                        description: 'the workout_id from running.prescribed for a run; null for every other session',
                    },
```

  3. Change the item's `required` to:

```ts
                required: ['date', 'activity_type_id', 'start_time', 'duration_minutes', 'title', 'intensity', 'notes', 'running_workout_id'],
```

- [ ] **Step 5: Give the fixtures and the one literal the new field.**
  - In `src/utils/planner/agent/__fixtures__/fixtures.ts`, add `running_workout_id: null,` as the
    last default key in `planRow()` (after `google_synced_at: null,`) and in `proposed()` (after
    `notes: 'Zone 2, conversational.',`), before each `...overrides`.
  - In `src/utils/planner/agent/run.test.ts`, the `plan()` helper's one plan item gets
    `running_workout_id: null` after `notes: 'Zone 2.'`.

- [ ] **Step 6: Run the tests and the type check.**

Run: `npx vitest run src/utils/planner/agent/plan-schema.test.ts && npm run typecheck`
Expected: PASS, and `tsc` reports no errors. If `tsc` names another literal `PlanRow` or plan
item, add `running_workout_id: null` to it the same way (none are expected outside the files
above).

- [ ] **Step 7: Run the Morning Coach's whole suite.** It must stay green: `PLAN_ROW_COLUMNS` now
  reads a real column in `calendar-sync` and the loader.

Run: `docker ps` (the stack must be up), then `npx vitest run src/utils/planner`
Expected: PASS.

- [ ] **Step 8: Commit.**

```bash
printf 'feat(planner): a plan item and a planned session carry running_workout_id\n\nRunning plan spec §8; Wave 2c plan decision C14. The structured-output\nschema writes the field as anyOf string or null; the parser reads an\noutput stored before it as null.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/types.ts src/utils/planner/agent/plan-schema.ts src/utils/planner/agent/plan-schema.test.ts src/utils/planner/agent/__fixtures__/fixtures.ts src/utils/planner/agent/run.test.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 2: Reading the running plan

**Files:**
- Modify: `src/utils/planner/agent/types.ts`
- Create: `src/utils/planner/agent/running-inputs.ts`
- Create: `src/utils/planner/agent/running-inputs.test.ts`
- Modify: `src/utils/planner/agent/inputs.ts`
- Modify: `src/utils/planner/agent/inputs.test.ts`
- Modify: `src/utils/planner/agent/__fixtures__/fixtures.ts`

**Interfaces:**
- Consumes: `PlanRow`, `PLAN_ROW_COLUMNS` (Task 1); `weekStartOf(date: string): string` from
  `@/utils/running/plan/season`; the running plan types `Environment`, `Phase`, `Slot`,
  `Structure`, `WorkoutKind`, `WorkoutStatus` from `@/utils/running/plan/types`.
- Produces:
  - `type RunWorkoutInput = { id; week_start; slot: Slot; phase: Phase; environment: Environment; kind: WorkoutKind; intensity: Intensity; est_minutes: number; title; notes; structure: Structure; status: WorkoutStatus }`;
  - `type RunningInput = { race_date: string | null; workouts: RunWorkoutInput[]; lastReview: string | null }`;
  - `BriefInputs.running: RunningInput | null`;
  - `PlannerContext.earlierRunRows: PlanRow[]`;
  - `LoadDeps.loadRunningInput?: typeof loadRunningInput`;
  - `loadRunningInput(supabase, userId, clock): Promise<RunningLoad>` where
    `RunningLoad = { running: RunningInput | null; earlierRunRows: PlanRow[]; warning: string | null }`.

- [ ] **Step 1: Add the input types.** In `src/utils/planner/agent/types.ts`:

  1. Add at the top, under the existing imports:

```ts
import type { Environment, Phase, Slot, Structure, WorkoutKind, WorkoutStatus } from '@/utils/running/plan/types'
```

  2. Add this section after the `PlannerClock` section:

```ts
// ---------------------------------------------------------------------------
// The running plan (running plan spec §8). The loader reads the workouts; the
// brief turns the placeable ones into `prescribed`; code stamps each placed
// run's title, notes and length from its workout after validation.
// ---------------------------------------------------------------------------

/** One running_workouts row, as the Morning Coach reads it. */
export type RunWorkoutInput = {
    id: string
    /** The Monday of its week, yyyy-MM-dd. */
    week_start: string
    slot: Slot
    phase: Phase
    environment: Environment
    kind: WorkoutKind
    intensity: Intensity
    est_minutes: number
    title: string
    notes: string
    structure: Structure
    status: WorkoutStatus
}

export type RunningInput = {
    race_date: string | null
    /** Every workout, any status, of the weeks the window touches. */
    workouts: RunWorkoutInput[]
    /** Today's latest running_reviews.summary, or null (plan decision C12). */
    lastReview: string | null
}
```

  3. In `BriefInputs`, after `activityTypes`, add:

```ts
    /** Null when there is no running plan, or it could not be read (running plan spec §3.3, plan decision C2). */
    running: RunningInput | null
```

- [ ] **Step 2: Give the base fixture no running plan.** In
  `src/utils/planner/agent/__fixtures__/fixtures.ts`, in `baseInputs()`, add `running: null,` after
  the `activityTypes` array, before `...overrides`.

- [ ] **Step 3: Write the failing tests.** Create `src/utils/planner/agent/running-inputs.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'
import { loadRunningInput } from './running-inputs'
import type { PlannerClock } from './types'

const stackIsUp = await checkStackIsUp()

/** Tuesday 6 October 2026: the window runs to Monday 12 October, so it touches the weeks of 5 and 12 October. */
const CLOCK: PlannerClock = { today: '2026-10-06', localTime: '09:00', timezone: 'Europe/Helsinki' }
const FITNESS = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-09-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null,
}

describe('loadRunningInput: a failed read', () => {
    it('answers running null with a warning and never throws (running plan spec §3.3, plan decision C2)', async () => {
        const failing = {
            from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { code: '42501' } }) }) }) }),
        } as unknown as SupabaseClient
        expect(await loadRunningInput(failing, 'user', CLOCK)).toEqual({
            running: null,
            earlierRunRows: [],
            warning: 'running plan not read (running_plans read: 42501): runs planned from the weekly targets',
        })
    })
})

describe.skipIf(!stackIsUp)('loadRunningInput', () => {
    const admin = makeAdminClient()
    const stamp = Date.now()
    const users: string[] = []

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    async function newUser(): Promise<{ user: SupabaseClient; userId: string }> {
        const email = `running-inputs-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        users.push(created.data.user!.id)
        return { user: await signIn(email), userId: created.data.user!.id }
    }

    it('answers running null, with no warning, for a user with no plan', async () => {
        const { user, userId } = await newUser()
        expect(await loadRunningInput(user, userId, CLOCK)).toEqual({ running: null, earlierRunRows: [], warning: null })
    })

    it("reads the window weeks' workouts, today's latest review and the earlier sessions of planned runs", async () => {
        const { user, userId } = await newUser()
        const runType = await addActivityType(admin, userId, 'Run', 'RUN')
        const plan = await user.from('running_plans')
            .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-09-28', fitness: FITNESS })
            .select('id').single()
        expect(plan.error).toBeNull()

        const workout = (weekStart: string, slot: number, status = 'planned') => ({
            user_id: userId, plan_id: plan.data!.id, week_start: weekStart, slot, phase: 'maintenance_distance',
            environment: 'outdoor', kind: 'easy', intensity: 'easy', distance_km: 6, est_minutes: 36,
            structure: { segments: [] }, title: `Easy ${weekStart} ${slot}`, notes: 'Easy.', status,
        })
        const inserted = await user.from('running_workouts').insert([
            workout('2026-09-28', 1), // before the window's weeks
            workout('2026-10-05', 1),
            workout('2026-10-05', 2, 'completed'),
            workout('2026-10-12', 1),
            workout('2026-10-19', 1), // after them
        ]).select('id, week_start, slot')
        expect(inserted.error).toBeNull()
        const idOf = (weekStart: string, slot: number) => inserted.data!.find(w => w.week_start === weekStart && w.slot === slot)!.id as string

        const sessions = await user.from('planned_sessions').insert([
            // Monday's session of a run still planned: an earlier run session (plan decision C3).
            { user_id: userId, activity_type_id: runType, planned_date: '2026-10-05', planned_time: '07:00', source: 'agent', running_workout_id: idOf('2026-10-05', 1) },
            // Monday's session of a run already done: history, not read.
            { user_id: userId, activity_type_id: runType, planned_date: '2026-10-05', planned_time: '18:00', source: 'agent', running_workout_id: idOf('2026-10-05', 2) },
            // A session inside the window: the window read has it, not this one.
            { user_id: userId, activity_type_id: runType, planned_date: '2026-10-12', planned_time: '07:00', source: 'agent', running_workout_id: idOf('2026-10-12', 1) },
        ])
        expect(sessions.error).toBeNull()

        const reviews = await user.from('running_reviews').insert([
            { user_id: userId, run_date: '2026-10-06', status: 'done', summary: 'Older.', started_at: '2026-10-06T05:00:00Z' },
            { user_id: userId, run_date: '2026-10-06', status: 'done', summary: 'Latest.', started_at: '2026-10-06T06:00:00Z' },
            { user_id: userId, run_date: '2026-10-06', status: 'nothing_to_review', summary: null, started_at: '2026-10-06T06:30:00Z' },
            { user_id: userId, run_date: '2026-10-05', status: 'done', summary: 'Yesterday.', started_at: '2026-10-05T07:00:00Z' },
        ])
        expect(reviews.error).toBeNull()

        const result = await loadRunningInput(user, userId, CLOCK)

        expect(result.warning).toBeNull()
        expect(result.running!.race_date).toBeNull()
        expect(result.running!.lastReview).toBe('Latest.')
        expect(result.running!.workouts.map(w => [w.week_start, w.slot, w.status])).toEqual([
            ['2026-10-05', 1, 'planned'], ['2026-10-05', 2, 'completed'], ['2026-10-12', 1, 'planned'],
        ])
        expect(result.running!.workouts[0]).toMatchObject({ kind: 'easy', intensity: 'easy', est_minutes: 36, title: 'Easy 2026-10-05 1', notes: 'Easy.', structure: { segments: [] } })
        expect(result.earlierRunRows.map(r => [r.planned_date, r.running_workout_id])).toEqual([['2026-10-05', idOf('2026-10-05', 1)]])
    })
})
```

- [ ] **Step 4: Run the tests and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/running-inputs.test.ts`
Expected: FAIL with "Failed to resolve import './running-inputs'".

- [ ] **Step 5: Write the loader.** Create `src/utils/planner/agent/running-inputs.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { weekStartOf } from '@/utils/running/plan/season'
import { windowDates } from './window'
import { PLAN_ROW_COLUMNS, type PlanRow, type PlannerClock, type RunWorkoutInput, type RunningInput } from './types'

/**
 * The running plan as the Morning Coach reads it (running plan spec §8): the
 * race day, every workout of the weeks the window touches, today's latest
 * review summary (plan decision C12), and the planned sessions before today
 * that hold a run still planned (plan decision C3). Read under the caller's
 * own session, like every other input of the brief.
 *
 * Never fails the run (spec §3.3, plan decision C2): a failed read answers
 * running null with a warning naming the step and code, and the coach plans
 * runs from the weekly targets as it did before the plan existed.
 */

export type RunningLoad = { running: RunningInput | null; earlierRunRows: PlanRow[]; warning: string | null }

const WORKOUT_COLUMNS = 'id, week_start, slot, phase, environment, kind, intensity, est_minutes, title, notes, structure, status'

/** est_minutes and slot are integers in Postgres; coerce them anyway, as persist.ts does for NUMERIC. */
function toRunWorkout(row: Record<string, unknown>): RunWorkoutInput {
    return { ...(row as RunWorkoutInput), slot: Number(row.slot) as RunWorkoutInput['slot'], est_minutes: Number(row.est_minutes) }
}

/** A thrown step carries "<table> <step>: <code>"; anything else is reported by name only. */
function stepOf(err: unknown): string {
    if (err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z]+$/.test(err.message)) return err.message
    return `unexpected: ${err instanceof Error ? err.name : 'unknown'}`
}

export async function loadRunningInput(supabase: SupabaseClient, userId: string, clock: PlannerClock): Promise<RunningLoad> {
    const dates = windowDates(clock.today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    try {
        const plan = await supabase.from('running_plans').select('id, race_date').eq('user_id', userId).maybeSingle()
        if (plan.error) throw new Error(`running_plans read: ${plan.error.code}`)
        if (!plan.data) return { running: null, earlierRunRows: [], warning: null }

        const [workouts, review] = await Promise.all([
            supabase
                .from('running_workouts')
                .select(WORKOUT_COLUMNS)
                .eq('user_id', userId)
                .eq('plan_id', plan.data.id)
                .gte('week_start', weekStartOf(first))
                .lte('week_start', weekStartOf(last))
                .order('week_start')
                .order('slot'),
            supabase
                .from('running_reviews')
                .select('summary')
                .eq('user_id', userId)
                .eq('run_date', clock.today)
                .not('summary', 'is', null)
                .order('started_at', { ascending: false })
                .limit(1)
                .maybeSingle(),
        ])
        if (workouts.error) throw new Error(`running_workouts read: ${workouts.error.code}`)
        if (review.error) throw new Error(`running_reviews read: ${review.error.code}`)

        const rows = (workouts.data ?? []).map(row => toRunWorkout(row as Record<string, unknown>))
        const planned = rows.filter(w => w.status === 'planned').map(w => w.id)
        let earlierRunRows: PlanRow[] = []
        if (planned.length > 0) {
            const earlier = await supabase
                .from('planned_sessions')
                .select(PLAN_ROW_COLUMNS)
                .eq('user_id', userId)
                .eq('status', 'planned')
                .in('running_workout_id', planned)
                .lt('planned_date', first)
            if (earlier.error) throw new Error(`planned_sessions earlier: ${earlier.error.code}`)
            earlierRunRows = (earlier.data ?? []) as PlanRow[]
        }

        return {
            running: {
                race_date: (plan.data.race_date as string | null) ?? null,
                workouts: rows,
                lastReview: (review.data?.summary as string | null | undefined) ?? null,
            },
            earlierRunRows,
            warning: null,
        }
    } catch (err) {
        return { running: null, earlierRunRows: [], warning: `running plan not read (${stepOf(err)}): runs planned from the weekly targets` }
    }
}
```

- [ ] **Step 6: Run the new tests.**

Run: `npx vitest run src/utils/planner/agent/running-inputs.test.ts`
Expected: PASS (3 tests; 2 skip if the stack is down, and then this proves nothing: start it).

- [ ] **Step 7: Wire it into the Morning Coach's loader.** In `src/utils/planner/agent/inputs.ts`:

  1. Add the import `import { loadRunningInput } from './running-inputs'`.
  2. Replace the two type lines:

```ts
export type PlannerContext = {
    inputs: BriefInputs
    google: GoogleAccess['status']
    warnings: string[]
    /** Planned sessions before today that hold a run still planned (running plan Wave 2c, plan decision C3). */
    earlierRunRows: PlanRow[]
}
export type LoadResult = { ok: true; context: PlannerContext } | { ok: false; error: string }
export type LoadDeps = {
    getGoogleAccess: typeof getGoogleAccess
    fetchNaiveBusyIntervals: typeof fetchNaiveBusyIntervals
    /** Defaults to the real read; a test swaps it. */
    loadRunningInput?: typeof loadRunningInput
}
```

  3. Add the running read as the last element of the `Promise.all`. It never rejects, and it
     stays out of `reads`, whose failures fail the load:

```ts
    const [settings, metrics, activities, sessions, gym, weights, planRows, ownEvents, types, running] = await Promise.all([
        // ...the nine existing reads, unchanged...
        supabase.from('activity_types').select('id, name, category').eq('user_id', userId),
        // The running plan never fails the load (running plan spec §3.3): a failed read is a warning.
        (deps.loadRunningInput ?? loadRunningInput)(supabase, userId, clock),
    ])
```

  4. After `if (warning) warnings.push(warning)`, add:

```ts
    if (running.warning) warnings.push(running.warning)
```

  5. In the returned context, add `earlierRunRows: running.earlierRunRows,` after `warnings,`. In
     `inputs`, add `running: running.running,` after `activityTypes: ...`.

- [ ] **Step 8: Assert the loader's new fields.** In `src/utils/planner/agent/inputs.test.ts`, in
  the test `loads every input, each filtered to its window`, add after its last `expect`
  (`expect(notConnected.fetchNaiveBusyIntervals).not.toHaveBeenCalled()`):

```ts
        // No running_plans row: no running block and no earlier run sessions (running plan Wave 2c, C2).
        expect(inputs.running).toBeNull()
        expect(result.context.earlierRunRows).toEqual([])
```

  (`result.ok` is already narrowed to true there by `if (!result.ok) return`.) Then add this test
  directly after that one, before the calendar tests, to show that a failed running read is a
  warning and never a failure:

```ts
    it('plans on when the running plan cannot be read, with a warning (running plan spec §3.3)', async () => {
        const result = await loadPlannerContext(user, userId, CLOCK, {
            ...notConnected,
            loadRunningInput: async () => ({ running: null, earlierRunRows: [], warning: 'running plan not read (running_plans read: 42501): runs planned from the weekly targets' }),
        })
        expect(result.ok).toBe(true)
        expect(result.ok && result.context.inputs.running).toBeNull()
        expect(result.ok && result.context.warnings).toContain('running plan not read (running_plans read: 42501): runs planned from the weekly targets')
    })
```

- [ ] **Step 9: Run the loader suites and the type check.**

Run: `npx vitest run src/utils/planner/agent/inputs.test.ts src/utils/planner/agent/running-inputs.test.ts && npm run typecheck`
Expected: PASS; `tsc` clean.

- [ ] **Step 10: Commit.**

```bash
printf 'feat(planner): the Morning Coach reads the running plan\n\nRunning plan spec §8, §3.3; Wave 2c plan decisions C2, C3, C12. A failed\nrunning read is a warning, never a failed run.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/types.ts src/utils/planner/agent/running-inputs.ts src/utils/planner/agent/running-inputs.test.ts src/utils/planner/agent/inputs.ts src/utils/planner/agent/inputs.test.ts src/utils/planner/agent/__fixtures__/fixtures.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 3: The brief's running block

**Files:**
- Modify: `src/utils/planner/agent/types.ts`
- Create: `src/utils/planner/agent/running-brief.ts`
- Create: `src/utils/planner/agent/running-brief.test.ts`
- Modify: `src/utils/planner/agent/brief.ts`
- Modify: `src/utils/planner/agent/brief.test.ts`
- Modify: `src/utils/planner/agent/__fixtures__/fixtures.ts`
- Modify: `src/utils/planner/agent/__fixtures__/brief.golden.json` (regenerated)
- Create: `src/utils/planner/agent/__fixtures__/brief-running.golden.json` (generated)

**Interfaces:**
- Consumes: `RunWorkoutInput`, `RunningInput`, `BriefInputs.running` (Task 2); `addDays(date: string, days: number): string`
  and `weekStartOf(date: string): string` from `@/utils/running/plan/season`; `windowDates` from `./window`.
- Produces:
  - `type PrescribedRun = { workout_id; week_start; week_end; slot; kind; intensity; est_minutes; title; activity_type_id; fixed_date: string | null }`;
  - `type RunningBrief = { phase: Phase | null; environment: Environment | null; race_date: string | null; last_review: string | null; prescribed: PrescribedRun[] }`;
  - `Brief.running: RunningBrief | null`; `Brief.current_plan[].running_workout_id: string | null`;
  - from `running-brief.ts`: `RUN_CATEGORIES`, `INTENSITY_RANK: Record<Intensity, number>`,
    `sessionMinutes(est: number): number`, `runActivityTypeId(workout, types): string | null`,
    `withoutRunTargets(targets, types): WeeklyTarget[]`,
    `buildRunningBrief({ running, today, activityTypes, heldByStarted }): RunningBrief`;
  - fixtures: `TREADMILL`, `runWorkout(overrides)`, `runningInput(overrides)`.

- [ ] **Step 1: Add the brief types.** In `src/utils/planner/agent/types.ts`:

  1. After `RunningInput`, add:

```ts
export type PrescribedRun = {
    workout_id: string
    week_start: string
    /** The Sunday of its week. */
    week_end: string
    slot: Slot
    kind: WorkoutKind
    intensity: Intensity
    /** The session's length: est_minutes within MIN..MAX_SESSION_MINUTES (plan decision C7). */
    est_minutes: number
    title: string
    activity_type_id: string
    /** The race's date; null for every other run. */
    fixed_date: string | null
}

export type RunningBrief = {
    /** This week's phase and environment; null when the plan has no workout this week (plan decision C13). */
    phase: Phase | null
    environment: Environment | null
    race_date: string | null
    last_review: string | null
    prescribed: PrescribedRun[]
}
```

  2. In `Brief`, add `running_workout_id: string | null` as the last field of a `current_plan`
     row (after `started: boolean`), and add `running: RunningBrief | null` after `current_plan`.

- [ ] **Step 2: Add the running fixtures.** In `src/utils/planner/agent/__fixtures__/fixtures.ts`:

  1. Extend the type import to
     `import type { AgentPlan, BriefInputs, MetricsInput, PlanRow, PlannerClock, ProposedSession, RunWorkoutInput, RunningInput } from '../types'`.
  2. After the `TENNIS` constant, add `export const TREADMILL = '00000000-0000-4000-8000-0000000000a4'`.
  3. At the end of the file, add:

```ts
/** The long run of the week of Monday 5 October, as the generator writes one (running plan spec §6.8). */
export function runWorkout(overrides: Partial<RunWorkoutInput> = {}): RunWorkoutInput {
    return {
        id: 'w-long',
        week_start: '2026-10-05',
        slot: 2,
        phase: 'base',
        environment: 'outdoor',
        kind: 'long',
        intensity: 'easy',
        est_minutes: 75,
        title: 'Long run 12 km',
        notes: '12 km easy at 5:30–6:12/km (≤ 150 bpm).',
        structure: { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 12000, hr_max: 150, pace_s_per_km: [330, 372] }] }] },
        status: 'planned',
        ...overrides,
    }
}

const warmUp = { label: 'Warm-up' as const, steps: [{ kind: 'warmup' as const, distance_m: 2000, hr_max: 150 }] }
const coolDown = { label: 'Cool-down' as const, steps: [{ kind: 'cooldown' as const, distance_m: 1500, hr_max: 150 }] }

/** This week's 3×10, long run and (done) easy run, and next week's 4×4. */
export function runningInput(overrides: Partial<RunningInput> = {}): RunningInput {
    return {
        race_date: null,
        workouts: [
            runWorkout({
                id: 'w-tempo', slot: 1, kind: 'tempo', intensity: 'moderate', est_minutes: 55, title: '3×10 min',
                notes: '2 km easy (≤ 150 bpm). 3 × 10 min at 158–166 bpm, 2 min easy jog. 1.5 km easy. Guide pace: 4:41/km.',
                structure: { segments: [warmUp, { label: 'Main', repeat: 3, steps: [{ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }] }, coolDown] },
            }),
            runWorkout(),
            runWorkout({ id: 'w-easy', slot: 3, kind: 'easy_strides', est_minutes: 45, title: 'Easy 7 km + strides', status: 'completed' }),
            runWorkout({
                id: 'w-intervals', week_start: '2026-10-12', slot: 1, kind: 'intervals', intensity: 'hard', est_minutes: 50, title: '4×4 min',
                notes: '2 km easy (≤ 150 bpm). 4 × 4 min at 170–179 bpm, 3 min easy jog. 1.5 km easy.',
                structure: { segments: [warmUp, { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [170, 179], pace_s_per_km: [263, 263] }, { kind: 'recover', seconds: 180 }] }, coolDown] },
            }),
        ],
        lastReview: 'The long run held its HR cap; nothing to change.',
        ...overrides,
    }
}
```

- [ ] **Step 3: Write the failing unit tests.** Create `src/utils/planner/agent/running-brief.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildRunningBrief, runActivityTypeId, sessionMinutes, withoutRunTargets } from './running-brief'
import { CLOCK, GYM, RUN, TREADMILL, baseInputs, runWorkout, runningInput } from './__fixtures__/fixtures'
import type { ActivityTypeInput, RunningInput } from './types'

const TYPES: ActivityTypeInput[] = [...baseInputs().activityTypes, { id: TREADMILL, name: 'Treadmill', category: 'TREADMILL' }]
const brief = (overrides: Partial<RunningInput> = {}, held: string[] = [], types: ActivityTypeInput[] = TYPES) =>
    buildRunningBrief({ running: runningInput(overrides), today: CLOCK.today, activityTypes: types, heldByStarted: new Set(held) })

describe('sessionMinutes (plan decision C7)', () => {
    it('keeps an estimate inside the session bounds and clamps one outside them', () => {
        expect(sessionMinutes(55)).toBe(55)
        expect(sessionMinutes(17)).toBe(20)
        expect(sessionMinutes(300)).toBe(240)
    })
})

describe('runActivityTypeId (§8, plan decision C8)', () => {
    it("takes the owner's first RUN type by name outdoors, and the first TREADMILL type on the treadmill", () => {
        const types: ActivityTypeInput[] = [
            { id: 'trail', name: 'Trail', category: 'RUN' },
            { id: 'run', name: 'Run', category: 'RUN' },
            { id: 'tm', name: 'Treadmill', category: 'TREADMILL' },
        ]
        expect(runActivityTypeId({ environment: 'outdoor', kind: 'long' }, types)).toBe('run')
        expect(runActivityTypeId({ environment: 'treadmill', kind: 'intervals' }, types)).toBe('tm')
    })

    it('always puts the race on a RUN type', () => {
        expect(runActivityTypeId({ environment: 'treadmill', kind: 'race' }, TYPES)).toBe(RUN)
    })

    it('answers null when the owner has no type of that category', () => {
        expect(runActivityTypeId({ environment: 'treadmill', kind: 'easy' }, baseInputs().activityTypes)).toBeNull()
    })
})

describe('withoutRunTargets (§8)', () => {
    it('drops the RUN and TREADMILL weekly targets and keeps the rest', () => {
        const targets = [{ activity_type_id: RUN, per_week: 3 }, { activity_type_id: TREADMILL, per_week: 2 }, { activity_type_id: GYM, per_week: 1 }]
        expect(withoutRunTargets(targets, TYPES)).toEqual([{ activity_type_id: GYM, per_week: 1 }])
    })
})

describe('buildRunningBrief (§8)', () => {
    it("prescribes the planned runs of every week the window touches, in week and slot order, with this week's phase", () => {
        expect(brief()).toEqual({
            phase: 'base',
            environment: 'outdoor',
            race_date: null,
            last_review: 'The long run held its HR cap; nothing to change.',
            prescribed: [
                { workout_id: 'w-tempo', week_start: '2026-10-05', week_end: '2026-10-11', slot: 1, kind: 'tempo', intensity: 'moderate', est_minutes: 55, title: '3×10 min', activity_type_id: RUN, fixed_date: null },
                { workout_id: 'w-long', week_start: '2026-10-05', week_end: '2026-10-11', slot: 2, kind: 'long', intensity: 'easy', est_minutes: 75, title: 'Long run 12 km', activity_type_id: RUN, fixed_date: null },
                { workout_id: 'w-intervals', week_start: '2026-10-12', week_end: '2026-10-18', slot: 1, kind: 'intervals', intensity: 'hard', est_minutes: 50, title: '4×4 min', activity_type_id: RUN, fixed_date: null },
            ],
        })
    })

    it('leaves out a week the window does not touch', () => {
        const outside = [runWorkout({ id: 'later', week_start: '2026-10-19' }), runWorkout({ id: 'earlier', week_start: '2026-09-28' })]
        expect(brief({ workouts: outside }).prescribed).toEqual([])
    })

    it('leaves out a run a started session holds (plan decision C4)', () => {
        expect(brief({}, ['w-tempo']).prescribed.map(p => p.workout_id)).toEqual(['w-long', 'w-intervals'])
    })

    it('leaves out a treadmill run when the owner has no TREADMILL type', () => {
        const running = { workouts: [runWorkout({ id: 'tm', environment: 'treadmill' })] }
        expect(brief(running, [], baseInputs().activityTypes).prescribed).toEqual([])
        expect(brief(running).prescribed[0]).toMatchObject({ workout_id: 'tm', activity_type_id: TREADMILL })
    })

    it('fixes the race to its day, once its day is inside the window (plan decision C6)', () => {
        const race = runWorkout({ id: 'w-race', week_start: '2026-10-05', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 105, title: 'Race: half marathon' })
        expect(brief({ race_date: '2026-10-11', workouts: [race] }).prescribed[0]).toMatchObject({ workout_id: 'w-race', fixed_date: '2026-10-11', est_minutes: 105 })
        const later = runWorkout({ ...race, week_start: '2026-10-12' })
        expect(brief({ race_date: '2026-10-18', workouts: [later] }).prescribed).toEqual([])
    })

    it("clamps a fast 5K race's length to the session floor (plan decision C7)", () => {
        const race = runWorkout({ id: 'w-race', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 17, title: 'Race: 5K' })
        expect(brief({ race_date: '2026-10-10', workouts: [race] }).prescribed[0].est_minutes).toBe(20)
    })

    it('has no phase or environment while the plan has no workout this week (plan decision C13)', () => {
        const next = runningInput().workouts.filter(w => w.week_start === '2026-10-12')
        expect(brief({ workouts: next })).toMatchObject({ phase: null, environment: null })
    })
})
```

- [ ] **Step 4: Run the tests and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/running-brief.test.ts`
Expected: FAIL with "Failed to resolve import './running-brief'".

- [ ] **Step 5: Write the running brief.** Create `src/utils/planner/agent/running-brief.ts`:

```ts
import type { WeeklyTarget } from '@/utils/planner/profile'
import { addDays, weekStartOf } from '@/utils/running/plan/season'
import { windowDates } from './window'
import {
    MAX_SESSION_MINUTES,
    MIN_SESSION_MINUTES,
    type ActivityTypeInput,
    type Intensity,
    type PrescribedRun,
    type RunWorkoutInput,
    type RunningBrief,
    type RunningInput,
} from './types'

/**
 * The running block of the Morning Coach's brief (running plan spec §8). Pure.
 * `prescribed` holds only runs the coach may place: planned, in a week the
 * window touches, with an activity type of their category (plan decision C8),
 * not held by a session that has started (C4), and the race only once its day
 * is inside the window (C6).
 */

/** The activity type categories a run is placed on (§8). */
export const RUN_CATEGORIES: readonly string[] = ['RUN', 'TREADMILL']

/** Ordering for the run rules: a run is softened when its intensity drops (plan decision C5). */
export const INTENSITY_RANK: Record<Intensity, number> = { easy: 0, moderate: 1, hard: 2 }

/** A run's session length: its estimate, inside the bounds every session keeps (plan decision C7). */
export function sessionMinutes(estMinutes: number): number {
    return Math.min(MAX_SESSION_MINUTES, Math.max(MIN_SESSION_MINUTES, estMinutes))
}

function byName(a: ActivityTypeInput, b: ActivityTypeInput): number {
    return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** The owner's first type by name in the run's category: TREADMILL for a treadmill run, RUN for every other run and always for the race. */
export function runActivityTypeId(workout: Pick<RunWorkoutInput, 'environment' | 'kind'>, types: readonly ActivityTypeInput[]): string | null {
    const category = workout.environment === 'treadmill' && workout.kind !== 'race' ? 'TREADMILL' : 'RUN'
    return types.filter(t => t.category === category).sort(byName)[0]?.id ?? null
}

/** §8: while a plan exists its runs replace the RUN and TREADMILL weekly targets. */
export function withoutRunTargets(targets: readonly WeeklyTarget[], types: readonly ActivityTypeInput[]): WeeklyTarget[] {
    const runTypes = new Set(types.filter(t => RUN_CATEGORIES.includes(t.category)).map(t => t.id))
    return targets.filter(t => !runTypes.has(t.activity_type_id))
}

export function buildRunningBrief(input: {
    running: RunningInput
    today: string
    activityTypes: readonly ActivityTypeInput[]
    /** Workouts a started session holds (plan decision C4). */
    heldByStarted: ReadonlySet<string>
}): RunningBrief {
    const { running, today, activityTypes, heldByStarted } = input
    const dates = windowDates(today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    const thisMonday = weekStartOf(today)
    const thisWeek = running.workouts.filter(w => w.week_start === thisMonday).sort((a, b) => a.slot - b.slot)
    const anchor = thisWeek.find(w => w.slot === 2) ?? thisWeek[0] ?? null

    const ordered = [...running.workouts].sort((a, b) => (a.week_start < b.week_start ? -1 : a.week_start > b.week_start ? 1 : a.slot - b.slot))
    const prescribed: PrescribedRun[] = []
    for (const w of ordered) {
        const weekEnd = addDays(w.week_start, 6)
        if (w.status !== 'planned' || weekEnd < first || w.week_start > last || heldByStarted.has(w.id)) continue
        const fixed = w.kind === 'race' ? running.race_date : null
        if (w.kind === 'race' && (fixed === null || fixed < first || fixed > last)) continue
        const typeId = runActivityTypeId(w, activityTypes)
        if (typeId === null) continue
        prescribed.push({
            workout_id: w.id,
            week_start: w.week_start,
            week_end: weekEnd,
            slot: w.slot,
            kind: w.kind,
            intensity: w.intensity,
            est_minutes: sessionMinutes(w.est_minutes),
            title: w.title,
            activity_type_id: typeId,
            fixed_date: fixed,
        })
    }

    return {
        phase: anchor?.phase ?? null,
        environment: anchor?.environment ?? null,
        race_date: running.race_date,
        last_review: running.lastReview,
        prescribed,
    }
}
```

- [ ] **Step 6: Run the unit tests.**

Run: `npx vitest run src/utils/planner/agent/running-brief.test.ts`
Expected: PASS (12 tests).

- [ ] **Step 7: Write the failing brief tests.** In `src/utils/planner/agent/brief.test.ts`:

  1. Change the import to
     `import { CLOCK, GYM, RUN, baseInputs, planRow, runningInput } from './__fixtures__/fixtures'`.
  2. Add these tests inside `describe('buildBrief', ...)`:

```ts
    it('matches the running golden file: the runs a plan prescribes, and no run targets (running plan spec §8)', async () => {
        await expect(JSON.stringify(buildBrief(baseInputs({ running: runningInput() })), null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/brief-running.golden.json')
    })

    it('keeps the RUN weekly target without a running plan and drops it with one', () => {
        expect(buildBrief(baseInputs()).profile.weekly_targets).toEqual([{ activity_type_id: RUN, per_week: 3 }, { activity_type_id: GYM, per_week: 1 }])
        expect(buildBrief(baseInputs({ running: runningInput() })).profile.weekly_targets).toEqual([{ activity_type_id: GYM, per_week: 1 }])
    })

    it('has no running block without a running plan', () => {
        expect(buildBrief(baseInputs()).running).toBeNull()
    })

    it("names each saved run's workout, and leaves a started run out of prescribed (plan decision C4)", () => {
        const brief = buildBrief(baseInputs({
            running: runningInput(),
            planRows: [
                planRow({ id: 'run-now', planned_date: CLOCK.today, planned_time: '09:30:00', running_workout_id: 'w-tempo' }),
                planRow({ id: 'run-later', planned_date: '2026-10-10', planned_time: '08:00:00', running_workout_id: 'w-long' }),
            ],
        }))
        expect(brief.current_plan.map(r => [r.id, r.started, r.running_workout_id])).toEqual([['run-now', true, 'w-tempo'], ['run-later', false, 'w-long']])
        expect(brief.running!.prescribed.map(p => p.workout_id)).toEqual(['w-long', 'w-intervals'])
    })
```

- [ ] **Step 8: Run them and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts`
Expected: FAIL. The existing golden fails (no `running` key yet), the new tests fail on
`running` / `running_workout_id` being undefined, and `brief-running.golden.json` does not exist.

- [ ] **Step 9: Build the block into the brief.** In `src/utils/planner/agent/brief.ts`:

  1. Add the import `import { buildRunningBrief, withoutRunTargets } from './running-brief'`.
  2. Before `return {` in `buildBrief`, compute the current plan once, with each row's link, and
     the runs it holds:

```ts
    const currentPlan = inputs.planRows
        .filter(r => r.status === 'planned' && r.planned_date >= first && r.planned_date <= last)
        .sort(byString(r => `${r.planned_date} ${r.planned_time ?? '99'} ${r.id}`))
        .map(r => ({
            id: r.id,
            date: r.planned_date,
            start_time: r.planned_time === null ? null : hhmm(r.planned_time),
            duration_minutes: r.duration_minutes,
            activity_type_id: r.activity_type_id,
            title: r.title,
            notes: r.notes,
            intensity: r.intensity,
            source: r.source,
            locked: r.source === 'commitment',
            started: isFrozen(r, clock),
            running_workout_id: r.running_workout_id,
        }))
    // Plan decision C4: a run a started session holds is the app's to keep, never the coach's to place again.
    const heldByStarted = new Set(currentPlan.flatMap(r => (r.started && r.running_workout_id !== null ? [r.running_workout_id] : [])))
```

  3. In the returned object:
     - `profile.weekly_targets` becomes
       `inputs.running === null ? inputs.profile.weekly_targets : withoutRunTargets(inputs.profile.weekly_targets, inputs.activityTypes),`;
     - the `current_plan: inputs.planRows...` expression becomes `current_plan: currentPlan,`;
     - directly after it, before `calendar_busy`, add:

```ts
        running: inputs.running === null
            ? null
            : buildRunningBrief({ running: inputs.running, today: clock.today, activityTypes: inputs.activityTypes, heldByStarted }),
```

- [ ] **Step 10: Regenerate the goldens and read the diff.**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts -u`, then `git diff src/utils/planner/agent/__fixtures__/brief.golden.json`
Expected: the tests PASS. The golden diff shows exactly two kinds of addition:
`"running_workout_id": null` as the last key of each of the two `current_plan` rows, and
`"running": null` between `current_plan` and `calendar_busy`. Nothing else may change.
`brief-running.golden.json` is new. Open it and check:
- `profile.weekly_targets` holds only the GYM target;
- `running.prescribed` matches the `buildRunningBrief` test above;
- `running.last_review` is the fixture's sentence.

- [ ] **Step 11: Run the Morning Coach's pure suites and the type check.**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts src/utils/planner/agent/running-brief.test.ts src/utils/planner/agent/validate.test.ts src/utils/planner/agent/prompt.test.ts && npm run typecheck`
Expected: PASS; `tsc` clean.

- [ ] **Step 12: Commit.**

```bash
printf 'feat(planner): the brief carries the running plan'"'"'s prescribed runs\n\nRunning plan spec §8; Wave 2c plan decisions C4, C6, C7, C8, C13. While a\nplan exists the RUN and TREADMILL weekly targets leave the brief.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/types.ts src/utils/planner/agent/running-brief.ts src/utils/planner/agent/running-brief.test.ts src/utils/planner/agent/brief.ts src/utils/planner/agent/brief.test.ts src/utils/planner/agent/__fixtures__/
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 4: The validator's run rules

**Files:**
- Create: `src/utils/planner/agent/running-rules.ts`
- Create: `src/utils/planner/agent/running-rules.test.ts`
- Modify: `src/utils/planner/agent/validate.ts`

**Interfaces:**
- Consumes: `Brief.running`, `PrescribedRun`, `RUN_CATEGORIES`, `INTENSITY_RANK` (Task 3);
  `ProposedSession.running_workout_id` (Task 1).
- Produces: `runViolations(plan: AgentPlan, brief: Brief): string[]`. `validateAgentPlan`
  appends these violations to its own.

- [ ] **Step 1: Write the failing tests.** Create `src/utils/planner/agent/running-rules.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { runViolations } from './running-rules'
import { validateAgentPlan } from './validate'
import { CLOCK, GYM, RUN, agentPlan, baseInputs, planRow, proposed, runWorkout, runningInput } from './__fixtures__/fixtures'
import type { ProposedSession } from './types'

const runBrief = buildBrief(baseInputs({ running: runningInput() }))

const tempo = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-08', start_time: '07:00', duration_minutes: 55, intensity: 'moderate', title: '3×10 min', notes: '', running_workout_id: 'w-tempo', ...o,
})
const long = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-10', start_time: '08:00', duration_minutes: 75, intensity: 'easy', title: 'Long run 12 km', notes: '', running_workout_id: 'w-long', ...o,
})
const intervals = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-12', start_time: '07:00', duration_minutes: 50, intensity: 'hard', title: '4×4 min', notes: '', running_workout_id: 'w-intervals', ...o,
})

function violationsOf(plan: ProposedSession[], brief = runBrief): string[] {
    return runViolations(agentPlan(plan), brief)
}

describe('runViolations (running plan spec §8)', () => {
    it('accepts every prescribed run placed as prescribed, through the whole validator', () => {
        expect(validateAgentPlan(agentPlan([tempo(), long(), intervals()]), runBrief)).toEqual({ ok: true })
    })

    it('holds runs to the general rules too: one hard session a day (§8)', () => {
        const legs = proposed({ date: '2026-10-12', start_time: '17:00', activity_type_id: GYM, intensity: 'hard', title: 'Heavy legs' })
        expect(validateAgentPlan(agentPlan([intervals(), legs]), runBrief)).toEqual({ ok: false, violations: ['2026-10-12 holds 2 hard sessions; the most is 1.'] })
    })

    it('accepts a plan that leaves a run out: the prompt asks for a reason, code does not', () => {
        expect(violationsOf([long()])).toEqual([])
    })

    it('refuses a run that is not one of the prescribed (rule 1: never add a run)', () => {
        expect(violationsOf([proposed()])).toEqual([
            'plan[0] (2026-10-07 07:00): a session on a running activity type must be a run from running.prescribed, with its workout_id as running_workout_id; never add a run.',
        ])
    })

    it('refuses an id that is not prescribed, such as a done run', () => {
        expect(violationsOf([tempo({ running_workout_id: 'w-easy' })])).toEqual([
            'plan[0] (2026-10-08 07:00): running_workout_id w-easy is not one of running.prescribed.',
        ])
    })

    it("refuses a run on another activity type than its workout's (rule 1)", () => {
        expect(violationsOf([tempo({ activity_type_id: GYM })])).toEqual([`plan[0] (2026-10-08 07:00): run w-tempo must use activity_type_id ${RUN}.`])
    })

    it('refuses the same run placed twice (rule 2)', () => {
        expect(violationsOf([tempo(), tempo({ date: '2026-10-09' })])).toEqual(['running_workout_id w-tempo appears 2 times; place each run at most once.'])
    })

    it("refuses a run outside its own week (rule 3: a run is never moved into the next week)", () => {
        expect(violationsOf([tempo({ date: '2026-10-12' })])).toEqual(['plan[0] (2026-10-12 07:00): run w-tempo must be dated in its week, 2026-10-05 to 2026-10-11.'])
        expect(violationsOf([intervals({ date: '2026-10-11' })])).toEqual(['plan[0] (2026-10-11 07:00): run w-intervals must be dated in its week, 2026-10-12 to 2026-10-18.'])
    })

    it('refuses a run made harder than prescribed (rule 4)', () => {
        expect(violationsOf([long({ intensity: 'moderate' })])).toEqual(['plan[0] (2026-10-10 08:00): run w-long must not be harder than prescribed (easy).'])
    })

    it('refuses softening to anything but easy (plan decision C5)', () => {
        expect(violationsOf([intervals({ intensity: 'moderate' })])).toEqual(['plan[0] (2026-10-12 07:00): to soften run w-intervals, set intensity to easy.'])
    })

    it('accepts a run softened to easy and shortened (rule 5)', () => {
        expect(violationsOf([intervals({ intensity: 'easy', duration_minutes: 40 })])).toEqual([])
    })

    it('refuses a softened run longer than prescribed (rule 5)', () => {
        expect(violationsOf([intervals({ intensity: 'easy', duration_minutes: 60 })])).toEqual(['plan[0] (2026-10-12 07:00): a softened run lasts at most 50 minutes.'])
    })

    it('refuses a run at its prescribed intensity with another length (rule 5)', () => {
        expect(violationsOf([long({ duration_minutes: 60 })])).toEqual([
            "plan[0] (2026-10-10 08:00): duration_minutes must be 75, the run's est_minutes; only a run softened to easy may be shorter.",
        ])
    })

    it('puts the race on its day, exactly as prescribed (rule 3, plan decision C6)', () => {
        const race = runWorkout({ id: 'w-race', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 105, title: 'Race: half marathon' })
        const brief = buildBrief(baseInputs({ running: runningInput({ race_date: '2026-10-11', workouts: [race] }) }))
        const placed = (o: Partial<ProposedSession> = {}) => proposed({ date: '2026-10-11', start_time: '08:00', duration_minutes: 105, intensity: 'hard', running_workout_id: 'w-race', ...o })
        expect(violationsOf([placed()], brief)).toEqual([])
        expect(violationsOf([placed({ date: '2026-10-10' })], brief)).toEqual(['plan[0] (2026-10-10 08:00): the race must be on 2026-10-11.'])
        expect(violationsOf([placed({ intensity: 'easy', duration_minutes: 60 })], brief)).toEqual([
            'plan[0] (2026-10-11 08:00): the race is placed as prescribed: intensity hard, duration_minutes 105.',
        ])
    })

    it('refuses placing a run a started session holds: it is not prescribed (plan decision C4)', () => {
        const brief = buildBrief(baseInputs({
            running: runningInput(),
            planRows: [planRow({ id: 'now', planned_date: CLOCK.today, planned_time: '09:30:00', running_workout_id: 'w-tempo' })],
        }))
        expect(violationsOf([tempo()], brief)).toEqual(['plan[0] (2026-10-08 07:00): running_workout_id w-tempo is not one of running.prescribed.'])
    })

    it('without a running plan, refuses any running_workout_id and leaves runs free (plan decision C2)', () => {
        const brief = buildBrief(baseInputs())
        expect(violationsOf([proposed()], brief)).toEqual([])
        expect(violationsOf([tempo()], brief)).toEqual(['plan[0] (2026-10-08 07:00): running_workout_id must be null: there is no running plan.'])
    })
})
```

- [ ] **Step 2: Run them and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/running-rules.test.ts`
Expected: FAIL with "Failed to resolve import './running-rules'".

- [ ] **Step 3: Write the rules.** Create `src/utils/planner/agent/running-rules.ts`:

```ts
import { INTENSITY_RANK, RUN_CATEGORIES } from './running-brief'
import type { AgentPlan, Brief } from './types'

/**
 * The Morning Coach's rules for runs (running plan spec §8, rules 1–5, with
 * plan decisions C2, C5 and C6). Each violation is a sentence the model can
 * act on in its one corrected attempt. The general rules (the window, the
 * timeframe, overlaps, two sessions and one hard session a day) reach runs
 * through validateAgentPlan, as they reach every session.
 *
 * Leaving a run out is not a violation: the prompt asks for a reason in
 * `changes`, and judging that reason is the coach's call.
 */
export function runViolations(plan: AgentPlan, brief: Brief): string[] {
    const violations: string[] = []
    const label = (index: number) => `plan[${index}] (${plan.plan[index].date} ${plan.plan[index].start_time})`

    if (brief.running === null) {
        plan.plan.forEach((session, index) => {
            if (session.running_workout_id !== null) violations.push(`${label(index)}: running_workout_id must be null: there is no running plan.`)
        })
        return violations
    }

    const prescribed = new Map(brief.running.prescribed.map(run => [run.workout_id, run]))
    const runTypes = new Set(brief.activity_types.filter(type => RUN_CATEGORIES.includes(type.category)).map(type => type.id))
    const count = new Map<string, number>()

    plan.plan.forEach((session, index) => {
        const id = session.running_workout_id
        // Rule 1: a run is one of the prescribed, never one the coach adds.
        if (id === null) {
            if (runTypes.has(session.activity_type_id)) {
                violations.push(`${label(index)}: a session on a running activity type must be a run from running.prescribed, with its workout_id as running_workout_id; never add a run.`)
            }
            return
        }
        count.set(id, (count.get(id) ?? 0) + 1)
        const run = prescribed.get(id)
        if (!run) {
            violations.push(`${label(index)}: running_workout_id ${id} is not one of running.prescribed.`)
            return
        }
        if (session.activity_type_id !== run.activity_type_id) {
            violations.push(`${label(index)}: run ${id} must use activity_type_id ${run.activity_type_id}.`)
        }

        // Rule 3 and plan decision C6: the race goes on its day, exactly as prescribed.
        if (run.fixed_date !== null) {
            if (session.date !== run.fixed_date) violations.push(`${label(index)}: the race must be on ${run.fixed_date}.`)
            if (session.intensity !== run.intensity || session.duration_minutes !== run.est_minutes) {
                violations.push(`${label(index)}: the race is placed as prescribed: intensity ${run.intensity}, duration_minutes ${run.est_minutes}.`)
            }
            return
        }

        // Rule 3: within its own week (the window is validateAgentPlan's).
        if (session.date < run.week_start || session.date > run.week_end) {
            violations.push(`${label(index)}: run ${id} must be dated in its week, ${run.week_start} to ${run.week_end}.`)
        }

        // Rules 4 and 5, with plan decision C5: as prescribed, or softened to easy and no longer.
        const raised = INTENSITY_RANK[session.intensity] > INTENSITY_RANK[run.intensity]
        const softened = INTENSITY_RANK[session.intensity] < INTENSITY_RANK[run.intensity]
        if (raised) {
            violations.push(`${label(index)}: run ${id} must not be harder than prescribed (${run.intensity}).`)
        } else if (softened && session.intensity !== 'easy') {
            violations.push(`${label(index)}: to soften run ${id}, set intensity to easy.`)
        } else if (softened && session.duration_minutes > run.est_minutes) {
            violations.push(`${label(index)}: a softened run lasts at most ${run.est_minutes} minutes.`)
        } else if (!softened && session.duration_minutes !== run.est_minutes) {
            violations.push(`${label(index)}: duration_minutes must be ${run.est_minutes}, the run's est_minutes; only a run softened to easy may be shorter.`)
        }
    })

    // Rule 2: each run at most once.
    for (const [id, times] of count) {
        if (times > 1) violations.push(`running_workout_id ${id} appears ${times} times; place each run at most once.`)
    }
    return violations
}
```

- [ ] **Step 4: Append the run rules to the validator.** In `src/utils/planner/agent/validate.ts`:
  1. Add the import `import { runViolations } from './running-rules'`.
  2. Directly before `return violations.length === 0 ? { ok: true } : { ok: false, violations }` in
     `validateAgentPlan`, add:

```ts
    // Runs (running plan spec §8): rules 1–5 on top of the ones above.
    violations.push(...runViolations(plan, brief))
```

- [ ] **Step 5: Run the run rules and the whole validator suite.**

Run: `npx vitest run src/utils/planner/agent/running-rules.test.ts src/utils/planner/agent/validate.test.ts`
Expected: PASS. `validate.test.ts` is unchanged and green: its brief has no running plan, and its
sessions carry no `running_workout_id`.

- [ ] **Step 6: Commit.**

```bash
printf 'feat(planner): the validator holds the coach to the running plan\n\nRunning plan spec §8 rules 1-5; Wave 2c plan decisions C2, C5, C6.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/running-rules.ts src/utils/planner/agent/running-rules.test.ts src/utils/planner/agent/validate.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 5: Code writes each run's title, notes and length

**Files:**
- Modify: `src/utils/running/plan/render.ts`
- Modify: `src/utils/running/plan/render.test.ts`
- Create: `src/utils/planner/agent/running-stamp.ts`
- Create: `src/utils/planner/agent/running-stamp.test.ts`

**Interfaces:**
- Consumes: `RunWorkoutInput`; `sessionMinutes` and `INTENSITY_RANK` (Task 3).
- Produces:
  - `renderSoftened(workout: RenderableWorkout & { title: string }, minutes: number): { title: string; notes: string }`
    in `@/utils/running/plan/render`;
  - `stampRunSessions(proposal: readonly ProposedSession[], workouts: readonly RunWorkoutInput[]): ProposedSession[]`.

- [ ] **Step 1: Write the failing render tests.** In `src/utils/running/plan/render.test.ts`:

  1. Change the first import to
     `import { formatPace, renderNotes, renderSoftened, renderWorkout, NOTES_MAX, TITLE_MAX } from './render'`.
  2. Append:

```ts
describe('renderSoftened (running plan spec §8, Wave 2c plan decision C5)', () => {
    it('turns a quality run into an easy run of the given length, steered by its warm-up cap', () => {
        expect(renderSoftened({ kind: 'intervals', environment: 'outdoor', structure: specOutdoor, title: '4×4 min' }, 40)).toEqual({
            title: 'Easy 40 min',
            notes: 'Softened by your coach from 4×4 min. 40 min easy (≤ 152 bpm).',
        })
    })

    it("takes a long finish's steady part, with its E range", () => {
        const structure = longStructure(16, 3, outdoor)
        const { notes } = renderSoftened({ kind: 'long_finish', environment: 'outdoor', structure, title: 'Long run 16 km, last 3 km at goal pace' }, 90)
        expect(notes).toMatch(/^Softened by your coach from Long run 16 km, last 3 km at goal pace\. 90 min easy at \d:\d\d–\d:\d\d\/km \(≤ \d+ bpm\)\.$/)
    })

    it('keeps the treadmill line, and a belt speed when no HR is known', () => {
        const noHr: StructureContext = { ...treadmill, zones: buildZones(50, { max: null, rest: null, lthr: null }) }
        const { notes } = renderSoftened({ kind: 'intervals', environment: 'treadmill', structure: qualityStructure('intervals_4x4', noHr), title: '4×4 min' }, 40)
        expect(notes).toMatch(/^Softened by your coach from 4×4 min\. Treadmill, 1% incline\. 40 min easy at \d+\.\d km\/h\.$/)
    })

    it('stays within the title and notes limits', () => {
        const { title, notes } = renderSoftened({ kind: 'tempo', environment: 'outdoor', structure: specOutdoor, title: 'x'.repeat(500) }, 45)
        expect(title.length).toBeLessThanOrEqual(TITLE_MAX)
        expect(notes.length).toBeLessThanOrEqual(NOTES_MAX)
    })
})
```

- [ ] **Step 2: Run them and watch them fail.**

Run: `npx vitest run src/utils/running/plan/render.test.ts`
Expected: FAIL. `renderSoftened` is not exported.

- [ ] **Step 3: Write `renderSoftened`.** In `src/utils/running/plan/render.ts`, append:

```ts
/**
 * A run the Morning Coach softened (running plan spec §8, Wave 2c plan
 * decision C5): an easy run of `minutes`, steered by the workout's own easy
 * target (its steady part, else its warm-up or cool-down), headed
 * "Softened by your coach".
 */
export function renderSoftened(workout: RenderableWorkout & { title: string }, minutes: number): { title: string; notes: string } {
    const steps = workout.structure.segments.flatMap(segment => segment.steps)
    const easy = steps.find(s => s.kind === 'steady') ?? steps.find(s => s.kind === 'warmup' || s.kind === 'cooldown')
    const step: Step = { kind: 'steady', seconds: minutes * 60 }
    if (easy?.pace_s_per_km) step.pace_s_per_km = easy.pace_s_per_km
    if (easy?.speed_kmh !== undefined) step.speed_kmh = easy.speed_kmh
    if (easy?.hr_max !== undefined) step.hr_max = easy.hr_max
    const sentences = [`Softened by your coach from ${workout.title}.`]
    if (workout.environment === 'treadmill') sentences.push(`Treadmill, ${TREADMILL_INCLINE_PCT}% incline.`)
    sentences.push(`${formatAmount(step)} easy${easyTargets(step)}.`)
    return { title: clamp(`Easy ${minutes} min`, TITLE_MAX), notes: clamp(sentences.join(' '), NOTES_MAX) }
}
```

- [ ] **Step 4: Run the render suite.**

Run: `npx vitest run src/utils/running/plan/render.test.ts`
Expected: PASS.

- [ ] **Step 5: Write the failing stamp tests.** Create `src/utils/planner/agent/running-stamp.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { stampRunSessions } from './running-stamp'
import { proposed, runWorkout, runningInput } from './__fixtures__/fixtures'

const workouts = runningInput().workouts

describe('stampRunSessions (running plan spec §8, decision 2)', () => {
    it("copies the workout's title, notes and length onto a run placed as prescribed", () => {
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-tempo', date: '2026-10-08', duration_minutes: 55, intensity: 'moderate', title: 'Tempo', notes: '' })], workouts)
        expect(run).toEqual(proposed({
            running_workout_id: 'w-tempo', date: '2026-10-08', duration_minutes: 55, intensity: 'moderate',
            title: '3×10 min', notes: workouts[0].notes,
        }))
    })

    it("renders a softened run as an easy one of the coach's length (plan decision C5)", () => {
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-intervals', date: '2026-10-12', duration_minutes: 40, intensity: 'easy', title: '4×4', notes: '' })], workouts)
        expect(run).toMatchObject({
            title: 'Easy 40 min',
            notes: 'Softened by your coach from 4×4 min. 40 min easy (≤ 150 bpm).',
            duration_minutes: 40,
            intensity: 'easy',
        })
    })

    it('gives a run shorter than a session may be the session floor (plan decision C7)', () => {
        const race = runWorkout({ id: 'w-race', kind: 'race', intensity: 'hard', est_minutes: 17, title: 'Race: 5K', notes: 'Race day: 5K at 3:24/km.' })
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-race', duration_minutes: 20, intensity: 'hard' })], [race])
        expect(run).toMatchObject({ title: 'Race: 5K', duration_minutes: 20 })
    })

    it('leaves every other session as the coach wrote it', () => {
        const gym = proposed({ title: 'Full body', notes: 'Squat, press, row.' })
        expect(stampRunSessions([gym], workouts)).toEqual([gym])
    })
})
```

- [ ] **Step 6: Run them and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/running-stamp.test.ts`
Expected: FAIL with "Failed to resolve import './running-stamp'".

- [ ] **Step 7: Write the stamp.** Create `src/utils/planner/agent/running-stamp.ts`:

```ts
import { renderSoftened } from '@/utils/running/plan/render'
import { INTENSITY_RANK, sessionMinutes } from './running-brief'
import type { ProposedSession, RunWorkoutInput } from './types'

/**
 * Code holds the pen on runs (running plan spec §2 decision 2, §8). Each run
 * the validator passed gets its title, notes and length from its workout.
 * A run the coach softened keeps the coach's length, which the validator has
 * already held to at most the prescribed one, and gets an easy variant headed
 * "Softened by your coach" (plan decision C5). Any other session passes
 * through untouched. Runs after validation and before the diff (C10).
 */
export function stampRunSessions(proposal: readonly ProposedSession[], workouts: readonly RunWorkoutInput[]): ProposedSession[] {
    const byId = new Map(workouts.map(workout => [workout.id, workout]))
    return proposal.map(session => {
        const workout = session.running_workout_id === null ? undefined : byId.get(session.running_workout_id)
        if (!workout) return session
        if (INTENSITY_RANK[session.intensity] < INTENSITY_RANK[workout.intensity]) {
            return { ...session, ...renderSoftened(workout, session.duration_minutes) }
        }
        return { ...session, title: workout.title, notes: workout.notes, duration_minutes: sessionMinutes(workout.est_minutes) }
    })
}
```

- [ ] **Step 8: Run both suites and the type check.**

Run: `npx vitest run src/utils/planner/agent/running-stamp.test.ts src/utils/running/plan/render.test.ts && npm run typecheck`
Expected: PASS; `tsc` clean.

- [ ] **Step 9: Commit.**

```bash
printf 'feat(planner): code writes each placed run'"'"'s title, notes and length\n\nRunning plan spec §8; Wave 2c plan decisions C5, C7, C10. A softened run\nis an easy run headed "Softened by your coach".\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/running/plan/render.ts src/utils/running/plan/render.test.ts src/utils/planner/agent/running-stamp.ts src/utils/planner/agent/running-stamp.test.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 6: The diff matches runs by their workout

**Files:**
- Modify: `src/utils/planner/agent/types.ts`
- Modify: `src/utils/planner/agent/diff.ts`
- Modify: `src/utils/planner/agent/diff.test.ts`

**Interfaces:**
- Consumes: `PlanRow.running_workout_id`, `ProposedSession.running_workout_id` (Task 1).
- Produces:
  - `diffPlan({ saved, proposal, commitments, clock, earlier? })`, where
    `earlier?: PlanRow[]` holds the planned sessions before today of runs still planned;
  - `NewPlanRow.running_workout_id?: string`;
  - `SessionPatch.planned_date?: string` and `SessionPatch.activity_type_id?: string`.

- [ ] **Step 1: Write the failing tests.** In `src/utils/planner/agent/diff.test.ts`, append inside
  `describe('diffPlan', ...)`:

```ts
    describe('runs, matched by running_workout_id (running plan spec §8)', () => {
        const runRow = (o: Partial<PlanRow> = {}) => planRow({
            id: 'run-1', planned_date: '2026-10-10', planned_time: '08:00:00', duration_minutes: 75,
            title: 'Long run 12 km', notes: 'Long notes.', intensity: 'easy', running_workout_id: 'w-long', ...o,
        })
        const runProposal = (o: Partial<ProposedSession> = {}) => proposed({
            date: '2026-10-10', start_time: '08:00', duration_minutes: 75, title: 'Long run 12 km', notes: 'Long notes.',
            intensity: 'easy', running_workout_id: 'w-long', ...o,
        })

        it('keeps a run proposed exactly as saved', () => {
            expect(diff([runRow(), TENNIS_ROW], [runProposal()])).toEqual({ keep: ['row-c', 'run-1'], update: [], cancel: [], insert: [] })
        })

        it("moves a run to another day as an update of its date, with its type (plan decision C9)", () => {
            expect(diff([runRow(), TENNIS_ROW], [runProposal({ date: '2026-10-11', start_time: '09:00' })]).update).toEqual([{
                id: 'run-1',
                patch: {
                    planned_time: '09:00:00', duration_minutes: 75, title: 'Long run 12 km', notes: 'Long notes.', intensity: 'easy',
                    planned_date: '2026-10-11', activity_type_id: RUN,
                },
            }])
        })

        it('inserts a newly placed run with its running_workout_id', () => {
            expect(diff([TENNIS_ROW], [runProposal()]).insert).toEqual([{
                activity_type_id: RUN, planned_date: '2026-10-10', planned_time: '08:00:00', duration_minutes: 75,
                title: 'Long run 12 km', notes: 'Long notes.', intensity: 'easy', source: 'agent', running_workout_id: 'w-long',
            }])
        })

        it('cancels a run session in the window whose run is not placed', () => {
            expect(diff([runRow(), TENNIS_ROW], []).cancel).toEqual(['run-1'])
        })

        it("moves a run's earlier session into the window instead of inserting a second one (plan decision C3)", () => {
            const past = runRow({ id: 'past', planned_date: '2026-10-05', planned_time: '07:00:00' })
            const result = diffPlan({ saved: [TENNIS_ROW], earlier: [past], proposal: [runProposal()], commitments: TUESDAY_TENNIS, clock: CLOCK })
            expect(result).toEqual({
                keep: ['row-c'],
                update: [{ id: 'past', patch: { planned_time: '08:00:00', duration_minutes: 75, title: 'Long run 12 km', notes: 'Long notes.', intensity: 'easy', planned_date: '2026-10-10', activity_type_id: RUN } }],
                cancel: [],
                insert: [],
            })
        })

        it('leaves an earlier run session alone when its run is not placed: it is history', () => {
            const past = runRow({ id: 'past', planned_date: '2026-10-05' })
            expect(diffPlan({ saved: [TENNIS_ROW], earlier: [past], proposal: [], commitments: TUESDAY_TENNIS, clock: CLOCK })).toEqual({ keep: ['row-c'], update: [], cancel: [], insert: [] })
        })

        it('never matches a run to an unlinked row of the same day and type: the manual row gives way', () => {
            const manual = runRow({ id: 'manual', source: 'manual', running_workout_id: null })
            const result = diff([manual, TENNIS_ROW], [runProposal()])
            expect(result.cancel).toEqual(['manual'])
            expect(result.insert).toEqual([expect.objectContaining({ running_workout_id: 'w-long' })])
        })

        it('ignores a proposal for the run a started session holds (plan decision C4)', () => {
            const started = runRow({ id: 'started', planned_date: CLOCK.today, planned_time: '09:30:00', running_workout_id: 'w-tempo' })
            const result = diff([started, TENNIS_ROW], [runProposal({ running_workout_id: 'w-tempo', date: '2026-10-08' })])
            expect(result).toEqual({ keep: ['row-c', 'started'], update: [], cancel: [], insert: [] })
        })
    })
```

- [ ] **Step 2: Run them and watch them fail.**

Run: `npx vitest run src/utils/planner/agent/diff.test.ts`
Expected: FAIL. Runs still go through the date + type + ordinal path, and `earlier` is not a
known key (a `tsc` error; vitest runs and fails on the expectations).

- [ ] **Step 3: Give the write types their run fields.** In `src/utils/planner/agent/types.ts`:

  1. Add to `NewPlanRow`, after `source`:

```ts
    /** Set only on a run the coach placed (running plan spec §8). */
    running_workout_id?: string
```

  2. Add to `SessionPatch`, after `intensity`:

```ts
    /** Set only when a run moves (plan decisions C3, C9); an update never changes running_workout_id. */
    planned_date?: string
    activity_type_id?: string
```

- [ ] **Step 4: Rewrite the diff.** Replace `src/utils/planner/agent/diff.ts` with:

```ts
import { hhmm, isFrozen, windowDates, type CommitmentSlot } from './window'
import type { NewPlanRow, PlanDiff, PlanRow, PlannerClock, ProposedSession, SessionPatch } from './types'

/**
 * Saved plan + validated proposal → the writes that turn one into the other
 * (spec §7.1; running plan spec §8). Pure; applyPlanDiff performs it.
 *
 * Order of business:
 *   1. commitment rows against the profile's commitments: keep the match,
 *      cancel what no longer matches (deviation D8), insert what is missing;
 *   2. every other frozen row is kept untouched (deviation D6), and a
 *      proposal for the run it holds is ignored (running plan C4);
 *   3. runs are matched by running_workout_id, so moving one to another day
 *      is an update of its date (running plan C9). That includes a run's
 *      earlier session, dated before today, which moves into the window
 *      rather than have a second session inserted beside it (C3). A run
 *      session in the window whose run is not placed is cancelled; an
 *      earlier one stays as history;
 *   4. the rest are matched by date + activity type + ordinal, each side in
 *      time order: equal → keep, different → update, saved only → cancel,
 *      proposed only → insert as an agent row.
 *
 * Rows before today are never considered, except an earlier run session in
 * step 3: yesterday's plan is history.
 */

function byTime(a: PlanRow, b: PlanRow): number {
    const ta = a.planned_time ?? '99'
    const tb = b.planned_time ?? '99'
    return ta < tb ? -1 : ta > tb ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

function byKey<T>(key: (item: T) => string) {
    return (a: T, b: T) => {
        const ka = key(a)
        const kb = key(b)
        return ka < kb ? -1 : ka > kb ? 1 : 0
    }
}

function groupBy<T>(items: T[], key: (item: T) => string): Map<string, T[]> {
    const groups = new Map<string, T[]>()
    for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
    return groups
}

function patchOf(p: ProposedSession): SessionPatch {
    return { planned_time: `${p.start_time}:00`, duration_minutes: p.duration_minutes, title: p.title, notes: p.notes, intensity: p.intensity }
}

function agentRowOf(p: ProposedSession): NewPlanRow {
    return {
        activity_type_id: p.activity_type_id,
        planned_date: p.date,
        planned_time: `${p.start_time}:00`,
        duration_minutes: p.duration_minutes,
        title: p.title,
        notes: p.notes,
        intensity: p.intensity,
        source: 'agent',
    }
}

/** Same start, length, text and intensity; a run also compares its date and type, which the ordinal path holds equal by grouping. */
function sameDetails(row: PlanRow, p: ProposedSession): boolean {
    return row.planned_time !== null &&
        hhmm(row.planned_time) === p.start_time &&
        row.duration_minutes === p.duration_minutes &&
        row.title === p.title &&
        row.notes === p.notes &&
        row.intensity === p.intensity
}

export function diffPlan(input: {
    saved: PlanRow[]
    proposal: ProposedSession[]
    commitments: CommitmentSlot[]
    clock: PlannerClock
    /** Planned sessions before today that hold a run still planned (running plan C3). */
    earlier?: PlanRow[]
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

    // 2. Frozen sessions are untouchable, and so is the run each one holds (running plan C4).
    const open: PlanRow[] = []
    const frozenRuns = new Set<string>()
    for (const row of saved.filter(r => r.source !== 'commitment').sort(byTime)) {
        if (isFrozen(row, clock)) {
            diff.keep.push(row.id)
            if (row.running_workout_id !== null) frozenRuns.add(row.running_workout_id)
        } else {
            open.push(row)
        }
    }

    // 3. Runs, by running_workout_id. One live session per workout is what the partial unique
    // index allows, so a placed run updates the row that holds it, wherever it is dated (C3, C9).
    const earlier = (input.earlier ?? []).filter(r => r.status === 'planned' && r.planned_date < clock.today)
    const runRows = new Map<string, PlanRow>()
    for (const row of [...earlier, ...open]) {
        if (row.running_workout_id !== null) runRows.set(row.running_workout_id, row)
    }
    const placed = new Set<string>()
    for (const p of input.proposal.filter(s => s.running_workout_id !== null).sort(byKey(s => `${s.date} ${s.start_time}`))) {
        const id = p.running_workout_id!
        // The validator refuses both; never insert a second live session for a workout.
        if (frozenRuns.has(id) || placed.has(id)) continue
        placed.add(id)
        const row = runRows.get(id)
        if (!row) {
            diff.insert.push({ ...agentRowOf(p), running_workout_id: id })
        } else if (row.planned_date === p.date && row.activity_type_id === p.activity_type_id && sameDetails(row, p)) {
            diff.keep.push(row.id)
        } else {
            diff.update.push({ id: row.id, patch: { ...patchOf(p), planned_date: p.date, activity_type_id: p.activity_type_id } })
        }
    }
    for (const row of open) {
        if (row.running_workout_id !== null && !placed.has(row.running_workout_id)) diff.cancel.push(row.id)
    }

    // 4. Everything else, by date + activity type + ordinal.
    const groupKey = (date: string, typeId: string) => `${date}|${typeId}`
    const savedGroups = groupBy(open.filter(r => r.running_workout_id === null), r => groupKey(r.planned_date, r.activity_type_id))
    const proposedGroups = groupBy(
        input.proposal.filter(s => s.running_workout_id === null).sort(byKey(s => s.start_time)),
        s => groupKey(s.date, s.activity_type_id),
    )

    for (const [key, rows] of savedGroups) {
        const proposals = proposedGroups.get(key) ?? []
        rows.forEach((row, ordinal) => {
            const p = proposals[ordinal]
            if (!p) {
                diff.cancel.push(row.id)
            } else if (sameDetails(row, p)) {
                diff.keep.push(row.id)
            } else {
                diff.update.push({ id: row.id, patch: patchOf(p) })
            }
        })
    }

    for (const [key, proposals] of proposedGroups) {
        const taken = savedGroups.get(key)?.length ?? 0
        for (const p of proposals.slice(taken)) diff.insert.push(agentRowOf(p))
    }

    return diff
}
```

- [ ] **Step 5: Run the diff suite and the type check.**

Run: `npx vitest run src/utils/planner/agent/diff.test.ts && npm run typecheck`
Expected: PASS. Every pre-existing diff test is unchanged and green: they carry no
`running_workout_id`, so they take step 4 exactly as before.

- [ ] **Step 6: Commit.**

```bash
printf 'feat(planner): the diff matches runs by their workout\n\nRunning plan spec §8: moving a run is an update of its date. A run whose\nsession passed moves that session instead of inserting a second one,\nwhich the one-live-session index would refuse (Wave 2c plan decisions\nC3, C4, C9).\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/types.ts src/utils/planner/agent/diff.ts src/utils/planner/agent/diff.test.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 7: The prompt teaches the running plan

**Files:**
- Modify: `src/utils/planner/agent/prompt.ts`
- Modify: `src/utils/planner/agent/prompt.test.ts`

**Interfaces:**
- Consumes: the brief's `running` block (Task 3) and the run rules (Task 4), which the prompt
  states in the validator's own terms.
- Produces: `SYSTEM_PROMPT` with a "Running plan" section. It is still a constant.

- [ ] **Step 1: Write the failing test.** In `src/utils/planner/agent/prompt.test.ts`, add inside
  `describe('SYSTEM_PROMPT', ...)`:

```ts
    it('teaches the running plan the validator enforces (running plan spec §8)', () => {
        expect(SYSTEM_PROMPT).toContain('Running plan (when running is not null)')
        expect(SYSTEM_PROMPT).toContain('with running_workout_id set to its workout_id')
        expect(SYSTEM_PROMPT).toContain('Never add a run.')
        expect(SYSTEM_PROMPT).toContain('soften it rather than skip it: intensity easy, and duration_minutes at most its est_minutes')
        expect(SYSTEM_PROMPT).toContain('The race (fixed_date set) goes on fixed_date, exactly as prescribed.')
        expect(SYSTEM_PROMPT).toContain('name it and give the reason in changes')
        expect(SYSTEM_PROMPT).toContain('Space the runs out')
        expect(SYSTEM_PROMPT).toContain('the long run (slot 2) on a day with room for it')
        expect(SYSTEM_PROMPT).toContain('The app writes each run\'s title and notes')
    })
```

- [ ] **Step 2: Run it and watch it fail.**

Run: `npx vitest run src/utils/planner/agent/prompt.test.ts`
Expected: FAIL on the first `toContain`.

- [ ] **Step 3: Write the section.** In `src/utils/planner/agent/prompt.ts`, edit `SYSTEM_PROMPT`.

  1. Its first paragraph's brief contents become: `...the saved plan for the next seven days, the
     runs their running plan prescribes (running; null when they follow none), the busy blocks on
     their calendar, and their activity types.`
  2. Between the "Rules the app enforces" block and the "Leave out of plan" block, insert this
     block, preceded by a blank line:

```
Running plan (when running is not null)
- running.prescribed holds the runs the athlete's running plan prescribes for the weeks these seven days touch. Place a run on a date in its own week, from its week_start to its week_end, on its activity_type_id, with running_workout_id set to its workout_id. Every other session has running_workout_id null.
- Never add a run. Every session on a RUN or TREADMILL activity type is one of running.prescribed, placed at most once. While running is not null the weekly targets leave runs out: running.prescribed replaces them.
- A run keeps its prescribed intensity and lasts exactly its est_minutes. On a poor-readiness day, soften it rather than skip it: intensity easy, and duration_minutes at most its est_minutes. A run prescribed as easy is placed as prescribed or left out.
- The race (fixed_date set) goes on fixed_date, exactly as prescribed.
- Space the runs out, and put the long run (slot 2) on a day with room for it.
- You may leave a run out: name it and give the reason in changes.
- The app writes each run's title and notes from the plan: give the prescribed title and leave notes empty. A saved run (a current_plan row with a running_workout_id) stays as it is when you place its run on the same date and time.
- running.last_review, when present, is the running coach's assessment of the latest runs.
```

  3. In the Output block, change the `plan:` line to
     `- plan: every other session you want in the seven days, start_time as HH:mm, running_workout_id as above.`

- [ ] **Step 4: Run the prompt suite.**

Run: `npx vitest run src/utils/planner/agent/prompt.test.ts`
Expected: PASS, including "carries nothing that varies per run": the section has no date.

- [ ] **Step 5: Commit.**

```bash
printf 'feat(planner): the Morning Coach'"'"'s prompt teaches the running plan\n\nRunning plan spec §8: place each run in its own week, soften rather than\nskip, never add a run, the race on its day.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/prompt.ts src/utils/planner/agent/prompt.test.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 8: The morning run places the runs

**Files:**
- Modify: `src/utils/planner/agent/run.ts`
- Modify: `src/utils/planner/agent/run.test.ts`

**Interfaces:**
- Consumes: `PlannerContext.earlierRunRows`, `BriefInputs.running` (Task 2);
  `stampRunSessions` (Task 5); `diffPlan({ ..., earlier })` (Task 6).
- Produces: nothing new. `runMorningPlanner`'s signature is unchanged.

- [ ] **Step 1: Write the failing integration tests.** In `src/utils/planner/agent/run.test.ts`:

  1. In `beforeEach`, add `await user.from('running_plans').delete().eq('user_id', userId)` as the
     first line. Deleting the plan cascades to its workouts, and every session's link falls to null.
  2. Append inside the `describe('runMorningPlanner', ...)` (`loadPlannerContext`, `AgentPlan` and
     `vi` are already imported):

```ts
    describe('the running plan (running plan spec §8)', () => {
        const FITNESS = {
            vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-09-20', confidence: 'high',
            last_raise_on: null, last_reanchor_on: null,
        }

        /** This week's 2×10 and long run, under a maintenance plan. */
        async function seedPlan(): Promise<{ tempoId: string; longId: string }> {
            const plan = await user.from('running_plans')
                .insert({ user_id: userId, kind: 'maintenance', start_week: '2026-09-28', fitness: FITNESS })
                .select('id').single()
            expect(plan.error).toBeNull()
            const warmUp = { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 150 }] }
            const workout = (slot: number, kind: string, intensity: string, est: number, title: string, notes: string) => ({
                user_id: userId, plan_id: plan.data!.id, week_start: '2026-10-05', slot, phase: 'maintenance_distance',
                environment: 'outdoor', kind, intensity, distance_km: 10, est_minutes: est, structure: { segments: [warmUp] }, title, notes,
            })
            const rows = await user.from('running_workouts').insert([
                workout(1, 'tempo', 'moderate', 55, '2×10 min', 'Tempo notes.'),
                workout(2, 'long', 'easy', 75, 'Long run 12 km', 'Long notes.'),
            ]).select('id, slot')
            expect(rows.error).toBeNull()
            return {
                tempoId: rows.data!.find(w => w.slot === 1)!.id as string,
                longId: rows.data!.find(w => w.slot === 2)!.id as string,
            }
        }

        async function runSessions() {
            const { data } = await user.from('planned_sessions')
                .select('id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, running_workout_id')
                .eq('user_id', userId).eq('status', 'planned').neq('source', 'commitment').order('planned_date')
            return data ?? []
        }

        it('places the runs: code writes their text, a passed session moves, a manual run gives way', async () => {
            await makeFresh()
            const { tempoId, longId } = await seedPlan()
            const seeded = await user.from('planned_sessions').insert([
                // Monday's 2×10, never run: its session passed (plan decision C3).
                { user_id: userId, activity_type_id: runId, planned_date: '2026-10-05', planned_time: '07:00', duration_minutes: 55, title: '2×10 min', notes: 'Tempo notes.', intensity: 'moderate', source: 'agent', running_workout_id: tempoId },
                // A run the owner added by hand on Friday (plan decision C9).
                { user_id: userId, activity_type_id: runId, planned_date: '2026-10-09', planned_time: '07:00', duration_minutes: 30, source: 'manual' },
            ]).select('id, planned_date')
            expect(seeded.error).toBeNull()
            const pastId = seeded.data!.find(s => s.planned_date === '2026-10-05')!.id

            const coachPlan: AgentPlan = {
                ...plan(),
                plan: [
                    // The 2×10, softened on Thursday (plan decision C5).
                    { date: '2026-10-08', activity_type_id: runId, start_time: '07:00', duration_minutes: 40, title: 'Easier', intensity: 'easy', notes: '', running_workout_id: tempoId },
                    { date: '2026-10-10', activity_type_id: runId, start_time: '08:00', duration_minutes: 75, title: 'Long', intensity: 'easy', notes: '', running_workout_id: longId },
                ],
            }
            const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ ...okCoach(), plan: coachPlan }) })

            const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

            expect(result.status).toBe('done')
            expect(await runSessions()).toEqual([
                {
                    id: pastId, planned_date: '2026-10-08', planned_time: '07:00:00', duration_minutes: 40, title: 'Easy 40 min',
                    notes: 'Softened by your coach from 2×10 min. 40 min easy (≤ 150 bpm).', intensity: 'easy', source: 'agent', running_workout_id: tempoId,
                },
                {
                    id: expect.any(String), planned_date: '2026-10-10', planned_time: '08:00:00', duration_minutes: 75, title: 'Long run 12 km',
                    notes: 'Long notes.', intensity: 'easy', source: 'agent', running_workout_id: longId,
                },
            ])
            const [row] = await runs()
            expect(row.brief.running.prescribed.map((p: { workout_id: string }) => p.workout_id)).toEqual([tempoId, longId])
            // planner_runs.output keeps the coach's own words (plan decision C10).
            expect(row.output.plan[0].title).toBe('Easier')
        })

        it('keeps a run placed again unchanged, whatever title the coach typed (plan decision C10)', async () => {
            await makeFresh()
            const { longId } = await seedPlan()
            const saved = await user.from('planned_sessions').insert({
                user_id: userId, activity_type_id: runId, planned_date: '2026-10-10', planned_time: '08:00', duration_minutes: 75,
                title: 'Long run 12 km', notes: 'Long notes.', intensity: 'easy', source: 'agent', running_workout_id: longId,
            }).select('id, updated_at').single()
            expect(saved.error).toBeNull()
            const coachPlan: AgentPlan = {
                ...plan(),
                plan: [{ date: '2026-10-10', activity_type_id: runId, start_time: '08:00', duration_minutes: 75, title: 'Long run', intensity: 'easy', notes: '', running_workout_id: longId }],
            }
            const d = deps('09:00', { coach: vi.fn<PlannerDeps['coach']>().mockResolvedValue({ ...okCoach(), plan: coachPlan }) })

            await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

            const after = await user.from('planned_sessions').select('id, updated_at').eq('id', saved.data!.id).single()
            expect(after.data).toEqual(saved.data)
            const [row] = await runs()
            expect(row.changes.kept).toContain(saved.data!.id)
        })

        it('plans on when the running plan cannot be read, and says so on the run (running plan spec §3.3)', async () => {
            await makeFresh()
            const warning = 'running plan not read (running_plans read: 42501): runs planned from the weekly targets'
            const d = deps('09:00', {
                loadContext: vi.fn<PlannerDeps['loadContext']>((s, u, c) => loadPlannerContext(s, u, c, {
                    getGoogleAccess: async () => ({ status: 'not_connected' }),
                    fetchNaiveBusyIntervals: vi.fn(),
                    loadRunningInput: async () => ({ running: null, earlierRunRows: [], warning }),
                })),
            })

            const result = await runMorningPlanner(user, userId, { trigger: 'schedule' }, d)

            expect(result.status).toBe('done')
            const [row] = await runs()
            expect(row.brief.running).toBeNull()
            expect(row.error).toContain(warning)
        })
    })
```

- [ ] **Step 2: Run them and watch them fail.**

Run: `docker ps`, then `npx vitest run src/utils/planner/agent/run.test.ts`
Expected: FAIL in the first new test. The run is still unstamped, so the tempo session reads
'Easier', and the past session is not moved. The insert instead fails with 23505 and the run ends
`failed_retryable`.

- [ ] **Step 3: Wire the stamp and the earlier sessions in.** In `src/utils/planner/agent/run.ts`:

  1. Add the import `import { stampRunSessions } from './running-stamp'`.
  2. Replace the comment above step 5b's `await deps.runningCoach(...)` with:

```ts
        // 5b. The Running Coach stage (running plan spec §3). It syncs laps, reconciles the plan
        // and, from Wave 3, reviews runs. It never fails this run: the stage catches its own
        // errors, and a rejection is logged by name and ignored here (spec §3.3). Its summary
        // reaches the brief through running_reviews, which the loader reads (plan decision C12).
```

  3. Change `const { inputs, google, warnings } = loaded.context` to
     `const { inputs, google, warnings, earlierRunRows } = loaded.context`.
  4. Replace step 7's `const diff = diffPlan({...})` with:

```ts
        // Code holds the pen on runs: their title, notes and length come from the workout, after
        // validation (running plan spec §8, plan decision C10). `output` keeps the coach's words.
        const proposal = stampRunSessions(coach.plan.plan, inputs.running?.workouts ?? [])
        const diff = diffPlan({
            saved: inputs.planRows,
            earlier: earlierRunRows,
            proposal,
            commitments: commitmentSlots(inputs.profile.commitments, clock.today),
            clock,
        })
```

- [ ] **Step 4: Run the run suite.**

Run: `npx vitest run src/utils/planner/agent/run.test.ts`
Expected: PASS: every existing test plus the three new ones.

- [ ] **Step 5: Run the whole planner and running suites and the type check.**

Run: `npx vitest run src/utils/planner src/utils/running && npm run typecheck`
Expected: PASS; `tsc` clean.

- [ ] **Step 6: Commit.**

```bash
printf 'feat(planner): the Morning Coach places the running plan'"'"'s runs\n\nRunning plan spec §8: runs are stamped from their workouts before the diff,\nand a run whose session passed moves it (Wave 2c plan decisions C3, C10).\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/planner/agent/run.ts src/utils/planner/agent/run.test.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 9: Matching ruling 3a, revisited

**Files:**
- Modify: `src/utils/running/coach/reconcile.ts:336-350`
- Modify: `src/utils/running/coach/reconcile.test.ts`

**Interfaces:**
- Consumes: nothing new.
- Produces: `reconcile`'s week fallback with C11's eligibility rule. No signature changes.

- [ ] **Step 1: Write the failing test.** In `src/utils/running/coach/reconcile.test.ts`, directly
  after the test `does not let an earlier run take a workout linked to a session on a later date`,
  add:

```ts
        it('lets a later run take a workout whose session passed without it (Wave 2c plan decision C11)', () => {
            const out = reconcile(input({ today: '2026-11-27', activities: [run(3, '2026-11-26', 9.7)], sessions: [{ planned_date: '2026-11-24', running_workout_id: 'w4' }], runDates: ['2026-11-22', '2026-11-26'] }))
            expect(out.matches.map(m => m.workout_id)).toEqual(['w4'])
            expect(out.applied).toContainEqual({ step: 'match', garmin_activity_id: 3, workout_id: 'w4', via: 'week' })
        })
```

- [ ] **Step 2: Run it and watch it fail.**

Run: `npx vitest run src/utils/running/coach/reconcile.test.ts -t "session passed without it"`
Expected: FAIL. Under ruling 3a the run takes `w6`, the closest workout not linked elsewhere,
instead of `w4`.

- [ ] **Step 3: Revise the eligibility rule.** In `src/utils/running/coach/reconcile.ts`, in
  `reconcile`:

  1. In the comment above `const linkDates`, change "one promised to another day's session (D14:
     a link beats a closer distance)" to "one promised to a later day's session (D14, revised by
     Wave 2c's C11)".
  2. Replace the first line of `eligible` with:

```ts
        // C11 (Wave 2c): a link to a later day keeps a run from taking that workout through the week
        // fallback, so an extra run never takes a later run's place. A link to an earlier day does not:
        // that session passed without its run, and a later run in its week may be it.
        if (via === 'week' && (linkDates.get(workout.id) ?? []).some(d => d > run.date)) return false
```

- [ ] **Step 4: Run the reconcile suites.**

Run: `npx vitest run src/utils/running/coach`
Expected: PASS: the new test, the unchanged "earlier run" test, and every other reconcile and
stage test. `apply-reconcile.test.ts` needs the stack: check `docker ps`.

- [ ] **Step 5: Commit.**

```bash
printf 'fix(running): a run may take a workout whose session passed without it\n\nWave 2a carry-forward: ruling 3a revisited once the Morning Coach links\nevery run. A link to a later day still blocks the week fallback; a link to\nan earlier day no longer does (Wave 2c plan decision C11).\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/utils/running/coach/reconcile.ts src/utils/running/coach/reconcile.test.ts
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

---

### Task 10: The tab's day line, the README, and the full verification

**Files:**
- Modify: `src/app/plan/running/this-week.tsx`
- Modify: `src/app/plan/running/this-week.test.tsx`
- Modify: `README.md`

**Interfaces:**
- Consumes: `WorkoutView.scheduled`, `WorkoutView.status` (Wave 2b, unchanged).
- Produces: nothing new.

- [ ] **Step 1: Write the failing tests.** In `src/app/plan/running/this-week.test.tsx`:

  1. In the first test, replace `expect(screen.getAllByText('Not scheduled yet')).toHaveLength(2)`
     with `expect(screen.queryByText('Not scheduled yet')).toBeNull()`. Rows `a` (done) and `c`
     (missed) have no session, and row `b` has one.
  2. Add:

```ts
    it('says "Not scheduled yet" only of a planned run with no session (Wave 2c plan decision C15)', () => {
        render(<ThisWeek startsOn={null} workouts={[
            row({ id: 'a', status: 'planned' }),
            row({ id: 'b', slot: 2, status: 'completed', actual: '14.1 km · 5:44/km · 146 bpm' }),
            row({ id: 'c', slot: 3, status: 'completed', actual: '6 km · 5:50/km · 144 bpm', scheduled: 'Thu 26 Nov' }),
        ]} />)
        const [planned, doneEarly, done] = screen.getAllByRole('listitem')
        expect(within(planned).getByText('Not scheduled yet')).toBeInTheDocument()
        expect(within(doneEarly).queryByText('Not scheduled yet')).toBeNull()
        expect(within(done).getByText('Thu 26 Nov')).toBeInTheDocument()
    })
```

- [ ] **Step 2: Run them and watch them fail.**

Run: `npx vitest run src/app/plan/running/this-week.test.tsx`
Expected: FAIL. The done and missed rows still read "Not scheduled yet".

- [ ] **Step 3: Change the line.** In `src/app/plan/running/this-week.tsx`:

  1. Replace the sentence "Until Wave 2c no run is scheduled, so each reads "Not scheduled yet"."
     in the component's comment with: "A planned run with no session yet reads "Not scheduled
     yet"; a done or missed run whose session is gone shows no day (Wave 2c plan decision C15)."
  2. Inside `workouts.map(w => {`, after `const Icon = ICON[w.status]`, add:

```tsx
                        const day = w.scheduled ?? (w.status === 'planned' ? 'Not scheduled yet' : null)
```

  3. Replace
     `<span className="block text-xs text-muted-foreground">{w.scheduled ?? 'Not scheduled yet'}</span>`
     with:

```tsx
                                            {day && <span className="block text-xs text-muted-foreground">{day}</span>}
```

- [ ] **Step 4: Run the component suite.**

Run: `npx vitest run src/app/plan/running/this-week.test.tsx`
Expected: PASS.

- [ ] **Step 5: Update the README.** In `README.md`'s feature list:
  - Replace the Morning Coach line with: `- **Morning Coach (owner):** every morning after the watch
    syncs, rewrites the next seven days of the plan from Garmin readiness with Claude, places the
    running plan's runs on days (softening one to an easy run on a poor-readiness morning), keeps
    Google Calendar in step, and sends a push with the day's focus. **Re-plan now** on `/plan`
    runs it on demand.`
  - Append to the Running plan line: ` The Morning Coach schedules each run; the Running tab shows
    the day it is on.`

- [ ] **Step 6: Run the full verification.** The stack must be up (`docker ps`).

Run: `npm run lint && npm run typecheck && npm run test && npm run build`
Expected:
- lint and `tsc` are clean;
- every test passes (rerun the coach-card `runs Re-plan…` test in isolation if it alone fails);
- `next build` succeeds. It is the real proof of the server–client boundary; no prop changed
  shape, but the build must still pass.

- [ ] **Step 7: Check the tab in a browser at a phone viewport.** Run `npx supabase db reset` (the
  local stack only: the bare command never touches production). Then start `npm run dev:local`,
  never `npm run dev`. With Chrome DevTools MCP:
  - `emulate` a 360 × 780 viewport (`resize_page` does not change `innerWidth`);
  - sign in as `ada@arena.test` / `password123!`;
  - open `/plan?tab=running`.

  Confirm that in This week, a done or missed run shows no "Not scheduled yet" and a planned one
  does. There is no horizontal overflow. Close the page when done. If the browser will not start, an
  orphaned `chrome-devtools-mcp` process holds the profile lock: end it and retry.

- [ ] **Step 8: Commit.**

```bash
printf 'feat(running): only a planned run reads "Not scheduled yet"\n\nWave 2c plan decision C15: with the Morning Coach scheduling runs, a run\ndone early has its session cancelled. README: the Morning Coach places\nthe running plan'"'"'s runs.\n\nCo-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>\n' > "${TMPDIR:-/tmp}/msg.txt"
git add src/app/plan/running/this-week.tsx src/app/plan/running/this-week.test.tsx README.md
git commit -F "${TMPDIR:-/tmp}/msg.txt"
```

- [ ] **Step 9: Hand over.** Run `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
  Report to the controller:
  - every open failing review, if any;
  - that there is **no migration and no deploy step** (C17);
  - what the first production morning after the merge does when a `running_plans` row exists: the
    coach's existing unlinked run sessions in the window are cancelled, and the plan's linked runs
    replace them (C9).

  The controller opens the PR and writes the Wave 2c carry-forward memory.

---

## Spec coverage

| Spec | Task |
|---|---|
| §8 brief `running: { phase, environment, race_date, last_review, prescribed }` | 2, 3 |
| §8 `prescribed` lists every planned workout whose week overlaps the window | 3 (C4, C6 narrow it) |
| §8 `activity_type_id`: first type by name in `RUN` / `TREADMILL`; none → left out | 3 (C8) |
| §8 `fixed_date` is `race_date` for the race | 3, 4 |
| §8 weekly targets for RUN and TREADMILL dropped while a plan exists | 3 |
| §8 output: a plan item gains `running_workout_id: string \| null` | 1 (C14) |
| §8 validator rules 1–5 | 4 (C5, C6, C7) |
| §8 overlap and one-hard-a-day rules apply to runs | 4 (unchanged rules; a test proves a run counts toward the hard-session limit) |
| §8 prompt "Running plan" section | 7 |
| §8 apply: title, notes and duration from the workout; "Softened by your coach" | 5, 8 (C5, C10) |
| §8 diff by `running_workout_id`; a move is an update of `planned_date`; the calendar moves the event | 6, 8 (C3, C9) |
| §3.3 a failed running read: `running: null`, plan from the weekly targets | 2, 8 (C2) |
| §13 Morning Coach tests: validator rules, brief golden, diff by id with a date move, the overwrite | 3, 4, 5, 6, 8 |
| Wave 2a carry-forward: revisit matching ruling 3a | 9 (C11) |
| Wave 2b carry-forward: nothing on the tab changes | 10 (C15 is the one line) |
