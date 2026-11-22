# Running Plan — Wave 7: the third carry-forward — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear what Wave 6 carried forward, including every residual the spec still accepted (the
owner's decision, 2026-11-22):
- the calendar reconcile's pass B can no longer orphan an event it re-inserts, and its insert stamp
  needs a planned row;
- an event the planner inserted and no row holds is found and deleted;
- no process writes Garmin tokens back over a set another process has just rotated;
- a recreate whose first stamp fails can no longer leave a row "synced" on a deleted workout;
- after a spike of Garmin's calendar endpoint, a schedule call that loses its answer is looked up;
- the error-format rule in `persist-plan.ts`, five missing tests, `workout-sync.ts` split, and
  `generate.ts` tidied.

**Architecture:**
- **The watch (Task 1).** `workout-sync.ts` sheds its Garmin deletes to a new `watch-garmin.ts`, then
  gains `forget` from `watch-stamps.ts`: clear the row's ids compared on what the run read, else mark
  it stale.
- **Tokens (Task 2).** A new `token-persist.ts` remembers, per client, the tokens last read or
  written; all four savers write back only what a refresh changed.
- **The calendar (Task 3).** Pass B's writes compare on the event read; pass C's stamp needs
  `status = 'planned'`; inserted events carry a private tag, and a new `calendar-orphans.ts` sweeps
  tagged events no row holds.
- **Small items (Task 4).** `persist-plan.ts` messages, the fitness dialog's alert test, and
  `generate.ts` cosmetics.
- **The lost schedule answer (Task 5).** One read of Garmin's calendar month after a schedule call
  that fails or answers without an id. Only if Task 0's spike passes.
- **Task 0** is the spike, run by the controller with the owner. **Task 6** is the hand-over.

No migration, table, column, route, environment variable or dependency.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), `garmin-auth` 0.7, date-fns 4 and date-fns-tz, vitest with jsdom and
Testing Library. All of them are already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §10.2, **including the "Added by the Wave 7 plan" list, which this plan's commit adds**, and the
  Wave 5 and Wave 6 lists above it;
- §10.5;
- §14 item 7.

Also read the earlier decisions this plan cites:
- Wave 6's U2–U5: `docs/superpowers/plans/2026-11-22-running-plan-wave-6.md`;
- Wave 5's V3–V5: `docs/superpowers/plans/2026-11-22-running-plan-wave-5.md`;
- Wave 4's W2, W3 and W8: `docs/superpowers/plans/2026-11-22-running-plan-wave-4.md`;
- the Garmin spike, §6 and §7: `docs/superpowers/spikes/2026-11-19-running-plan-garmin.md`.

This plan's decisions are numbered **T1–T11**.

## Global Constraints

- Mobile first: 44 px touch targets (`h-11` / `min-h-11`), no horizontal overflow, checked at a
  phone viewport before desktop (AGENTS.md, spec §9). This wave changes no layout.
- Every user-facing string is English. Use "you", plain words, no exclamation marks. This wave adds
  exactly two (T9).
