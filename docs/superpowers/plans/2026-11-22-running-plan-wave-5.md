# Running Plan — Wave 5: the carry-forward — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Clear everything Wave 4 carried forward:
- after a race, the first maintenance block keeps its own long-run progression when it is
  regenerated;
- nothing the watch reconcile puts on Garmin is ever left without a row to find it, even when
  two reconciles run at once or a stamp fails;
- deleting an activity type can no longer drop planned sessions behind the reconciles' backs;
- the watch switch's messages are announced by screen readers.

**Architecture:**
- **The after-race window (Task 1).** A maintenance generation that starts after the after-race
  week, and no later than four weeks after it, seeds its long-run references from a lead-in: the
  same generation run from the after-race week. It takes the lesser of that and
  `longest_30d_km`. The change is pure and lives in `generate.ts`. No input changes, so both
  callers get it: `regeneratePlan` and the review's operations.
- **The watch reconcile (Task 2).** Every write of a row's Garmin ids becomes compare-and-set on
  `garmin_workout_id`. A send whose stamp is lost or fails takes back off Garmin what it has just
  put there, and a removal never clears a row another run has stamped since. The change lives in
  `workout-sync.ts`.
- **The foreign key (Task 3).** One migration turns `planned_sessions.activity_type_id`'s
  `ON DELETE CASCADE` into `NO ACTION`, with an integration test against the local stack.
- **The switch (Task 4).** Both message regions are always mounted, and only their text changes.
- **Hand-over (Task 5).** The full gate, a browser check of the switch, and roborev. The
  controller then prepares the migration's deploy for the owner's approval.

One migration that only swaps a foreign key. No new table, column, route, environment variable or
dependency.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres 17 locally,
`@supabase/supabase-js`), `garmin-auth` 0.7, date-fns 4, vitest with jsdom and Testing Library. All
of them are already installed.

**Spec:** `docs/superpowers/specs/2026-11-19-running-plan-design.md`. Before Task 1, read:
- §6.7 (volume) and §6.9 (maintenance), **including the after-race window this plan's commit adds**;
- §10.2, **including the "Added by the Wave 5 plan" list**, and §10.6;
- §14 item 5 and §16's live-check record.

Also read the earlier decisions this plan cites:
- Wave 4's W2, W4, W8, W10, W11, W14 and W19: `docs/superpowers/plans/2026-11-22-running-plan-wave-4.md`;
- Wave 2a's D12, the race transition: `docs/superpowers/plans/2026-11-19-running-plan-wave-2a.md`.

This plan's decisions are numbered **V1–V8**.

## Global Constraints

- Mobile first: 44 px touch targets (`h-11` / `min-h-11`), no horizontal overflow, checked at a
  phone viewport before desktop (AGENTS.md, spec §9).
- Every user-facing string is English. Use "you", plain words, no exclamation marks. This wave adds
  no new string.
- Every new number lives in `src/utils/running/plan/constants.ts` (spec §6).
- Pure modules take rows and return values. Database reads and writes live in files whose names say
  so (`workout-sync.ts`, `persist.ts`).
- Every write names `user_id` and runs under the caller's session. A database error becomes
  `'<table> <step>: <code>'` and is never logged with a payload (spec §12.8; AGENTS.md multi-user
  rules 2, 3 and 8).
- Nothing logged contains a Garmin payload, a token, laps, HR or a brief. Only a step name, a status
  code, or a workout's id.
- Garmin calls are sequential, never parallel. `GarminClient` refreshes on a 401 inside each request,
  with no lock.
- Migrations are idempotent and carry their RLS intent in a SQL comment at the top (AGENTS.md
  "Supabase Rules"). **No agent applies a migration to production.** Only the controller prepares
  that, and only with the owner's explicit yes (AGENTS.md "deploying to production").
