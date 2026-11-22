# Running Plan — Wave 6: the second carry-forward — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear what Wave 5 carried forward, and what was still open from Wave 4:
- the watch reconcile's last two races, so nothing it deletes is left looking "synced";
- cancelled rows are deleted in one place that decides on the rows as they are, never on an
  earlier read;
- the calendar takes back an event it inserted for a session that vanished meanwhile;
- a manual plan change brings the watch along at once;
- the generator never checks (or blames anyone for) the after-race lead-in, and `generate.ts`
  gets under 300 lines;
- every status line on `/plan` is announced by screen readers.

**Architecture:**
- **The watch reconcile (Task 1).** A recreate's first stamp compares on the schedule entry as
  well as the workout. A run that has deleted a workout and cannot record it marks the row
  stale. The row writes move from `workout-sync.ts` to a new `watch-stamps.ts`.
- **The sweep (Task 2).** `sweepRetiredRows` is one statement that deletes a user's cancelled rows
  holding neither an event nor a workout. `retirePlanRows`, the calendar reconcile and the watch
  reconcile all end with it, instead of each deleting rows by id.
- **The calendar's insert stamp (Task 3).** Compare-and-set on `google_event_id`; a lost stamp
  deletes its event again.
- **A manual plan change (Task 4).** `persistPlanRows` and `clearPlan` run the watch reconcile
  quietly, right after their retire.
- **The generator (Task 5).** It splits into a drafting step and a checking step. The lead-in is
  drafted only. The week sizing and the lead-in move to their own files.
- **Status lines (Task 6).** One small `OutcomeStatus` component, always mounted, for the coach
  card, the goal bar and the review card; the fitness dialog's two regions likewise.
- **Hand-over (Task 7).** Doc housekeeping, the full gate, a browser check of the status lines,
  and roborev.

No migration, table, column, route, environment variable or dependency.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), `garmin-auth` 0.7, date-fns 4, vitest with jsdom and Testing Library. All
of them are already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §6.9's after-race window, **including "The lead-in is never checked", which this plan's commit
  adds**;
- §10.2, **including the "Added by the Wave 6 plan" list**, and §10.4's new "A manual plan change";
- §14 item 6.

Also read the earlier decisions this plan cites:
- Wave 5's V2–V4, V7 and the final review's additions: `docs/superpowers/plans/2026-11-22-running-plan-wave-5.md`;
- Wave 4's W2, W3, W8 and W19: `docs/superpowers/plans/2026-11-22-running-plan-wave-4.md`.

This plan's decisions are numbered **U1–U11**.

## Global Constraints

- Mobile first: 44 px touch targets (`h-11` / `min-h-11`), no horizontal overflow, checked at a
  phone viewport before desktop (AGENTS.md, spec §9).
- Every user-facing string is English. Use "you", plain words, no exclamation marks. This wave adds
  no new user-facing string.
- Every new number lives in `src/utils/running/plan/constants.ts` (spec §6). This wave adds none.
- Pure modules take rows and return values. Database reads and writes live in files whose names say
  so (`workout-sync.ts`, `watch-stamps.ts`, `plan-rows.ts`, `calendar-sync.ts`).
- Every write names `user_id` and runs under the caller's session. A database error becomes
  `'<table> <step>: <code>'` and is never logged with a payload (spec §12.8; AGENTS.md multi-user
  rules 2, 3 and 8).
- Nothing logged contains a Garmin payload, a token, laps, HR or a brief. Only a step name, a status
  code, or a workout's id.
- Garmin calls are sequential, never parallel. `GarminClient` refreshes on a 401 inside each request,
  with no lock.
- This wave adds no migration. **No agent touches the linked production project.**
- No `any`. No new dependency. Files stay under ~300 lines; a file over that is split.
- Every touched file is UTF-8, written with the Write or Edit tools, never PowerShell
  `Set-Content`/`Out-File`. Before each commit, check every touched file:
  `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- Tests sit next to the source as `*.test.ts(x)`. Integration tests against the local stack
  self-skip when it is down (`checkStackIsUp`). Before trusting a green run, check that `docker ps`
  lists `supabase_db_Sport-tracker`. **A suite that skipped has proved nothing.**
- Commits: at least one per task, the message ending with the attribution line the session gives.
  Never `--no-verify`.
- **C: is nearly full on this machine.** Before the first test run of each task, check `df -h /c`.
  Below 2 GB free, stop and report: tests, builds, Docker and roborev all fail with ENOSPC.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-6`, which starts at Wave 5's head
   (`171901e`). The same commit carries the spec's updates (§6.9, §10.2, §10.4, §14).
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **If it has findings, stop and report them to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start. Before dispatching, measure the machine
   (rule 1): the per-call shell floor, `docker ps`, `roborev status`, `df -h /c`.
5. **This plan's tasks are sequential.** Tasks 1–4 all run integration suites against the one local
   database, and Tasks 1/2 and 2/3 edit the same files. One implementation agent runs at a time.

## Merge order

No migration, so nothing goes to production. The branch starts at Wave 5's head, so **PR #44 merges
first**. Both merge as merge commits, so once #44 is in `main`, this wave's PR shows only its own
commits.

## Decisions this plan makes

The spec is binding. Where it is silent, ambiguous, or contradicted by the code, this plan decides.
Code comments cite these numbers.