- Every new plan-model number lives in `src/utils/running/plan/constants.ts` (spec §6). This wave
  adds none. Its two new numbers are not plan-model numbers and live beside their only user (T4's
  grace period, T7's month base).
- Pure modules take rows and return values. Database reads and writes live in files whose names say
  so (`workout-sync.ts`, `watch-stamps.ts`, `plan-rows.ts`, `calendar-sync.ts`, `calendar-orphans.ts`).
- Every write names `user_id` and runs under the caller's session. A database error becomes
  `'<table> <step>: <code>'` and is never logged with a payload (spec §12.8; AGENTS.md multi-user
  rules 2, 3 and 8).
- Nothing logged contains a Garmin payload, a token, laps, HR or a brief. Only a step name, a status
  code, or a workout's id.
- Garmin calls are sequential, never parallel. `GarminClient` refreshes on a 401 inside each request,
  with no lock.
- This wave adds no migration. **No agent touches the linked production project.** Task 0 is the one
  step that reads production, run by the controller with the owner's explicit yes, never by an agent.
- No `any`. No new dependency. Files stay under ~300 lines; a file over that is split.
- Every touched file is UTF-8, written with the Write or Edit tools, never PowerShell
  `Set-Content`/`Out-File`. Before each commit, check every touched file:
  `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- Tests sit next to the source as `*.test.ts(x)`. Integration tests against the local stack
  self-skip when it is down (`checkStackIsUp`). Before trusting a green run, check that `docker ps`
  lists `supabase_db_Sport-tracker`. **A suite that skipped has proved nothing.**
- Commits: at least one per task, the message ending with the attribution line the session gives.
  Never `--no-verify`.
- **C: is nearly full on this machine** (8 GB free on 2026-11-22). Before the first test run of each
  task, check `df -h /c`. Below 2 GB free, stop and report: tests, builds, Docker and roborev all
  fail with ENOSPC.

## The gate before any implementation

**roborev reviews this plan before anything else runs** (AGENTS.md, "Multi-agent wave workflow",
rule 2):
1. The controller commits this plan on branch `running-plan-wave-7`, which starts at `main`
   (`245d0bc`). The same commit carries the spec's updates (§10.2, §10.5, §14).
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **If it has findings, stop and report them to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 0 start, with the owner.
5. Before dispatching Task 1, measure the machine (rule 1): the per-call shell floor, `docker ps`,
   `roborev status`, `df -h /c`.
6. **Tasks 1–6 are sequential, one implementation agent at a time.** Tasks 1, 2, 3 and 5 run
   integration suites against the one local database, and Tasks 1, 2 and 5 edit the same files.
   Task 0 finishes, its throwaway route deleted, before Task 1 is dispatched, so no agent can commit it.

## Merge order

Nothing is pending: Waves 5 and 6 are merged (#44, #45). This wave's PR follows Task 6. No migration,
so nothing goes to production.

## Decisions this plan makes

The spec is binding. Where it is silent, ambiguous, or contradicted by the code, this plan decides.
Code comments cite these numbers.

- **T1 — Scope.** Everything Wave 6 carried forward (memory note "Running plan Wave 6
  carry-forward"), and every residual the spec still accepted: the owner chose all four on
  2026-11-22, and chose a spike before V5's fix.

  | Carried from | Item | Task |
  |---|---|---|
  | Wave 6 | `workout-sync.ts` is 296 lines; the next edit splits it first (T8) | 1 |
  | Wave 6, accepted | a recreate's first stamp that fails inside the U2 race leaves the row "synced" on a deleted workout (T6) | 1 |
  | Wave 6, missing test | a removal whose clear fails, as opposed to matching no row (U3) | 1 |
  | Wave 6, accepted | token rotation: a run that never refreshed writes stale tokens back (T5) | 2 |
  | *found while planning* | the morning sync, the lap sync and the coach stage do the same, the other way round (T5) | 2 |
  | Wave 6, accepted | the calendar's pass B 404 clear is not compare-and-set (T2) | 3 |
  | *found while planning* | pass C stamps an event onto a row retired meanwhile that survives as cancelled for its watch workout (T3) | 3 |
  | Wave 6, accepted | a U5 withdrawal that fails orphans its event (T4) | 3 |
  | *found while planning* | a process that dies between an insert and its stamp leaves a duplicate event (T4) | 3 |
  | Wave 6, missing tests | pass A's event-id compare; a U5 withdrawal that fails (T10) | 3 |
  | Wave 6 | `persist-plan.ts` returns raw Supabase messages (T9) | 4 |
  | Wave 6, missing test | the fitness dialog's alert keeps its node (T10) | 4 |
  | Wave 6 | cosmetics in `generate.ts` (T11) | 4 |
  | Wave 4, accepted (V5) | a schedule call that fails or answers without an id may orphan an entry (T7) | 0, 5 |
  | Wave 4 | the owner's live checks: step notes, pace bounds' order, the half's race step, the home screen | owner, after merge |

- **T2 — Pass B compares on the event it read.** Two calendar runs can overlap on an event deleted
  by hand. Run X's PATCH answers 404; X clears the id, inserts a new event and stamps it. Run Y's
  PATCH also answers 404, and its clear, by id alone, erased X's stamp, orphaning X's event; Y then
  inserted a duplicate.
  - Both pass-B writes now land only while the row still holds the event this run read: the
    synced stamp after a PATCH, and the clear after a 404 or 410.
  - A clear that matches no row means another run has taken the row over. The session counts as
    skipped and is not queued for insert.
  - A stamp after a PATCH that matches no row counts as skipped, not updated. (Its event can only
    have gone meanwhile; nothing is left to withdraw.)
- **T3 — Pass C's stamp needs a planned row.** U5's stamp compares on `google_event_id IS NULL`. A
  session retired while its event was being inserted, still holding a watch workout, survives as
  cancelled, with no event, so the stamp matched, and the event stayed until the next calendar run.
  The stamp now also requires `status = 'planned'`; a retired row loses it, and U5's existing path
  deletes the event at once.
- **T4 — Tagged events and the orphan sweep.**
  - **The tag.** Every event `insertCalendarEvent` creates carries
    `extendedProperties.private.sportTracker = 'planned-session'` (`PLAN_EVENT_TAG`).
    `insertCalendarEvent` has one caller, the calendar reconcile, so every tagged event is a planned
    session's.
  - **The sweep.** A new `sweepOrphanEvents` runs in pass A, after `sweepRetiredRows`.
    - It lists the tagged events from the start of today, in the user's zone.
    - It skips any event younger than `ORPHAN_GRACE_MINUTES` (10): that could be another run's insert
      whose stamp has not landed yet. The planner route's `maxDuration` is 300 s, so no run lasts 10
      minutes.
    - It reads which of the rest a row of the user holds (any status, any date), and deletes every
      other one. A 404 or 410 counts as gone.
    - What it deletes counts in `deleted`. A failure stops the run, like every Google failure.
  - **Why a tag.** The other fixes for a failed U5 withdrawal (retrying the delete, recording the
    orphan in a table) leave the crash between an insert and its stamp uncovered, and the second
    needs a migration. The sweep covers both, needs no schema, and decides on rows as they are.
  - **Where the grace period lives.** In `calendar-orphans.ts`, beside its only user: it belongs to
    the Planner 2.0 calendar reconcile, which every user runs, not to the running plan's model, so
    `src/utils/running/plan/constants.ts` is the wrong home.
  - **Not covered, and accepted** (spec §10.2): events inserted before Wave 7 carry no tag; one
    Google calendar is assumed to belong to one app account.
- **T5 — Tokens are written back only when refreshed.**
  - **The hazard.** A process that never refreshed writes its tokens back over a set another process
    rotated meanwhile. If Garmin retires a used refresh token, the stored set is then dead, and the
    owner has to re-run `scripts/garmin-login.py`.
  - **Where it happens.** Four places save unconditionally: `syncGarmin`'s `persistTokens`, `syncLaps`
    (when `persistTokens` is not false), the Running Coach stage's `finally`, and the watch reconcile.
    Wave 6 named the watch reconcile only. The morning sync can do the same to a manual save's
    refresh, so the fix covers all four, as one rule.
  - **The rule.** `token-persist.ts` keeps, per `GarminClient` (a `WeakMap`), the tokens it last read
    from or wrote to the database. `saveIfRefreshed(store, client)` writes only when the client's
    `di_token` or `di_refresh_token` differ from that record, then records them. A client
    `token-persist.ts` did not create (`new GarminClient()` in a test, or a script) has no record and
    is always saved: today's behaviour, so no existing test changes meaning.
  - **Both production entry points** build their client with `clientFromStored(tokens)`: `syncGarmin`
    and the watch reconcile without a caller's client. The morning job's later savers (lap sync,
    coach stage, watch) reuse `syncGarmin`'s client, so they skip once it has saved.
- **T6 — A recreate's failed first stamp forgets.**
  - **The race.** Run A has stamped `{W, null}` and is scheduling W as S. This run reads
    `{W, null, never synced}`, a recreate, and deletes W. Its first stamp fails with a database error
    (it does not match and lose). U3 then marked the row stale on W, which changes nothing:
    `garmin_synced_at` is already null. A's second stamp, compared on `{W, null}`, then lands. The
    row says synced on a deleted workout, and the session is off the watch.
  - **`forget(row)`** (in `watch-stamps.ts`) clears the row's ids, compared on the workout and the
    entry this run read. Only when that matches no row does it mark the row stale, as U3 did.
  - **Why it closes the race.** Once the ids are cleared, A's second stamp matches no row, and A
    withdraws S (V3).
  - **The other cases are unchanged.** A first stamp that is LOST meets a row that has already
    changed, so forget's clear is LOST too, and it marks stale exactly as before. A first stamp
    whose error hides a commit has written this run's fresh workout. The clear and the mark both
    miss, and the next run recreates the row (the fresh workout answers 404, gone).
  - **A removal's write is the same step** ("clear, else mark stale"), so the removal loop calls
    `forget` too. Its behaviour does not change.
- **T7 — A lost schedule answer is looked up (gated on Task 0).** A schedule call that throws, or
  answers without `workoutScheduleId`, may have made an entry no row knows. W2 found such an entry
  errors on Garmin Connect's home screen.
  - After such a call, `findScheduleEntry(garmin, workoutId, date)` reads Garmin's calendar month once.
  - **Exactly one entry** of type workout, for this workout, on this date: the send carries on to its
    second stamp with that id, as if the call had answered. The workout is fresh, so any entry for it
    is this run's.
  - **None, more than one, or an unreadable calendar:** the run reports the call's own failure,
    exactly as today. The row keeps `{W, null}`, and the next run recreates it.
  - Task 0 fixes the path, the month base and the field names. **If Task 0 fails, Task 5 is
    documentation only and V5 stays accepted.**
- **T8 — `workout-sync.ts` splits before it is edited.** `isGone`, `removeFromGarmin` and `withdraw`
  move unchanged to `src/utils/garmin/watch-garmin.ts`, as plain functions taking the client. The
  move is its own commit, with the suite green before and after. Task 5's `findScheduleEntry` joins
  them.
- **T9 — `persist-plan.ts` follows the error-format rule.**
  - **What leaves:** the raw `typesError.message` and `insertError.message`.
  - **What the user sees:** "Could not check your activities. Try again." and "Could not save your
    new plan. Try again."
  - **What is logged:** `'activity_types read: <code>'` and `'planned_sessions insert: <code>'`,
    after the prefix `Plan save failed:`, matching how the watch refresh logs.
- **T10 — The missing tests.** Each goes next to the code it covers:
  - a recreate whose first stamp fails (Task 1, with T6);
  - a removal whose clear fails (Task 1; it already passes);
  - pass A's event-id compare (Task 3; it already passes);
  - a U5 withdrawal that fails (Task 3, then healed by T4);
  - the fitness dialog's alert holding its text in the node it mounted with (Task 4; it already
    passes).
- **T11 — `generate.ts` cosmetics.** The two doubled blank lines go; the header comment is rewritten
  so it says plainly that the lead-in is drafted, never checked; the long `checkPlanInvariants` call
  is wrapped. No behaviour change.

---

### Task 0: Spike — Garmin's calendar endpoint (T7's gate)

**Run by the controller with the owner, never by an agent.** It reads production. Nothing from it
is committed except the findings note and a synthetic fixture.

**Files:**
- Create, throwaway, **never committed**: `src/app/api/spike/garmin-calendar/route.ts`
- Create: `docs/superpowers/spikes/<date>-garmin-calendar.md` (the run's date)
- Create, only if the spike passes: `src/utils/garmin/__fixtures__/calendar-month.json`

**Interfaces:**
- Produces, for Task 5: the calendar path, the month base (0 or 1), and the names of the items'
  type, schedule id, workout id and date fields, or a verdict that the endpoint does not serve.

- [ ] **Step 1: Ask the owner**

Ask for an explicit yes to:
- run a local dev server against **production**, as `npm run dev` does;
- have the owner sign in on `http://localhost:3000` and open one probe URL;
- read the owner's own `planned_sessions` rows that hold a `garmin_schedule_id`, and their Garmin
  calendar months.

The probe writes nothing to Garmin. It writes the Garmin tokens back only if a refresh rotated them.
Without a yes, stop: Task 5 is documentation only.

- [ ] **Step 2: Write the throwaway route**

Create `src/app/api/spike/garmin-calendar/route.ts`:

```ts
// THROWAWAY (running plan Wave 7, Task 0). Never committed; deleted at the end of the task.
import { NextResponse } from 'next/server'
import { writeFileSync } from 'node:fs'
import { GarminClient } from 'garmin-auth/client'
import accepted from '@/utils/garmin/__fixtures__/workout-accepted.json'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { createClient } from '@/utils/supabase/server'

type Item = Record<string, unknown>
type Target = { date: string; workoutId: number; scheduleId: number }

/** A value's shape, never the value: a date keeps its pattern, anything else its type. */
function shape(value: unknown): string {
    if (typeof value === 'string') return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.replace(/\d/g, '9') : 'string'
    return Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value
}

async function probeMonth(client: GarminClient, ym: string, targets: Target[]) {
    const [year, month] = ym.split('-').map(Number)
    const results: Record<string, unknown>[] = []
    for (const base of [0, 1]) {
        const out: Record<string, unknown> = { month: ym.slice(5), base }
        try {
            const body = await client.connectapi<Record<string, unknown>>(`/calendar-service/year/${year}/month/${month - 1 + base}`)
            out.topKeys = Object.keys(body ?? {}).sort()
            const items = (Array.isArray(body?.calendarItems) ? body.calendarItems : []) as Item[]
            out.items = items.length
            out.itemTypes = [...new Set(items.map(i => String(i.itemType)))].sort()
            const workouts = items.filter(i => i.itemType === 'workout')
            const keys = [...new Set(workouts.flatMap(i => Object.keys(i)))].sort()
            out.workoutItemShapes = Object.fromEntries(keys.map(k => [k, shape(workouts.find(i => k in i)?.[k])]))
            out.workoutItemsInMonth = workouts.filter(i => typeof i.date === 'string' && i.date.startsWith(ym)).length
            out.targets = targets.length
            out.matchedById = targets.filter(t => workouts.some(i => i.id === t.scheduleId)).length
            out.matchedByIdAndWorkout = targets.filter(t => workouts.some(i => i.id === t.scheduleId && i.workoutId === t.workoutId)).length
            out.matchedAll = targets.filter(t => workouts.some(i => i.id === t.scheduleId && i.workoutId === t.workoutId && i.date === t.date)).length
        } catch (err) {
            out.error = err instanceof Error ? err.message : 'unknown'
        }
        results.push(out)
    }
    return results
}

export async function GET(request: Request) {
    const supabase = await createClient()
    const { data: auth } = await supabase.auth.getUser()
    if (!auth.user) return NextResponse.json({ error: 'sign in first' }, { status: 401 })
    const userId = auth.user.id
    const store = new SupabaseTokenStore(supabase, userId)
    const stored = await store.load()
    if (!stored) return NextResponse.json({ error: 'no Garmin tokens' }, { status: 409 })
    const client = new GarminClient()
    client.loads(stored)
    const before = `${client.di_token}\n${client.di_refresh_token}`
    const report: Record<string, unknown> = {}

    if (new URL(request.url).searchParams.get('write') === '1') {
        // The fallback, only with the owner's second yes: one workout, scheduled tomorrow, looked up, then deleted.
        const tomorrow = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10)
        const created = await client.post<{ workoutId?: number }>('/workout-service/workout', { ...accepted, workoutName: 'ST · spike probe' })
        const workoutId = created?.workoutId as number
        const scheduled = await client.post<{ workoutScheduleId?: number }>(`/workout-service/schedule/${workoutId}`, { date: tomorrow })
        const scheduleId = scheduled?.workoutScheduleId as number
        try {
            report.mode = 'write'
            report.probes = await probeMonth(client, tomorrow.slice(0, 7), [{ date: tomorrow, workoutId, scheduleId }])
        } finally {
            await client.delete(`/workout-service/schedule/${scheduleId}`)
            await client.delete(`/workout-service/workout/${workoutId}`)
        }
    } else {
        const { data, error } = await supabase.from('planned_sessions')
            .select('planned_date, garmin_workout_id, garmin_schedule_id')
            .eq('user_id', userId).not('garmin_schedule_id', 'is', null)
        if (error) return NextResponse.json({ error: `planned_sessions read: ${error.code}` }, { status: 500 })
        const targets: Target[] = (data ?? []).map(r => ({
            date: r.planned_date as string, workoutId: Number(r.garmin_workout_id), scheduleId: Number(r.garmin_schedule_id),
        }))
        report.mode = 'read'
        report.rowsWithEntry = targets.length
        const probes: unknown[] = []
        for (const ym of [...new Set(targets.map(t => t.date.slice(0, 7)))]) {
            probes.push(...await probeMonth(client, ym, targets.filter(t => t.date.startsWith(ym))))
        }
        report.probes = probes
    }

    // A refresh may have rotated the tokens: written back only then (the rule T5 makes permanent).
    report.refreshed = `${client.di_token}\n${client.di_refresh_token}` !== before
    if (report.refreshed) await store.save(client.dumps())
    if (process.env.SPIKE_OUT) writeFileSync(process.env.SPIKE_OUT, JSON.stringify(report, null, 2))
    return NextResponse.json(report)
}
```

The report holds counts, key names, types and date patterns. It holds no id, no title and no value.

- [ ] **Step 3: Run it**

Start the dev server **against production** in the background, writing the report to the scratchpad:

```bash
SPIKE_OUT="<scratchpad>/garmin-calendar.json" npm run dev
```

Ask the owner to sign in at `http://localhost:3000/login`, then open
`http://localhost:3000/api/spike/garmin-calendar`. Read the report from `SPIKE_OUT`.

- [ ] **Step 4: Judge it**

The spike **passes** when, for every month probed, one base (call it B) answers with:
- `itemTypes` including `workout`;
- `workoutItemShapes` having a numeric `id`, a numeric `workoutId` and a `date` of pattern
  `9999-99-99`;
- `matchedAll` equal to `targets`.

The other base must not also match: if both do, B is ambiguous and the spike fails.

**If `rowsWithEntry` is 0,** no session is on the watch, and the read proves nothing. Ask the owner
for a second, separate yes to the write fallback: one workout, scheduled for tomorrow, looked up,
then its entry and the workout deleted. Then open `http://localhost:3000/api/spike/garmin-calendar?write=1`.
The same rule judges that report, with `targets` equal to 1. Without that yes, the spike fails.

If the field names differ from `id`, `workoutId`, `date`, `itemType`, and an equivalent field
clearly carries each (for example `scheduleId`), the spike still passes: record the real names.
Task 5 uses them.

- [ ] **Step 5: Clean up**

Stop the dev server. Delete `src/app/api/spike/`. Run `git status`: only the files below may appear.

- [ ] **Step 6: Record the findings**

Write `docs/superpowers/spikes/<date>-garmin-calendar.md`. Like the 2026-11-19 note, it holds shapes,
paths, names and counts, never ids or values. It records:
- the verdict;
- the path, and the month base B;
- the item fields (type, schedule id, workout id, date) and the date's format;
- the match counts, and whether `?write=1` was used;
- whether a refresh rotated the tokens;
- one caveat: the probe ran from the owner's machine, not Vercel. Its host and auth are the ones the
  2026-11-19 spike reached from Vercel.

If it passes, also create `src/utils/garmin/__fixtures__/calendar-month.json`: a synthetic month in
the recorded shape, built from the recorded keys with invented ids (1001, 1002, 2001) and invented
dates. Give it two workout items and one item of another type the report saw, if it saw one.

```bash
f=docs/superpowers/spikes/<date>-garmin-calendar.md
iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"
git add "$f" src/utils/garmin/__fixtures__/calendar-month.json   # the fixture only if it exists
git commit -m "docs(spike): what Garmin's calendar endpoint serves (running plan Wave 7, Task 0)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 1: The watch — the split and forget (T8, T6)

**Files:**
- Create: `src/utils/garmin/watch-garmin.ts`
- Modify: `src/utils/garmin/workout-sync.ts`
- Modify: `src/utils/garmin/watch-stamps.ts`
- Test: `src/utils/garmin/workout-sync.test.ts` (two new tests, after
  `'marks a row stale when its removal finds it changed…'`)

**Interfaces:**
- Consumes: `LOST`, `watchStamps` from `./watch-stamps`; `WatchRow` from `./watch-plan`.
- Produces, in `src/utils/garmin/watch-garmin.ts`:
  - `removeFromGarmin(garmin: GarminClient, row: Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id'>): Promise<string | null>`
  - `withdraw(garmin: GarminClient, workoutId: number, scheduleId: number | null): Promise<void>`
- Produces, from `watchStamps(supabase, userId)`: `stampSent` and `markStale` (unchanged), and
  `forget(row: WatchRow): Promise<string | null>`. `clearStamp` is no longer returned: `forget` is
  its only caller. Task 5 adds `findScheduleEntry` to `watch-garmin.ts`.

- [ ] **Step 1: Check the suite is green before the move**

Check `docker ps` lists `supabase_db_Sport-tracker` and `df -h /c` shows at least 2 GB free. Run:

```bash
npx vitest run src/utils/garmin/workout-sync.test.ts
```

Expected: every test passes, none skipped.

- [ ] **Step 2: Move the Garmin deletes (T8)**

Create `src/utils/garmin/watch-garmin.ts`:

```ts
import type { GarminClient } from 'garmin-auth/client'
import { errorStatus } from './client'
import type { WatchRow } from './watch-plan'

/**
 * The watch reconcile's calls that take things off the owner's Garmin account (running plan spec §10.2;
 * Wave 4 W2). Split out of workout-sync.ts by the Wave 7 plan (T8). Calls are sequential, and nothing here
 * logs a payload or a token: a step and a status at most.
 */

/** A connectapi 404 means the workout or the entry is gone already; a 404 from the token refresh says nothing about it. */
const isGone = (err: unknown) => err instanceof Error && err.message.startsWith('connectapi ') && errorStatus(err) === '404'

/** W2: the schedule entry first, then the workout. A 404 on either is already gone. Null, or the step and status that failed. */
export async function removeFromGarmin(
    garmin: GarminClient,
    row: Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id'>,
): Promise<string | null> {
    if (row.garmin_schedule_id !== null) {
        try {
            await garmin.delete(`/workout-service/schedule/${row.garmin_schedule_id}`)
        } catch (err) {
            if (!isGone(err)) return `watch unschedule: ${errorStatus(err)}`
        }
    }
    try {
        await garmin.delete(`/workout-service/workout/${row.garmin_workout_id}`)
    } catch (err) {
        if (!isGone(err)) return `watch delete: ${errorStatus(err)}`
    }
    return null
}

/**
 * Best effort, W2's order: take what a send just put on Garmin back off it, because no row will ever
 * find it. Its session is gone, another run owns the row (V3), or the stamp failed (V4). Failures are
 * ignored; the account's own workout list still shows the workout.
 */
export async function withdraw(garmin: GarminClient, workoutId: number, scheduleId: number | null): Promise<void> {
    if (scheduleId !== null) {
        try {
            await garmin.delete(`/workout-service/schedule/${scheduleId}`)
        } catch {
            // Ignored, as above.
        }
    }
    try {
        await garmin.delete(`/workout-service/workout/${workoutId}`)
    } catch {
        // Ignored, as above.
    }
}
```

In `src/utils/garmin/workout-sync.ts`:
1. Delete the `isGone` constant and its doc comment (the two lines under `const SKIPPED = …`).
2. Delete the `removeFromGarmin` closure (the block starting `/** W2: the schedule entry first, then
   the workout. A 404 on either is already gone. */`).
3. Delete the `withdraw` closure (the block starting `/** Best effort, W2's order: …`).
4. Add `import { removeFromGarmin, withdraw } from './watch-garmin'` after the `./watch-plan` import.
5. Replace each call: `removeFromGarmin(row)` becomes `removeFromGarmin(garmin, row)` (twice), and
   `withdraw(workoutId, …)` becomes `withdraw(garmin, workoutId, …)` (twice).
6. `errorStatus` is still used by `send`, so its import stays.

- [ ] **Step 3: Check the move changed nothing**

```bash
npx vitest run src/utils/garmin/workout-sync.test.ts
npx tsc --noEmit
```

Expected: every test passes, none skipped; tsc clean.

- [ ] **Step 4: Commit the move**

```bash
for f in src/utils/garmin/watch-garmin.ts src/utils/garmin/workout-sync.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-garmin.ts src/utils/garmin/workout-sync.ts
git commit -m "refactor(watch): the Garmin deletes move to watch-garmin.ts, unchanged (running plan Wave 7 T8)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: Write the two tests**

In `src/utils/garmin/workout-sync.test.ts`, after the test
`'marks a row stale when its removal finds it changed, so a switch turned back on sends the session again (U3)'`,
add:

```ts
    it("forgets the workout a recreate deleted when its first stamp fails, so another run's second stamp cannot land on it (T6)", async () => {
        // Run A has stamped {777, no entry} and scheduled 777 as entry 778; its second stamp is still on its way.
        garmin.seed(777, 778, '2026-11-24')
        const id = await addRun('2026-11-24', { garmin_workout_id: 777, garmin_schedule_id: null })

        // This run reads {777, no entry, never synced}: a recreate. It deletes 777, and its first stamp fails.
        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 1), userId, { today: TODAY, client: newClient() }))
            .toEqual({ status: 'error', message: 'planned_sessions stamp: XX000', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.workouts.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })

        // A's second stamp compares on {777, no entry}. It matches no row now, so A withdraws 778 (V3).
        const { data: stamped, error } = await admin.from('planned_sessions')
            .update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: new Date().toISOString() })
            .eq('id', id).eq('garmin_workout_id', 777).is('garmin_schedule_id', null)
            .select('id')
        expect(error).toBeNull()
        expect(stamped).toEqual([])
        garmin.schedules.delete(778)

        // The next run sends the session afresh.
        expect(await sync()).toMatchObject({ status: 'synced', created: 1 })
        const sent = (await row(id))!
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('marks a row stale when its removal cannot clear it, and reports the error; the next run removes it (U3)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const sent = (await row(id))!
        await setSending(false)

        // The first planned_sessions update is the removal's clear.
        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 1), userId, { today: TODAY, client: newClient() }))
            .toEqual({ status: 'error', message: 'planned_sessions stamp: XX000', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({
            garmin_workout_id: sent.garmin_workout_id, garmin_schedule_id: sent.garmin_schedule_id, garmin_synced_at: null,
        })

        // Both answer 404, which counts as gone (W2), and the ids are cleared.
        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null })
    })