- No `any`. No new dependency. Files stay under ~300 lines; a component over that is split.
- Every touched file is UTF-8, written with the Write or Edit tools, never PowerShell
  `Set-Content`/`Out-File`. Before each commit, check every touched file:
  `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- Tests sit next to the source as `*.test.ts(x)`. Integration tests against the local stack
  self-skip when it is down (`checkStackIsUp`). Before trusting a green run, check that `docker ps`
  lists `supabase_db_Sport-tracker`. **A suite that skipped has proved nothing.**
- Commits: at least one per task, the message ending with the attribution line the session gives.
  Never `--no-verify`.
- **C: is nearly full on this machine** (8.6 GB free on 2026-11-22; it hit 100% on 2026-11-21).
  Before the first test run of each task, check `df -h /c`. Below 2 GB free, stop and report: tests,
  builds, Docker and roborev all fail with ENOSPC.

## The gate before any implementation

**roborev reviews this plan before any implementation agent is dispatched** (AGENTS.md,
"Multi-agent wave workflow", rule 2):
1. The controller commits this plan on branch `running-plan-wave-5`. The same commit carries the
   spec's updates for V2–V6 (§6.7, §6.9, §10.2, §10.6, §14, §16).
2. Wait for roborev's review of that commit: `node .claude/hooks/roborev-open-findings.mjs </dev/null`.
3. **Stop and report the findings to the owner**, who runs `/roborev-fix`. An agent never
   triggers it.
4. Only once the plan's review is closed does Task 1 start. Before dispatching, measure the machine
   (rule 1): the per-call shell floor, `docker ps`, `roborev status`, `df -h /c`.
5. **This plan's tasks are sequential.** Tasks 2 and 3 both use the local database, and Task 3 runs
   `npx supabase db reset`. A reset under another task's integration suite drops its rows mid-run
   (Arena Wave 5's lesson). At most two implementation agents may run at once (rule 3), but here
   only one runs.

## Deploy order

Migration `20261122000100_planned_sessions_activity_type_no_action.sql` changes only a foreign key's
delete rule. No code depends on it, so it is harmless either side of the merge. Like every
migration, it reaches production only with the owner's explicit yes, after the AGENTS.md sequence:
1. a clean local reset;
2. the full SQL shown to the owner;
3. `npx supabase migration list --linked` and `npx supabase db push --dry-run`;
4. the yes;
5. the push with the approval marker;
6. a read-only check (V9) that production's `pg_constraint` shows **exactly one** foreign key on
   `planned_sessions.activity_type_id`, with `confdeltype = 'a'` (`NO ACTION`). The early
   migrations were applied by hand before the 2026-08-19 history repair, so if production's
   constraint carries a different name, the migration's `DROP CONSTRAINT IF EXISTS` misses it and
   the old `CASCADE` key stays beside the new one:

   ```sql
   SELECT c.conname, c.confdeltype
   FROM pg_constraint c
   JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = ANY (c.conkey)
   WHERE c.conrelid = 'public.planned_sessions'::regclass
     AND c.contype = 'f'
     AND a.attname = 'activity_type_id';
   ```

   One row, `planned_sessions_activity_type_id_fkey | a`, is the pass. Any other answer stops
   the deploy and goes back to the owner;
7. `migration list --linked` again.

The controller proposes applying it **before** the merge, as in earlier waves, so `main` never
describes a schema production lacks.

## Decisions this plan makes

The spec is binding. Where it is silent, ambiguous, or contradicted by the code, this plan decides.
Code comments cite these numbers.

- **V1 — Scope.** Every item Wave 4 carried forward (memory note "Running plan Wave 4
  carry-forward"), plus two gaps found while planning. The owner's decisions on 2026-11-22: the
  ramp cap (V2), the `NO ACTION` migration (V6), and compare-and-set stamps rather than a lock (V3).

  | Carried from | Item | Task |
  |---|---|---|
  | Wave 4 | after-race long runs in weeks 2–4 are sized from a `longest_30d_km` that still holds the race plan's long runs (V2) | 1 |
  | *found while planning* | the horizon's extension seeds the second block from the same pre-race peak (V2) | 1 |
  | Wave 4 | the switch's reconcile takes no lock against a morning run (V3) | 2 |
  | Wave 4 | orphan: a database error on the first stamp (V4) | 2 |
  | *found while planning* | orphan: a database error on the second stamp leaves an entry no row knows (V4) | 2 |
  | Wave 4 | orphan: a schedule response without an id (V5: accepted, documented) | none |
  | Wave 4 | `planned_sessions.activity_type_id ON DELETE CASCADE` orphans Garmin workouts and Google events (V6) | 3 |
  | Wave 4 | the switch's live region is mounted only with a message (V7) | 4 |
  | Wave 4 W19 | a manual plan save does not reconcile the watch (V8) | none |

- **V2 — The after-race window.** Wave 4's W14 caps the after-race week's long run at 0.7 × the
  race plan's peak. A later week still re-anchors on `longest_30d_km`, which leaves the race out
  but keeps the race plan's other long runs. A regeneration from the block's second week (an HR
  change, a Running-tab save, a review operation) therefore gave 16, 16 and 12 km, where the
  transition had given 12.5, 13.5 and 10. The extension that adds the second block during the
  first block's last week did the same: a pace block held at 16 km.
  - **The rule** (spec §6.9): a maintenance generation whose `fromWeek` is after
    `adjustments.after_race.week`, and no later than `AFTER_RACE_WINDOW_WEEKS` (4) after it, takes
    its two long-run references from a **lead-in**: the same generation run from the after-race
    week.
    - `refLong` is the last progressing, non-cutback long run before `fromWeek`.
    - `prevLong` is the long run of the week just before `fromWeek`. A cutback week is sized
      from it.
    - Completed and missed long runs count as they are, planned ones as the lead-in generates
      them: "as if every planned long run had been run".
    - The generation then uses `min(lead-in, longest_30d_km)` for each, so actual runs can still
      pull a reference down.
  - **Why four weeks, and why no `today` input.** The transition starts maintenance at
    `max(next Monday, the race's week + 2 weeks)` (D12, `reconcile.ts`), so the race is at least
    8 days before the after-race week. A run is in `longest_30d_km` while it is at most 30 days
    old (`LONGEST_DAYS`, inclusive). So every pre-race run is out by the Wednesday of week 4,
    which is after-race week + 23 days. Until then:
    - a regeneration from this week or next Monday starts at week 4 (+3 weeks) at the latest;
    - the stage's extension starts at most at week 5 (+4 weeks), the week after the first block.

    A window measured on `fromWeek` therefore covers every case. `GenerateInput` keeps its shape:
    no caller can forget to pass anything, and the review's operations (`ops.ts`) get the fix for
    free.
  - **The cost of a wider window** is small. A generation that starts inside the window but after
    the pre-race runs have left it can't re-anchor *above* the plan's own progression at its first
    week. Its later weeks progress as usual.
  - **Invariants:** the generation passes its seeded `refLong` to `checkPlanInvariants` as
    `volume.longest_30d_km`. That is the field's documented meaning ("the references for the first
    week from `fromWeek`"), so invariant 2 checks the reference the generator actually used.
  - **Recursion:** the lead-in calls `generatePlan` with `fromWeek` = the after-race week, which is
    outside the window, so it takes no lead-in of its own. The lead-in's own invariant check stays.
    If it throws where the outer generation would not, that is a bug to report, not to catch.
- **V3 — Compare-and-set stamps.** The switch's reconcile (`setSendToWatch`), a morning run and a
  Re-plan can overlap, and nothing locks them apart. Wave 4's W19 accepted that two of them could
  both create a session's workout and orphan one. A lock would cover only one pair of writers, and
  a switch flipped just after the morning's watch step would wait a day. Instead, every write of
  a row's Garmin ids names the `garmin_workout_id` the row must still hold:

  | Write | Must still hold |
  |---|---|
  | a send's first stamp (create) | null |
  | a send's first stamp (recreate) | the old id the run read |
  | a send's second stamp | the id this send just created |
  | a removal's clear | the id the run removed, and the entry it read (V9) |
  | a removal's row delete (cancelled, no event) | the id the run removed, and the entry it read (V9) |

  - **A send whose stamp matches no row** has lost it: the session was deleted (Wave 4's
    roborev 364), or another run stamped it first. Either way it takes back off Garmin what it has
    just created, schedule entry first (W2), and counts the session as `skipped`. Wave 4's `GONE`
    becomes `LOST`, since it now means both.
  - **A removal that matches no row** leaves the row alone. It compares on the workout **and the
    schedule entry** it read (final review, V9). A run that still saw sending on may have recreated
    the session meanwhile, or a send's second stamp may have added the entry. Either way the row
    stays tracked, and a later run removes it.
  - **The interleavings that end tracked.** Two creates: the second stamp loses and withdraws. A
    create against a recreate, when the recreate stamps first: the recreate's delete of the first
    workout may come after that workout's schedule call. The first send's second stamp then loses,
    and its withdrawal removes the entry no row knew about.
  - **One that does not (an accepted residual, spec §10.2).** When the create's second stamp lands
    first, the recreate has read the row between the create's two stamps. It deletes the workout
    but not the entry it never saw, and its own first stamp, compared on the workout alone, then
    wins, so that entry is orphaned. The window is one Garmin round trip. The fix is carried to
    Wave 6.
- **V4 — A failed stamp withdraws too.** A database error on the first stamp left the fresh workout
  on Garmin with no row holding its id. On the second stamp, it left an entry only that run knew:
  the next run's recreate then deleted the workout and orphaned the entry. That entry is the
  broken item the spike left on Connect's home screen. Both now withdraw what the send put on
  Garmin before the error is reported:
  - **After the first stamp:** the workout.
  - **After the second stamp:** the entry, then the workout. The row then holds an id Garmin no
    longer has, with `garmin_synced_at` null. The next run recreates it: the delete answers 404,
    which counts as gone (W2), and a fresh workout is sent.

  Withdrawals stay best effort, and a failed withdrawal is ignored, as in Wave 4. Retrying it
  would leave the same orphan.
- **V5 — Accepted residual: an entry of unknown state.** A schedule call that throws, or answers
  without `workoutScheduleId`, may have created an entry that no row knows about. The next
  recreate then deletes the workout and orphans the entry. The spike saw the call answer with its
  id every time (spike §6, probe 4). Finding a lost entry would need Garmin's calendar endpoint,
  which nothing has verified from Vercel. The run reports the error (`watch schedule: …`), as now.
  So does a process that dies between Garmin's create and the first stamp (W8).
- **V6 — `planned_sessions.activity_type_id` is `ON DELETE NO ACTION`.**
  - **The problem:** `CASCADE` (from `20260626000000`) deleted a type's planned sessions outright.
    Neither reconcile ever saw them, so their Google events and Garmin workouts were left behind.
  - **Today's exposure:** nothing in the app deletes an activity type, and `sessions` already
    refuses (`RESTRICT`) for any type with a logged session. So the cascade can only fire for a
    type with planned sessions but none logged, deleted through the API or the dashboard.
  - **Why `NO ACTION`, not `RESTRICT`:** deleting an account cascades from `auth.users` to both
    `activity_types` and `planned_sessions` in one statement. `NO ACTION` is checked at the end of
    that statement, after every cascade has run. `RESTRICT` is checked as soon as the
    `activity_types` cascade reaches a row, so it could refuse the account deletion depending on
    the order the cascades run in.
  - **The test** proves both sides against the local stack: deleting a type with a planned session
    is refused with `23503`, and deleting the account removes both rows.
- **V7 — The switch's live regions are always mounted.** A `role="status"` or `role="alert"` element
  that appears together with its text is often not announced. `WatchSwitch` now always renders
  both, empty until there is something to say, and changes only their text.
  - **Other tests:** the status card renders the switch, so its own tests that query
    `role="status"` or `role="alert"` now meet the switch's empty regions too.
    `status-card.test.tsx` scopes those queries: by text for the saved status line, and within the
    dialog for its alerts.
  - **Not changed:** the fitness dialog's, goal bar's and review card's status lines are mounted
    the same way. They are not in the carry list, so this plan doesn't touch them (V8).
- **V8 — Parked, with reasons.**
  - **A manual plan save** (`savePlan`, `clearPlan`) still retires run sessions without
    reconciling the watch (Wave 4 W19). The next Morning Coach run removes their workouts: at most
    a day, the same lag the calendar has.
  - **A switch flipped off while a morning run that read "on" is still sending** can leave a
    workout on Garmin until the next run. It stays tracked because the removal compares on both
    ids, the workout and the schedule entry (final review, V9), and that next run removes it.
  - **The other on-demand status lines** (V7) can take the same fix in a later wave.
  - **The owner's remaining live checks** (spec §16): the step notes, the pace bounds' order, the
    half's race step, and the home screen. They need a race week, or a workout on the day, inside
    the window.
- **V9 — Added after the final review.** The whole-branch review approved the wave with fixes;
  these are they.
  - **`retirePlanRows` decides on the row as it is now.** It used to split the rows it was given
    into cancel and delete on the caller's `google_event_id` and `garmin_workout_id`. The Morning
    Coach reads those before its Claude call, up to 300 s earlier; if the switch's reconcile
    stamped a row with a workout and its entry meanwhile, the apply deleted the row, and both were
    left on Garmin with no row to find them. `retirePlanFrom` had the same shape, with a shorter
    window. It now takes ids, cancels every retiring row, then deletes only the rows that are
    cancelled and hold neither a calendar event nor a workout at that moment. Against a send still
    in flight: if its stamp lands before the delete, the row survives as cancelled and the next
    reconcile removes the workout; if the delete lands first, the stamp matches no row and the
    send withdraws its own workout (V3). `applyPlanDiff` no longer needs the saved rows.
  - **The removal compares on the workout and the entry.** Run A has stamped `{W, null}` and is
    scheduling; run B reads `{W, null}` and removes W only; A's second stamp writes `{W, S}`.
    B's clear (or its cancelled-row delete) matched on W alone and wiped the row, orphaning S. It
    now also compares `garmin_schedule_id` with what B read, so it matches no row, the row stays
    `{W, S}`, and the next removal takes S off (W answers 404, which counts as gone).
  - **The lead-in's recursion guard.** `afterRaceReferences` returns null when the after-race
    week is before the plan's `start_week`. `generatePlan` clamps `fromWeek` up to `start_week`, so
    the lead-in would otherwise start inside the window again and recurse until the stack
    overflowed. No code path stores such a plan today.
  - **The migration is one statement.** The drop and the re-add are one `ALTER TABLE`, so they
    cannot be separated, whatever applies the file. It was not yet applied to production, so it
    could still be edited.
  - **The residuals are recorded** in spec §10.2's accepted residuals, with the fix carried to
    Wave 6: a recreate that reads a row between another run's two stamps (V3 above), and a second
    stamp that commits but whose answer is lost.
  - **The deploy checks the constraint** (Deploy order, step 6): exactly one foreign key on
    `planned_sessions.activity_type_id`, and it is `NO ACTION`.

## File map

| File | Task | Change |
|---|---|---|
| `src/utils/running/plan/constants.ts` | 1 | `AFTER_RACE_WINDOW_WEEKS` |
| `src/utils/running/plan/generate.ts` | 1 | `afterRaceReferences`, seeded state, invariant reference |
| `src/utils/running/plan/generate.test.ts` | 1 | the after-race window |
| `src/utils/garmin/workout-sync.ts` | 2 | compare-and-set stamps, withdrawals |
| `src/utils/garmin/workout-sync.test.ts` | 2 | `onDelete`, `failingNthUpdate`, five tests |
| `supabase/migrations/20261122000100_planned_sessions_activity_type_no_action.sql` | 3 | new |
| `src/utils/planner/planned-sessions-activity-type.test.ts` | 3 | new |
| `src/app/plan/running/watch-switch.tsx` | 4 | always-mounted regions |
| `src/app/plan/running/watch-switch.test.tsx` | 4 | one new test, one assertion |
| `src/app/plan/running/status-card.test.tsx` | 4 | three scoped queries |

---

### Task 1: The after-race window (V2)

**Files:**
- Modify: `src/utils/running/plan/constants.ts` (after `AFTER_RACE_LONG_FACTOR`, line 157)
- Modify: `src/utils/running/plan/generate.ts` (the constants import, lines 2–4; above
  `generatePlan`, line 110; the state, lines 117–125; the invariant call, line 214)
- Test: `src/utils/running/plan/generate.test.ts` (a new `describe` after `generatePlan: maintenance`,
  which ends at line 226)

**Interfaces:**
- Consumes: `generatePlan(input: GenerateInput): GenerateResult`, its `weeks: PlanWeek[]` (each
  with `week_start`, `phase`, `cutback`) and `drafts: WorkoutDraft[]`; `PROGRESSING` from
  `./invariants`; `addWeeks` from `./season`.
- Produces: `AFTER_RACE_WINDOW_WEEKS = 4` in `constants.ts`. `generatePlan`'s signature is
  unchanged.

- [ ] **Step 1: Write the failing tests**

Add after the `describe('generatePlan: maintenance', …)` block in `generate.test.ts`:

```ts
describe('generatePlan: the after-race window (Wave 5 V2)', () => {
    // A half on 2027-04-11; maintenance starts on the after-race week, 2027-04-19, capped from a 17 km peak.
    const AFTER: GeneratePlan = {
        kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2027-04-19', fitness: fitness(45, '2027-04-11'),
        adjustments: { after_race: { peak_long_km: 17, week: '2027-04-19' } },
    }
    // The race plan's 16 km long run is still inside the 30-day window; the race itself is left out (§6.7).
    const volume = { recent_weekly_km: 30, longest_30d_km: 16 }
    const transition = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-04-19', volume, existing: [] })
    const longs = (drafts: readonly WorkoutDraft[]) => drafts.filter(d => d.slot === 2).map(d => d.distance_km)
    /** The transition's rows: every week before `fromWeek` run, the rest still planned. */
    const ranUntil = (fromWeek: string) => asRows(transition.drafts, d => (d.week_start < fromWeek ? 'completed' : 'planned'))

    it('is what the transition generates: 11.5, 12.5 and 13.5 km, then a 10 km cutback', () => {
        expect(longs(transition.drafts)).toEqual([11.5, 12.5, 13.5, 10])
    })

    it.each([
        ['2027-04-26', [12.5, 13.5, 10]],
        ['2027-05-03', [13.5, 10]],
        ['2027-05-10', [10]],
    ] as const)('regenerated from %s, keeps the long runs the transition gave', (fromWeek, want) => {
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek, volume, existing: ranUntil(fromWeek) })
        expect(longs(again.drafts)).toEqual(want)
    })

    it("seeds the second block from the plan's own progression when the horizon adds it during the first", () => {
        // The stage extends during the first block's last week (§6.9's horizon): a pace block holding 13.5 km.
        const extended = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-17', volume, existing: ranUntil('2027-05-10') })
        expect(extended.weeks[0].phase).toBe('maintenance_pace')
        expect(longs(extended.drafts)).toEqual([13.5, 13.5, 13.5, 10])
    })

    it('still lets actual runs pull the reference down: it takes the lesser of the two', () => {
        // Guard, green before the change too: min(12.5, 10) = 10, and a distance block adds 1 km.
        const again = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-03', volume: { ...volume, longest_30d_km: 10 }, existing: ranUntil('2027-05-03') })
        expect(slot(again.drafts, '2027-05-03', 2)!.distance_km).toBe(11)
    })

    it('re-anchors on the 30-day longest run again once the window has passed', () => {
        const extended = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-17', volume, existing: ranUntil('2027-05-10') })
        const rows = [...ranUntil('2027-05-17'), ...asRows(extended.drafts, d => (d.week_start < '2027-05-24' ? 'completed' : 'planned'))]
        // Five weeks after the after-race week, every pre-race run is out of the window, so 16 km is a post-race run.
        const later = generatePlan({ plan: AFTER, hr: HR, fromWeek: '2027-05-24', volume, existing: rows })
        expect(slot(later.drafts, '2027-05-24', 2)!.distance_km).toBe(16)
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/running/plan/generate.test.ts -t "after-race window"`
Expected:
- the three `it.each` cases and the extension test FAIL. The first case gets `[16, 16, 12]`, the
  extension gets `[16, 16, 16, 12]`.
- The transition, guard and window-passed tests PASS.

If the transition test fails, stop and report: every expectation here is built on it.

- [ ] **Step 3: Add the constant**

In `constants.ts`, directly after `export const AFTER_RACE_LONG_FACTOR = 0.7`:

```ts
/**
 * Wave 5 V2: a maintenance generation that starts after the after-race week, and no later than this many weeks
 * after it, takes its long-run references from the plan's own progression (spec §6.9, the after-race window).
 */
export const AFTER_RACE_WINDOW_WEEKS = 4
```

- [ ] **Step 4: Add the lead-in, and seed the generation from it**

In `generate.ts`, add `AFTER_RACE_WINDOW_WEEKS` to the `./constants` import:

```ts
import {
    AFTER_RACE_WINDOW_WEEKS, EASY_MIN_KM, INTENSITY_BY_KIND, MAINTENANCE_BLOCK_WEEKS, PEAK_LONG_KM, RACE_WEEK_STRIDE_COUNT, RECOVERY_MINUTES,
    STRIDE_COUNT,
} from './constants'
```

Add directly above `export function generatePlan`:

```ts
/**
 * The after-race window (spec §6.9; Wave 5 V2). For a few weeks after a race, longest_30d_km still holds
 * the race plan's long runs (only the race itself is left out). So a maintenance generation that starts
 * after the after-race week, and no later than AFTER_RACE_WINDOW_WEEKS after it, takes its long-run
 * references from a lead-in instead: the same generation run from the after-race week, as if every
 * planned long run had been run, with completed and missed long runs as they are. `refLong` is the last
 * progressing, non-cutback long run before `fromWeek`; `prevLong` is the long run of the week before it.
 * Null outside the window. The caller takes the lesser of each and longest_30d_km.
 */
function afterRaceReferences(input: GenerateInput, fromWeek: string): { refLong: number; prevLong: number } | null {
    const afterRace = input.plan.kind === 'maintenance' ? input.plan.adjustments?.after_race : undefined
    if (!afterRace || fromWeek <= afterRace.week || fromWeek > addWeeks(afterRace.week, AFTER_RACE_WINDOW_WEEKS)) return null
    // This call starts at the after-race week itself, which is outside the window: it takes no lead-in of its own.
    const lead = generatePlan({ ...input, fromWeek: afterRace.week })
    const kept = new Map(input.existing.filter(r => r.slot === 2 && r.status !== 'planned').map(r => [r.week_start, r.distance_km]))
    const drafted = new Map(lead.drafts.filter(d => d.slot === 2).map(d => [d.week_start, d.distance_km]))
    let refLong = input.volume.longest_30d_km
    let prevLong = input.volume.longest_30d_km
    for (const week of lead.weeks) {
        if (week.week_start >= fromWeek) break
        const km = kept.get(week.week_start) ?? drafted.get(week.week_start)
        if (km === undefined) continue
        prevLong = km
        if (PROGRESSING.includes(week.phase) && !week.cutback) refLong = km
    }
    return { refLong, prevLong }
}
```

In `generatePlan`, replace the `state` initialiser:

```ts
    const state: State = {
        first: true,
        refLong: input.volume.longest_30d_km,
        refEasy: null,
        lastFullKm: input.volume.recent_weekly_km,
        prevKm: input.volume.recent_weekly_km,
        prevLong: input.volume.longest_30d_km,
        peak: null,
    }
```

with:

```ts
    // V2 (Wave 5): inside the after-race window the long-run references stay within the plan's own progression.
    const lead = afterRaceReferences(input, fromWeek)
    const longest = input.volume.longest_30d_km
    const refLong = lead ? Math.min(lead.refLong, longest) : longest
    const state: State = {
        first: true,
        refLong,
        refEasy: null,
        lastFullKm: input.volume.recent_weekly_km,
        prevKm: input.volume.recent_weekly_km,
        prevLong: lead ? Math.min(lead.prevLong, longest) : longest,
        peak: null,
    }
```

In the `checkPlanInvariants` call at the end of `generatePlan`, replace `volume: input.volume,` with:

```ts
        // V2: invariant 2 checks the reference this generation actually started from.
        volume: { ...input.volume, longest_30d_km: refLong },
```

In the file's header comment, change "re-anchoring on actual runs for the first of them (§6.7)" to
"re-anchoring on actual runs for the first of them (§6.7), within the plan's own progression in the
after-race window (§6.9)".

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running/plan/generate.test.ts`
Expected: PASS, the whole file. W14's test ("keeps the after-race cap when that first week is
generated again before it starts") is unchanged and still passes: it regenerates from the
after-race week itself, outside the window.

- [ ] **Step 6: Run everything that generates a plan**

Run: `npx vitest run src/utils/running`
Expected: PASS. The integration suites in it need the local stack (`docker ps` lists
`supabase_db_Sport-tracker`). If any expectation elsewhere moved, stop and report it rather than
editing the expectation.

- [ ] **Step 7: Commit**

```bash
iconv -f UTF-8 -t UTF-8 src/utils/running/plan/generate.ts >/dev/null || echo "NOT UTF-8"
git add src/utils/running/plan/constants.ts src/utils/running/plan/generate.ts src/utils/running/plan/generate.test.ts
git commit -m "fix(running): the after-race block keeps its own long-run progression when regenerated" -m "Wave 5 V2."
```

---

### Task 2: Compare-and-set stamps, and every lost or failed stamp withdraws (V3, V4)

**Files:**
- Modify: `src/utils/garmin/workout-sync.ts`:
  - the header comment;
  - `GONE`, line 44;
  - `stamp`, line 115;
  - `stampSent`, line 156, `withdraw`, line 167, and `send`, line 187, each with the comment
    above it;
  - the removal pass's row write, from line 221.
- Test: `src/utils/garmin/workout-sync.test.ts` (`fakeGarmin`; a helper above the `describe`; five
  tests at the end of the `describe`, before `with nothing to do`)

**Interfaces:**
- Consumes: `WatchRow` from `./watch-plan` (`garmin_workout_id: number | null`).
- Produces: no new export. `syncWorkoutsToGarmin`'s signature and result type are unchanged.

- [ ] **Step 1: Give the fake Garmin a delete hook, and the tests a failing client**

In `fakeGarmin()`, next to `let afterSchedule`, add:

```ts
    let afterDelete: (() => Promise<void>) | null = null
```

Replace the workout-delete branch of `handle`:

```ts
        const workout = /^\/workout-service\/workout\/(\d+)$/.exec(path)
        if (workout && method === 'DELETE') {
            const deleted = workouts.delete(Number(workout[1]))
            if (deleted && afterDelete) await afterDelete()
            return deleted ? new Response(null, { status: 204 }) : json({ message: 'gone' }, 404)
        }
```

and add to the returned object, after `onSchedule`:

```ts
        /** Runs after each workout DELETE that found its workout, before its answer goes back. */
        onDelete(fn: () => Promise<void>) { afterDelete = fn },
```

Above `describe.skipIf(!stackIsUp)('syncWorkoutsToGarmin', …)`, add:

```ts
/**
 * The user's client, except that its `nth` update of planned_sessions (1-based) answers with a database
 * error instead of reaching Postgres. Every other call goes through untouched.
 */
function failingNthUpdate(client: SupabaseClient, nth: number): SupabaseClient {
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
    return new Proxy(client, {
        get(target, prop) {
            if (prop !== 'from') return own(target, prop)
            return (table: string) => {
                const builder = target.from(table)
                if (table !== 'planned_sessions') return builder
                return new Proxy(builder, {
                    get(b, p) {
                        if (p !== 'update') return own(b, p)
                        return (...args: unknown[]) => (++updates === nth ? chain : Reflect.apply(b.update, b, args))
                    },
                })
            }
        },
    })
}
```

- [ ] **Step 2: Write the failing tests**

Add inside the `describe`, after the test "skips a session deleted while its workout was being
scheduled…" and before `describe('with nothing to do', …)`:

```ts
    it('takes a fresh workout back off Garmin when its first stamp fails, leaving nothing untracked (V4)', async () => {
        const id = await addRun('2026-11-24')

        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 1), userId, { today: TODAY, client: newClient() }))
            .toEqual({ status: 'error', message: 'planned_sessions stamp: XX000', created: 0, recreated: 0, removed: 0, skipped: 0 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.calls.some(c => c.method === 'POST' && c.path.startsWith('/workout-service/schedule/'))).toBe(false)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null })
    })

    it('takes the entry and then the workout back off when the second stamp fails; the next run sends the session again (V4)', async () => {
        const id = await addRun('2026-11-24')

        expect(await syncWorkoutsToGarmin(failingNthUpdate(user, 2), userId, { today: TODAY, client: newClient() }))
            .toMatchObject({ status: 'error', message: 'planned_sessions stamp: XX000' })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(garmin.calls.filter(c => c.method === 'DELETE').map(c => c.path.split('/')[2])).toEqual(['schedule', 'workout'])

        // The row holds an id Garmin no longer has: its delete answers 404, which counts as gone (W2).
        expect(await sync()).toMatchObject({ status: 'synced', recreated: 1 })
        const sent = (await row(id))!
        expect(garmin.workouts.has(sent.garmin_workout_id)).toBe(true)
        expect(garmin.schedules.get(sent.garmin_schedule_id)).toEqual({ workoutId: sent.garmin_workout_id, date: '2026-11-24' })
    })

    it('withdraws its own workout when another run stamped the session first, and keeps the winner (V3)', async () => {
        const id = await addRun('2026-11-24')
        garmin.seed(777, 778, '2026-11-24')
        garmin.onCreate(async () => {
            // Another run (the switch, a morning run) sends the same session while this one waits on Garmin.
            const { data } = await admin.from('planned_sessions').select('updated_at').eq('id', id).single()
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: data!.updated_at }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        expect([...garmin.workouts.keys()]).toEqual([777])
        expect([...garmin.schedules.keys()]).toEqual([778])
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778 })
    })

    it('withdraws its entry and workout when another run replaced them while it scheduled (V3)', async () => {
        const id = await addRun('2026-11-24')
        garmin.seed(777, 778, '2026-11-24')
        garmin.onSchedule(async () => {
            const { data } = await admin.from('planned_sessions').select('updated_at').eq('id', id).single()
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: data!.updated_at }).eq('id', id)
        })

        expect(await sync()).toEqual({ status: 'synced', created: 0, recreated: 0, removed: 0, skipped: 1 })
        expect([...garmin.workouts.keys()]).toEqual([777])
        expect([...garmin.schedules.keys()]).toEqual([778])
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778 })
    })

    it('never clears a workout another run stamped while it removed the old one; the next run removes that too (V3)', async () => {
        const id = await addRun('2026-11-24')
        await sync()
        const old = (await row(id))!
        await setSending(false)
        garmin.seed(777, 778, '2026-11-24')
        let raced = false
        garmin.onDelete(async () => {
            if (raced) return
            raced = true
            // A run that still saw sending on recreated the session meanwhile.
            await admin.from('planned_sessions').update({ garmin_workout_id: 777, garmin_schedule_id: 778, garmin_synced_at: old.updated_at }).eq('id', id)
        })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.has(old.garmin_workout_id)).toBe(false)
        expect(await row(id)).toMatchObject({ garmin_workout_id: 777, garmin_schedule_id: 778 })

        expect(await sync()).toMatchObject({ status: 'synced', removed: 1 })
        expect(garmin.workouts.size).toBe(0)
        expect(garmin.schedules.size).toBe(0)
        expect(await row(id)).toMatchObject({ garmin_workout_id: null, garmin_schedule_id: null })
    })