- **U1 — Scope.** Everything Wave 5 carried forward (memory note "Running plan Wave 5
  carry-forward"), what was still open from Wave 4, and two gaps found while planning. The owner's
  decisions on 2026-11-22: a manual plan change updates the watch at once, quietly (U6); the
  calendar's insert race is fixed in this wave (U5).

  | Carried from | Item | Task |
  |---|---|---|
  | Wave 5 | a recreate that reads a row between another run's two stamps orphans an entry (U2) | 1 |
  | Wave 5 | a second stamp that commits with its answer lost leaves the row "synced" with nothing on Garmin (U3) | 1 |
  | *found while planning* | a removal whose clear finds the row changed leaves it "synced" on a deleted workout; a switch turned back on never resends it (U3) | 1 |
  | *found while planning* | `workout-sync.ts` is 305 lines and Task 1 adds to it (U3) | 1 |
  | Wave 5 | `calendar-sync.ts` pass A deletes a cancelled row on what it read (U4) | 2 |
  | Wave 5 | `retirePlanRows`: a cancel that lands and a delete that fails strands copy-less rows; so does a watch removal clearing a row just cancelled (U4) | 2 |
  | *found while planning* | the calendar's insert stamp: an event for a session retired meanwhile, or a second run's duplicate (U5) | 3 |
  | Wave 4 W19 | a manual plan save or clear leaves the watch for the next morning (U6) | 4 |
  | Wave 5 | `ops.ts` blames the review's operations for a lead-in's invariant error (U7) | 5 |
  | Wave 5 | `generate.ts` is 357 lines (U8) | 5 |
  | Wave 5 | untested: a completed long run that differs from the drafted one in the lead-in (U9) | 5 |
  | Wave 4 | the coach card, goal bar, review card and fitness dialog mount their live regions only with a message (U10) | 6 |
  | Wave 5 | the Wave 5 plan's Task 3 still shows the old two-statement SQL (U11) | 7 |
  | Wave 4 | a schedule call that fails, or answers without an id (V5: still accepted) | none |
  | Wave 4 | the owner's live checks: step notes, pace bounds' order, the half's race step, the home screen | owner, after merge |

- **U2 — A recreate's first stamp compares on the entry too.** Wave 5's V3 compared every stamp on
  `garmin_workout_id` only. Picture run A between its two stamps, the row holding `{W, null}`. Run B
  reads `{W, null}` (never synced, so a recreate) and deletes W. A's second stamp lands, making the
  row `{W, S}`. B's first stamp compared on W alone, matched, and overwrote S, which was then
  orphaned on Garmin.
  - The first stamp now names the workout **and** the entry B read. A row that has changed since
    no longer matches: the stamp is LOST, B withdraws its own workout and skips the session, as
    any lost stamp does.
  - A create's first stamp compares on `{null, null}`. A row with no workout never holds an
    entry, so the extra compare changes nothing there.
  - The second stamp compares on `{W, null}`, the workout this run has just created. Only this
    run knows that id.
- **U3 — Stale marks.** A run may delete workout X from Garmin and then fail to record that: its
  write matches no row, fails, or commits with its answer lost. The run then sets
  `garmin_synced_at = null` on the row while that row still holds X. The next run sees the row as
  stale (`planWatchSync` rule 4) and recreates or removes it; deleting X answers 404, which counts as
  gone (W2).
  - **Where it applies.** It is the same rule in three places:
    - a recreate's first stamp is lost or fails: this run has deleted the old workout, and the
      row may now say synced on it (U2's race);
    - a second stamp fails (but is not lost): it may have committed with its answer lost, so the
      row would say synced while this run has just withdrawn both;
    - a removal's clear is lost or fails: this run has deleted the workout, and another run's
      second stamp made the row `{W, S}`, synced. Today that row stays synced on a deleted
      workout, and a switch turned back on never resends it.
  - **Why it is safe.** X is always a workout this run has itself deleted, and the mark compares
    on X. So it never touches a row another run has re-stamped with a live workout. The
    `updated_at` trigger ignores `garmin_synced_at` (§10.6), so the mark moves nothing else.
  - **Its own errors.** A mark that fails after a stamp failure is appended to the reported
    error (`'<stamp error>; <mark error>'`). After a lost stamp, a failed mark becomes the run's
    error: otherwise nothing would show that the row is wrong.
  - **The file split.** The three row writes (`stampSent`, `clearStamp`, `markStale`), with `LOST`,
    `Held`, `Bookkeeping` and `CLEARED`, move to `src/utils/garmin/watch-stamps.ts`. That keeps
    `workout-sync.ts` under 300 lines.
- **U4 — The sweep.** `sweepRetiredRows(supabase, userId)` is a single statement that deletes the
  user's cancelled rows holding neither `google_event_id` nor `garmin_workout_id`, deciding on each
  row as it is when the statement runs. It is the only code that deletes a cancelled row.
  - **`retirePlanRows`** cancels its rows, then sweeps, instead of deleting by id. The sweep is
    user-wide, so a row a previous failed delete stranded also goes; before, nothing ever deleted
    it for a user with no Google connection.
  - **The calendar's pass A** reads only the cancelled rows with an event. For each, it deletes
    the event and clears its id, compared on that event id, then sweeps once. It no longer
    deletes a row on the `garmin_workout_id` it read: a watch stamp landing between that read and
    the delete orphaned the workout.
  - **The watch's removal pass** always clears its ids (compare-and-set, U3), then sweeps once if
    it removed anything. It no longer decides on the status it read: a row the manual planner
    cancelled while the workout was being removed used to be cleared, stay cancelled with no
    copy, and live forever.
  - **When it runs.** The watch sweeps only after a removal pass, so a morning run with nothing
    held makes no extra write. The calendar sweeps on every run, as pass A's deletes always did.
- **U5 — The calendar's insert stamp.** Pass C's stamp after `insertCalendarEvent` writes the event
  id only while the row holds none (`.is('google_event_id', null)`), and reads back whether it
  matched.
  - **No match:** the session was retired and deleted meanwhile, or another calendar run (the
    morning job, or Add to Google Calendar) stamped its own event first. No row will ever find
    this event, so it is deleted again and the session counts as skipped.
  - **A database error** keeps the event, as before: its write may have landed, and a duplicate
    event, which the module comment already accepts, is better than a missing one.
  - Pass B's stamps are unchanged. A row holding an event is never deleted (the sweep needs both
    ids null), so they cannot lose their row.
- **U6 — A manual plan change updates the watch at once, quietly (the owner's decision).**
  `persistPlanRows` (used by the planner's save and by Schedule with Google) and `clearPlan` call
  `refreshWatchQuietly(supabase, userId, today)` right after a successful retire, with the `today`
  the retire used.
  - **Why after the retire, before the insert.** The new manual rows are never runs, so the order
    does not matter to the watch. Refreshing first keeps the watch right even if the insert fails.
  - **What it does.** It runs `syncWorkoutsToGarmin` with the stored tokens (`client: null`). It
    never throws. It logs a failed reconcile as `'Watch refresh failed:'` plus the result's
    step-and-status message, or the error's name if the reconcile threw. Nothing is shown to the
    user.
  - **For a user with no running plan,** sending is off and nothing is held, so it costs two reads
    and no Garmin call.
  - *Final review: the save's refresh moved after its insert (see spec §10.4); a hung Garmin call between retire and insert could lose the save.*
- **U7 — The after-race lead-in is never checked.** `generatePlan` becomes `draftPlan`, the
  unchecked generation, followed by the invariant check. The lead-in calls `draftPlan` only.
  - **Why.** Its drafts are never written. The plan that is written is still checked in full,
    against the reference the lead-in seeded (V2).
  - **What it fixes.** A lead-in can no longer throw `PlanInvariantError`, so `ops.ts` (R5) never
    reports one as "the operations break invariant …". Today it does, although the operations may
    have had nothing to do with it.
  - **What changes for callers.** `generatePlan`'s signature, its result, and its check of the
    written plan are unchanged.
- **U8 — The generator splits.**
  - **`week-sizing.ts`** takes `GenerationState` (today's `State`), `activeHold`, `sizeWeek` and
    `maintenanceLayout`, moved verbatim apart from the type's name.
  - **`after-race.ts`** takes `afterRaceReferences`, which gains a `draft` parameter.
    `generate.ts` passes `draftPlan`, so `after-race.ts` needs no value import from
    `generate.ts`, and there is no import cycle.
  - **The result.** `generate.ts` drops to about 240 lines.
  - **`activeHold`** was exported but is used only inside the generator. It now lives in
    `week-sizing.ts`.
- **U9 — A completed long run in the lead-in is tested.** The run is taken as it was run, not as
  drafted. 12.5 km drafted and 11 km run on 2027-04-26 gives 12 km then a 9 km cutback from
  2027-05-03, against 13.5 and 10 when it was run as drafted (both measured on 2026-11-22). It is a
  guard: green before and after.
- **U10 — Every status line is always mounted.** A new `OutcomeStatus` (`src/app/plan/outcome-status.tsx`)
  renders `<p role="status">` with the outcome's text, or nothing. It is muted for an outcome that
  went well and red for one that did not, as each card styles it today.
  - **Where it goes.** The coach card, the goal bar and the review card use it, and so does the
    fitness dialog's "saved" line. The dialog's error is a `role="alert"` that is always mounted
    inside the dialog.
  - **Spacing.** Each region carries its top margin itself, with `empty:mt-0`, so an empty region
    takes no room. The region and the control it reports on share a wrapper `div`, so the card's
    `space-y-*` cannot put a gap under the control while the region is empty. Tailwind 4's
    `space-y` sets a bottom margin on every child but the last.
  - **Tests.** Tests that waited with `findByRole('status' | 'alert')` now wait on the text
    (`waitFor`), as Wave 5's switch tests do: the region exists before its text does.
- **U11 — Housekeeping.**
  - The Wave 5 plan's Task 3 SQL block is changed to the single statement that was committed.
  - The AGENTS.md project-structure line for `src/utils/garmin/` names the watch refresh.

---

### Task 1: The watch reconcile — the entry compare and stale marks (U2, U3)

**Files:**
- Create: `src/utils/garmin/watch-stamps.ts`
- Modify: `src/utils/garmin/workout-sync.ts` (header 8–26; types 44–49; `clearStamp` 119–132;
  `stampSent` 166–177; `send` 199–233; the removal loop 236–254)
- Test: `src/utils/garmin/workout-sync.test.ts` (the helper at 102–133; three new tests after the
  test ending at line 530)

**Interfaces:**
- Consumes: nothing new.
- Produces, in `src/utils/garmin/watch-stamps.ts`:
  - `export type Bookkeeping = Pick<WatchRow, 'garmin_workout_id' | 'garmin_schedule_id' | 'garmin_synced_at'>`
  - `export type Held = { workout: number | null; schedule: number | null }`
  - `export const LOST: unique symbol`
  - `export function watchStamps(supabase: SupabaseClient, userId: string)`, which returns:
    - `stampSent(id: string, held: Held, fields: Bookkeeping): Promise<string | typeof LOST | null>`
    - `clearStamp(row: WatchRow): Promise<string | typeof LOST | null>`
    - `markStale(id: string, workoutId: number): Promise<string | null>`
- Also produces, in `workout-sync.test.ts`: `losingNthUpdate(client, nth)` beside `failingNthUpdate`.
  Task 2 adds tests to the same file.

- [ ] **Step 1: Write the failing tests**

In `src/utils/garmin/workout-sync.test.ts`, replace the whole `failingNthUpdate` function
(lines 102–133, its doc comment included) with:

```ts
/**
 * The user's client, except for its `nth` update of planned_sessions (1-based).
 * - 'fails': the update answers with a database error instead of reaching Postgres.
 * - 'is lost': the update runs and commits, then answers with the same error, as when a
 *   connection drops after the commit.
 * Every other call goes through untouched.
 */
function nthUpdate(client: SupabaseClient, nth: number, answer: 'fails' | 'is lost'): SupabaseClient {
    let updates = 0
    const failed = { data: null, error: { code: 'XX000', message: 'injected' } }
    // A query chain that takes any filter and resolves to the failure.
    const chain: object = new Proxy({}, {
        get: (_target, prop) => (prop === 'then' ? (resolve: (value: typeof failed) => unknown) => resolve(failed) : () => chain),
    })
    /** A property of `obj`, with a method bound to `obj` itself: the client and its builders keep their own state. */
    const own = (obj: object, prop: string | symbol): unknown => {
        const value: unknown = Reflect.get(obj, prop)
        return typeof value === 'function' ? value.bind(obj) : value
    }
    /** A real query chain whose answer is replaced: every filter still applies, the query runs, then it resolves to the failure. */
    const lost = (query: object): object => new Proxy(query, {
        get(q, p) {
            if (p === 'then') {
                return (resolve: (value: typeof failed) => unknown, reject: (reason: unknown) => unknown) =>
                    (q as PromiseLike<unknown>).then(() => resolve(failed), reject)
            }
            const value: unknown = Reflect.get(q, p)
            return typeof value === 'function' ? (...args: unknown[]) => lost(Reflect.apply(value, q, args) as object) : value
        },
    })
    return new Proxy(client, {
        get(target, prop) {
            if (prop !== 'from') return own(target, prop)
            return (table: string) => {
                const builder = target.from(table)
                if (table !== 'planned_sessions') return builder
                return new Proxy(builder, {
                    get(b, p) {
                        if (p !== 'update') return own(b, p)
                        return (...args: unknown[]) => {
                            const real = () => Reflect.apply(b.update, b, args) as object
                            if (++updates !== nth) return real()
                            return answer === 'fails' ? chain : lost(real())
                        }
                    },
                })
            }
        },
    })
}
const failingNthUpdate = (client: SupabaseClient, nth: number) => nthUpdate(client, nth, 'fails')
const losingNthUpdate = (client: SupabaseClient, nth: number) => nthUpdate(client, nth, 'is lost')
```

Then add these three tests right after the test that ends at line 530 ("never deletes a cancelled
row whose schedule entry another run stamped …"), before `describe('with nothing to do', …)`:

```ts
    it("never overwrites a schedule entry another run stamped while this run recreated the session; the next run takes it off (U2, U3)", async () => {
        // Sending is on, so the row {777, no entry, never synced} is a recreate; another run's second stamp lands as 777 goes.
        const id = await raceSecondStamp({})

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        // This run deleted 777 and withdrew its own fresh workout. The other run's entry stays tracked, and the row is stale.
        expect(garmin.workouts.size).toBe(0)
        expect([...garmin.schedules.keys()]).toEqual([778])
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: null })

        // The entry goes, the workout answers 404 (gone, W2), and the session is sent again.
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect([...garmin.workouts.keys()]).toEqual([sent.garmin_workout_id])
        expect([...garmin.schedules.entries()]).toEqual([[sent.garmin_schedule_id, { workoutId: sent.garmin_workout_id, date: '2026-11-24' }]])
    })

    it('marks the session stale when its second stamp commits but the answer is lost; the next run sends it again (U3)', async () => {
        const id = await addRun('2026-11-24')

        expect(await syncWorkoutsToGarmin(losingNthUpdate(user, 2), userId, { today: TODAY, client: newClient() }))
            .toMatchObject({ status: 'error', message: 'planned_sessions stamp: XX000' })
        // The stamp landed, but the run withdrew the entry and the workout it names: the row must not say synced.
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: expect.any(Number), garmin_schedule_id: expect.any(Number), garmin_synced_at: null })

        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect(garmin.workouts.has(sent.garmin_workout_id)).toBe(true)
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('marks a row stale when its removal finds it changed, so a switch turned back on sends the session again (U3)', async () => {
        await setSending(false)
        const id = await raceSecondStamp({})

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: null })

        // Without the mark the row would say synced on a workout Garmin no longer has, and the session would stay off the watch.
        await setSending(true)
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect([...garmin.workouts.keys()]).toEqual([sent.garmin_workout_id])
        expect([...garmin.schedules.entries()]).toEqual([[sent.garmin_schedule_id, { workoutId: sent.garmin_workout_id, date: '2026-11-24' }]])
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

First: `docker ps` lists `supabase_db_Sport-tracker`, and `df -h /c` shows at least 2 GB free.

Run: `npx vitest run src/utils/garmin/workout-sync.test.ts`

Expected: the three new tests FAIL, and every other test passes.
- The U2 test fails on its first `toEqual`, with `recreated: 1, skipped: 0`. Today the stamp
  overwrites the other run's entry.
- The other two fail where they expect `garmin_synced_at: null`, because the row holds a
  timestamp.

- [ ] **Step 3: Write `watch-stamps.ts`**

Create `src/utils/garmin/watch-stamps.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { WatchRow } from './watch-plan'

/**
 * The watch reconcile's row writes (running plan spec §10.2). Nothing locks two reconciles apart (the
 * switch, a morning run, a Re-plan), so every write of a row's Garmin ids is compare-and-set (Wave 5 V3).
 * Split out of workout-sync.ts by the Wave 6 plan, which added the entry compare (U2) and the stale mark
 * (U3). Each write resolves to null when it landed, LOST when it matched no row, or an error string
 * carrying a step and a code, never a row.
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

    return {
        /**
         * A send's stamp, written only while the row still holds `held`: what this run read (nothing, for a
         * create; U2: a recreate's old workout and entry), or the workout it has just created.
         */
        stampSent: (id: string, held: Held, fields: Bookkeeping) => outcome(whileHolding(id, held, fields)),

        /**
         * A removal clears the row only while it still holds the workout this run removed and (Wave 5, final
         * review) the schedule entry it read. Otherwise another run's second stamp, {W, S}, landing while this
         * run removed {W, null}, would be cleared with it, and S orphaned on Garmin. Compared on both, the write
         * is LOST; the caller marks the row stale (U3), and the next run takes S off (W answers 404, gone).
         */
        clearStamp: (row: WatchRow) =>
            outcome(whileHolding(row.id, { workout: row.garmin_workout_id, schedule: row.garmin_schedule_id }, CLEARED)),

        /**
         * U3: the caller has deleted `workoutId` from Garmin and could not record it on the row: its write
         * matched no row, failed, or may have committed with its answer lost. While the row still holds the
         * workout it is marked stale, so the next run recreates or removes it (the workout's delete then answers
         * 404, which counts as gone). Compared on the workout, so a row another run has re-stamped is left
         * alone. The updated_at trigger ignores garmin_synced_at (§10.6), so nothing else moves.
         */
        markStale: async (id: string, workoutId: number): Promise<string | null> => {
            const { error } = await supabase.from('planned_sessions').update({ garmin_synced_at: null })
                .eq('id', id).eq('user_id', userId).eq('garmin_workout_id', workoutId)
            return error ? `planned_sessions stamp: ${error.code}` : null
        },
    }
}
```

- [ ] **Step 4: Use it in `workout-sync.ts`**

1. **Imports.** Add `import { LOST, watchStamps } from './watch-stamps'` after the `./watch-plan`
   import.
2. **Header.** Append to the module comment, after the line ending "(Wave 5 V3, V4).":

   ```ts
    * A run that has deleted a workout and cannot record it on the row marks the row stale, so the next
    * run puts it right (Wave 6 U3); a recreate's first stamp compares on the schedule entry too (U2).
   ```
3. **Types and constants.** Delete `type Bookkeeping` (line 44), the `LOST` constant with its
   comment (lines 47–48), and `CLEARED` (line 49). Keep `SKIPPED` and its comment.
4. **The writes.** Right after `const fail = …` (line 57), add:

   ```ts
       const { stampSent, clearStamp, markStale } = watchStamps(supabase, userId)
   ```
5. **Delete the old writes.** Remove the `clearStamp` const with its doc comment (lines 119–132)
   and the `stampSent` const with its doc comment (lines 166–177).
6. **`send`.** Replace it, doc comment included (lines 199–233), with:

```ts
    /**
     * W8: create, stamp the id, schedule, then stamp the entry and the version the workout matches.
     * Each stamp is compare-and-set (V3, U2). If one loses its row or fails (V4), the workout, and its
     * entry once scheduled, come back off Garmin: a lost row counts as skipped, a failure is reported.
     * U3 then marks stale a row that may still hold a workout this run has deleted.
     */
    const send = async (row: WatchRow, payload: GarminWorkout): Promise<string | typeof SKIPPED | null> => {
        let workoutId: unknown
        try {
            workoutId = (await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', payload))?.workoutId
        } catch (err) {
            return `watch create: ${errorStatus(err)}`
        }
        if (typeof workoutId !== 'number') return 'watch create: no id'
        // U2: a recreate's row still holds the old workout and entry here (removeFromGarmin only deleted them on
        // Garmin). The stamp compares on both, so a second stamp another run has landed since this run's read wins.
        const first = await stampSent(
            row.id,
            { workout: row.garmin_workout_id, schedule: row.garmin_schedule_id },
            { garmin_workout_id: workoutId, garmin_schedule_id: null, garmin_synced_at: null },
        )
        if (first !== null) {
            await withdraw(workoutId, null)
            // U3: a recreate has already deleted the row's old workout, and the row may say synced on it now.
            const stale = row.garmin_workout_id === null ? null : await markStale(row.id, row.garmin_workout_id)
            if (first === LOST) return stale ?? SKIPPED
            return stale ? `${first}; ${stale}` : first
        }
        let scheduleId: unknown
        try {
            scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
        } catch (err) {
            // V5: the entry's state is unknown; the row keeps the workout, and the next run recreates it.
            return `watch schedule: ${errorStatus(err)}`
        }
        if (typeof scheduleId !== 'number') return 'watch schedule: no id'
        const second = await stampSent(
            row.id,
            { workout: workoutId, schedule: null },
            { garmin_workout_id: workoutId, garmin_schedule_id: scheduleId, garmin_synced_at: row.updated_at },
        )
        if (second !== null) {
            // Only this run knows the entry, so it goes now, before the workout (W2).
            await withdraw(workoutId, scheduleId)
            // A lost second stamp: the row holds another workout now, or is gone. Nothing of this run's is on it.
            if (second === LOST) return SKIPPED
            // U3: the failed stamp may have committed with its answer lost: the row would say synced with both gone.
            const stale = await markStale(row.id, workoutId)
            return stale ? `${second}; ${stale}` : second
        }
        return null
    }
```

7. **The removal loop.** In `passes()`, replace its `else` branch (the `clearStamp` call and its
   check) so the loop reads:

```ts
        for (const row of work.remove) {
            if (outOfTime()) return fail('watch: out of time')
            const problem = await removeFromGarmin(row)
            if (problem) return fail(problem)
            // W3: a cancelled row goes once the calendar is done with it too. V3: either write only while
            // the row still holds the workout just removed and (Wave 5, final review) the schedule entry
            // read with it; one another run has stamped since stays tracked, and a later run removes it.
            if (row.status === 'cancelled' && row.google_event_id === null) {
                const base = supabase.from('planned_sessions').delete()
                    .eq('id', row.id).eq('user_id', userId).eq('garmin_workout_id', row.garmin_workout_id!)
                const query = row.garmin_schedule_id === null ? base.is('garmin_schedule_id', null) : base.eq('garmin_schedule_id', row.garmin_schedule_id)
                const { error } = await query
                if (error) return fail(`planned_sessions delete: ${error.code}`)
            } else {
                const cleared = await clearStamp(row)
                if (cleared !== null) {
                    // U3: the workout is gone from Garmin, and the row, changed by another run since it was read, may still name it.
                    const stale = await markStale(row.id, row.garmin_workout_id!)
                    if (cleared !== LOST) return fail(stale ? `${cleared}; ${stale}` : cleared)
                    if (stale) return fail(stale)
                }
            }
            counts.removed += 1
        }
```

   (Task 2 replaces the `if` branch with the sweep. Keep it unchanged here.)

8. **Check the size.** `wc -l src/utils/garmin/workout-sync.ts src/utils/garmin/watch-stamps.ts`:
   both must be under 300.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/utils/garmin/`, then `npx tsc --noEmit`, then
`npx eslint src/utils/garmin/workout-sync.ts src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.test.ts`.

Expected: every test passes, including the three new ones and the V3/V4 tests that now go through
`failingNthUpdate`'s new body. `tsc` is clean, and eslint shows no errors.

- [ ] **Step 6: Commit**

```bash
for f in src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-stamps.ts src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(watch): a recreate cannot overwrite another run's entry, and a deleted workout never stays synced" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: The sweep (U4)

**Files:**
- Modify: `src/utils/planner/plan-rows.ts` (all of `retirePlanRows`, 3–52; a new `sweepRetiredRows`)
- Modify: `src/utils/planner/calendar-sync.ts` (the module comment, 16–19; pass A, 60–85)
- Modify: `src/utils/garmin/workout-sync.ts` (the removal loop from Task 1)
- Test: `src/utils/planner/plan-rows.test.ts`, `src/utils/planner/calendar-sync.test.ts`,
  `src/utils/garmin/workout-sync.test.ts`

**Interfaces:**
- Consumes, from Task 1: `watchStamps(...).clearStamp`, `markStale` and `LOST`, already wired into
  `workout-sync.ts`.
- Produces: `export async function sweepRetiredRows(supabase: SupabaseClient, userId: string): Promise<{ error?: string }>`
  in `src/utils/planner/plan-rows.ts`. Also `fakeGoogle().onDelete(fn: () => Promise<void>)` in
  `calendar-sync.test.ts`, which Task 3 extends with `onInsert`.

- [ ] **Step 1: Write the failing tests**

**`src/utils/planner/plan-rows.test.ts`.** Change line 5 to
`import { retirePlanFrom, retirePlanRows, sweepRetiredRows } from './plan-rows'`. Add at the end of
the `describe`:

```ts
    it('sweeps a cancelled row an earlier failure left without a copy when it next retires (U4)', async () => {
        // An earlier retire whose cancel landed and whose delete failed: cancelled, no event, no workout.
        await addRow({ planned_date: '2026-10-07', status: 'cancelled' })
        const retiring = await addRow({ planned_date: '2026-10-08' })

        expect(await retirePlanRows(user, userId, [retiring])).toEqual({})

        expect(await rows()).toEqual([])
    })

    it('sweepRetiredRows deletes only the cancelled rows that hold neither a calendar event nor a workout (U4)', async () => {
        await addRow({ planned_date: '2026-10-07', status: 'cancelled' })
        const withEvent = await addRow({ planned_date: '2026-10-08', status: 'cancelled', google_event_id: 'evt-5' })
        const withWorkout = await addRow({ planned_date: '2026-10-09', status: 'cancelled', garmin_workout_id: 503 })
        const planned = await addRow({ planned_date: '2026-10-10' })

        expect(await sweepRetiredRows(user, userId)).toEqual({})

        expect((await rows()).map(r => r.id)).toEqual([withEvent, withWorkout, planned])
    })
```

**`src/utils/planner/calendar-sync.test.ts`.** In `fakeGoogle()`:
1. Add `let afterDelete: (() => Promise<void>) | null = null` after `let postsAllowed = Infinity`.
2. Replace the DELETE branch with:

   ```ts
        if (method === 'DELETE' && id) {
            const deleted = events.delete(id)
            if (afterDelete) await afterDelete()
            return deleted ? new Response(null, { status: 204 }) : json({ error: { message: 'Gone' } }, 410)
        }
   ```
3. Add to the returned object, after `failPostsAfter`:

   ```ts
        /** Runs after each DELETE, before its answer goes back. */
        onDelete(fn: () => Promise<void>) { afterDelete = fn },
   ```

Then add at the end of the `describe`:

```ts
    it('never deletes a cancelled row that gained a watch workout while its event was removed (U4)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        await sync()
        await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        google.onDelete(async () => {
            // The watch switch's reconcile, which read the session while it was still planned, stamps it meanwhile.
            await admin.from('planned_sessions').update({ garmin_workout_id: 901 }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', deleted: 1 })

        expect(await row(id)).toMatchObject({ status: 'cancelled', google_event_id: null, garmin_workout_id: 901 })
    })
```

**`src/utils/garmin/workout-sync.test.ts`.** Add after Task 1's three tests:

```ts
    it('deletes a row retired while its workout was being removed, once it holds no copy (U4)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        await setSending(false)
        garmin.onDelete(async () => {
            // The manual planner retires the session meanwhile: it holds a workout, so it is only cancelled.
            await user.from('planned_sessions').update({ status: 'cancelled' }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })

        expect(await row(id)).toBeNull()
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/planner/plan-rows.test.ts src/utils/planner/calendar-sync.test.ts src/utils/garmin/workout-sync.test.ts`

Expected FAILS:
- the plan-rows sweep test: `TypeError: … sweepRetiredRows is not a function`;
- the stranded-row test: one row left;
- the calendar test: `row(id)` is null, because pass A deleted the row it read without a workout;
- the watch test: the row is still there, cancelled, with no copy.

Every other test passes.

- [ ] **Step 3: Write `sweepRetiredRows` and end `retirePlanRows` with it**

In `src/utils/planner/plan-rows.ts`, replace everything from the top of the file through the end of
`retirePlanRows` (lines 1–52) with:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'

/**
 * Takes rows out of the plan (spec §5.2, deviation D12; running plan Wave 4 W3).
 *
 * Every row is marked 'cancelled' first. A row with a calendar event or a watch
 * workout has to survive until each reconcile has removed its own copy; a row
 * with neither has nothing left to clean up. So the cancel is followed by the
 * sweep (sweepRetiredRows), which deletes every cancelled row of the user that
 * holds neither copy at that moment: these rows, and any an earlier failure left
 * behind (running plan Wave 6 U4).
 *
 * It decides on each row as it is when the statements run, not on what the
 * caller read (running plan Wave 5, final review). A caller's read can be minutes
 * old (the Morning Coach reads before its Claude call), and the watch switch may
 * have sent the session since; a delete decided on that read would leave its
 * workout on Garmin with no row to find it. Against a send still in flight: if
 * its stamp lands before the sweep, the row survives as cancelled and the next
 * reconcile removes the workout; if the sweep lands first, the stamp matches no
 * row and the send withdraws its own workout (Wave 5 V3).
 *
 * The cancel filters on user_id as well as id (AGENTS.md multi-user rule 3).
 * Errors carry a step and a code, never a row.
 */
export async function retirePlanRows(
    supabase: SupabaseClient,
    userId: string,
    ids: readonly string[],
): Promise<{ error?: string }> {
    if (ids.length === 0) return {}

    const cancelled = await supabase
        .from('planned_sessions')
        .update({ status: 'cancelled' })
        .in('id', ids)
        .eq('user_id', userId)
    if (cancelled.error) return { error: `planned_sessions cancel: ${cancelled.error.code}` }

    return sweepRetiredRows(supabase, userId)
}

/**
 * Deletes the user's cancelled rows that hold neither a calendar event nor a
 * watch workout: nothing is left to clean up for them (running plan spec
 * §10.2; Wave 6 U4). One statement, so it decides on each row as it is when it
 * runs, never on an earlier read, and a row that has gained a copy meanwhile
 * stays. No other code deletes a cancelled row: retirePlanRows ends with this,
 * and so do both reconciles once they have removed their copies. A row an
 * earlier failure stranded goes at the next sweep.
 */
export async function sweepRetiredRows(supabase: SupabaseClient, userId: string): Promise<{ error?: string }> {
    const { error } = await supabase
        .from('planned_sessions')
        .delete()
        .eq('user_id', userId)
        .eq('status', 'cancelled')
        .is('garmin_workout_id', null)
        .is('google_event_id', null)
    return error ? { error: `planned_sessions delete: ${error.code}` } : {}
}
```

`retirePlanFrom` (lines 54–75) is unchanged.

- [ ] **Step 4: Pass A of the calendar reconcile**

In `src/utils/planner/calendar-sync.ts`:
1. Add `import { sweepRetiredRows } from './plan-rows'` after the `./agent/types` import.
2. In the module comment, replace item A (lines 16–19) with:

   ```ts
    *   A. every cancelled row with an event: delete the event (404/410 = already
    *      gone), then clear its id, compared on that event. Then the sweep
    *      (sweepRetiredRows; running plan Wave 6 U4) deletes every cancelled row
    *      that holds neither an event nor a watch workout, as the rows are now: a
    *      row still holding a workout waits for the watch reconcile (Wave 4 W3);
   ```
3. Replace pass A (the comment line, the read and the loop, lines 60–85) with:

```ts
        // A. Cancelled rows: each event goes, then its id, compared on the event deleted. The sweep then deletes
        // every cancelled row holding neither an event nor a watch workout, deciding on the rows as they are (U4).
        const { data: cancelled, error: cancelledError } = await supabase
            .from('planned_sessions')
            .select('id, google_event_id')
            .eq('user_id', userId)
            .eq('status', 'cancelled')
            .not('google_event_id', 'is', null)
        if (cancelledError) return fail(`planned_sessions read: ${cancelledError.code}`)

        for (const row of cancelled ?? []) {
            const removed = await deleteCalendarEvent(token, row.google_event_id)
            if (!removed.ok) return fail(`calendar delete: ${removed.status}`)
            counts.deleted += 1
            const { error } = await supabase
                .from('planned_sessions')
                .update({ google_event_id: null, google_synced_at: null })
                .eq('id', row.id)
                .eq('user_id', userId)
                .eq('google_event_id', row.google_event_id)
            if (error) return fail(`planned_sessions stamp: ${error.code}`)
        }
        const swept = await sweepRetiredRows(supabase, userId)
        if (swept.error) return fail(swept.error)
```

- [ ] **Step 5: The watch's removal pass**

In `src/utils/garmin/workout-sync.ts`:
1. Add `import { sweepRetiredRows } from '@/utils/planner/plan-rows'` with the other imports.
2. Replace the removal loop (Task 1's version) with:

```ts
        for (const row of work.remove) {
            if (outOfTime()) return fail('watch: out of time')
            const problem = await removeFromGarmin(row)
            if (problem) return fail(problem)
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
        }
        // W3, U4: a cancelled row goes once neither reconcile holds a copy. The sweep decides on the rows as they
        // are now, so a row cancelled while its workout was being removed goes too.
        if (work.remove.length > 0) {
            const swept = await sweepRetiredRows(supabase, userId)
            if (swept.error) return fail(swept.error)
        }
```

3. In `watch-stamps.ts`, `clearStamp`'s comment needs no change. Run
   `wc -l src/utils/garmin/workout-sync.ts`: still under 300.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/utils/planner/ src/utils/garmin/`, then `npx tsc --noEmit`, then
`npx eslint src/utils/planner/plan-rows.ts src/utils/planner/calendar-sync.ts src/utils/garmin/workout-sync.ts src/utils/planner/plan-rows.test.ts src/utils/planner/calendar-sync.test.ts src/utils/garmin/workout-sync.test.ts`.

Expected: all pass. The earlier tests these changes touch pass unchanged:
- W3's "removes a cancelled session's workout, then the row …";
- "deletes cancelled rows and their events …";
- "keeps a cancelled row that still holds a watch workout …";
- the final review's cancelled-row race;
- `apply.test.ts`, which goes through `retirePlanRows`.

`tsc` is clean, and eslint shows no errors.

- [ ] **Step 7: Commit**

```bash
for f in src/utils/planner/plan-rows.ts src/utils/planner/calendar-sync.ts src/utils/garmin/workout-sync.ts src/utils/planner/plan-rows.test.ts src/utils/planner/calendar-sync.test.ts src/utils/garmin/workout-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/planner/plan-rows.ts src/utils/planner/calendar-sync.ts src/utils/garmin/workout-sync.ts src/utils/planner/plan-rows.test.ts src/utils/planner/calendar-sync.test.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(planner): cancelled rows are deleted in one sweep that decides on the rows as they are" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: The calendar's insert stamp (U5)

**Files:**
- Modify: `src/utils/planner/calendar-sync.ts` (the module comment's last paragraph, 33–35; pass
  C's insert and stamp, 176–180)
- Test: `src/utils/planner/calendar-sync.test.ts`

**Interfaces:**
- Consumes, from Task 2: `fakeGoogle()` with `onDelete`.
- Produces: `fakeGoogle().onInsert(fn: () => Promise<void>)`.

- [ ] **Step 1: Write the failing tests**

In `fakeGoogle()` of `src/utils/planner/calendar-sync.test.ts`:
1. Add `let afterInsert: (() => Promise<void>) | null = null` beside `afterDelete`.
2. In the POST branch, add `if (afterInsert) await afterInsert()` right after
   `events.set(created.id, created)`.
3. Add to the returned object, after `onDelete`:

   ```ts
        /** Runs after each insert is stored, before its answer goes back. */
        onInsert(fn: () => Promise<void>) { afterInsert = fn },
   ```

Then add at the end of the `describe`:

```ts
    it('takes an event back off the calendar when its session was retired and deleted while it was inserted (U5)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        google.onInsert(async () => {
            // The manual planner retires the session meanwhile: no event yet and no workout, so it is deleted.
            await admin.from('planned_sessions').delete().eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(google.events.size).toBe(0)
        expect(google.calls.filter(c => c.method === 'DELETE')).toHaveLength(1)
    })

    it('keeps the event another calendar run stamped first, and takes its own back off (U5)', async () => {
        const id = await addRow({ planned_date: '2026-10-07', planned_time: '07:00', source: 'agent' })
        let raced = false
        google.onInsert(async () => {
            if (raced) return
            raced = true
            // Another run (the morning job, or Add to Google Calendar) inserted and stamped its own event meanwhile.
            await admin.from('planned_sessions').update({ google_event_id: 'evt-other' }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', inserted: 0, updated: 0, deleted: 0, skipped: 1 })

        expect(google.events.size).toBe(0)
        expect(await row(id)).toMatchObject({ google_event_id: 'evt-other' })
    })
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/planner/calendar-sync.test.ts`

Expected: both new tests FAIL with `inserted: 1, skipped: 0`. The stamp matches nothing or
overwrites, and the event stays.

- [ ] **Step 3: Write the stamp**

In `src/utils/planner/calendar-sync.ts`:

1. **The module comment.** Replace its last paragraph (lines 33–35) with:

   ```ts
    * Failure stops the run and reports the counts so far. A crash between an
    * insert and its stamp can leave one duplicate event; that needs a
    * transaction spanning Google and Postgres, which no one offers. An insert
    * whose stamp matches no row is taken back off the calendar: its session was
    * retired meanwhile, or another run stamped its own event first (running plan
    * Wave 6 U5).
   ```
2. **Pass C.** Replace the three lines after the busy check, from
   `const created = await insertCalendarEvent(token, event)` through `counts.inserted += 1`
   (lines 176–180), with:

```ts
                const created = await insertCalendarEvent(token, event)
                if ('error' in created) return fail('calendar insert')
                // U5: the id is written only while the row holds no event. A write that matches no row has lost it,
                // and no row will ever find this event, so it goes again. An error keeps it: the write may have landed.
                const { data: stamped, error: stampError } = await supabase
                    .from('planned_sessions')
                    .update({ google_event_id: created.id, google_synced_at: row.updated_at })
                    .eq('id', row.id)
                    .eq('user_id', userId)
                    .is('google_event_id', null)
                    .select('id')
                if (stampError) return fail(`planned_sessions stamp: ${stampError.code}`)
                if (!stamped || stamped.length === 0) {
                    const withdrawn = await deleteCalendarEvent(token, created.id)
                    if (!withdrawn.ok) return fail(`calendar delete: ${withdrawn.status}`)
                    counts.skipped += 1
                    continue
                }
                counts.inserted += 1
```

The `stamp` helper stays: pass B still uses it.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/planner/`, then `npx tsc --noEmit`, then
`npx eslint src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts`.

Expected: all pass, including "re-inserts a row whose event was deleted by hand". Pass B clears that
row's id before pass C stamps it, so the new compare holds.

- [ ] **Step 5: Commit**

```bash
for f in src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/planner/calendar-sync.ts src/utils/planner/calendar-sync.test.ts
git commit -m "fix(planner): an event inserted for a session that vanished meanwhile comes back off the calendar" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: A manual plan change updates the watch (U6)

**Files:**
- Create: `src/utils/garmin/watch-refresh.ts`, `src/utils/garmin/watch-refresh.test.ts`
- Create: `src/app/plan/clear-action.test.ts`
- Modify: `src/app/plan/persist-plan.ts` (the doc comment, 6–17; after the retire, 46–47)
- Modify: `src/app/plan/actions.ts` (`clearPlan`, 33–44)
- Test: `src/utils/planner/plan-rows.test.ts` (it calls `persistPlanRows`)

**Interfaces:**
- Consumes: `syncWorkoutsToGarmin(supabase, userId, { today, client: null })` from
  `src/utils/garmin/workout-sync.ts`.
- Produces: `export async function refreshWatchQuietly(supabase: SupabaseClient, userId: string, today: string): Promise<void>`
  in `src/utils/garmin/watch-refresh.ts`.

- [ ] **Step 1: Write the failing tests**

Create `src/utils/garmin/watch-refresh.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { refreshWatchQuietly } from './watch-refresh'

const syncWorkoutsToGarmin = vi.fn()
vi.mock('./workout-sync', () => ({ syncWorkoutsToGarmin: (...args: unknown[]) => syncWorkoutsToGarmin(...args) }))

const client = {} as SupabaseClient
const zero = { created: 0, recreated: 0, removed: 0, skipped: 0 }

describe('refreshWatchQuietly (U6)', () => {
    beforeEach(() => {
        vi.clearAllMocks()
        vi.spyOn(console, 'error').mockImplementation(() => {})
    })
    afterEach(() => vi.restoreAllMocks())

    it('reconciles with the stored tokens for the given day, and says nothing when that works', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'synced', ...zero, removed: 2 })
        await refreshWatchQuietly(client, 'user-1', '2026-11-23')
        expect(syncWorkoutsToGarmin).toHaveBeenCalledWith(client, 'user-1', { today: '2026-11-23', client: null })
        expect(console.error).not.toHaveBeenCalled()
    })

    it('says nothing when sending is off or Garmin is not connected', async () => {
        syncWorkoutsToGarmin.mockResolvedValueOnce({ status: 'off' }).mockResolvedValueOnce({ status: 'disconnected' })
        await refreshWatchQuietly(client, 'user-1', '2026-11-23')
        await refreshWatchQuietly(client, 'user-1', '2026-11-23')
        expect(console.error).not.toHaveBeenCalled()
    })

    it('logs a failed reconcile by its step and status, and resolves', async () => {
        syncWorkoutsToGarmin.mockResolvedValue({ status: 'error', message: 'watch delete: 500', ...zero })
        await expect(refreshWatchQuietly(client, 'user-1', '2026-11-23')).resolves.toBeUndefined()
        expect(console.error).toHaveBeenCalledWith('Watch refresh failed:', 'watch delete: 500')
    })

    it('logs a throw by its name only, never its message, and resolves', async () => {
        syncWorkoutsToGarmin.mockRejectedValue(new TypeError('fetch failed for a URL with a token in it'))
        await expect(refreshWatchQuietly(client, 'user-1', '2026-11-23')).resolves.toBeUndefined()
        expect(console.error).toHaveBeenCalledWith('Watch refresh failed:', 'TypeError')
    })
})
```

Create `src/app/plan/clear-action.test.ts`:

```ts
import { describe, it, expect, vi, beforeEach } from 'vitest'

const getUser = vi.fn()
const retirePlanFrom = vi.fn()
const refreshWatchQuietly = vi.fn()
const revalidatePath = vi.fn()
const client = { auth: { getUser: (...args: unknown[]) => getUser(...args) } }

vi.mock('@/utils/supabase/server', () => ({ createClient: async () => client }))
vi.mock('./request-timezone', () => ({ getRequestToday: async () => '2026-11-23' }))
vi.mock('@/utils/planner/plan-rows', () => ({ retirePlanFrom: (...args: unknown[]) => retirePlanFrom(...args) }))
vi.mock('@/utils/garmin/watch-refresh', () => ({ refreshWatchQuietly: (...args: unknown[]) => refreshWatchQuietly(...args) }))
vi.mock('@/utils/profile/get-tier', () => ({ getMyTier: vi.fn() }))
vi.mock('@/utils/planner/agent/run', () => ({ runMorningPlanner: vi.fn() }))
vi.mock('next/cache', () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }))

import { clearPlan } from './actions'

beforeEach(() => {
    vi.clearAllMocks()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    retirePlanFrom.mockResolvedValue({})
    refreshWatchQuietly.mockResolvedValue(undefined)
})

describe('clearPlan', () => {
    it('retires the plan from today, then brings the watch along, quietly (U6)', async () => {
        expect(await clearPlan()).toEqual({ success: true })
        expect(retirePlanFrom).toHaveBeenCalledWith(client, 'user-1', '2026-11-23')
        expect(refreshWatchQuietly).toHaveBeenCalledWith(client, 'user-1', '2026-11-23')
        expect(retirePlanFrom.mock.invocationCallOrder[0]).toBeLessThan(refreshWatchQuietly.mock.invocationCallOrder[0])
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('leaves the watch alone when the plan could not be retired', async () => {
        retirePlanFrom.mockResolvedValue({ error: 'planned_sessions cancel: XX000' })
        expect(await clearPlan()).toEqual({ error: 'Could not clear your plan. Try again.' })
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
    })

    it('refuses a signed-out caller without retiring anything', async () => {
        getUser.mockResolvedValue({ data: { user: null } })
        expect(await clearPlan()).toEqual({ error: 'Not authenticated' })
        expect(retirePlanFrom).not.toHaveBeenCalled()
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
    })
})
```

In `src/utils/planner/plan-rows.test.ts`:
1. Change line 1 to `import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest'`.
2. After the imports, add:

   ```ts
   import { refreshWatchQuietly } from '@/utils/garmin/watch-refresh'

   // persistPlanRows brings the watch along after its retire (U6); here it is only observed.
   vi.mock('@/utils/garmin/watch-refresh', () => ({ refreshWatchQuietly: vi.fn(async () => {}) }))
   ```
3. Add `vi.mocked(refreshWatchQuietly).mockClear()` as the first line of the existing `beforeEach`.
4. In "persistPlanRows keeps the past and commitments, retires the rest, inserts manual rows", add
   after `expect(result).toEqual({ success: true })`:

   ```ts
        expect(refreshWatchQuietly).toHaveBeenCalledTimes(1)
        expect(refreshWatchQuietly).toHaveBeenCalledWith(user, userId, '2026-10-06')
   ```
5. In "persistPlanRows refuses an activity type the user does not own", add at the end:

   ```ts
        expect(refreshWatchQuietly).not.toHaveBeenCalled()
   ```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/garmin/watch-refresh.test.ts src/app/plan/clear-action.test.ts src/utils/planner/plan-rows.test.ts`

Expected:
- `watch-refresh.test.ts` FAILS to load: `./watch-refresh` does not exist.
- `clear-action.test.ts` FAILS its first test: `refreshWatchQuietly` was never called. Its other
  two tests pass.
- The persistPlanRows test in `plan-rows.test.ts` FAILS: the mock was never called. Before this
  task's file exists, the `vi.mock` of a missing module may fail the whole file instead, which
  counts too.

- [ ] **Step 3: Write `refreshWatchQuietly`**

Create `src/utils/garmin/watch-refresh.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { syncWorkoutsToGarmin } from './workout-sync'

/**
 * A manual plan change (the weekly planner's save, Schedule with Google, Clear plan) has just retired
 * sessions that may be on the watch (running plan spec §10.4; Wave 6 U6, the owner's decision of
 * 2026-11-22). The watch follows at once, and quietly: the change already stands, nothing is shown, a
 * failure is logged by its step and status (or an error's name) only, and the next Morning Coach run
 * reconciles again. Never throws.
 */
export async function refreshWatchQuietly(supabase: SupabaseClient, userId: string, today: string): Promise<void> {
    try {
        const result = await syncWorkoutsToGarmin(supabase, userId, { today, client: null })
        if (result.status === 'error') console.error('Watch refresh failed:', result.message)
    } catch (err) {
        console.error('Watch refresh failed:', err instanceof Error ? err.name : 'unknown')
    }
}
```

- [ ] **Step 4: Call it after both retires**

In `src/app/plan/persist-plan.ts`:
1. Add `import { refreshWatchQuietly } from '@/utils/garmin/watch-refresh'` after the `plan-rows`
   import.
2. Append to the doc comment's last paragraph (after "new rows are marked source = 'manual'."):

   ```ts
    * The watch follows the retire at once, quietly (running plan Wave 6 U6).
   ```
3. Replace lines 46–47 with:

   ```ts
    const retired = await retirePlanFrom(supabase, userId, today)
    if (retired.error) return { error: 'Could not replace your saved plan. Try again.' }
    // Running plan Wave 6 U6: the retired sessions may be on the watch, which follows now, not at the next morning run.
    await refreshWatchQuietly(supabase, userId, today)
   ```

In `src/app/plan/actions.ts`:
1. Add `import { refreshWatchQuietly } from '@/utils/garmin/watch-refresh'` after the `plan-rows`
   import.
2. Replace `clearPlan`, doc comment included (lines 33–44), with:

```ts
/**
 * Clears the user's plan from today on. Commitments and past rows stay; see retirePlanFrom. The
 * watch then follows at once, quietly (running plan Wave 6 U6).
 */
export async function clearPlan() {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()
    if (!userData?.user) return { error: 'Not authenticated' }
    const userId = userData.user.id
    const today = await getRequestToday()

    const retired = await retirePlanFrom(supabase, userId, today)
    if (retired.error) return { error: 'Could not clear your plan. Try again.' }
    await refreshWatchQuietly(supabase, userId, today)

    revalidatePath('/plan')
    return { success: true }
}
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/utils/garmin/ src/app/plan/ src/utils/planner/plan-rows.test.ts`, then
`npx tsc --noEmit`, then
`npx eslint src/utils/garmin/watch-refresh.ts src/utils/garmin/watch-refresh.test.ts src/app/plan/persist-plan.ts src/app/plan/actions.ts src/app/plan/clear-action.test.ts src/utils/planner/plan-rows.test.ts`.

Expected: all pass, including `replan-action.test.ts`. `tsc` is clean, and eslint shows no errors.

- [ ] **Step 6: Commit**

```bash
for f in src/utils/garmin/watch-refresh.ts src/utils/garmin/watch-refresh.test.ts src/app/plan/persist-plan.ts src/app/plan/actions.ts src/app/plan/clear-action.test.ts src/utils/planner/plan-rows.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/garmin/watch-refresh.ts src/utils/garmin/watch-refresh.test.ts src/app/plan/persist-plan.ts src/app/plan/actions.ts src/app/plan/clear-action.test.ts src/utils/planner/plan-rows.test.ts
git commit -m "fix(watch): a manual plan save or clear brings the watch along at once, quietly" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: The generator — an unchecked lead-in, and the split (U7, U8, U9)

**Files:**
- Create: `src/utils/running/plan/after-race.ts`, `src/utils/running/plan/week-sizing.ts`,
  `src/utils/running/plan/after-race.test.ts`
- Modify: `src/utils/running/plan/generate.ts` (most of the file: the moves, and `generatePlan`
  splitting in two)
- Modify: `src/utils/running/plan/generate.test.ts` (the after-race block, 229–287, moves out)
- Modify: `src/utils/running/coach/ops.ts` (one comment, line 228)

**Interfaces:**
- Consumes: nothing new.
- Produces:
  - in `after-race.ts`: `export function afterRaceReferences(input: GenerateInput, fromWeek: string, draft: (input: GenerateInput) => Pick<GenerateResult, 'drafts' | 'weeks'>): { refLong: number; prevLong: number } | null`;
  - in `week-sizing.ts`: `export type GenerationState`, `export function activeHold`, `export function sizeWeek`, `export function maintenanceLayout`;
  - `generatePlan`'s signature and result are unchanged.

- [ ] **Step 1: Move the after-race tests, and write the new ones**

Create `src/utils/running/plan/after-race.test.ts`:

```ts
import { describe, it, expect, vi } from 'vitest'
import { generatePlan, type GeneratePlan } from './generate'
import { checkPlanInvariants } from './invariants'
import type { Fitness, PlanWorkout, WorkoutDraft } from './types'

// Every check runs the real invariants; a test can count the checks, or make one of them fail (U7).
vi.mock('./invariants', async importOriginal => {
    const actual = await importOriginal<typeof import('./invariants')>()
    return { ...actual, checkPlanInvariants: vi.fn(actual.checkPlanInvariants) }
})
const actual = await vi.importActual<typeof import('./invariants')>('./invariants')

const HR = { max: 190, rest: 50, lthr: 172 }
const fitness = (vdot: number, date: string): Fitness => ({
    vdot, source: 'manual', distance_m: 5000, seconds: 1350, date, confidence: 'high', last_raise_on: null, last_reanchor_on: null,
})
const slot = (drafts: readonly WorkoutDraft[], week: string, n: number) => drafts.find(d => d.week_start === week && d.slot === n)
const asRows = (drafts: readonly WorkoutDraft[], status: (d: WorkoutDraft) => PlanWorkout['status']): PlanWorkout[] =>
    drafts.map(d => ({ ...d, status: status(d) }))
```

Then **move** the whole `describe('generatePlan: the after-race window (Wave 5 V2)', …)` block from
`generate.test.ts` (lines 229–286) into this file, unchanged. Delete it from `generate.test.ts`
together with the blank line after it (287). `generate.test.ts` keeps its own `asRows`, `slot` and
`GenerateInput` uses: they have callers outside the block.

Add these three tests at the end of the moved `describe`, before its closing `})`:

```ts
    it('takes a completed long run as it was run, not as the lead-in drafts it (U9)', () => {
        // The 2027-04-26 long run was drafted at 12.5 km and run at 11: the next week grows from 11 by a distance block's 1 km.
        const rows = ranUntil('2027-05-03').map(r => (r.week_start === '2027-04-26' && r.slot === 2 ? { ...r, distance_km: 11 } : r))
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume, existing: rows })
        expect(longs(again.drafts)).toEqual([12, 9])
    })

    it('checks only the plan it returns, never the lead-in, whose drafts are never written (U7)', () => {
        vi.mocked(checkPlanInvariants).mockClear()
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume, existing: ranUntil('2027-05-03') })
        expect(checkPlanInvariants).toHaveBeenCalledTimes(1)
        expect(vi.mocked(checkPlanInvariants).mock.calls[0][1].fromWeek).toBe('2027-05-03')
        expect(longs(again.drafts)).toEqual([13.5, 10])
    })

    it('does not throw for a violation that only the lead-in would have, so the review is never blamed for one (U7)', () => {
        vi.mocked(checkPlanInvariants).mockImplementation((whole, ctx) =>
            (ctx.fromWeek === '2027-04-19' ? ['the lead-in only'] : actual.checkPlanInvariants(whole, ctx)))
        try {
            expect(() => generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume, existing: ranUntil('2027-05-03') })).not.toThrow()
        } finally {
            vi.mocked(checkPlanInvariants).mockImplementation(actual.checkPlanInvariants)
        }
    })
```

- [ ] **Step 2: Run the tests to verify the right ones fail**

Run: `npx vitest run src/utils/running/plan/after-race.test.ts src/utils/running/plan/generate.test.ts`

Expected:
- **U7's two tests FAIL** (measured 2026-11-22):
  - the check runs twice, once for the lead-in (`fromWeek` 2027-04-19) and once for the plan;
  - the lead-in's violation throws `PlanInvariantError: generated plan breaks 1 invariant(s): the lead-in only`.
- **Everything else passes,** including U9 (a guard) and every moved test.

- [ ] **Step 3: `week-sizing.ts`**

Create `src/utils/running/plan/week-sizing.ts`, starting with these imports:

```ts
import { maintenanceChoice, type WeekChoice } from './catalogue'
import { EASY_MIN_KM, MAINTENANCE_BLOCK_WEEKS, PEAK_LONG_KM } from './constants'
import type { GenerateInput } from './generate'
import {
    afterRaceLong, blockEnd, blockPhase, blockTypeOf, maintenanceCeilingKm, maintenanceEasy, maintenanceLong,
    nextBlockType, type BlockType,
} from './maintenance'
import { maintenancePosition, rhythmRestarts } from './phases'
import { addWeeks, environmentOf, seasonOf } from './season'
import type { Environment, HoldAdjustment, PlanAdjustments, PlanWeek } from './types'
import {
    fillEasy, floorHalf, longRunCap, rampFactor, sizeCutbackWeek, sizeProgressingWeek, sizeTaperWeek, type WeekSizing,
} from './volume'

/**
 * How the generator sizes a week and lays out a maintenance plan's weeks (running plan spec §6.7, §6.9).
 * Split out of generate.ts by the Wave 6 plan (U8); the code is unchanged.
 */
```

Then **move** these from `generate.ts`, verbatim, into this file:
- `activeHold`, with its doc comment (lines 66–70). It stays exported.
- `type State` (lines 82–90), renamed and exported: `export type GenerationState = {`.
- `sizeWeek`, with its doc comment (lines 267–319), now exported, with `state: State` renamed
  `state: GenerationState`.
- `maintenanceLayout`, with its doc comment (lines 321–357), now exported, with `state: State`
  renamed `state: GenerationState`.

`import type` from `./generate` is erased at build time, so the two files do not import each other's
values.

- [ ] **Step 4: `after-race.ts`**

Create `src/utils/running/plan/after-race.ts`:

```ts
import { AFTER_RACE_WINDOW_WEEKS } from './constants'
import type { GenerateInput, GenerateResult } from './generate'
import { PROGRESSING } from './invariants'
import { addWeeks } from './season'
```

Then **move** `afterRaceReferences` and its doc comment from `generate.ts` (lines 112–147), with
three changes:
1. **The function is exported,** and its signature becomes:

   ```ts
   export function afterRaceReferences(
       input: GenerateInput,
       fromWeek: string,
       draft: (input: GenerateInput) => Pick<GenerateResult, 'drafts' | 'weeks'>,
   ): { refLong: number; prevLong: number } | null {
   ```
2. **The lead-in is drafted, not generated:**
   `const lead = generatePlan({ ...input, fromWeek: afterRace.week })` becomes
   `const lead = draft({ ...input, fromWeek: afterRace.week })`.
3. **The doc comment gains a final paragraph:**

   ```ts
    *
    * The lead-in is drafted with `draft`, which never checks the invariants (Wave 6 U7): its drafts are
    * never written, and the generation that asked for it checks its own result against the references
    * returned here. So a lead-in cannot throw PlanInvariantError, and ops.ts never blames the review's
    * operations for a violation only the lead-in would have had.
   ```

- [ ] **Step 5: `generate.ts` — the moves, and `draftPlan`**

1. **The imports** become:

```ts
import { afterRaceReferences } from './after-race'
import { MAIN_SETS, raceWeekChoices, type QualityChoice, type WeekChoice } from './catalogue'
import { INTENSITY_BY_KIND, RACE_WEEK_STRIDE_COUNT, RECOVERY_MINUTES, STRIDE_COUNT } from './constants'
import { checkPlanInvariants, PROGRESSING } from './invariants'
import { raceWeeks, rhythmRestarts } from './phases'
import { renderWorkout } from './render'
import { environmentOf, slotsOf } from './season'
import {
    easyStructure, estimate, goalPaceOf, longFinishKm, longStructure, qualityStructure, raceStructure, timeTrialStructure,
    type StructureContext,
} from './structure'
import type {
    EffectiveHr, Environment, PlanWeek, PlanWorkout, RunningPlanRow, Slot, Structure, VolumeInputs, WorkoutDraft, WorkoutKind,
} from './types'
import { sizeRaceWeek, treadmillCapKm } from './volume'
import { maintenanceLayout, sizeWeek, type GenerationState } from './week-sizing'
import { buildZones, type LastTimePaces, type Zones } from './zones'
```

2. **Remove what moved:** `activeHold`, `type State`, `afterRaceReferences`, `sizeWeek` and
   `maintenanceLayout`.
3. **Replace `generatePlan`** (lines 149–265) with `draftPlan` and a new `generatePlan`. The body
   of `draftPlan` is today's `generatePlan` from `const { plan } = input` through the end of the
   `weeks.forEach(…)` (lines 150–246), with exactly two edits:
   - `const lead = afterRaceReferences(input, fromWeek)` becomes
     `const lead = afterRaceReferences(input, fromWeek, draftPlan)`, and the comment above it gains
     a line: `// U7 (Wave 6): the lead-in is drafted, never checked; only the plan that is written is.`
   - `const state: State = {` becomes `const state: GenerationState = {`.

```ts
/** What draftPlan returns: the result, and what the check of it needs. */
type Drafted = GenerateResult & { fromWeek: string; refLong: number }

/**
 * Drafts every week from `fromWeek` on, without checking the result (Wave 6 U7). generatePlan checks
 * what it returns; the after-race lead-in is drafted with this alone, since its drafts are never written.
 */
function draftPlan(input: GenerateInput): Drafted {
    // … lines 150–246 of today's generatePlan, with the two edits above …
    return { drafts, weeks, treadmillCapKm: tmCap, fromWeek, refLong }
}

export function generatePlan(input: GenerateInput): GenerateResult {
    const { plan } = input
    const { drafts, weeks, treadmillCapKm: tmCap, fromWeek, refLong } = draftPlan(input)

    // Check the whole plan as it will stand: earlier weeks as they are, kept slots, then the drafts.
    const plannedDrafts: PlanWorkout[] = drafts.map(d => ({ ...d, status: 'planned' as const }))
    const whole: PlanWorkout[] = [
        ...input.existing.filter(r => r.status !== 'planned' || r.week_start < fromWeek),
        ...plannedDrafts,
    ]
    const violations = checkPlanInvariants(whole, {
        plan: { kind: plan.kind, distance: plan.distance, race_date: plan.race_date, start_week: plan.start_week, restarts: rhythmRestarts(plan.adjustments) },
        fromWeek,
        // V2: invariant 2 checks the reference this generation actually started from.
        volume: { ...input.volume, longest_30d_km: refLong },
        treadmillCapKm: tmCap,
        previous: input.existing,
        previousRace: null,
    })
    if (violations.length > 0) throw new PlanInvariantError(violations)
    return { drafts, weeks, treadmillCapKm: tmCap }
}
```

   (`// … lines 150–246 …` is where the moved body goes. It is not code to type, and nothing else in
   it changes.)
4. **The module comment** (lines 28–36): after "within the plan's own progression in the after-race
   window (§6.9)", add "(a lead-in drafted, never checked: Wave 6 U7)".
5. **Check the sizes:**
   `wc -l src/utils/running/plan/generate.ts src/utils/running/plan/week-sizing.ts src/utils/running/plan/after-race.ts`.
   Each must be under 300; `generate.ts` should come out at about 240.

- [ ] **Step 6: `ops.ts`'s comment**

In `src/utils/running/coach/ops.ts`, line 228 reads
`// One regeneration from next Monday; the generator checks the whole plan and a violation is the operations' (R5).`.
Change it to:

```ts
    // One regeneration from next Monday; the generator checks the whole plan and a violation is the operations' (R5).
    // The after-race lead-in is never checked (Wave 6 U7), so no violation of its own can land here.
```

- [ ] **Step 7: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running/`, then `npx tsc --noEmit`, then
`npx eslint src/utils/running/plan/ src/utils/running/coach/ops.ts`.

Expected: everything passes, including U7's two tests and every test in `generate.test.ts`,
`ops.test.ts`, `ease.test.ts`, `persist.test.ts` and `lifecycle.test.ts`. `tsc` is clean, and eslint
shows no errors (unused imports included).

- [ ] **Step 8: Commit**

```bash
for f in src/utils/running/plan/after-race.ts src/utils/running/plan/week-sizing.ts src/utils/running/plan/generate.ts src/utils/running/plan/after-race.test.ts src/utils/running/plan/generate.test.ts src/utils/running/coach/ops.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/running/plan/after-race.ts src/utils/running/plan/week-sizing.ts src/utils/running/plan/generate.ts src/utils/running/plan/after-race.test.ts src/utils/running/plan/generate.test.ts src/utils/running/coach/ops.ts
git commit -m "fix(running): the after-race lead-in is drafted, never checked, and the generator splits under 300 lines" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Every status line is always mounted (U10)

**Files:**
- Create: `src/app/plan/outcome-status.tsx`, `src/app/plan/outcome-status.test.tsx`
- Modify: `src/app/plan/coach-card.tsx` (38–46), `src/app/plan/running/review-card.tsx` (41–49),
  `src/app/plan/running/goal-bar.tsx` (8, 112–126), `src/app/plan/running/fitness-dialog.tsx`
  (imports; 85–88; 115–118)
- Test: `src/app/plan/coach-card.test.tsx`, `src/app/plan/running/review-card.test.tsx`,
  `src/app/plan/running/goal-bar.test.tsx`, `src/app/plan/running/status-card.test.tsx`

**Interfaces:**
- Consumes: nothing new.
- Produces, in `src/app/plan/outcome-status.tsx`:
  - `export type Outcome = { text: string; ok: boolean }`
  - `export function OutcomeStatus({ outcome, className }: { outcome: Outcome | null; className?: string })`

- [ ] **Step 1: Write the failing tests**

Create `src/app/plan/outcome-status.test.tsx`:

```tsx
import { describe, it, expect } from 'vitest'
import { render, screen } from '@testing-library/react'
import { OutcomeStatus } from './outcome-status'

describe('OutcomeStatus (U10)', () => {
    it('is mounted and empty before there is an outcome, and drops its top margin while empty', () => {
        render(<OutcomeStatus outcome={null} className="mt-3" />)
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        expect(status).toHaveClass('mt-3', 'empty:mt-0')
    })

    it('shows the text in the same node: muted when it went well, red when it did not', () => {
        const { rerender } = render(<OutcomeStatus outcome={null} />)
        const status = screen.getByRole('status')
        rerender(<OutcomeStatus outcome={{ ok: true, text: 'Plan updated.' }} />)
        expect(screen.getByRole('status')).toBe(status)
        expect(status).toHaveTextContent('Plan updated.')
        expect(status).toHaveClass('text-muted-foreground')
        rerender(<OutcomeStatus outcome={{ ok: false, text: 'Not authenticated' }} />)
        expect(screen.getByRole('status')).toBe(status)
        expect(status).toHaveClass('font-medium', 'text-destructive')
        expect(status).not.toHaveClass('text-muted-foreground')
    })
})
```

In `src/app/plan/coach-card.test.tsx`, add at the end of the `describe`:

```tsx
    it('keeps its status region mounted, empty until Re-plan answers, so the outcome is announced (U10)', async () => {
        render(<CoachCard summary={summary} onReplanAction={vi.fn().mockResolvedValue({ error: 'Not authenticated' })} />)
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        await userEvent.click(screen.getByRole('button', { name: /re-plan now/i }))
        await waitFor(() => expect(status).toHaveTextContent('Not authenticated'))
        expect(screen.getByRole('status')).toBe(status)
    })
```

In `src/app/plan/running/review-card.test.tsx`, add at the end of the `describe`:

```tsx
    it('keeps its status region mounted, empty until Review my run answers (U10)', async () => {
        render(<ReviewCard review={REVIEW} onReplanAction={vi.fn().mockRejectedValue(new Error('Failed to fetch'))} />)
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        await userEvent.click(screen.getByRole('button', { name: 'Review my run' }))
        await waitFor(() => expect(status).toHaveTextContent(REPLAN_THREW))
        expect(screen.getByRole('status')).toBe(status)
    })
```

In `src/app/plan/running/goal-bar.test.tsx`:
1. **Imports.** Change line 2 to `import { render, screen, waitFor } from '@testing-library/react'`.
2. **The five waits.** Replace each `expect(await screen.findByRole('status')).toHaveTextContent(X)`
   (lines 34, 42, 86, 92, 100) with `await waitFor(() => expect(screen.getByRole('status')).toHaveTextContent(X))`.
   Keep `X` as it is in each line. The region now exists before its text does, so `findByRole`
   would no longer wait for the text.
3. **A new test** at the end of the `describe`:

   ```tsx
    it('keeps its status region mounted, empty until a save answers (U10)', async () => {
        renderBar({ plan: RACE_PLAN })
        const status = screen.getByRole('status')
        expect(status).toBeEmptyDOMElement()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Save goal' }))
        await waitFor(() => expect(status).toHaveTextContent('Goal saved. Your plan is updated.'))
        expect(screen.getByRole('status')).toBe(status)
    })
   ```

In `src/app/plan/running/status-card.test.tsx`:
1. **Imports.** Change line 2 to `import { render, screen, waitFor, within } from '@testing-library/react'`.
2. **The two waits.** Replace lines 98 and 108,
   `expect(await within(screen.getByRole('dialog')).findByRole('alert')).toHaveTextContent(X)`, with
   `await waitFor(() => expect(within(screen.getByRole('dialog')).getByRole('alert')).toHaveTextContent(X))`.
   Keep `X` as it is in each line.
3. **A new test** at the end of the `describe`:

   ```tsx
    it("keeps the fitness dialog's regions mounted: the saved line on the card, the error inside the dialog (U10)", async () => {
        renderCard()
        // Two status regions on the card, both empty: the fitness line and the switch's (Wave 5 V7).
        const regions = screen.getAllByRole('status')
        expect(regions).toHaveLength(2)
        for (const region of regions) expect(region).toBeEmptyDOMElement()
        await userEvent.setup().click(screen.getByRole('button', { name: 'Edit fitness inputs' }))
        expect(within(screen.getByRole('dialog')).getByRole('alert')).toBeEmptyDOMElement()
    })
   ```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/app/plan/`

Expected FAILS:
- `outcome-status.test.tsx` does not load: the module does not exist.
- The new coach-card, review-card and goal-bar tests: no `status` role is found before the click.
- The new status-card test: one status region instead of two.
- The dialog-alert test: no `alert` before a failure.

The edited `waitFor` lines pass before and after.

- [ ] **Step 3: Write `OutcomeStatus`**

Create `src/app/plan/outcome-status.tsx`:

```tsx
import { cn } from '@/lib/utils'

export type Outcome = { text: string; ok: boolean }

/**
 * An action's outcome, for screen readers and the eye (running plan Wave 6, U10). The region is always
 * mounted and only its text changes: a status region inserted together with its text is often not
 * announced (Wave 5 V7 did the same for the watch switch). Empty, it takes no room: its top margin
 * applies only while it has text. Place it in a wrapper with the control it reports on, not as a
 * child of a `space-y-*` stack, whose margin would then sit under that control even while this is empty.
 */
export function OutcomeStatus({ outcome, className }: { outcome: Outcome | null; className?: string }) {
    return (
        <p
            role="status"
            className={cn('text-sm empty:mt-0', outcome?.ok === false ? 'font-medium text-destructive' : 'text-muted-foreground', className)}
        >
            {outcome?.text ?? null}
        </p>
    )
}
```

- [ ] **Step 4: Use it on the cards**

1. **`src/app/plan/coach-card.tsx`.** Add `import { OutcomeStatus } from './outcome-status'`.
   Replace the Re-plan button and the outcome block (lines 38–46) with the following. `cn` stays:
   the icon and the status line still use it.

```tsx
                <div>
                    <Button type="button" variant="outline" className="h-11 w-full" onClick={replan} disabled={isPending}>
                        <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
                        {isPending ? 'Re-planning…' : 'Re-plan now'}
                    </Button>
                    <OutcomeStatus outcome={outcome} className="mt-3" />
                </div>
```

2. **`src/app/plan/running/review-card.tsx`.** Add `import { OutcomeStatus } from '../outcome-status'`.
   Replace the button and the outcome block (lines 41–49) with the following. `cn` stays.

```tsx
                <div>
                    <Button type="button" variant="outline" className="h-11 w-full" onClick={replan} disabled={isPending}>
                        <RefreshCw className={cn('h-4 w-4', isPending && 'animate-spin')} />
                        {isPending ? 'Reviewing…' : 'Review my run'}
                    </Button>
                    <OutcomeStatus outcome={outcome} className="mt-3" />
                </div>
```

3. **`src/app/plan/running/goal-bar.tsx`.** Delete `import { cn } from '@/lib/utils'` (line 8): its
   only use was the outcome line. Add `import { OutcomeStatus } from '../outcome-status'`. Replace
   the buttons' grid and the outcome block (lines 112–126) with the following. The card's stack is
   `space-y-4`, hence `mt-4`.

```tsx
                <div>
                    <div className="grid gap-2 sm:grid-cols-2">
                        <Button type="button" className="h-11" onClick={saveGoal} disabled={isPending}>
                            {isPending ? 'Saving…' : 'Save goal'}
                        </Button>
                        {plan?.kind !== 'maintenance' && (
                            <Button type="button" variant="outline" className="h-11" onClick={startMaintenance} disabled={isPending}>
                                {plan ? 'No race' : 'Start maintenance plan'}
                            </Button>
                        )}
                    </div>
                    <OutcomeStatus outcome={outcome} className="mt-4" />
                </div>
```

4. **`src/app/plan/running/fitness-dialog.tsx`.**
   - Add `import { OutcomeStatus, type Outcome } from '../outcome-status'`.
   - After `hrFieldsOf`, add
     `const SAVED: Outcome = { ok: true, text: 'Fitness inputs saved. Your plan is updated.' }`.
   - Replace the trigger button and the `saved` line (lines 85–88) with the following. The status
     card's stack is `space-y-3`.

```tsx
            <div>
                <Button type="button" variant="outline" className="h-11 w-full" onClick={openDialog}>
                    Edit fitness inputs
                </Button>
                <OutcomeStatus outcome={saved ? SAVED : null} className="mt-3" />
            </div>
```

   - Replace the Save button and the `failure` line (lines 115–118) with the following. The
     dialog's stack is `space-y-4`.

```tsx
                        <div>
                            <Button type="button" className="h-11 w-full" onClick={save} disabled={isPending}>
                                {isPending ? 'Saving…' : 'Save'}
                            </Button>
                            <p role="alert" className="mt-4 text-sm font-medium text-destructive empty:mt-0">{failure}</p>
                        </div>
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/app/plan/`, then `npx tsc --noEmit`, then
`npx eslint src/app/plan/outcome-status.tsx src/app/plan/outcome-status.test.tsx src/app/plan/coach-card.tsx src/app/plan/running/review-card.tsx src/app/plan/running/goal-bar.tsx src/app/plan/running/fitness-dialog.tsx src/app/plan/coach-card.test.tsx src/app/plan/running/review-card.test.tsx src/app/plan/running/goal-bar.test.tsx src/app/plan/running/status-card.test.tsx`.

Expected: all pass, including `running-tab.test.tsx` and `watch-switch.test.tsx`. `coach-card.test.tsx`'s
"runs Re-plan…" is known to flake under full-suite load (memory note): if it fails, rerun it on its own
before suspecting this change. `tsc` is clean, and eslint shows no errors.

- [ ] **Step 6: Commit**

```bash
for f in src/app/plan/outcome-status.tsx src/app/plan/outcome-status.test.tsx src/app/plan/coach-card.tsx src/app/plan/running/review-card.tsx src/app/plan/running/goal-bar.tsx src/app/plan/running/fitness-dialog.tsx src/app/plan/coach-card.test.tsx src/app/plan/running/review-card.test.tsx src/app/plan/running/goal-bar.test.tsx src/app/plan/running/status-card.test.tsx; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/app/plan/outcome-status.tsx src/app/plan/outcome-status.test.tsx src/app/plan/coach-card.tsx src/app/plan/running/review-card.tsx src/app/plan/running/goal-bar.tsx src/app/plan/running/fitness-dialog.tsx src/app/plan/coach-card.test.tsx src/app/plan/running/review-card.test.tsx src/app/plan/running/goal-bar.test.tsx src/app/plan/running/status-card.test.tsx
git commit -m "fix(plan): every status line is announced: its live region is always mounted" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Hand-over (U11)

**Files:**
- Modify: `docs/superpowers/plans/2026-11-22-running-plan-wave-5.md` (Task 3's SQL block, 973–980)
- Modify: `AGENTS.md` (the project-structure line for `src/utils/garmin/`)

- [ ] **Step 1: The Wave 5 plan's SQL block**

In `docs/superpowers/plans/2026-11-22-running-plan-wave-5.md`, Task 3's migration block ends with
these lines:

```sql
-- Idempotent: the constraint is dropped if present and added again.

ALTER TABLE public.planned_sessions
    DROP CONSTRAINT IF EXISTS planned_sessions_activity_type_id_fkey;

ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_activity_type_id_fkey
    FOREIGN KEY (activity_type_id) REFERENCES public.activity_types(id) ON DELETE NO ACTION;
```

Replace them with what was committed in
`supabase/migrations/20261122000100_planned_sessions_activity_type_no_action.sql`:

```sql
-- Idempotent, and one statement: the constraint is dropped if present and added again in a single
-- ALTER TABLE, so the two cannot be separated, whatever applies the file: no moment exists with the old
-- key gone and the new one not yet there (Wave 5, final review).

ALTER TABLE public.planned_sessions
    DROP CONSTRAINT IF EXISTS planned_sessions_activity_type_id_fkey,
    ADD CONSTRAINT planned_sessions_activity_type_id_fkey
        FOREIGN KEY (activity_type_id) REFERENCES public.activity_types(id) ON DELETE NO ACTION;
```

Then, right after the closing fence of that block, add one line:
`*Updated by the Wave 6 plan (U11): this block now matches the committed migration.*`

- [ ] **Step 2: AGENTS.md**

In AGENTS.md's project structure, the `garmin/` line ends with
`the watch (workout payload, reconcile)`. Change that to
`the watch (workout payload, reconcile, row stamps, refresh after a manual plan change)`.

- [ ] **Step 3: The full gate**

Check `docker ps` (lists `supabase_db_Sport-tracker`) and `df -h /c` (at least 2 GB free). Then run:

```bash
npm run lint
npx tsc --noEmit
npm run test
npm run build
```

Expected:
- **lint:** 0 errors (the warnings that predate this wave are fine);
- **tsc:** clean;
- **tests:** every file passes, and only the live Claude test (`live.test.ts`) is skipped;
- **build:** compiles.

If a stack-backed suite reports skipped, the stack was down, and the run has proved nothing.

- [ ] **Step 4: Browser check of the status lines, mobile first**

Run the app against the **local** stack, never production:
`NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321 NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<local anon key> npx next dev --webpack`.
Turbopack fails on `tailwindcss` with the local URL (Wave 4 memory note). Sign in as
`ada@arena.test` / `password123!`, open `/plan`, and use the Running tab. Check at 390×844 in light
and dark:
1. **Before any action:** there is no extra gap under Edit fitness inputs, Save goal or Review my
   run, compared with `main`. The empty regions take no room.
2. **Edit fitness inputs, then Save:** "Fitness inputs saved. Your plan is updated." shows under the
   button, 12 px below it, and the dialog is closed.
3. **Save goal:** its outcome shows under the buttons, 16 px below them.
4. **Throughout:** no horizontal overflow, and every button is still 44 px tall.

Do not tap Re-plan now or Review my run: both call Claude. Their cards' tests cover them.

- [ ] **Step 5: roborev**

After the last commit, wait for roborev's reviews of every commit on the branch:
`node .claude/hooks/roborev-open-findings.mjs </dev/null`. Report any failing review to the owner,
who runs `/roborev-fix`. An agent never triggers it.

- [ ] **Step 6: Commit**

```bash
for f in docs/superpowers/plans/2026-11-22-running-plan-wave-5.md AGENTS.md; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add docs/superpowers/plans/2026-11-22-running-plan-wave-5.md AGENTS.md
git commit -m "docs(running): the Wave 5 plan's SQL matches its migration, and AGENTS.md names the watch's new files" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

## What the next waves inherit

- **Still accepted (V5).** A schedule call that fails, or answers without an id, may leave an entry
  that Garmin knows and the row does not. Finding it needs Garmin's calendar endpoint, which nothing
  has verified.
- **The owner's live checks, after merge (spec §16):**
  - the step notes;
  - the pace bounds' order;
  - the half's 21,097.5 m race step, which needs a race week inside the window;
  - the home screen, which needs a workout on the day.
- **A slower manual save.** A manual save or clear now waits for the watch reconcile. With workouts
  to remove, that is a few Garmin calls. If it ever feels slow, the reconcile could be deferred with
  Next's `after()`. This plan keeps it inline, so a test can see it run.