```

- [ ] **Step 6: Run them**

```bash
npx vitest run src/utils/garmin/workout-sync.test.ts -t "T6|cannot clear it"
```

Expected:
- the T6 test **fails**: the row still holds 777 after the first run (U3's stale mark changes
  nothing there);
- the U3 test **passes**: it pins behaviour that `forget` must keep.

- [ ] **Step 7: Add `forget` (T6)**

Replace the whole of `src/utils/garmin/watch-stamps.ts` with:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WatchRow } from './watch-plan'

/**
 * The watch reconcile's row writes (running plan spec §10.2). Nothing locks two reconciles apart (the
 * switch, a morning run, a Re-plan), so every write of a row's Garmin ids is compare-and-set (Wave 5 V3).
 * Split out of workout-sync.ts by the Wave 6 plan, which added the entry compare (U2) and the stale mark
 * (U3); the Wave 7 plan added forget (T6). A stamp resolves to null when it landed, LOST when it matched
 * no row, or an error string carrying a step and a code, never a row.
 */

export type Bookkeeping = Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id' | 'garmin_synced_at'>
/** What a write expects the row to hold (V3, U2): a workout and a schedule entry, either of them null. */
export type Held = { workout: number | null; schedule: number | null }

/** A write matched no row: the manual planner deleted the session mid-run, or another run stamped it first (V3). */
export const LOST = Symbol('lost')
const CLEARED: Bookkeeping = { garmin_workout_id: null, garmin_schedule_id: null, garmin_synced_at: null }

export function watchStamps(supabase: SupabaseClient, userId: string) {
    /** An update of the row `id`, filtered to land only while the row still holds `held`. */
    const whileHolding = (id: string, held: Held, fields: Bookkeeping) => {
        const update = supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
        const byWorkout = held.workout === null ? update.is('garmin_workout_id', null) : update.eq('garmin_workout_id', held.workout)
        return held.schedule === null ? byWorkout.is('garmin_schedule_id', null) : byWorkout.eq('garmin_schedule_id', held.schedule)
    }
    const outcome = async (query: ReturnType<typeof whileHolding>): Promise<string | typeof LOST | null> => {
        const { data, error } = await query.select('id')
        if (error) return `planned_sessions stamp: ${error.code}`
        return !data || data.length === 0 ? LOST : null
    }

    /**
     * U3: the caller has deleted `workoutId` from Garmin and could not record it on the row: its write
     * matched no row, failed, or may have committed with its answer lost. While the row still holds the
     * workout it is marked stale, so the next run recreates or removes it (the workout's delete then answers
     * 404, which counts as gone). Compared on the workout, so a row another run has re-stamped is left
     * alone. The updated_at trigger ignores garmin_synced_at (§10.6), so nothing else moves.
     */
    const markStale = async (id: string, workoutId: number): Promise<string | null> => {
        const { error } = await supabase.from('planned_sessions').update({ garmin_synced_at: null })
            .eq('id', id).eq('user_id', userId).eq('garmin_workout_id', workoutId)
        return error ? `planned_sessions stale: ${error.code}` : null
    }

    return {
        /**
         * A send's stamp, written only while the row still holds `held`: what this run read (nothing, for a
         * create; U2: a recreate's old workout and entry), or the workout it has just created **and a null entry** (the
         * second stamp compares on both).
         */
        stampSent: (id: string, held: Held, fields: Bookkeeping) => outcome(whileHolding(id, held, fields)),

        markStale,

        /**
         * T6: the caller has deleted `row`'s workout, and its entry if it held one, from Garmin. The row's ids
         * are cleared only while it still holds both as the caller read them (Wave 5, final review): otherwise
         * another run's second stamp, {W, S}, landing meanwhile, would be cleared with it, and S orphaned.
         * Once cleared, a second stamp still on its way, compared on {W, null}, matches no row and withdraws
         * its own entry. A row that has changed is marked stale instead (U3), so the next run puts it right.
         * Resolves to null, or to the errors met, joined; never LOST.
         */
        forget: async (row: WatchRow): Promise<string | null> => {
            const cleared = await outcome(whileHolding(row.id, { workout: row.garmin_workout_id, schedule: row.garmin_schedule_id }, CLEARED))
            if (cleared === null) return null
            const stale = await markStale(row.id, row.garmin_workout_id!)
            if (cleared === LOST) return stale
            return stale ? `${cleared}; ${stale}` : cleared
        },
    }
}
```

Then run `grep -rn "clearStamp" src`. Expected: matches only in `src/utils/garmin/workout-sync.ts`,
which the next step replaces.

- [ ] **Step 8: Use `forget` in the reconcile**

In `src/utils/garmin/workout-sync.ts`:

1. Change `const { stampSent, clearStamp, markStale } = watchStamps(supabase, userId)` to
   `const { stampSent, markStale, forget } = watchStamps(supabase, userId)`.

2. In `send`, replace this block:

```ts
        if (first !== null) {
            await withdraw(garmin, workoutId, null)
            // U3: a recreate has already deleted the row's old workout, and the row may say synced on it now.
            const stale = row.garmin_workout_id === null ? null : await markStale(row.id, row.garmin_workout_id)
            if (first === LOST) return stale ?? SKIPPED
            return stale ? `${first}; ${stale}` : first
        }
```

with:

```ts
        if (first !== null) {
            await withdraw(garmin, workoutId, null)
            // T6: a recreate has already deleted the row's old workout and entry. Forgetting them makes a second stamp
            // another run still has on its way, compared on that workout, lose; a row changed meanwhile is marked stale (U3).
            const forgotten = row.garmin_workout_id === null ? null : await forget(row)
            if (first === LOST) return forgotten ?? SKIPPED
            return forgotten ? `${first}; ${forgotten}` : first
        }
```

3. In `passes`, replace the removal loop's body after `if (problem) return fail(problem)`:

```ts
            // V3: the ids are cleared only while the row still holds the workout just removed and the entry read
            // with it (Wave 5, final review). A row another run has stamped since stays tracked, and a later run
            // removes it; U3 marks it stale meanwhile.
            const cleared = await clearStamp(row)
            if (cleared !== null) {
                const stale = await markStale(row.id, row.garmin_workout_id!)
                if (cleared !== LOST) return fail(stale ? `${cleared}; ${stale}` : cleared)
                if (stale) return fail(stale)
            }
            counts.removed += 1
```

with:

```ts
            // V3, T6: the ids are cleared only while the row still holds the workout just removed and the entry
            // read with it (Wave 5, final review). A row another run has stamped since stays tracked, marked stale
            // (U3), and a later run removes it.
            const forgotten = await forget(row)
            if (forgotten) return fail(forgotten)
            counts.removed += 1
```

4. In `send`'s doc comment, replace the sentence
   `U3 then marks stale a row that may still hold a workout this run has deleted.` with
   `A recreate whose first stamp fails forgets the workout it deleted (T6); a failed second stamp marks the row stale (U3).`

5. In the file's header comment, replace the two lines

```
 * A run that has deleted a workout and cannot record it on the row marks the row stale, so the next
 * run puts it right (Wave 6 U3); a recreate's first stamp compares on the schedule entry too (U2).
```

with

```
 * A run that has deleted a workout clears the row's ids while the row still holds what it read, and
 * otherwise marks the row stale, so the next run puts it right (Wave 6 U3, Wave 7 T6); a recreate's
 * first stamp compares on the schedule entry too (U2). The Garmin deletes are in watch-garmin.ts and
 * the row writes in watch-stamps.ts.
```

6. `markStale` is still used by the second stamp's failure. `LOST` is still used. Leave both imports.

- [ ] **Step 9: Run the watch suite and the checks**

```bash
npx vitest run src/utils/garmin/
npx tsc --noEmit
npm run lint
wc -l src/utils/garmin/workout-sync.ts src/utils/garmin/watch-stamps.ts src/utils/garmin/watch-garmin.ts
```

Expected: every test passes, none skipped (the two new ones included); tsc clean; lint 0 errors;
`workout-sync.ts` at about 255 lines, every file under 300.

- [ ] **Step 10: Commit**

```bash
for f in src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(watch): a recreate whose first stamp fails forgets the workout it deleted (running plan Wave 7 T6)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Tokens are written back only when refreshed (T5)

**Files:**
- Create: `src/utils/garmin/token-persist.ts`, `src/utils/garmin/token-persist.test.ts`
- Modify: `src/utils/garmin/sync.ts` (the client and `persistTokens`, around lines 116–127)
- Modify: `src/utils/garmin/laps.ts` (the save, around lines 115–122)
- Modify: `src/utils/running/coach/run.ts` (the `finally`, around lines 220–228)
- Modify: `src/utils/garmin/workout-sync.ts` (the client, the token save, the header)
- Test: `src/utils/garmin/workout-sync.test.ts`, `src/utils/garmin/sync.test.ts`,
  `src/utils/running/coach/run.test.ts`

**Interfaces:**
- Consumes: `SupabaseTokenStore` (`save(tokens: string | Record<string, unknown>): Promise<void>`,
  throws `garmin_credentials write failed: <code>`); `GarminClient`'s public `di_token`,
  `di_refresh_token`, `loads`, `dumps`.
- Produces, in `src/utils/garmin/token-persist.ts`:
  - `clientFromStored(tokens: string): GarminClient`
  - `saveIfRefreshed(store: Pick<SupabaseTokenStore, 'save'>, client: GarminClient): Promise<boolean>`
    (true when it saved; throws what the store throws).

- [ ] **Step 1: Write the unit tests**

Create `src/utils/garmin/token-persist.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { GarminClient } from 'garmin-auth/client'
import type { SupabaseTokenStore } from './token-store'
import { clientFromStored, saveIfRefreshed } from './token-persist'

const STORED = JSON.stringify({ di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' })
const storeOf = () => ({ save: vi.fn<SupabaseTokenStore['save']>().mockResolvedValue(undefined) })

describe('saveIfRefreshed (T5)', () => {
    it('writes nothing back for a client that never refreshed', async () => {
        const store = storeOf()
        expect(await saveIfRefreshed(store, clientFromStored(STORED))).toBe(false)
        expect(store.save).not.toHaveBeenCalled()
    })

    it('saves once after a refresh, then not again until the next one', async () => {
        const store = storeOf()
        const client = clientFromStored(STORED)
        client.di_token = 'access-2'
        client.di_refresh_token = 'refresh-2'
        expect(await saveIfRefreshed(store, client)).toBe(true)
        expect(store.save).toHaveBeenCalledWith(client.dumps())

        expect(await saveIfRefreshed(store, client)).toBe(false)
        client.di_token = 'access-3'
        expect(await saveIfRefreshed(store, client)).toBe(true)
        expect(store.save).toHaveBeenCalledTimes(2)
    })

    it('saves a client it did not create, as before, then only what changes', async () => {
        const store = storeOf()
        const client = new GarminClient()
        client.loads(STORED)
        expect(await saveIfRefreshed(store, client)).toBe(true)
        expect(await saveIfRefreshed(store, client)).toBe(false)
    })

    it('throws what the store throws, and tries again next time', async () => {
        const store = storeOf()
        store.save.mockRejectedValueOnce(new Error('garmin_credentials write failed: XX000'))
        const client = clientFromStored(STORED)
        client.di_token = 'access-2'
        await expect(saveIfRefreshed(store, client)).rejects.toThrow('garmin_credentials write failed: XX000')
        expect(await saveIfRefreshed(store, client)).toBe(true)
    })
})
```

- [ ] **Step 2: Run them**

Run: `npx vitest run src/utils/garmin/token-persist.test.ts`
Expected: FAIL, the module `./token-persist` does not exist.

- [ ] **Step 3: Write `token-persist.ts`**

Create `src/utils/garmin/token-persist.ts`:

```ts
import { GarminClient } from 'garmin-auth/client'
import type { SupabaseTokenStore } from './token-store'

/**
 * Garmin tokens go back to the database only when a refresh has changed them (running plan spec §10.5;
 * Wave 7 T5). A refresh can rotate the refresh token, and the morning job, the lap sync, the Running Coach
 * stage, the switch, Re-plan and a manual plan change each hold a client. One that writes back tokens it
 * never refreshed can overwrite a set another process has just rotated, and leave a dead refresh token
 * stored. So each client remembers the tokens it last read from or wrote to the database, and only a
 * change since then is written. Nothing here logs a token.
 */

const persisted = new WeakMap<GarminClient, string>()
const tokensOf = (client: GarminClient) => `${client.di_token ?? ''}\n${client.di_refresh_token ?? ''}`

/** A client for the stored tokens, remembering them as already in the database. */
export function clientFromStored(tokens: string): GarminClient {
    const client = new GarminClient()
    client.loads(tokens)
    persisted.set(client, tokensOf(client))
    return client
}

/**
 * Saves the client's tokens when they differ from what it last read or wrote, and resolves to whether it
 * saved. A client this module did not create has no record and is saved, as before T5. Throws what the
 * store throws; the record is then left as it was, so the next call tries again.
 */
export async function saveIfRefreshed(store: Pick<SupabaseTokenStore, 'save'>, client: GarminClient): Promise<boolean> {
    const current = tokensOf(client)
    if (persisted.get(client) === current) return false
    await store.save(client.dumps())
    persisted.set(client, current)
    return true
}
```

- [ ] **Step 4: Run them**

Run: `npx vitest run src/utils/garmin/token-persist.test.ts`
Expected: 4 passed.

- [ ] **Step 5: Write the integration tests**

In `src/utils/garmin/workout-sync.test.ts`, inside `fakeGarmin()`:

1. Add `let expired = false` and `let refreshBody: Record<string, unknown> = { message: 'refresh' }` beside
   `let refreshStatus = 200`.
2. In `handle`, right after `calls.push({ method, path })`, add:

```ts
        if (expired) {
            expired = false
            return json({ message: 'expired' }, 401)
        }
```

3. Replace `refreshAnswers(status: number) { refreshStatus = status },` and its doc comment with:

```ts
        /** What diauth.garmin.com answers a token refresh with. */
        refreshAnswers(status: number, body: Record<string, unknown> = { message: 'refresh' }) {
            refreshStatus = status
            refreshBody = body
        },
        /** The next connectapi call answers 401, so the client refreshes. */
        expireOnce() { expired = true },
```

4. In `install`, change the diauth line to
   `if (url.hostname === 'diauth.garmin.com') return Promise.resolve(json(refreshBody, refreshStatus))`.

In the `describe` block, add this helper after `setSending`:

```ts
    /** Every save encrypts afresh, so an unchanged ciphertext means nothing was written. */
    async function storedCipher(): Promise<string> {
        const { data } = await admin.from('garmin_credentials').select('tokens_encrypted').eq('user_id', userId).single()
        return data!.tokens_encrypted as string
    }
```

Replace the whole test
`'loads the stored tokens without a client, says disconnected without any, and saves the tokens after its writes'`
with these three:

```ts
    it('loads the stored tokens without a client, says disconnected without any, and writes back none it did not refresh (T5)', async () => {
        await addRun('2026-11-24')
        await admin.from('garmin_credentials').delete().eq('user_id', userId)
        expect(await sync({ client: null })).toEqual({ status: 'disconnected' })
        expect(garmin.calls).toHaveLength(0)

        await new SupabaseTokenStore(user, userId).connect(tokens)
        const before = await storedCipher()

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(await storedCipher()).toBe(before)
    })

    it('saves the tokens a refresh rotated during the run (T5)', async () => {
        await addRun('2026-11-24')
        await new SupabaseTokenStore(user, userId).connect(tokens)
        garmin.expireOnce()
        garmin.refreshAnswers(200, { access_token: 'access-2', refresh_token: 'refresh-2' })

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!))
            .toEqual({ di_token: 'access-2', di_refresh_token: 'refresh-2', di_client_id: 'client' })
    })

    it('never writes back over tokens another process rotated meanwhile, when it refreshed none itself (T5)', async () => {
        await addRun('2026-11-24')
        await new SupabaseTokenStore(user, userId).connect(tokens)
        const rotated = { di_token: 'access-9', di_refresh_token: 'refresh-9', di_client_id: 'client' }
        garmin.onCreate(async () => {
            // The morning sync refreshes and saves its rotated tokens while this run (a manual save) waits on Garmin.
            await new SupabaseTokenStore(user, userId).save(rotated)
        })

        expect(await sync({ client: null })).toMatchObject({ status: 'synced', created: 1 })
        expect(JSON.parse((await new SupabaseTokenStore(user, userId).load())!)).toEqual(rotated)
    })