```

- [ ] **Step 3: Run the tests to verify they fail**

Check `docker ps` lists `supabase_db_Sport-tracker` first; the suite self-skips without it.

Run: `npx vitest run src/utils/garmin/workout-sync.test.ts`
Expected:
- all five new tests FAIL. The first leaves the workout on Garmin. The second leaves the entry,
  or deletes in the wrong order. The race tests overwrite 777 and orphan it. The removal clears
  777.
- Every earlier test PASSES.

- [ ] **Step 4: Make the stamps compare-and-set, and withdraw on every lost or failed one**

In `workout-sync.ts`:

1. In the header comment, after "with no lock. Tokens are saved after the writes on every path that
   had a client (§10.5).", add:

   ```ts
    * Nothing locks two reconciles apart (the switch, a morning run, a Re-plan), so every write of a
    * row's Garmin ids is compare-and-set on garmin_workout_id, and a send that loses its row or fails
    * to stamp it takes back off Garmin what it put there (Wave 5 V3, V4).
   ```

2. Replace

   ```ts
   /** A send's stamp matched no row: the session was deleted mid-run. */
   const GONE = Symbol('gone')
   ```

   with

   ```ts
   /** A send's stamp matched no row: the session was deleted mid-run, or another run stamped it first (V3). */
   const LOST = Symbol('lost')
   ```

3. Replace `stamp`

   ```ts
       const stamp = async (id: string, fields: Bookkeeping): Promise<string | null> => {
           const { error } = await supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
           return error ? `planned_sessions stamp: ${error.code}` : null
       }
   ```

   with

   ```ts
       /** V3: a removal clears the row only while it still holds the workout this run removed. */
       const clearStamp = async (row: WatchRow): Promise<string | null> => {
           const { error } = await supabase.from('planned_sessions').update(CLEARED)
               .eq('id', row.id).eq('user_id', userId).eq('garmin_workout_id', row.garmin_workout_id!)
           return error ? `planned_sessions stamp: ${error.code}` : null
       }
   ```

4. Replace `stampSent`, together with its comment, with:

   ```ts
       /**
        * V3: a send's stamp, written only while the row still holds `holding`: the workout id this run
        * read (null for a create), or the one it has just created. LOST when it matched no row: the
        * manual planner deleted the session mid-run, or another run stamped it first.
        */
       const stampSent = async (id: string, holding: number | null, fields: Bookkeeping): Promise<string | typeof LOST | null> => {
           const base = supabase.from('planned_sessions').update(fields).eq('id', id).eq('user_id', userId)
           const query = holding === null ? base.is('garmin_workout_id', null) : base.eq('garmin_workout_id', holding)
           const { data, error } = await query.select('id')
           if (error) return `planned_sessions stamp: ${error.code}`
           return !data || data.length === 0 ? LOST : null
       }
   ```

5. Replace `withdraw`'s comment (the function body stays):

   ```ts
       /**
        * Best effort, W2's order: take what this send just put on Garmin back off it, because no row will
        * ever find it. Its session is gone, another run owns the row (V3), or the stamp failed (V4).
        * Failures are ignored; the account's own workout list still shows the workout.
        */
   ```

6. Replace `send`, together with its comment, with:

   ```ts
       /**
        * W8: create, stamp the id, schedule, then stamp the entry and the version the workout matches.
        * Each stamp is compare-and-set (V3). If one loses its row or fails (V4), the workout, and its
        * entry once scheduled, come back off Garmin: a lost row counts as skipped, a failure is reported.
        */
       const send = async (row: WatchRow, payload: GarminWorkout): Promise<string | typeof SKIPPED | null> => {
           let workoutId: unknown
           try {
               workoutId = (await garmin.post<{ workoutId?: unknown }>('/workout-service/workout', payload))?.workoutId
           } catch (err) {
               return `watch create: ${errorStatus(err)}`
           }
           if (typeof workoutId !== 'number') return 'watch create: no id'
           // A recreate's row still holds the old id here: removeFromGarmin only deleted it on Garmin.
           const first = await stampSent(row.id, row.garmin_workout_id, { garmin_workout_id: workoutId, garmin_schedule_id: null, garmin_synced_at: null })
           if (first !== null) {
               await withdraw(workoutId, null)
               return first === LOST ? SKIPPED : first
           }
           let scheduleId: unknown
           try {
               scheduleId = (await garmin.post<{ workoutScheduleId?: unknown }>(`/workout-service/schedule/${workoutId}`, { date: row.planned_date }))?.workoutScheduleId
           } catch (err) {
               // V5: the entry's state is unknown; the row keeps the workout, and the next run recreates it.
               return `watch schedule: ${errorStatus(err)}`
           }
           if (typeof scheduleId !== 'number') return 'watch schedule: no id'
           const second = await stampSent(row.id, workoutId, { garmin_workout_id: workoutId, garmin_schedule_id: scheduleId, garmin_synced_at: row.updated_at })
           if (second !== null) {
               // Only this run knows the entry, so it goes now, before the workout (W2).
               await withdraw(workoutId, scheduleId)
               return second === LOST ? SKIPPED : second
           }
           return null
       }
   ```

7. In `passes`, replace the removal's row write:

   ```ts
               // W3: a cancelled row goes once the calendar is done with it too.
               if (row.status === 'cancelled' && row.google_event_id === null) {
                   const { error } = await supabase.from('planned_sessions').delete().eq('id', row.id).eq('user_id', userId)
                   if (error) return fail(`planned_sessions delete: ${error.code}`)
               } else {
                   const cleared = await stamp(row.id, CLEARED)
                   if (cleared) return fail(cleared)
               }
   ```

   with:

   ```ts
               // W3: a cancelled row goes once the calendar is done with it too. V3: either write only while
               // the row still holds the workout just removed; one another run has stamped since stays tracked.
               if (row.status === 'cancelled' && row.google_event_id === null) {
                   const { error } = await supabase.from('planned_sessions').delete()
                       .eq('id', row.id).eq('user_id', userId).eq('garmin_workout_id', row.garmin_workout_id!)
                   if (error) return fail(`planned_sessions delete: ${error.code}`)
               } else {
                   const cleared = await clearStamp(row)
                   if (cleared) return fail(cleared)
               }
   ```

   `row.garmin_workout_id!` is safe: `planWatchSync` removes only rows that hold a workout.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/utils/garmin/workout-sync.test.ts`