```

In `src/utils/garmin/sync.test.ts`, after the test `'persists a rotated token even when a later Postgres write fails'`, add:

```ts
    it('writes back no tokens it did not refresh (T5)', async () => {
        stubGarmin(happy)
        const cipher = async () =>
            (await admin.from('garmin_credentials').select('tokens_encrypted').eq('user_id', userId).single()).data!.tokens_encrypted as string
        const before = await cipher()

        expect((await syncGarmin(user, userId, { today: '2026-09-29' })).status).toBe('synced')
        // recordSync moves updated_at; only a token save re-encrypts.
        expect(await cipher()).toBe(before)
    })
```

In `src/utils/running/coach/run.test.ts`, add `import { clientFromStored } from '@/utils/garmin/token-persist'`
to the imports. In `describe('tokens', …)`, after `'saves them even when a Garmin step throws'`, add:

```ts
        it('writes back no tokens the stage did not refresh (T5)', async () => {
            const client = clientFromStored(JSON.stringify({ di_token: 'access', di_refresh_token: 'refresh', di_client_id: 'client' }))
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, client), deps())
            expect(save).not.toHaveBeenCalled()
        })
```

- [ ] **Step 6: Run them**

Check `docker ps` and `df -h /c`. Run:

```bash
npx vitest run src/utils/garmin/workout-sync.test.ts src/utils/garmin/sync.test.ts src/utils/running/coach/run.test.ts -t "T5"
```

Expected, none skipped:
- **fail:** the rewritten watch test (the ciphertext changed), the "never writes back over" test
  (the stored tokens are `access`/`refresh` again), the sync test and the coach test;
- **pass:** "saves the tokens a refresh rotated".

- [ ] **Step 7: Use it at the four savers**

`src/utils/garmin/sync.ts`:
1. Add `import { clientFromStored, saveIfRefreshed } from './token-persist'`.
2. Replace

```ts
    const client = new GarminClient()
    client.loads(tokens)

    /** Best effort, on every path out of the fetch phase: a rotated refresh token must reach the database even when the run fails. */
    async function persistTokens(): Promise<string | null> {
        try {
            await store.save(client.dumps())
```

with

```ts
    const client = clientFromStored(tokens)

    /**
     * Best effort, on every path out of the fetch phase: a rotated refresh token must reach the database even
     * when the run fails. Tokens no refresh changed are left alone (Wave 7 T5).
     */
    async function persistTokens(): Promise<string | null> {
        try {
            await saveIfRefreshed(store, client)
```

3. If `GarminClient` is no longer used as a value in `sync.ts`, keep it in the import only where a
   type needs it; `npx tsc --noEmit` and `npm run lint` say which.

`src/utils/garmin/laps.ts`:
1. Add `import { saveIfRefreshed } from './token-persist'`.
2. Replace `await new SupabaseTokenStore(supabase, userId).save(client.dumps())` with
   `await saveIfRefreshed(new SupabaseTokenStore(supabase, userId), client)`.

`src/utils/running/coach/run.ts`:
1. Add `import { saveIfRefreshed } from '@/utils/garmin/token-persist'`.
2. Replace `await new SupabaseTokenStore(supabase, userId).save(args.client.dumps())` with
   `await saveIfRefreshed(new SupabaseTokenStore(supabase, userId), args.client)`.

`src/utils/garmin/workout-sync.ts`:
1. Add `import { clientFromStored, saveIfRefreshed } from './token-persist'`.
2. Replace

```ts
    // 4. The client: the caller's, else one from the stored tokens.
    let client = opts.client ?? null
    if (!client) {
        client = new GarminClient()
        client.loads(stored!)
    }
    const garmin = client
```

with

```ts
    // 4. The client: the caller's, else one from the stored tokens, which remembers them (T5).
    const garmin = opts.client ?? clientFromStored(stored!)
```

3. Replace

```ts
    // §10.5: tokens after the writes, on every path that had a client. A refresh may have rotated them.
    try {
        await new SupabaseTokenStore(supabase, userId).save(garmin.dumps())
```

with

```ts
    // §10.5, T5: tokens after the writes, on every path that had a client, when a refresh has rotated them.
    try {
        await saveIfRefreshed(new SupabaseTokenStore(supabase, userId), garmin)
```

4. In the header comment, replace `Tokens are saved after the writes on every path that had a client (§10.5).`
   with `Tokens a refresh rotated are saved after the writes, on every path that had a client (§10.5; Wave 7 T5).`
5. `GarminClient` is now only a type here (`WatchSyncOptions.client`): make it `import type { GarminClient } from 'garmin-auth/client'`.

- [ ] **Step 8: Run everything that saves tokens, and the checks**

```bash
npx vitest run src/utils/garmin/ src/utils/running/coach/ src/utils/planner/
npx tsc --noEmit
npm run lint
```

Expected: every test passes, none skipped; tsc clean; lint 0 errors. The older token tests
(`'persists a refreshed token when Garmin rotates it'`, `'persists a rotated token even when a later
Postgres write fails'`, the coach's `'saves the Garmin tokens once…'`) pass unchanged.

- [ ] **Step 9: Commit**

```bash
for f in src/utils/garmin/token-persist.ts src/utils/garmin/token-persist.test.ts src/utils/garmin/sync.ts src/utils/garmin/sync.test.ts src/utils/garmin/laps.ts src/utils/running/coach/run.ts src/utils/running/coach/run.test.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/token-persist.ts src/utils/garmin/token-persist.test.ts src/utils/garmin/sync.ts src/utils/garmin/sync.test.ts src/utils/garmin/laps.ts src/utils/running/coach/run.ts src/utils/running/coach/run.test.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(garmin): tokens are written back only when a refresh changed them (running plan Wave 7 T5)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The calendar — pass B, the insert stamp, and the orphan sweep (T2, T3, T4)

**Files:**
- Modify: `src/utils/google/calendar.ts` (the tag, `listPlanEvents`)
- Create: `src/utils/planner/calendar-orphans.ts`
- Modify: `src/utils/planner/calendar-sync.ts` (header 11–41, opts 54, pass A 87–88, pass B 125–157,
  pass C 181–190)
- Test: `src/utils/google/calendar.test.ts`, `src/utils/planner/calendar-sync.test.ts`

**Interfaces:**
- Produces, in `src/utils/google/calendar.ts`:
  - `export const PLAN_EVENT_TAG = { key: 'sportTracker', value: 'planned-session' } as const`
  - `export type PlanEvent = { id: string; created: string }`
  - `listPlanEvents(accessToken: string, timeMinISO: string): Promise<{ ok: true; events: PlanEvent[] } | { ok: false; status: number }>`
- Produces, in `src/utils/planner/calendar-orphans.ts`:
  - `export const ORPHAN_GRACE_MINUTES = 10`
  - `sweepOrphanEvents(supabase: SupabaseClient, userId: string, accessToken: string, opts: { timeMinISO: string; now: Date }): Promise<{ deleted: number; error?: string }>`
- Changes: `syncPlanToCalendar`'s `opts` gains `now?: () => Date`. No caller passes it.

- [ ] **Step 1: The Google helpers' tests**

In `src/utils/google/calendar.test.ts`:
1. Add `listPlanEvents` and `PLAN_EVENT_TAG` to the import from `@/utils/google/calendar`.
2. In `describe('insertCalendarEvent', …)`, add:

```ts
    it("tags the event as the planner's (T4)", async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: true, json: async () => ({ id: 'evt-1' }) })
        await insertCalendarEvent('token-123', {
            summary: 'Run', startISO: '2026-07-13T09:00:00+02:00', endISO: '2026-07-13T10:00:00+02:00', timeZone: 'Europe/Berlin',
        })
        const body = JSON.parse((fetch as ReturnType<typeof vi.fn>).mock.calls[0][1].body)
        expect(body.extendedProperties).toEqual({ private: { sportTracker: 'planned-session' } })
    })
```

3. At the end of the file, add:

```ts
describe('listPlanEvents (T4)', () => {
    beforeEach(() => vi.stubGlobal('fetch', vi.fn()))
    afterEach(() => vi.unstubAllGlobals())

    it("asks for the planner's tagged events only, and follows every page", async () => {
        const mock = fetch as ReturnType<typeof vi.fn>
        mock
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: 'a', created: '2026-07-01T08:00:00.000Z' }], nextPageToken: 'p2' }) })
            .mockResolvedValueOnce({ ok: true, json: async () => ({ items: [{ id: 'b', created: '2026-07-02T08:00:00.000Z' }, { id: 'c', created: '2026-07-02T09:00:00.000Z', status: 'cancelled' }] }) })

        expect(await listPlanEvents('token-123', '2026-07-13T00:00:00.000Z')).toEqual({
            ok: true,
            events: [{ id: 'a', created: '2026-07-01T08:00:00.000Z' }, { id: 'b', created: '2026-07-02T08:00:00.000Z' }],
        })
        const first = new URL(String(mock.mock.calls[0][0]))
        expect(first.searchParams.get('privateExtendedProperty')).toBe(`${PLAN_EVENT_TAG.key}=${PLAN_EVENT_TAG.value}`)
        expect(first.searchParams.get('timeMin')).toBe('2026-07-13T00:00:00.000Z')
        expect(new URL(String(mock.mock.calls[1][0])).searchParams.get('pageToken')).toBe('p2')
        expect(mock.mock.calls[0][1].headers.Authorization).toBe('Bearer token-123')
    })

    it('reports the status of a failure', async () => {
        ;(fetch as ReturnType<typeof vi.fn>).mockResolvedValue({ ok: false, status: 503, json: async () => ({}) })
        expect(await listPlanEvents('t', '2026-07-13T00:00:00.000Z')).toEqual({ ok: false, status: 503 })
    })
})
```

- [ ] **Step 2: Run them**

Run: `npx vitest run src/utils/google/calendar.test.ts`
Expected: FAIL, `listPlanEvents` and `PLAN_EVENT_TAG` are not exported.

- [ ] **Step 3: The tag and the list**

In `src/utils/google/calendar.ts`:

1. After the `EVENTS_URL` constant, add:

```ts
/**
 * The private property every event the planner inserts carries (running plan Wave 7 T4), so an event that
 * has lost its row can be found again. Private: only this app's calendar reads see it.
 */
export const PLAN_EVENT_TAG = { key: 'sportTracker', value: 'planned-session' } as const
```

2. In `eventBody`, add the tag on insert. Replace

```ts
        end: { dateTime: event.endISO, timeZone: event.timeZone },
    }
}
```

with

```ts
        end: { dateTime: event.endISO, timeZone: event.timeZone },
        ...(mode === 'insert' ? { extendedProperties: { private: { [PLAN_EVENT_TAG.key]: PLAN_EVENT_TAG.value } } } : {}),
    }
}
```

3. At the end of the file, add:

```ts
export type PlanEvent = { id: string; created: string }

/**
 * Every live event from `timeMinISO` on that carries PLAN_EVENT_TAG (Wave 7 T4), every page of them.
 * A failure answers its status.
 */
export async function listPlanEvents(
    accessToken: string,
    timeMinISO: string,
): Promise<{ ok: true; events: PlanEvent[] } | { ok: false; status: number }> {
    const events: PlanEvent[] = []
    let pageToken: string | undefined
    do {
        const params = new URLSearchParams({
            timeMin: timeMinISO,
            privateExtendedProperty: `${PLAN_EVENT_TAG.key}=${PLAN_EVENT_TAG.value}`,
            singleEvents: 'true',
            maxResults: '250',
        })
        if (pageToken) params.set('pageToken', pageToken)
        const response = await fetch(`${EVENTS_URL}?${params.toString()}`, {
            headers: { Authorization: `Bearer ${accessToken}` },
        })
        if (!response.ok) return { ok: false, status: response.status }
        const data = (await response.json()) as { items?: { id: string; created?: string; status?: string }[]; nextPageToken?: string }
        for (const item of data.items ?? []) {
            if (item.status !== 'cancelled' && item.created) events.push({ id: item.id, created: item.created })
        }
        pageToken = data.nextPageToken
    } while (pageToken)
    return { ok: true, events }
}
```

Run: `npx vitest run src/utils/google/calendar.test.ts`. Expected: every test passes.

- [ ] **Step 4: The fake calendar learns tags, creation times, PATCH hooks and a failing DELETE**

In `src/utils/planner/calendar-sync.test.ts`:

1. Add `import { PLAN_EVENT_TAG } from '@/utils/google/calendar'` and
   `import { ORPHAN_GRACE_MINUTES } from './calendar-orphans'` to the imports.
2. Change `FakeEvent` to:

```ts
type FakeEvent = {
    id: string
    summary?: string
    description?: string
    start: { dateTime: string }
    end: { dateTime: string }
    created?: string
    extendedProperties?: { private?: Record<string, string> }
}
```

3. In `fakeGoogle()`, beside `let afterInsert …`, add `let afterPatch: (() => Promise<void>) | null = null` and
   `let deleteFailure: number | null = null`.
4. In `handle`, replace the GET line with:

```ts
        if (method === 'GET') {
            const tag = url.searchParams.get('privateExtendedProperty')
            if (tag === null) return json({ items: [...events.values()] })
            const [key, value] = tag.split('=')
            return json({ items: [...events.values()].filter(e => e.extendedProperties?.private?.[key] === value) })
        }
```

5. In the POST branch, replace the line that builds `created` with:

```ts
            const created = { id: `evt-${nextId++}`, ...(body as Omit<FakeEvent, 'id'>), created: new Date().toISOString() }
```
6. Replace the PATCH branch with:

```ts
        if (method === 'PATCH' && id) {
            const existing = events.get(id)
            if (existing) events.set(id, { ...existing, ...(body as Partial<FakeEvent>) })
            if (afterPatch) await afterPatch()
            return existing ? json(events.get(id)) : json({ error: { message: 'Not Found' } }, 404)
        }
```

7. In the DELETE branch, before `const deleted = events.delete(id)`, add:

```ts
            if (deleteFailure !== null) {
                const status = deleteFailure
                deleteFailure = null
                return json({ error: { message: 'Backend Error' } }, status)
            }
```

8. In the returned object, after `onInsert`, add:

```ts
        /** Runs after each PATCH, found or not, before its answer goes back. */
        onPatch(fn: () => Promise<void>) { afterPatch = fn },
        /** The next DELETE answers `status` and deletes nothing. */
        failNextDelete(status: number) { deleteFailure = status },
```

9. After `const sync = () => …`, add
   `const syncAt = (now: Date) => syncPlanToCalendar(user, userId, { today: TODAY, timeZone: ZONE, now: () => now })`.

Run `npx vitest run src/utils/planner/calendar-sync.test.ts`. Expected: every existing test passes,
none skipped. The fake's changes alone change no outcome.

- [ ] **Step 5: Write the tests**

At the end of `describe.skipIf(!stackIsUp)('syncPlanToCalendar', …)`, add:

```ts
    it("never clears an event another run stamped on a cancelled row while the old one was deleted (pass A's compare)", async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        google.events.set('evt-other', { id: 'evt-other', start: { dateTime: '2026-10-07T04:00:00.000Z' }, end: { dateTime: '2026-10-07T05:00:00.000Z' } })
        let raced = false
        google.onDelete(async () => {
            if (raced) return
            raced = true
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })
        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: 'evt-other' })

        // The next run takes that one off too, and the row goes.
        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })
        expect(await row(id)).toBeNull()
        expect(google.events.size).toBe(0)
    })

    it('skips a row another run re-inserted while this one found its event deleted by hand (T2)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        google.events.clear()
        await user.from('planned_sessions').update({ planned_time: '08:00' }).eq('id', id)
        google.onPatch(async () => {
            // Another run met the same 404 first, inserted its own event and stamped it.
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(await row(id)).toMatchObject({ google_event_id: 'evt-other' })
        expect(google.calls.filter(c => c.method === 'POST')).toHaveLength(1)
    })

    it('takes an event back off when its session was retired, and kept for its watch workout, while it was inserted (T3)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.onInsert(async () => {
            // The manual planner retires the session meanwhile; it holds a workout, so it is only cancelled (U4).
            await admin.from('planned_sessions').update({ status: 'cancelled', garmin_workout_id: 901 }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(google.events.size).toBe(0)
        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: null, garmin_workout_id: 901 })
    })

    it('reports a withdrawal that fails, then sweeps its event once past the grace period (U5, T4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.onInsert(async () => {
            await admin.from('planned_sessions').delete().eq('id', id)
        })
        google.failNextDelete(500)

        expect(await sync()).toEqual({ status: 'error', message: 'calendar delete: 500', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect(google.events.size).toBe(1)

        // Inside the grace period it stays: it could be another run's insert whose stamp has not landed yet.
        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect(google.events.size).toBe(1)

        const later = new Date(Date.now() + (ORPHAN_GRACE_MINUTES + 1) * 60_000)
        expect(await syncAt(later)).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 1, skipped: 0 })
        expect(google.events.size).toBe(0)
    })

    it('never sweeps an event a row holds, nor one it did not insert, however old (T4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        const held = (await row(id))!.google_event_id as string
        expect(google.events.get(held)!.extendedProperties).toEqual({ private: { [PLAN_EVENT_TAG.key]: PLAN_EVENT_TAG.value } })
        google.events.set('evt-dentist', {
            id: 'evt-dentist', start: { dateTime: '2026-10-08T06:00:00.000Z' }, end: { dateTime: '2026-10-08T07:00:00.000Z' },
            created: '2026-01-01T00:00:00.000Z',
        })

        expect(await syncAt(new Date(Date.now() + 24 * 60 * 60_000))).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 0 })
        expect([...google.events.keys()].sort()).toEqual([held, 'evt-dentist'].sort())
    })
```

- [ ] **Step 6: Run them**

Check `docker ps` and `df -h /c`. Run: `npx vitest run src/utils/planner/calendar-sync.test.ts`

Expected: the file fails to load, because `./calendar-orphans` does not exist. Create
`src/utils/planner/calendar-orphans.ts` holding only `export const ORPHAN_GRACE_MINUTES = 10`, add
`now?: () => Date` to `syncPlanToCalendar`'s `opts` type (tsc would flag `syncAt` otherwise), and run
it again. Expected then, none skipped:
- **pass:** the pass A test (it pins the compare that is already there);
- **fail:** T2 (this run re-inserts: two POSTs), T3 (inserted 1, the event stays), T4's sweep (the
  third run deletes nothing), and T4's held test (no tag on the event).

- [ ] **Step 7: The orphan sweep**

Replace `src/utils/planner/calendar-orphans.ts` with:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { deleteCalendarEvent, listPlanEvents } from '@/utils/google/calendar'

/**
 * Older than any calendar run: the planner route's maxDuration is 300 s. A tagged event younger than this
 * may be another run's insert whose stamp has not landed yet (running plan Wave 7 T4).
 */
export const ORPHAN_GRACE_MINUTES = 10

/**
 * Deletes every event the planner inserted, from `timeMinISO` on, that no row of the user holds, once it is
 * ORPHAN_GRACE_MINUTES old (running plan spec §10.2; Wave 7 T4). Such an event has lost its row for good: a
 * U5 withdrawal that failed, or a process that died between an insert and its stamp. Events inserted before
 * Wave 7 carry no tag and are never touched, nor is anything the planner did not insert. A 404 or 410 counts
 * as gone. Errors carry a step and a status or code, never an event.
 */
export async function sweepOrphanEvents(
    supabase: SupabaseClient,
    userId: string,
    accessToken: string,
    opts: { timeMinISO: string; now: Date },
): Promise<{ deleted: number; error?: string }> {
    const listed = await listPlanEvents(accessToken, opts.timeMinISO)
    if (!listed.ok) return { deleted: 0, error: `calendar list: ${listed.status}` }
    const cutoff = opts.now.getTime() - ORPHAN_GRACE_MINUTES * 60_000
    const old = listed.events.filter(event => Date.parse(event.created) <= cutoff).map(event => event.id)
    if (old.length === 0) return { deleted: 0 }

    const { data, error } = await supabase
        .from('planned_sessions')
        .select('google_event_id')
        .eq('user_id', userId)
        .in('google_event_id', old)
    if (error) return { deleted: 0, error: `planned_sessions read: ${error.code}` }
    const held = new Set((data ?? []).map(row => row.google_event_id as string))

    let deleted = 0
    for (const id of old) {
        if (held.has(id)) continue
        const removed = await deleteCalendarEvent(accessToken, id)
        if (!removed.ok) return { deleted, error: `calendar delete: ${removed.status}` }
        deleted += 1
    }
    return { deleted }
}
```

- [ ] **Step 8: The reconcile**

In `src/utils/planner/calendar-sync.ts`:

1. Add `import { sweepOrphanEvents } from './calendar-orphans'` after the `./plan-rows` import.
2. Change the `opts` parameter type to `opts: { today: string; timeZone: string; now?: () => Date }`.
3. **Pass A.** Replace

```ts
        const swept = await sweepRetiredRows(supabase, userId)
        if (swept.error) return fail(swept.error)
```

with

```ts
        const swept = await sweepRetiredRows(supabase, userId)
        if (swept.error) return fail(swept.error)
        // T4: an event the planner inserted that no row holds any more goes too, once no run can still be stamping it.
        const orphans = await sweepOrphanEvents(supabase, userId, token, {
            timeMinISO: fromZonedTime(`${opts.today}T00:00:00`, opts.timeZone).toISOString(),
            now: (opts.now ?? (() => new Date()))(),
        })
        counts.deleted += orphans.deleted
        if (orphans.error) return fail(orphans.error)
```

4. **Pass B.** Replace the whole `stamp` helper:

```ts
        const stamp = async (id: string, fields: { google_event_id?: string | null; google_synced_at: string | null }) => {
            const { error } = await supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
            return error ? `planned_sessions stamp: ${error.code}` : null
        }
```

with:

```ts
        /**
         * T2: a pass-B write lands only while the row still holds the event this run read. `landed: false` means
         * another run has taken the row over: re-inserted the event, or (the row now cancelled) removed it.
         */
        const stampHolding = async (
            row: PlanRow & { google_event_id: string },
            fields: { google_event_id?: null; google_synced_at: string | null },
        ): Promise<{ error: string } | { landed: boolean }> => {
            const { data, error } = await supabase
                .from('planned_sessions')
                .update(fields)
                .eq('id', row.id)
                .eq('user_id', userId)
                .eq('google_event_id', row.google_event_id)
                .select('id')
            if (error) return { error: `planned_sessions stamp: ${error.code}` }
            return { landed: (data ?? []).length > 0 }
        }
```

5. Then replace pass B's result handling:

```ts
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
```

with:

```ts
            const held = { ...row, google_event_id: row.google_event_id }
            const result = await updateCalendarEvent(token, row.google_event_id, describeRow(timed).event)
            if (result.ok) {
                const stamped = await stampHolding(held, { google_synced_at: row.updated_at })
                if ('error' in stamped) return fail(stamped.error)
                if (stamped.landed) counts.updated += 1
                else counts.skipped += 1
            } else if (result.status === 404 || result.status === 410) {
                const cleared = await stampHolding(held, { google_event_id: null, google_synced_at: null })
                if ('error' in cleared) return fail(cleared.error)
                if (!cleared.landed) {
                    counts.skipped += 1 // T2: another run has re-inserted it already
                    continue
                }
                pending.push({ ...timed, google_event_id: null })
            } else {
```

6. **Pass C.** Replace