Expected: PASS, every test, including Wave 4's two mid-run-deletion tests. Their `GONE` path is
now `LOST`.

- [ ] **Step 6: Run the callers' suites**

Run: `npx vitest run src/utils/garmin src/utils/running/plan/send-to-watch.test.ts src/utils/planner`
Expected: PASS.

- [ ] **Step 7: Type-check and commit**

Run: `npm run typecheck`. Expected: no error. If `base.is(...)` and `base.eq(...)` don't unify
into one `query` type, declare the builder with `let query = base` and assign each branch to it.
Don't cast to `any`.

```bash
iconv -f UTF-8 -t UTF-8 src/utils/garmin/workout-sync.ts >/dev/null || echo "NOT UTF-8"
git add src/utils/garmin/workout-sync.ts src/utils/garmin/workout-sync.test.ts
git commit -m "fix(watch): stamps are compare-and-set, and a lost or failed one takes its workout back off Garmin" -m "Wave 5 V3, V4."
```

---

### Task 3: `planned_sessions.activity_type_id` is `ON DELETE NO ACTION` (V6)

**Files:**
- Create: `supabase/migrations/20261122000100_planned_sessions_activity_type_no_action.sql`
- Create: `src/utils/planner/planned-sessions-activity-type.test.ts`

**Interfaces:**
- Consumes: `PASSWORD`, `addActivityType(admin, userId, name, category)`, `checkStackIsUp`,
  `makeAdminClient`, `signIn(email)` from `@/test/competition-fixtures`.