```ts
                // U5: the id is written only while the row holds no event. A write that matches no row has lost it,
                // and no row will ever find this event, so it goes again. An error keeps it: the write may have landed.
                const { data: stamped, error: stampError } = await supabase
                    .from('planned_sessions')
                    .update({ google_event_id: created.id, google_synced_at: row.updated_at })
                    .eq('id', row.id)
                    .eq('user_id', userId)
                    .is('google_event_id', null)
                    .select('id')
```

with

```ts
                // U5, T3: the id is written only while the row is planned and holds no event. A write that matches no
                // row has lost it, and no row will ever find this event, so it goes again. An error keeps it: the write
                // may have landed, and if it did not, the orphan sweep finds the event later (T4).
                const { data: stamped, error: stampError } = await supabase
                    .from('planned_sessions')
                    .update({ google_event_id: created.id, google_synced_at: row.updated_at })
                    .eq('id', row.id)
                    .eq('user_id', userId)
                    .eq('status', 'planned')
                    .is('google_event_id', null)
                    .select('id')
```

7. **The header comment.** Replace the paragraph starting `*   A. every cancelled row with an event`
   through `*      unless it collides with someone else's event on the live calendar.` with:

```
 *   A. every cancelled row with an event: delete the event (404/410 = already
 *      gone), then clear its id, compared on that event. Then the sweep
 *      (sweepRetiredRows; running plan Wave 6 U4) deletes every cancelled row
 *      that holds neither an event nor a watch workout, as the rows are now: a
 *      row still holding a workout waits for the watch reconcile (Wave 4 W3).
 *      Then every event the planner inserted that no row holds is deleted, once
 *      it is old enough that no run can still be stamping it (Wave 7 T4);
 *   B. every planned manual/agent row from today with an event and
 *      updated_at > google_synced_at: PATCH the event (an event deleted by
 *      hand is re-inserted instead, deviation D15). Both writes compare on the
 *      event read, so a row another run has taken over is skipped (Wave 7 T2);
 *   C. every planned manual/agent row from today with no event: insert one,
 *      unless it collides with someone else's event on the live calendar.
```

   Then replace the closing paragraph

```
 * Failure stops the run and reports the counts so far. A crash between an
 * insert and its stamp can leave one duplicate event; that needs a
 * transaction spanning Google and Postgres, which no one offers. An insert
 * whose stamp matches no row is taken back off the calendar: its session was
 * retired meanwhile, or another run stamped its own event first (running plan
 * Wave 6 U5).
```

   with

```
 * Failure stops the run and reports the counts so far. An insert whose stamp
 * matches no row is taken back off the calendar: its session was retired
 * meanwhile, or another run stamped its own event first (running plan Wave 6
 * U5, Wave 7 T3). An event whose withdrawal failed, or whose process died
 * before its stamp, is found later by its tag (Wave 7 T4).
```

- [ ] **Step 9: Run the calendar suites and the checks**

```bash
npx vitest run src/utils/planner/ src/utils/google/ src/app/plan/
npx tsc --noEmit
npm run lint
wc -l src/utils/planner/calendar-sync.ts src/utils/planner/calendar-orphans.ts src/utils/google/calendar.ts
```

Expected: every test passes, none skipped; tsc clean; lint 0 errors; every file under 300 lines.

- [ ] **Step 10: Commit**

```bash
for f in src/utils/google/calendar.ts src/utils/google/calendar.test.ts src/utils/planner/calendar-orphans.ts src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/google/calendar.ts src/utils/google/calendar.test.ts src/utils/planner/calendar-orphans.ts src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts
git commit -m "fix(calendar): pass B compares on the event it read, the insert stamp needs a planned row, and tagged orphans are swept (running plan Wave 7 T2-T4)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: The small items (T9, T10, T11)

**Files:**
- Modify: `src/app/plan/persist-plan.ts:40` and `:63`
- Test: `src/app/plan/persist-plan.test.ts`
- Test: `src/app/plan/running/status-card.test.tsx` (the FitnessDialog test `"stays open and shows the action's error"`)
- Modify: `src/utils/running/plan/generate.ts` (header 19–27, blank lines 56–57 and 67–68, line 210)

**Interfaces:** none new.

- [ ] **Step 1: The tests for `persist-plan.ts`**

In `src/app/plan/persist-plan.test.ts`, replace the test
`'still refreshes the watch, after the insert, when the insert fails'` with:

```ts
    it('still refreshes the watch, after the insert, when the insert fails; the user sees no database text (T9)', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        insert.mockResolvedValue({ error: { code: '23503', message: 'insert or update on table "planned_sessions" violates foreign key constraint' } })
        expect(await persistPlanRows(client, 'user-1', [slot], '2026-11-23')).toEqual({ error: 'Could not save your new plan. Try again.' })
        expect(logged).toHaveBeenCalledWith('Plan save failed:', 'planned_sessions insert: 23503')
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(insert.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
        logged.mockRestore()
    })

    it('says it could not check the activities when their read fails, and changes nothing (T9)', async () => {
        const logged = vi.spyOn(console, 'error').mockImplementation(() => {})
        const failing = {
            from: () => ({ select: () => ({ eq: () => ({ in: async () => ({ data: null, error: { code: '57014', message: 'canceling statement due to statement timeout' } }) }) }) }),
        } as unknown as SupabaseClient
        expect(await persistPlanRows(failing, 'user-1', [slot], '2026-11-23')).toEqual({ error: 'Could not check your activities. Try again.' })
        expect(logged).toHaveBeenCalledWith('Plan save failed:', 'activity_types read: 57014')
        expect(retirePlanFrom).not.toHaveBeenCalled()
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
        logged.mockRestore()
    })
```

Run: `npx vitest run src/app/plan/persist-plan.test.ts`
Expected: both FAIL, the raw database message comes back.

- [ ] **Step 2: Fix `persist-plan.ts` (T9)**

In `src/app/plan/persist-plan.ts`, replace

```ts
        if (typesError) return { error: typesError.message }
```

with

```ts
        if (typesError) {
            // T9: the user gets plain words; the log gets a step and a code, never the database's text.
            console.error('Plan save failed:', `activity_types read: ${typesError.code}`)
            return { error: 'Could not check your activities. Try again.' }
        }
```

and replace

```ts
        if (insertError) result = { error: insertError.message }
```

with

```ts
        if (insertError) {
            console.error('Plan save failed:', `planned_sessions insert: ${insertError.code}`)
            result = { error: 'Could not save your new plan. Try again.' }
        }
```

Run: `npx vitest run src/app/plan/persist-plan.test.ts`. Expected: every test passes.

- [ ] **Step 3: The fitness dialog's alert keeps its node (T10)**

In `src/app/plan/running/status-card.test.tsx`, replace the test `"stays open and shows the action's error"` with:

```ts
    it("stays open and shows the action's error in the alert that was there all along (U10)", async () => {
        const { onSaveFitnessAction } = renderCard()
        onSaveFitnessAction.mockResolvedValueOnce({ error: 'Could not update your running plan. Try again.' })
        const user = userEvent.setup()
        await user.click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        const alert = within(screen.getByRole('dialog')).getByRole('alert')
        expect(alert).toBeEmptyDOMElement()

        await user.click(screen.getByRole('button', { name: 'Save' }))
        await waitFor(() => expect(alert).toHaveTextContent('Could not update your running plan. Try again.'))
        // The same node, not a new one: a region mounted together with its text is often not announced.
        expect(within(screen.getByRole('dialog')).getByRole('alert')).toBe(alert)
        expect(screen.getByRole('dialog')).toBeInTheDocument()
    })
```

Run: `npx vitest run src/app/plan/running/status-card.test.tsx`
Expected: every test passes. This one pins the behaviour Wave 6 built (U10).

- [ ] **Step 4: `generate.ts` cosmetics (T11)**

In `src/utils/running/plan/generate.ts`:

1. Replace the header comment (from `/**` before ` * The plan generator (running plan spec §3.1, §6).` to its `*/`) with:

```ts
/**
 * The plan generator (running plan spec §3.1, §6). Pure. It builds the workouts of every week from
 * `fromWeek` on, re-anchoring on actual runs for the first of them (§6.7). Inside the after-race window
 * (§6.9) the long-run references stay within the plan's own progression; the lead-in that supplies
 * them is drafted, never checked (Wave 6 U7). A completed or missed workout is never altered: its
 * slot is kept as it is and counts toward its week's volume. The plan that is written is checked with
 * `checkPlanInvariants`; a violation is a bug and throws `PlanInvariantError`.
 */
```

2. Each of the two doubled blank lines (after `PlanInvariantError`'s closing brace, and after
   `structureContext`'s closing brace) becomes a single blank line.
3. Replace

```ts
        plan: { kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week, restarts: rhythmRestarts(plan.adjustments) },
```

with

```ts
        plan: {
            kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week,
            restarts: rhythmRestarts(plan.adjustments),
        },
```

Run: `npx vitest run src/utils/running/plan/`. Expected: every test passes, unchanged.

- [ ] **Step 5: The checks and the commit**

```bash
npx tsc --noEmit
npm run lint
for f in src/app/plan/persist-plan.ts src/app/plan/persist-plan.test.ts src/app/plan/running/status-card.test.tsx src/utils/running/plan/generate.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/app/plan/persist-plan.ts src/app/plan/persist-plan.test.ts src/app/plan/running/status-card.test.tsx src/utils/running/plan/generate.ts
git commit -m "fix(plan): the plan save shows plain words and logs codes; the fitness alert keeps its node; generate.ts tidied (running plan Wave 7 T9-T11)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

Expected: tsc clean, lint 0 errors.

---

### Task 5: A lost schedule answer is looked up (T7)

**Read Task 0's findings note first.** If the spike **failed**, do only Step 7 (V5 stays
accepted). If it passed, the note's path, month base B and field names are binding: where they
differ from the code below (`/calendar-service/year/{y}/month/{m}`, base 0, `calendarItems`,
`itemType === 'workout'`, `id`, `workoutId`, `date`), change only those names and that number.