- Produces: the constraint `planned_sessions_activity_type_id_fkey`, now `ON DELETE NO ACTION`.

- [ ] **Step 1: Write the failing test**

```ts
import { describe, it, expect, afterAll } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, checkStackIsUp, makeAdminClient, signIn } from '@/test/competition-fixtures'

const stackIsUp = await checkStackIsUp()

/**
 * planned_sessions.activity_type_id is ON DELETE NO ACTION (running plan spec §10.6; Wave 5 V6): deleting an
 * activity type no longer drops its planned sessions behind the calendar's and the watch's backs.
 */
describe.skipIf(!stackIsUp)('planned_sessions.activity_type_id', () => {
    const admin = makeAdminClient()
    const users: string[] = []

    async function newUser(): Promise<{ userId: string; user: SupabaseClient }> {
        const email = `planned-fk-${Date.now()}-${users.length}@example.test`
        const { data, error } = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(error).toBeNull()
        users.push(data.user!.id)
        return { userId: data.user!.id, user: await signIn(email) }
    }

    async function plan(user: SupabaseClient, userId: string, typeId: string): Promise<string> {
        const { data, error } = await user.from('planned_sessions')
            .insert({ user_id: userId, activity_type_id: typeId, planned_date: '2026-12-01', planned_time: '07:00', source: 'agent', title: 'Easy run' })
            .select('id').single()
        expect(error).toBeNull()
        return data!.id as string
    }

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('refuses to delete an activity type that still has planned sessions, and keeps them', async () => {
        const { userId, user } = await newUser()
        const typeId = await addActivityType(admin, userId, 'Run', 'RUN')
        const sessionId = await plan(user, userId, typeId)

        const { error } = await user.from('activity_types').delete().eq('id', typeId).eq('user_id', userId)
        expect(error?.code).toBe('23503')
        const { data } = await user.from('planned_sessions').select('id').eq('id', sessionId)
        expect(data).toHaveLength(1)
    })

    it('still deletes an activity type with no planned sessions', async () => {
        const { userId, user } = await newUser()
        const typeId = await addActivityType(admin, userId, 'Swim', 'SWIM')

        const { error } = await user.from('activity_types').delete().eq('id', typeId).eq('user_id', userId)
        expect(error).toBeNull()
    })

    it('still deletes a whole account, its activity types and planned sessions with it', async () => {
        const { userId, user } = await newUser()
        const typeId = await addActivityType(admin, userId, 'Run', 'RUN')
        await plan(user, userId, typeId)

        const { error } = await admin.auth.admin.deleteUser(userId)
        expect(error).toBeNull()
        users.splice(users.indexOf(userId), 1)
        expect((await admin.from('planned_sessions').select('id').eq('user_id', userId)).data).toEqual([])
        expect((await admin.from('activity_types').select('id').eq('user_id', userId)).data).toEqual([])
    })
})
```

- [ ] **Step 2: Run the test to verify it fails**

Check `docker ps` lists `supabase_db_Sport-tracker` first.

Run: `npx vitest run src/utils/planner/planned-sessions-activity-type.test.ts`
Expected:
- the first test FAILS: the delete succeeds (`error` is null), and the cascade removes the
  session;
- the other two PASS.

- [ ] **Step 3: Write the migration**

`supabase/migrations/20261122000100_planned_sessions_activity_type_no_action.sql`:

```sql
-- planned_sessions.activity_type_id: ON DELETE CASCADE becomes NO ACTION (running plan spec §10.6;
-- Wave 5 plan, V6).
--
-- Why: deleting an activity type cascaded to its planned sessions, behind both reconciles' backs. Their
-- Google Calendar events and Garmin workouts were then left with no row to find them by. With NO ACTION,
-- an activity type that still has planned sessions cannot be deleted.
--
-- NO ACTION, not RESTRICT: deleting an account cascades from auth.users to both activity_types and
-- planned_sessions in one statement. NO ACTION is checked at the end of that statement, after every
-- cascade has run, so deleting an account still works. RESTRICT is checked as soon as the activity_types
-- cascade reaches a row, and could refuse it depending on the order the cascades run in.
--
-- RLS intent: unchanged. planned_sessions keeps its four ownership policies (auth.uid() = user_id); this
-- migration touches only the foreign key.
--
-- Idempotent, and one statement: the constraint is dropped if present and added again in a single
-- ALTER TABLE, so the two cannot be separated, whatever applies the file: no moment exists with the old
-- key gone and the new one not yet there (Wave 5, final review).

ALTER TABLE public.planned_sessions
    DROP CONSTRAINT IF EXISTS planned_sessions_activity_type_id_fkey,
    ADD CONSTRAINT planned_sessions_activity_type_id_fkey
        FOREIGN KEY (activity_type_id) REFERENCES public.activity_types(id) ON DELETE NO ACTION;
```