**Files:**
- Modify: `src/utils/garmin/watch-garmin.ts` (add `findScheduleEntry`)
- Modify: `src/utils/garmin/workout-sync.ts` (`send`'s schedule block)
- Test: `src/utils/garmin/watch-garmin.test.ts` (create), `src/utils/garmin/workout-sync.test.ts`

**Interfaces:**
- Consumes: Task 1's `watch-garmin.ts`; Task 0's `src/utils/garmin/__fixtures__/calendar-month.json`.
- Produces: `findScheduleEntry(garmin: GarminClient, workoutId: number, date: string): Promise<number | null>`.

- [ ] **Step 1: The unit tests**

Create `src/utils/garmin/watch-garmin.test.ts`. Use the fixture's real ids and dates: below, workout
`2001` is scheduled as entry `1001` on `2026-11-24`, and the fixture holds one other workout item. If
the fixture differs, use its values.

```ts
import { describe, it, expect, vi } from 'vitest'
import type { GarminClient } from 'garmin-auth/client'
import month from './__fixtures__/calendar-month.json'
import { findScheduleEntry } from './watch-garmin'

const clientAnswering = (answer: () => Promise<unknown>) => ({ connectapi: vi.fn(answer) }) as unknown as GarminClient & { connectapi: ReturnType<typeof vi.fn> }

describe('findScheduleEntry (T7)', () => {
    it("finds the one entry for the workout on its date, reading that date's month", async () => {
        const garmin = clientAnswering(async () => month)
        expect(await findScheduleEntry(garmin, 2001, '2026-11-24')).toBe(1001)
        expect(garmin.connectapi).toHaveBeenCalledWith('/calendar-service/year/2026/month/10')
    })

    it('finds nothing for another workout, or the same workout on another date', async () => {
        const garmin = clientAnswering(async () => month)
        expect(await findScheduleEntry(garmin, 9999, '2026-11-24')).toBeNull()
        expect(await findScheduleEntry(garmin, 2001, '2026-11-25')).toBeNull()
    })

    it('finds nothing when the calendar cannot be read, or reads as something else', async () => {
        expect(await findScheduleEntry(clientAnswering(async () => { throw new Error('connectapi /calendar-service → 500') }), 2001, '2026-11-24')).toBeNull()
        expect(await findScheduleEntry(clientAnswering(async () => ({ items: [] })), 2001, '2026-11-24')).toBeNull()
    })

    it('refuses to guess between two entries for the same workout and date', async () => {
        const twice = { calendarItems: [
            { id: 1001, itemType: 'workout', workoutId: 2001, date: '2026-11-24' },
            { id: 1003, itemType: 'workout', workoutId: 2001, date: '2026-11-24' },
        ] }
        expect(await findScheduleEntry(clientAnswering(async () => twice), 2001, '2026-11-24')).toBeNull()
    })
})
```

Run: `npx vitest run src/utils/garmin/watch-garmin.test.ts`
Expected: FAIL, `findScheduleEntry` is not exported.

- [ ] **Step 2: `findScheduleEntry`**

Append to `src/utils/garmin/watch-garmin.ts`:

```ts
/** Garmin's calendar numbers a month from this (Task 0's spike note, running plan Wave 7). */
const CALENDAR_MONTH_BASE = 0

/**
 * T7 (V5): the one schedule entry Garmin's calendar holds for `workoutId` on `date` (YYYY-MM-DD). A
 * schedule call that fails, or answers without an id, may still have made its entry, and the workout is
 * fresh, so any entry for it is the caller's. Null when the calendar holds none, more than one, or cannot
 * be read: the caller then reports the schedule call's own failure.
 */
export async function findScheduleEntry(garmin: GarminClient, workoutId: number, date: string): Promise<number | null> {
    const [year, month] = date.split('-').map(Number)
    let body: unknown
    try {
        body = await garmin.connectapi(`/calendar-service/year/${year}/month/${month - 1 + CALENDAR_MONTH_BASE}`)
    } catch {
        return null
    }
    const items = (body as { calendarItems?: unknown } | null)?.calendarItems
    if (!Array.isArray(items)) return null
    const ids = items
        .filter((item): item is Record<string, unknown> => typeof item === 'object' && item !== null)
        .filter(item => item.itemType === 'workout' && item.workoutId === workoutId && item.date === date && typeof item.id === 'number')
        .map(item => item.id as number)
    return ids.length === 1 ? ids[0] : null
}
```

Run: `npx vitest run src/utils/garmin/watch-garmin.test.ts`. Expected: 4 passed.

- [ ] **Step 3: The fake learns the calendar, and a schedule call that loses its answer**

In `src/utils/garmin/workout-sync.test.ts`, inside `fakeGarmin()`:

1. Beside `let afterSchedule …`, add `let scheduleAnswer: 'no id' | number | null = null`.
2. In the schedule POST branch, replace `return json({ workoutScheduleId, calendarDate: body.date })` with:

```ts
            if (scheduleAnswer !== null) {
                const answer = scheduleAnswer
                scheduleAnswer = null
                return answer === 'no id' ? json({ calendarDate: body.date }) : json({ message: 'failed' }, answer)
            }
            return json({ workoutScheduleId, calendarDate: body.date })
```

3. Before the final `return json({ message: 'unrouted' }, 500)`, add (with Task 0's month base, if it is not 0):

```ts
        const calendar = /^\/calendar-service\/year\/(\d+)\/month\/(\d+)$/.exec(path)
        if (calendar && method === 'GET') {
            const prefix = `${calendar[1]}-${String(Number(calendar[2]) + 1).padStart(2, '0')}-`
            const calendarItems = [...schedules.entries()]
                .filter(([, s]) => s.date.startsWith(prefix))
                .map(([id, s]) => ({ id, itemType: 'workout', workoutId: s.workoutId, date: s.date, title: 'ST · seeded' }))
            return json({ calendarItems })
        }
```

4. In the returned object, add:

```ts
        /** The next schedule call makes its entry, then answers without an id ('no id') or with this status. */
        scheduleAnswersBadly(answer: 'no id' | number) { scheduleAnswer = answer },
```

- [ ] **Step 4: The reconcile's tests**

After the test `'stops at the first Garmin failure; a workout left unscheduled is recreated next time (W8)'`, add:

```ts
    it('finds the entry a schedule call made but never named, and stamps it (T7)', async () => {
        const id = await addRun('2026-11-24')
        garmin.scheduleAnswersBadly('no id')

        expect(await sync()).toEqual({ status: 'synced', created: 1, recreated: 0, removed: 0, skipped: 0 })
        const sent = (await row(id))!
        expect(sent.garmin_synced_at).toBe(sent.updated_at)
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('finds the entry a schedule call made before it failed, and stamps it (T7)', async () => {
        const id = await addRun('2026-11-24')
        garmin.scheduleAnswersBadly(500)

        expect(await sync()).toEqual({ status: 'synced', created: 1, recreated: 0, removed: 0, skipped: 0 })
        const sent = (await row(id))!
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('reports a schedule call that made no entry, after looking; the next run recreates the session and orphans nothing (T7)', async () => {
        const id = await addRun('2026-11-24')
        garmin.fail('POST', '/workout-service/schedule/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.calls.some(c => c.method === 'GET' && c.path.startsWith('/calendar-service/'))).toBe(true)
        expect(await row(id)).toMatchObject({ garmin_schedule_id: null })

        garmin.heal()
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        expect(garmin.schedules.size).toBe(1)
    })

    it("reports the schedule call's own failure when the calendar cannot be read either (T7)", async () => {
        await addRun('2026-11-24')
        garmin.scheduleAnswersBadly(500)
        garmin.fail('GET', '/calendar-service/', 500)

        expect(await sync()).toEqual({ status: 'error', message: 'watch schedule: 500', created: 0, recreated: 0, removed: 0, skipped: 0 })
        // The residual left (spec §10.2): an entry Garmin knows and the row does not.
        expect(garmin.schedules.size).toBe(1)
    })
```

Check `docker ps` and `df -h /c`. Run: `npx vitest run src/utils/garmin/workout-sync.test.ts -t "T7"`

Expected, none skipped:
- **fail:** the first two (today the run reports `watch schedule: no id` and `watch schedule: 500`)
  and the third (no calendar GET);
- **pass:** the fourth.

- [ ] **Step 5: Look the entry up in `send`**

In `src/utils/garmin/workout-sync.ts`:
1. Add `findScheduleEntry` to the `./watch-garmin` import.
2. Replace

```ts
        let scheduleId: unknown
        try {
            scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            // V5: the entry's state is unknown; the row keeps the workout, and the next run recreates it.
            return `watch schedule: ${errorStatus(err)}`
        }
        if (typeof scheduleId !== 'number') return 'watch schedule: no id'
```

with

```ts
        let scheduleId: unknown
        let scheduleProblem = 'watch schedule: no id'
        try {
            scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            scheduleProblem = `watch schedule: ${errorStatus(err)}`
        }
        if (typeof scheduleId !== 'number') {
            // T7 (V5): the call may still have made its entry. Garmin's calendar is asked once, and an entry found is
            // this run's, stamped as if the call had answered. Otherwise the row keeps the workout, and the next run
            // recreates it.
            const found = await findScheduleEntry(garmin, workoutId, row.planned_date)
            if (found === null) return scheduleProblem
            scheduleId = found
        }
```

3. In the header comment's sentence about W8, nothing changes. In `send`'s doc comment, after
   `W8: create, stamp the id, schedule, then stamp the entry and the version the workout matches.`, add
   ` A schedule call that loses its answer is looked up on Garmin's calendar (T7).`

- [ ] **Step 6: Run the watch suites and the checks**

```bash
npx vitest run src/utils/garmin/
npx tsc --noEmit
npm run lint
wc -l src/utils/garmin/workout-sync.ts src/utils/garmin/watch-garmin.ts
```

Expected: every test passes, none skipped; tsc clean; lint 0 errors; both files under 300 lines.
Then commit:

```bash
for f in src/utils/garmin/watch-garmin.ts src/utils/garmin/watch-garmin.test.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-garmin.ts src/utils/garmin/watch-garmin.test.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(watch): a schedule call that loses its answer is looked up on Garmin's calendar (running plan Wave 7 T7)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 7: Only if the spike failed — V5 stays accepted**

Make no code change. In the spec's §10.2, in the "Added by the Wave 7 plan" list:
1. Replace the T7 bullet's text with: `**A lost schedule answer is still not looked up (T7).** The Wave 7
   spike (\`docs/superpowers/spikes/<date>-garmin-calendar.md\`) found <one line: what it found>. V5
   stays accepted.`
2. In "Accepted residuals after Wave 7", replace the line starting `With T7:` with `V5, as above.`

Then commit:

```bash
f=docs/superpowers/specs/2026-11-19-running-plan-design.md
iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"
git add "$f"
git commit -m "docs(running): V5 stays accepted; the calendar spike did not verify the endpoint (running plan Wave 7 T7)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Hand-over

**Files:**
- Modify: `AGENTS.md` (the project-structure line for `src/utils/garmin/`)

- [ ] **Step 1: AGENTS.md**

In AGENTS.md's project structure, the `garmin/` line ends with
`the watch (workout payload, reconcile, row stamps, refresh after a manual plan change)`. Change that to
`token persistence, the watch (workout payload, reconcile, row stamps, Garmin deletes and lookups, refresh after a manual plan change)`.

- [ ] **Step 2: The full gate**

Check `docker ps` (lists `supabase_db_Sport-tracker`) and `df -h /c` (at least 2 GB free). Then run:

```bash
npx supabase db reset
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

Expected:
- **reset:** every migration replays (this wave adds none, but the suites' fixtures need a clean stack);
- **lint:** 0 errors (the warnings that predate this wave are fine);
- **tsc:** clean;
- **tests:** every file passes, and only the live Claude test (`live.test.ts`) is skipped;
- **build:** compiles.

If a stack-backed suite reports skipped, the stack was down, and the run has proved nothing. The
coach card's "runs Re-plan…" test is known to flake under full-suite load: rerun it alone before
suspecting this wave.

- [ ] **Step 3: No browser check**

This wave changes no layout and no visible string except the two in T9, which appear only on a
database failure and are covered by `persist-plan.test.ts`. Say so in the PR rather than skipping
silently.

- [ ] **Step 4: Commit**

```bash
iconv -f UTF-8 -t UTF-8 AGENTS.md >/dev/null || echo "NOT UTF-8: AGENTS.md"
git add AGENTS.md
git commit -m "docs: AGENTS.md names the watch's Garmin calls and token persistence (running plan Wave 7)" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

- [ ] **Step 5: roborev**

After the last commit, wait for roborev's reviews of every commit on the branch:
`node .claude/hooks/roborev-open-findings.mjs </dev/null`. Report any failing review to the owner,
who runs `/roborev-fix`. An agent never triggers it.

## What the next waves inherit

- **Accepted residuals after Wave 7** (spec §10.2):
  - events inserted before Wave 7 carry no tag, so an orphan among them is never found;
  - one Google calendar per app account;
  - with T7, a schedule call and its calendar read that both fail while the call made an entry, and
    a process that dies between the schedule call and its stamp (W8); without T7, V5 as before;
  - two processes that both need a refresh in one window;
  - a forget whose clear and stale mark both fail.
- **The owner's live checks, after merge (spec §16):**
  - the step notes;
  - the pace bounds' order;
  - the half's 21,097.5 m race step, which needs a race week inside the window;
  - the home screen, which needs a workout on the day.
- **With T7 shipped,** the next time a schedule call loses its answer in production, the morning
  status shows a clean sync instead of `watch schedule: …`. Nothing records that a lookup happened.
  If that is ever wanted, a warning would carry it.