*Updated by the Wave 6 plan (U11): this block now matches the committed migration.*

- [ ] **Step 4: Replay every migration locally**

Run: `npx supabase db reset`
Expected: every migration replays from an empty database, the seed loads, and there are no errors.
**Never** add `--linked`, `--db-url` or `--project-ref`.

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run src/utils/planner/planned-sessions-activity-type.test.ts`
Expected: PASS, all three.

If the account-deletion test fails, stop and report. That would mean NO ACTION doesn't defer past
the cascades the way V6 relies on, and the decision needs revisiting. Do not switch to another
delete rule on your own.

- [ ] **Step 6: Run the suites that create and delete users**

Run: `npx vitest run src/utils/ownership-rls.test.ts src/utils/garmin/workout-sync.test.ts src/utils/planner`
Expected: PASS. Their `afterAll` hooks delete users that hold activity types and planned sessions.

- [ ] **Step 7: Commit**

```bash
iconv -f UTF-8 -t UTF-8 supabase/migrations/20261122000100_planned_sessions_activity_type_no_action.sql >/dev/null || echo "NOT UTF-8"
git add supabase/migrations/20261122000100_planned_sessions_activity_type_no_action.sql src/utils/planner/planned-sessions-activity-type.test.ts
git commit -m "fix(planner): an activity type with planned sessions can no longer be deleted out from under them" -m "Wave 5 V6."
```

---

### Task 4: The switch's live regions are always mounted (V7)

**Files:**
- Modify: `src/app/plan/running/watch-switch.tsx:47-53`
- Test: `src/app/plan/running/watch-switch.test.tsx`
- Test: `src/app/plan/running/status-card.test.tsx:77`, `:97`, `:107`

**Interfaces:**
- Consumes: nothing new.
- Produces: `WatchSwitch`'s props are unchanged.

- [ ] **Step 1: Write the failing test, and fix the assertion it invalidates**

In `watch-switch.test.tsx`, add inside the `describe`:

```tsx
    it('keeps both live regions mounted and empty until there is something to say, so a screen reader announces it (Wave 5 V7)', async () => {
        const warning = "Saved, but Garmin isn't connected, so no runs were sent to your watch."
        render(<WatchSwitch on={false} onSetAction={vi.fn().mockResolvedValue({ ok: true, warning })} />)
        const status = screen.getByRole('status')
        const alert = screen.getByRole('alert')
        expect(status).toBeEmptyDOMElement()
        expect(alert).toBeEmptyDOMElement()

        await userEvent.click(toggle())
        await waitFor(() => expect(status).toHaveTextContent(warning))
        // The same nodes, not new ones: a region mounted together with its text is often not announced.
        expect(screen.getByRole('status')).toBe(status)
        expect(screen.getByRole('alert')).toBe(alert)
    })
```

In the first test, "turns on at once and asks the action to send the runs", replace

```tsx
        expect(screen.queryByRole('alert')).not.toBeInTheDocument()
```

with

```tsx
        expect(screen.getByRole('alert')).toBeEmptyDOMElement()
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/app/plan/running/watch-switch.test.tsx`
Expected: the new test and the first test FAIL ("Unable to find an accessible element with the role
'status'" / "'alert'"). The other tests PASS.

- [ ] **Step 3: Mount both regions always**

In `watch-switch.tsx`, replace

```tsx
            {message && (
                <p role={message.tone === 'error' ? 'alert' : 'status'} className={message.tone === 'error' ? 'text-sm text-destructive' : 'text-sm'}>
                    {message.text}
                </p>
            )}
```

with

```tsx
            {/* V7: both regions are always mounted, and only their text changes, so a screen reader announces it. */}
            <div className="text-sm">
                <p role="status">{message?.tone === 'warning' ? message.text : null}</p>
                <p role="alert" className="text-destructive">{message?.tone === 'error' ? message.text : null}</p>
            </div>
```

Add one line to the component's doc comment, after "The whole row is its label, at least 44 px tall.":
"Its two message regions are always mounted, and only their text changes, so a screen reader
announces them (Wave 5 V7)."

- [ ] **Step 4: Scope the status card's queries past the switch's empty regions**

The status card renders the switch, so `status-card.test.tsx` now finds its regions too. At line 77,
replace

```tsx
        expect(await screen.findByRole('status')).toHaveTextContent('Fitness inputs saved. Your plan is updated.')
```

with

```tsx
        // The switch's empty status region is on the card too (Wave 5 V7): find the line by its text.
        expect(await screen.findByText('Fitness inputs saved. Your plan is updated.')).toHaveAttribute('role', 'status')
```

At lines 97 and 107, replace `screen.findByRole('alert')` with
`within(screen.getByRole('dialog')).findByRole('alert')`. `within` is already imported.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run src/app/plan`
Expected: PASS, every file. If another test in `src/app/plan` now finds more than one `status` or
`alert`, scope it the same way, by text or `within`, and say so in the report.

- [ ] **Step 6: Commit**

```bash
iconv -f UTF-8 -t UTF-8 src/app/plan/running/watch-switch.tsx >/dev/null || echo "NOT UTF-8"
git add src/app/plan/running/watch-switch.tsx src/app/plan/running/watch-switch.test.tsx src/app/plan/running/status-card.test.tsx
git commit -m "fix(watch): the switch's messages are announced: its live regions are always mounted" -m "Wave 5 V7."
```

---

### Task 5: Hand-over

**Files:** none, unless a step below finds something to fix.

- [ ] **Step 1: The full gate**

Check `df -h /c` and `docker ps` first.

```bash
npx supabase db reset
npm run lint
npm run typecheck
npm run test
npm run build
```

Expected: every one passes. `npm run test` reports no skipped integration suites; if any skipped,
the stack was down and the run proved nothing. The coach card's 'runs Re-plan…' test is known to be
flaky under full-suite load. If it alone fails, re-run that file alone before suspecting this
wave.

- [ ] **Step 2: Browser check of the switch, at a phone viewport**

Against the local stack: `npm run dev:local`. If Turbopack fails to resolve `tailwindcss`, use
`npx next dev --webpack` with `NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321` and the local
publishable key from `package.json`'s `dev:local` script. With Chrome DevTools MCP:
1. `emulate` a 390×844 viewport (not `resize_page`), then sign in as `ada@arena.test` /
   `password123!`.
2. Open `/plan`, then the Running tab.
3. Before touching the switch, run `evaluate_script` with
   `() => [...document.querySelectorAll('[role=status],[role=alert]')].map(e => [e.getAttribute('role'), e.textContent])`.
   It must list the switch's empty `status` and `alert`.
4. Flip **Send runs to my watch**. The seed has no Garmin credentials, so the status region shows
   "Saved, but Garmin isn't connected, so no runs were sent to your watch." Take a screenshot.
5. Check that the page has no horizontal overflow (`document.documentElement.scrollWidth <= 390`),
   and that the switch row is still at least 44 px tall.
6. Repeat steps 3–5 in dark mode.

- [ ] **Step 3: roborev, repository-wide**

Run: `node .claude/hooks/roborev-open-findings.mjs </dev/null`
Expected: no open failing review for this repo. If any is open, **stop and report it to the
owner**, who runs `/roborev-fix`. An agent never triggers it.

- [ ] **Step 4: Report to the controller**

The report covers:
- each task's commit;
- the gate's results, with the test count;
- the browser check's screenshots;
- any test outside the file map that had to change, and why.

The controller then:
1. prepares the migration's deploy (see "Deploy order"): the SQL, `migration list --linked` and
   `db push --dry-run`, shown to the owner;
2. waits for the owner's explicit yes before the push;
3. updates the memory note for Wave 5.
