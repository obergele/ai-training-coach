# Treadmill Belt Speeds Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the owner enter the treadmill belt speed for each step of a planned treadmill workout, apply those speeds to the run's laps (in the morning job before the reconcile, or at once when the run is already in), and have the running coach and the plan read the corrected distance and pace instead of Garmin's under-read ones.

**Architecture:** A new table `treadmill_belt_entries` holds what the owner typed. A pure matcher maps the entry's steps onto the run's laps by Garmin's workout-step tags. One apply function writes corrected values into new columns: `belt_speed_mps` and a generated `belt_distance_m` on laps, and `belt_distance_km` on activities. Garmin's own columns are never touched. Every reader prefers the belt value when it is set. A treadmill run with `belt_distance_km` set counts as corrected, and its pace is judged like an outdoor run's.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Supabase (Postgres + RLS, `@supabase/ssr`), Zod 4, Vitest + Testing Library, Tailwind 4 + shadcn-ui.

**Spec:** `docs/superpowers/specs/2026-11-26-treadmill-belt-speeds-design.md` (approved 2026-11-26, amended in planning: §4 prefill rule 0, §6.5 step 5, §7.3 prompt test, §10 seed and smoke test). Read it before starting any task.

## Global Constraints

- Mobile-first UI. Touch targets at least 44×44 px (`h-11`). No horizontal overflow on a phone. All user-facing text in English.
- No new dependencies.
- `@/` imports only.
- No `any`.
- Every Server Action that writes calls `auth.getUser()` first and takes `user_id` from it (through the existing `session()` helper in `src/app/plan/running/actions.ts`).
- Every update or delete by id also filters by `user_id`. Never ignore a Supabase `error`.
- A failed database step throws `Error('<table> <step>: <code>')`, matching the existing `stageError` / `saveErrorCode` regex `^[a-z_]+ [a-z_ ]+: [0-9A-Za-z_]+$`.
- Nothing logged holds an email, a token or a payload.
- Migrations are idempotent (`IF NOT EXISTS`, `DROP ... IF EXISTS` before `CREATE POLICY` / `ADD CONSTRAINT`). The new table has RLS with all four ownership policies and `REVOKE ALL ... FROM anon`.
- **Never run `supabase db reset` with `--linked`, `--db-url` or `--project-ref`.** Bare `npx supabase db reset` (local) is the only reset allowed. Never apply anything to production. Task 11 ends at a hard stop.
- Belt speed range: **3 to 25 km/h, one decimal** (lap column CHECK: `0.833` to `6.945` m/s).
- Error strings stored in `apply_error` (exact): `the run's laps carry no workout steps`, `the run has more steps than the workout`, `step N does not match the run's laps`, `two treadmill runs on that day`, `the run is too long to store`.
- An uncorrected treadmill run must take every path it takes today. Every existing test of an uncorrected run passes unchanged. The one deliberate exception is the `lastTimeFrom` test in Task 3.
- `npm run lint`, `npm run build` and `npm run test` run **one after another, never in parallel** (memory: they contend on this machine).
- Write files with the Write/Edit tools, never PowerShell `Set-Content`/`Out-File`. After each task, check every touched file with `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
- The local stack must be up for the database tests (`docker ps` shows `supabase_db_Sport-tracker`). Database suites self-skip when it is down, so a green run with Docker down proves nothing. Start it per AGENTS.md if needed.
- Commit after each task with a message file (`git commit -F <file>`), ending with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`. Keep the words `db push` and `db reset` out of the command line itself (the deploy-guard hook matches command text).

## File Structure

**Create**
- `supabase/migrations/20261126000100_treadmill_belt_speeds.sql`: the table, its RLS, and the lap and activity columns.
- `src/utils/running/belt/types.ts`: constants, `BeltStep`, `BeltEntryRow`, `BeltApplyResult`, error strings.
- `src/utils/running/belt/steps.ts`: `expandSteps` (structure → form rows), `prefillKey`.
- `src/utils/running/belt/match.ts`: `matchSteps` (steps → per-lap km/h). Pure.
- `src/utils/running/belt/distance.ts`: `runDistanceKm`, `isCorrected`. Pure.
- `src/utils/running/belt/apply.ts`: `applyBeltEntry`, `scheduledDate` (database).
- `src/utils/running/belt/morning.ts`: `applyPendingBeltEntries` (database, the morning step).
- `src/utils/running/belt/save.ts`: `saveBeltEntry` (database, the save path).
- `src/utils/running/belt/view.ts`: `beltView`, `lastSpeeds`, `beltStatusText`. Pure.
- Tests next to each: `steps.test.ts`, `match.test.ts`, `distance.test.ts`, `apply.test.ts`, `morning.test.ts`, `save.test.ts`, `view.test.ts`.
- `src/app/plan/running/belt-speeds-dialog.tsx` and `belt-speeds-dialog.test.tsx`.

**Modify**
- `src/utils/garmin/mapping.ts`: export `fitsNumeric`.
- `src/utils/garmin/sync.ts`: export `ACTIVITY_DAYS`.
- `src/utils/garmin/sync.test.ts`: the re-download test.
- `src/utils/ownership-rls.test.ts`: add the table.
- `src/utils/running/coach/signals.ts`, `reconcile.ts`, `history.ts`, `prompt.ts`, `review-load.ts`, `apply-reconcile.ts`, `review.ts`, `run.ts`, and their tests.
- `src/utils/running/plan/persist.ts`, `types.ts`, `persist.test.ts`.
- `src/utils/running/tab/load.ts`, `view.ts`, `view.test.ts`.
- `src/utils/planner/agent/inputs.ts`.
- `src/app/plan/running/schemas.ts`, `action-types.ts`, `actions.ts`, `this-week.tsx`, `this-week.test.tsx`, `running-tab.tsx`, `running-tab.test.tsx`.
- `src/app/plan/page.tsx`.
- `supabase/seed.sql`.
- `AGENTS.md`, `docs/superpowers/specs/2026-11-19-running-plan-design.md`.

---

### Task 1: Migration, ownership suite, and the re-download guarantee

**Files:**
- Create: `supabase/migrations/20261126000100_treadmill_belt_speeds.sql`
- Modify: `src/utils/ownership-rls.test.ts`, `src/utils/garmin/sync.test.ts`, `AGENTS.md` (multi-user rule 1's count)

**Interfaces:**
- Produces: table `public.treadmill_belt_entries (id, user_id, running_workout_id, steps, garmin_activity_id, applied_at, apply_error, created_at, updated_at)`, `UNIQUE (user_id, running_workout_id)`. Columns `garmin_activity_laps.belt_speed_mps NUMERIC(6,3)` and `garmin_activity_laps.belt_distance_m NUMERIC(12,1)` (generated). Column `garmin_activities.belt_distance_km NUMERIC(6,2)`.

- [ ] **Step 1: Write the failing re-download test**

In `src/utils/garmin/sync.test.ts`, inside `describe.skipIf(!stackIsUp)('syncGarmin', ...)`, directly after the test `'is idempotent: a second run upserts, it does not duplicate'`, add:

```ts
    it('leaves the belt speed columns alone when it downloads an activity again (treadmill belt speeds D8)', async () => {
        stubGarmin(happy)
        await syncGarmin(user, userId, { today: '2026-09-29' })
        const first = await admin.from('garmin_activities').select('garmin_activity_id').eq('user_id', userId).limit(1).single()
        expect(first.error).toBeNull()
        const id = Number(first.data!.garmin_activity_id)
        expect((await admin.from('garmin_activities').update({ belt_distance_km: 9.87 }).eq('user_id', userId).eq('garmin_activity_id', id)).error).toBeNull()
        expect((await admin.from('garmin_activity_laps').upsert(
            { user_id: userId, garmin_activity_id: id, lap_index: 1, duration_seconds: 600, distance_m: 1500, belt_speed_mps: 2.778 },
            { onConflict: 'user_id,garmin_activity_id,lap_index' },
        )).error).toBeNull()

        stubGarmin(happy)
        await syncGarmin(user, userId, { today: '2026-09-29' })

        const activity = await admin.from('garmin_activities').select('belt_distance_km').eq('user_id', userId).eq('garmin_activity_id', id).single()
        expect(Number(activity.data!.belt_distance_km)).toBe(9.87)
        const lap = await admin.from('garmin_activity_laps').select('belt_speed_mps, belt_distance_m').eq('user_id', userId).eq('garmin_activity_id', id).eq('lap_index', 1).single()
        expect(Number(lap.data!.belt_speed_mps)).toBe(2.778)
        // Generated: round(2.778 × 600, 1).
        expect(Number(lap.data!.belt_distance_m)).toBe(1666.8)
    })
```

- [ ] **Step 2: Add the table to the ownership suite**

In `src/utils/ownership-rls.test.ts`:

1. Change "nineteen" to "twenty" in the two comments and the `guardCIStackDown` message (lines ~42–46 and ~70).
2. Append `'treadmill_belt_entries'` to `OWNED_TABLES`, after `'running_workouts'`. Extend the comment above it: `// treadmill_belt_entries arrived with treadmill belt speeds; it must stay after running_workouts (its fixtures need a workout).`
3. Add to `TOUCH`: `treadmill_belt_entries: { apply_error: 'HACKED' },`
4. Next to `const bPlanId = crypto.randomUUID()`, add `const bWorkoutId = crypto.randomUUID()`.
5. In `beforeAll`, directly after the `insertOwnedRow('running_workouts', ...)` block, add:

```ts
        // The entry belongs to A's workout, which the running_workouts fixture just created.
        await insertOwnedRow('treadmill_belt_entries', {
            user_id: userAId,
            running_workout_id: aRowId.running_workouts,
            steps: [],
        })
        // A second workout of A's, so anon's attempt below names a fresh unique key.
        const spareWorkout = await admin.from('running_workouts')
            .insert({ user_id: userAId, plan_id: aRowId.running_plans, week_start: '2026-01-12', slot: 1, ...WORKOUT })
            .select('id').single()
        expect(spareWorkout.error).toBeNull()
```

6. Next to `bWrite.running_workouts = ...`, add:

```ts
        // B's entry needs B's own plan and workout; the owner-write test makes both, then removes them.
        bWrite.treadmill_belt_entries = { user_id: userBId, running_workout_id: bWorkoutId, steps: [] }
```

7. Next to `anonWrite.running_workouts = ...`, add:

```ts
        anonWrite.treadmill_belt_entries = { user_id: userAId, running_workout_id: spareWorkout.data!.id, steps: [] }
```

(Declare `spareWorkout` where both lines can see it. If `anonWrite` is filled in a different scope from step 5, hoist `let spareWorkoutId = ''` to the describe scope and assign it in step 5.)

8. In the owner-write test, after the existing `if (table === 'running_workouts') { ... }` block, add:

```ts
            if (table === 'treadmill_belt_entries') {
                const plan = await admin.from('running_plans').insert(bWrite.running_plans).select('id').single()
                expect(plan.error, "B's plan for its belt entry").toBeNull()
                const workout = await admin.from('running_workouts').insert({ ...bWrite.running_workouts, id: bWorkoutId }).select('id').single()
                expect(workout.error, "B's workout for its belt entry").toBeNull()
            }
```

Next to the existing `if (table === 'running_workouts') await admin.from('running_plans').delete().eq('id', bPlanId)`, add:

```ts
            if (table === 'treadmill_belt_entries') await admin.from('running_plans').delete().eq('id', bPlanId)
```

9. In `describe('running plan constraints', ...)`, add:

```ts
        it('rejects a belt entry that points at another user\'s workout', async () => {
            requireFixture('running_workouts')
            const { error } = await userB.from('treadmill_belt_entries').insert({
                user_id: userBId, running_workout_id: aRowId.running_workouts, steps: [],
            })
            expect(error?.code, JSON.stringify(error)).toBe(PG_FOREIGN_KEY_VIOLATION)
        })

        it('refuses a lap belt speed outside 3–25 km/h', async () => {
            requireFixture('garmin_activity_laps')
            const { error } = await admin.from('garmin_activity_laps').update({ belt_speed_mps: 7.5 }).eq('id', aRowId.garmin_activity_laps)
            expect(error?.code, JSON.stringify(error)).toBe(PG_CHECK_VIOLATION)
        })
```

Check how the suite deletes A's rows in `afterAll`. If it deletes per table in `OWNED_TABLES` order, the entry is deleted with its workout anyway (FK cascade); confirm no cleanup step errors on an already-deleted row.

- [ ] **Step 3: Run both suites to verify they fail**

Run: `npx vitest run src/utils/garmin/sync.test.ts src/utils/ownership-rls.test.ts`
Expected: FAIL. The new sync test fails on `belt_distance_km` (column does not exist), and the ownership suite fails on the missing table.

- [ ] **Step 4: Write the migration**

Create `supabase/migrations/20261126000100_treadmill_belt_speeds.sql`:

```sql
-- Treadmill belt speeds (docs/superpowers/specs/2026-11-26-treadmill-belt-speeds-design.md §5).
--
-- treadmill_belt_entries: one row per treadmill workout the owner enters belt
-- speeds for, one km/h per workout step, as saved. Applying reads `steps`, not
-- the plan, so a later change to the workout cannot shift which speed lands on
-- which lap. garmin_activity_id is the run the speeds were applied to; it has
-- no foreign key because it is a status pointer and the app never deletes an
-- activity.
--
-- garmin_activity_laps.belt_speed_mps / belt_distance_m and
-- garmin_activities.belt_distance_km hold the corrected values beside Garmin's
-- own columns, which are never written: the activity sync re-downloads the
-- last 14 days every morning and its upsert names only its own columns, so it
-- cannot undo a correction (spec D8). A run is corrected when its
-- belt_distance_km is not NULL.
--
-- RLS intent: treadmill_belt_entries is ownership-based like every user-owned
-- table: its owner may SELECT, INSERT, UPDATE and DELETE their own rows
-- (auth.uid() = user_id), and anon gets nothing. The composite foreign key
-- also stops an entry pointing at another user's workout: the pair
-- (user_id, running_workout_id) must exist in running_workouts as one row.
-- The new columns on garmin_activity_laps and garmin_activities sit on rows
-- those tables' existing ownership policies already cover; no policy or grant
-- changes there.

CREATE TABLE IF NOT EXISTS public.treadmill_belt_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    running_workout_id UUID NOT NULL,
    steps JSONB NOT NULL,
    garmin_activity_id BIGINT,
    applied_at TIMESTAMP WITH TIME ZONE,
    apply_error TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT treadmill_belt_entries_user_workout_key UNIQUE (user_id, running_workout_id),
    CONSTRAINT treadmill_belt_entries_workout_fkey
        FOREIGN KEY (user_id, running_workout_id)
        REFERENCES public.running_workouts (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT treadmill_belt_entries_steps_array CHECK (jsonb_typeof(steps) = 'array')
);

ALTER TABLE public.treadmill_belt_entries ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.treadmill_belt_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.treadmill_belt_entries TO service_role;
REVOKE ALL ON public.treadmill_belt_entries FROM anon;

DROP POLICY IF EXISTS "Users can view their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can view their own belt entries"
    ON public.treadmill_belt_entries FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can insert their own belt entries"
    ON public.treadmill_belt_entries FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can update their own belt entries"
    ON public.treadmill_belt_entries FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can delete their own belt entries"
    ON public.treadmill_belt_entries FOR DELETE
    USING (auth.uid() = user_id);

-- The form's 3–25 km/h, in m/s rounded to the column's three decimals.
ALTER TABLE public.garmin_activity_laps
    ADD COLUMN IF NOT EXISTS belt_speed_mps NUMERIC(6, 3);

ALTER TABLE public.garmin_activity_laps DROP CONSTRAINT IF EXISTS garmin_activity_laps_belt_speed_range;
ALTER TABLE public.garmin_activity_laps
    ADD CONSTRAINT garmin_activity_laps_belt_speed_range
    CHECK (belt_speed_mps IS NULL OR belt_speed_mps BETWEEN 0.833 AND 6.945);

-- Belt speed × lap duration, the same factor Garmin's averageSpeed uses
-- (20261126000000_garmin_activity_laps_speed_units.sql). NUMERIC(12, 1) holds
-- the product of any NUMERIC(6, 3) and NUMERIC(8, 1), so it can never overflow
-- and fail a lap write.
ALTER TABLE public.garmin_activity_laps
    ADD COLUMN IF NOT EXISTS belt_distance_m NUMERIC(12, 1)
        GENERATED ALWAYS AS (round(belt_speed_mps * duration_seconds, 1)) STORED;

ALTER TABLE public.garmin_activities
    ADD COLUMN IF NOT EXISTS belt_distance_km NUMERIC(6, 2);
```

- [ ] **Step 5: Replay locally and run the suites**

Run: `npx supabase db reset` (bare: the local stack only)
Expected: every migration replays from scratch with no error, and the seed loads.

Run: `npx vitest run src/utils/garmin/sync.test.ts src/utils/ownership-rls.test.ts`
Expected: PASS, with neither suite skipped (check the output says tests ran, not skipped).

- [ ] **Step 6: Update AGENTS.md's count**

In `AGENTS.md`, multi-user rule 1, change "Eighteen of the nineteen have all four" to "Nineteen of the twenty have all four".

- [ ] **Step 7: Commit**

```bash
git add supabase/migrations/20261126000100_treadmill_belt_speeds.sql src/utils/ownership-rls.test.ts src/utils/garmin/sync.test.ts AGENTS.md
git commit -F <message file>   # "feat(db): treadmill belt entries and belt columns"
```

---

### Task 2: The pure belt core (steps, matching, distance)

**Files:**
- Create: `src/utils/running/belt/types.ts`, `steps.ts`, `match.ts`, `distance.ts`, `steps.test.ts`, `match.test.ts`, `distance.test.ts`
- Modify: `src/utils/garmin/mapping.ts` (export `fitsNumeric`), `src/utils/garmin/sync.ts` (export `ACTIVITY_DAYS`)

**Interfaces:**
- Produces:
  - `BELT_SPEED_MIN_KMH = 3`, `BELT_SPEED_MAX_KMH = 25`
  - `type BeltStep = { label: string; segment: SegmentLabel; kind: StepKind; speed_kmh: number }`
  - `type BeltEntryRow = { id: string; running_workout_id: string; steps: BeltStep[]; garmin_activity_id: number | null; applied_at: string | null; apply_error: string | null; updated_at: string }`
  - `type BeltStatus = 'saved' | 'applied' | 'error'`
  - `type BeltApplyResult = { status: 'saved' } | { status: 'applied'; garmin_activity_id: number } | { status: 'error'; error: string }`
  - `BELT_ERRORS`
  - `type StepTemplate = { label: string; segment: SegmentLabel; kind: StepKind; amount: string; prescribed_kmh: number | null }`
  - `expandSteps(structure: Structure): StepTemplate[]`
  - `prefillKey(segment, kind): string`
  - `type MatchLap = { lap_index: number; intensity_type: string | null; wkt_step_index: number | null }`
  - `matchSteps(steps: readonly Pick<BeltStep, 'kind' | 'speed_kmh'>[], laps: readonly MatchLap[]): MatchResult`, where `MatchResult = { ok: true; speeds: Map<number, number | null> } | { ok: false; error: string }` (km/h per `lap_index`, `null` for a lap with no speed)
  - `runDistanceKm(row: { distance_km?: unknown; belt_distance_km?: unknown }): number | null`
  - `isCorrected(row: { belt_distance_km?: unknown }): boolean`
  - `fitsNumeric` exported from `mapping.ts`
  - `ACTIVITY_DAYS` exported from `sync.ts`

- [ ] **Step 1: Write the failing tests**

`src/utils/running/belt/steps.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { Structure } from '@/utils/running/plan/types'
import { expandSteps, prefillKey } from './steps'

const TREADMILL_3X10: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152, incline_pct: 1 }] },
        {
            label: 'Main', repeat: 3, steps: [
                { kind: 'work', seconds: 600, hr_range: [158, 166], speed_kmh: 12.8, incline_pct: 1 },
                { kind: 'recover', seconds: 120, speed_kmh: 8, incline_pct: 1 },
            ],
        },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152, incline_pct: 1 }] },
    ],
}

describe('expandSteps (spec §4)', () => {
    it('writes out every step of every repeat, the last recovery included, with its prescribed speed', () => {
        expect(expandSteps(TREADMILL_3X10).map(t => [t.label, t.amount, t.prescribed_kmh])).toEqual([
            ['Warm-up', '2 km', null],
            ['Rep 1', '10 min', 12.8], ['Recovery 1', '2 min', 8],
            ['Rep 2', '10 min', 12.8], ['Recovery 2', '2 min', 8],
            ['Rep 3', '10 min', 12.8], ['Recovery 3', '2 min', 8],
            ['Cool-down', '1.5 km', null],
        ])
    })

    it('labels an easy run with strides, and a long finish, by step kind', () => {
        const easy: Structure = {
            segments: [
                { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152 }] },
                { label: 'Strides', repeat: 2, steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
            ],
        }
        expect(expandSteps(easy).map(t => [t.label, t.amount, t.segment, t.kind])).toEqual([
            ['Run', '6 km', 'Main', 'steady'],
            ['Stride 1', '20 s', 'Strides', 'work'], ['Stride recovery 1', '40 s', 'Strides', 'recover'],
            ['Stride 2', '20 s', 'Strides', 'work'], ['Stride recovery 2', '40 s', 'Strides', 'recover'],
        ])
        const finish: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 9000 }, { kind: 'work', distance_m: 3000, speed_kmh: 12 }] }] }
        expect(expandSteps(finish).map(t => t.label)).toEqual(['Run', 'Work'])
    })

    it('keys a step for prefilling by its segment and kind', () => {
        expect(prefillKey('Strides', 'work')).toBe('Strides/work')
    })
})
```

`src/utils/running/belt/match.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splitsTreadmill from '@/utils/garmin/__fixtures__/splits-treadmill.json'
import { matchSteps } from './match'

const laps = (payload: unknown) => mapLaps('u', 1, payload, '2026-11-26T08:00:00Z')
const THREE_BY_TEN = [
    { kind: 'warmup' as const, speed_kmh: 9.5 },
    { kind: 'work' as const, speed_kmh: 12.8 }, { kind: 'recover' as const, speed_kmh: 8 },
    { kind: 'work' as const, speed_kmh: 13 }, { kind: 'recover' as const, speed_kmh: 8 },
    { kind: 'work' as const, speed_kmh: 13.2 }, { kind: 'recover' as const, speed_kmh: 8 },
    { kind: 'cooldown' as const, speed_kmh: 9 },
]

/** The speeds in lap order, as [intensity, km/h]. */
function byLap(payloadLaps: ReturnType<typeof laps>, speeds: Map<number, number | null>) {
    return [...payloadLaps].sort((a, b) => a.lap_index - b.lap_index).map(l => [l.intensity_type, speeds.get(l.lap_index)])
}

describe('matchSteps (spec §6.2)', () => {
    it('folds the 1 km auto-lap splits into their step, keeps reps apart by the recoveries, and drops the stop lap', () => {
        const run = laps(splits3x10)
        const result = matchSteps(THREE_BY_TEN, run)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(byLap(run, result.speeds)).toEqual([
            ['WARMUP', 9.5], ['WARMUP', 9.5],
            ['ACTIVE', 12.8], ['ACTIVE', 12.8], ['RECOVERY', 8],
            ['ACTIVE', 13], ['ACTIVE', 13], ['RECOVERY', 8],
            ['ACTIVE', 13.2], ['ACTIVE', 13.2], ['RECOVERY', 8],
            ['COOLDOWN', 9], ['COOLDOWN', 9],
            ['ACTIVE', null],
        ])
    })

    it('matches a steady run step to ACTIVE laps (the real treadmill recording)', () => {
        const run = laps(splitsTreadmill)
        const result = matchSteps([{ kind: 'warmup', speed_kmh: 9 }, { kind: 'steady', speed_kmh: 11 }, { kind: 'cooldown', speed_kmh: 8.5 }], run)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const sorted = [...run].sort((a, b) => a.lap_index - b.lap_index)
        for (const lap of sorted) {
            const expected = lap.wkt_step_index === null ? null : { WARMUP: 9, ACTIVE: 11, COOLDOWN: 8.5 }[lap.intensity_type as 'WARMUP' | 'ACTIVE' | 'COOLDOWN']
            expect(result.speeds.get(lap.lap_index)).toBe(expected)
        }
    })

    it('accepts a workout ended early: the steps not run get no speed', () => {
        const run = laps(splits3x10).filter(l => l.lap_index <= 7)
        const result = matchSteps(THREE_BY_TEN, run)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(byLap(run, result.speeds)).toEqual([
            ['WARMUP', 9.5], ['WARMUP', 9.5], ['ACTIVE', 12.8], ['ACTIVE', 12.8], ['RECOVERY', 8], ['ACTIVE', 13], ['ACTIVE', 13],
        ])
    })

    it('refuses laps with no workout steps, more steps than the workout, and a lap type that does not agree', () => {
        expect(matchSteps(THREE_BY_TEN, laps(splitsOutdoor))).toEqual({ ok: false, error: "the run's laps carry no workout steps" })
        expect(matchSteps(THREE_BY_TEN.slice(0, 2), laps(splits3x10))).toEqual({ ok: false, error: 'the run has more steps than the workout' })
        const swapped = [THREE_BY_TEN[0], THREE_BY_TEN[2], ...THREE_BY_TEN.slice(2)]
        expect(matchSteps(swapped, laps(splits3x10))).toEqual({ ok: false, error: "step 2 does not match the run's laps" })
    })
})
```

`src/utils/running/belt/distance.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { isCorrected, runDistanceKm } from './distance'

describe('runDistanceKm (spec §7.2)', () => {
    it('prefers the belt distance, then Garmin\'s, coercing NUMERIC strings', () => {
        expect(runDistanceKm({ distance_km: '7.30', belt_distance_km: '8.12' })).toBe(8.12)
        expect(runDistanceKm({ distance_km: 7.3, belt_distance_km: null })).toBe(7.3)
        expect(runDistanceKm({ distance_km: null })).toBeNull()
    })

    it('calls a run corrected only when its belt distance is set', () => {
        expect(isCorrected({ belt_distance_km: 8.12 })).toBe(true)
        expect(isCorrected({ belt_distance_km: null })).toBe(false)
        expect(isCorrected({})).toBe(false)
    })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/running/belt`
Expected: FAIL, the modules do not exist.

- [ ] **Step 3: Implement**

In `src/utils/garmin/mapping.ts`, change `function fitsNumeric(` to `export function fitsNumeric(`. In `src/utils/garmin/sync.ts`, change `const ACTIVITY_DAYS = 14` to `export const ACTIVITY_DAYS = 14`.

`src/utils/running/belt/types.ts`:

```ts
import type { SegmentLabel, StepKind } from '@/utils/running/plan/types'

/**
 * Treadmill belt speeds (docs/superpowers/specs/2026-11-26-treadmill-belt-speeds-design.md).
 * The form's range, km/h (§4). The lap column's CHECK holds the same range in m/s.
 */
export const BELT_SPEED_MIN_KMH = 3
export const BELT_SPEED_MAX_KMH = 25

/** One saved row: a workout step and the belt speed the owner ran it at (§5). */
export type BeltStep = { label: string; segment: SegmentLabel; kind: StepKind; speed_kmh: number }

/** A treadmill_belt_entries row as the app reads it. */
export type BeltEntryRow = {
    id: string
    running_workout_id: string
    steps: BeltStep[]
    garmin_activity_id: number | null
    applied_at: string | null
    apply_error: string | null
    updated_at: string
}

export type BeltStatus = 'saved' | 'applied' | 'error'

export type BeltApplyResult =
    | { status: 'saved' }
    | { status: 'applied'; garmin_activity_id: number }
    | { status: 'error'; error: string }

/** What `apply_error` holds (§6.2, §6.1, §6.3). The form shows it after "Couldn't match: ". */
export const BELT_ERRORS = {
    noSteps: "the run's laps carry no workout steps",
    moreSteps: 'the run has more steps than the workout',
    stepMismatch: (step: number) => `step ${step} does not match the run's laps`,
    twoRuns: 'two treadmill runs on that day',
    tooLong: 'the run is too long to store',
} as const
```

`src/utils/running/belt/steps.ts`:

```ts
import type { SegmentLabel, Step, StepKind, Structure } from '@/utils/running/plan/types'
import { formatKm } from '@/utils/running/tab/format'

/** One form row (spec §4): the step, how much of it, and the belt speed the plan prescribed, if any. */
export type StepTemplate = { label: string; segment: SegmentLabel; kind: StepKind; amount: string; prescribed_kmh: number | null }

const KIND_LABEL: Record<StepKind, string> = { warmup: 'Warm-up', cooldown: 'Cool-down', steady: 'Run', work: 'Work', recover: 'Recovery' }

function repeatLabel(segment: SegmentLabel, kind: StepKind, n: number): string {
    if (segment === 'Strides' && kind === 'work') return `Stride ${n}`
    if (segment === 'Strides' && kind === 'recover') return `Stride recovery ${n}`
    if (kind === 'work') return `Rep ${n}`
    return `${KIND_LABEL[kind]} ${n}`
}

function amountOf(step: Step): string {
    if (step.distance_m !== undefined) return formatKm(step.distance_m / 1000)
    if (step.seconds !== undefined) return step.seconds % 60 === 0 ? `${step.seconds / 60} min` : `${step.seconds} s`
    return ''
}

/**
 * The workout's steps in run order, every repeat written out, the last
 * recovery included: Garmin records one lap group per step, so this is the
 * order its laps come in (spike §8).
 */
export function expandSteps(structure: Structure): StepTemplate[] {
    const out: StepTemplate[] = []
    for (const segment of structure.segments) {
        const repeat = segment.repeat ?? 1
        for (let n = 1; n <= repeat; n++) {
            for (const step of segment.steps) {
                const label = repeat > 1
                    ? repeatLabel(segment.label, step.kind, n)
                    : segment.label === 'Warm-up' || segment.label === 'Cool-down' ? segment.label : KIND_LABEL[step.kind]
                out.push({ label, segment: segment.label, kind: step.kind, amount: amountOf(step), prescribed_kmh: step.speed_kmh ?? null })
            }
        }
    }
    return out
}

/** Prefill rule 2 (§4): the last speed saved for a step of the same segment and kind. */
export const prefillKey = (segment: SegmentLabel, kind: StepKind): string => `${segment}/${kind}`
```

`src/utils/running/belt/match.ts`:

```ts
import type { StepKind } from '@/utils/running/plan/types'
import { BELT_ERRORS, type BeltStep } from './types'

export type MatchLap = { lap_index: number; intensity_type: string | null; wkt_step_index: number | null }
export type MatchResult = { ok: true; speeds: Map<number, number | null> } | { ok: false; error: string }

/** The lap types Garmin gives each step kind: the watch sends work and steady as interval steps (workout-payload.ts). */
const LAP_TYPES: Record<StepKind, readonly string[]> = {
    warmup: ['WARMUP'], cooldown: ['COOLDOWN'], recover: ['RECOVERY'], work: ['ACTIVE', 'INTERVAL'], steady: ['ACTIVE', 'INTERVAL'],
}

/**
 * Spec §6.2, pure. Laps are grouped by consecutive `wkt_step_index` (the 1 km
 * auto-lap's splits fold back into their step; reps share an index but the
 * recovery laps between them keep them apart), and each group must agree in
 * lap type with the saved step in the same position. Fewer groups than steps
 * is a workout ended early. A lap with no step index (the stop lap) gets no
 * speed.
 */
export function matchSteps(steps: readonly Pick<BeltStep, 'kind' | 'speed_kmh'>[], laps: readonly MatchLap[]): MatchResult {
    const sorted = [...laps].sort((a, b) => a.lap_index - b.lap_index)
    const tagged = sorted.filter(l => l.wkt_step_index !== null)
    if (tagged.length === 0) return { ok: false, error: BELT_ERRORS.noSteps }

    const groups: MatchLap[][] = []
    for (const lap of tagged) {
        const last = groups[groups.length - 1]
        if (last && last[0].wkt_step_index === lap.wkt_step_index) last.push(lap)
        else groups.push([lap])
    }
    if (groups.length > steps.length) return { ok: false, error: BELT_ERRORS.moreSteps }

    const speeds = new Map<number, number | null>(sorted.map(l => [l.lap_index, null]))
    for (let i = 0; i < groups.length; i++) {
        const allowed = LAP_TYPES[steps[i].kind]
        if (!groups[i].every(l => allowed.includes(l.intensity_type ?? ''))) return { ok: false, error: BELT_ERRORS.stepMismatch(i + 1) }
        for (const lap of groups[i]) speeds.set(lap.lap_index, steps[i].speed_kmh)
    }
    return { ok: true, speeds }
}
```

`src/utils/running/belt/distance.ts`:

```ts
const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))

/** A run's distance: the belt's when the owner corrected it, else Garmin's (spec §7.2). NUMERIC may arrive as a string. */
export function runDistanceKm(row: { distance_km?: unknown; belt_distance_km?: unknown }): number | null {
    return num(row.belt_distance_km) ?? num(row.distance_km)
}

/** Spec §5: a run is corrected when its belt distance is set. */
export function isCorrected(row: { belt_distance_km?: unknown }): boolean {
    return num(row.belt_distance_km) !== null
}
```

- [ ] **Step 4: Run them to verify they pass**

Run: `npx vitest run src/utils/running/belt src/utils/garmin/mapping.test.ts`
Expected: PASS. If the treadmill fixture's laps disagree with the comment in spike §8 (WARMUP 0, ACTIVE 1 ×4, COOLDOWN 2, stop lap), fix the test's expectations from the fixture, never the matcher.

- [ ] **Step 5: Commit**

`feat(running): pure belt speed steps, lap matching and distance`

---

### Task 3: The coach judges corrected treadmill runs (pure)

**Files:**
- Modify: `src/utils/running/coach/signals.ts`, `reconcile.ts`, `history.ts`, `prompt.ts`; `src/utils/running/plan/persist.ts` (`lastTimeFrom`), `src/utils/running/plan/types.ts` (`WorkoutActual.belt`)
- Test: `signals.test.ts`, `reconcile.test.ts`, `history.test.ts`, `prompt.test.ts`, `src/utils/running/plan/persist.test.ts`

**Interfaces:**
- Produces:
  - `SignalInput.corrected?: boolean`
  - `ReconcileActivity.corrected?: boolean`
  - `HistoryRun.corrected?: boolean`
  - `HistorySession.corrected?: true`
  - `WorkoutActual.belt?: boolean`
  - `timeTrialResult(laps, treadmill, corrected = false)`
  - `actualOf` adds `belt: true` for a corrected run

  The optional fields mean "absent = uncorrected", so every existing fixture stays valid.

- [ ] **Step 1: Write the failing tests**

Append to `src/utils/running/coach/signals.test.ts`:

```ts
describe('runSignals: a corrected treadmill run (treadmill belt speeds §7.3)', () => {
    it('judges pace and decoupling like an outdoor run once the belt speeds are in', () => {
        const drift = steady([...Array.from({ length: 6 }, () => [500, 1500, 140] as const), ...Array.from({ length: 6 }, () => [500, 1500, 160] as const)])
        const long = { kind: 'long' as const, distance_km: 18, structure: STEADY }
        const hr = hrZones({ max: null, rest: null, lthr: 190 })
        const corrected = runSignals(input({ laps: drift, sport: 'treadmill_running', distance_km: 18, workout: long, hr, corrected: true }))
        expect(corrected.pace_reliable).toBe(true)
        expect(corrected.flags).toEqual(['decoupling_high'])
        const uncorrected = runSignals(input({ laps: drift, sport: 'treadmill_running', distance_km: 18, workout: long, hr }))
        expect(uncorrected).toMatchObject({ pace_reliable: false, flags: [] })
    })

    it('flags a corrected treadmill 3×10 strong or short against its reference', () => {
        const tempo = { kind: 'tempo' as const, distance_km: 9.5, structure: TEMPO }
        const hr = hrZones({ max: null, rest: null, lthr: 176 })
        const strong = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: tempo, hr, reference: 400, corrected: true }))
        expect(strong.flags).toEqual(['quality_strong'])
        const short = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: tempo, hr, reference: 300, corrected: true }))
        expect(short.flags).toEqual(['quality_short'])
    })
})
```

(The `reference: 400` / `lthr: 176` pair is the one the existing test `'flags short for fewer reps than prescribed, on the treadmill too…'` already uses for "strong indoors". If `reference: 300` does not produce `quality_short`, read that test's numbers and pick a reference the fixture's `pace_at_hr` is more than `QUALITY_SLOWER` slower than.)

Append to `src/utils/running/coach/reconcile.test.ts`:

```ts
describe('treadmill belt speeds (§7.3)', () => {
    it('scores a corrected treadmill trial on its belt distance and time, like an outdoor one', () => {
        const laps = [lap(1, 2000, 720, 'WARMUP', 0), lap(2, 5600, 1350, 'ACTIVE', 1), lap(3, 1500, 560, 'COOLDOWN', 2)]
        expect(timeTrialResult(laps, true)).toBeNull()
        expect(timeTrialResult(laps, true, true)).toEqual({ distance_m: 5600, seconds: 1350 })
    })

    it('marks a corrected run\'s actual with belt, and leaves an uncorrected one as it was', () => {
        expect(actualOf(run(1, '2026-10-06', 8.1, { sport: 'treadmill_running', corrected: true }))).toMatchObject({ distance_km: 8.1, belt: true })
        expect(actualOf(run(1, '2026-10-06', 8.1))).not.toHaveProperty('belt')
    })
})
```

(5,600 m is 12% off 5 km, beyond `TIME_TRIAL_DISTANCE_TOLERANCE` of 0.1, so the uncorrected treadmill path refuses it. 5,400 m would not do: at 8% off, the uncorrected path would score it.)

Append to `src/utils/running/coach/history.test.ts`:

```ts
describe('treadmill belt speeds (§7.3)', () => {
    it('marks a corrected run\'s session, and a treadmill reference counts corrected sessions only', () => {
        const [session] = historySessions([{ garmin_activity_id: 9, date: '2026-10-01', sport: 'treadmill_running', laps: laps(splits3x10), kind: 'tempo', corrected: true }])
        expect(session).toMatchObject({ environment: 'treadmill', corrected: true })
        const s = (date: string, pace_at_hr: number, corrected?: true): HistorySession =>
            ({ garmin_activity_id: Number(date.replaceAll('-', '')), date, kind: 'tempo', environment: 'treadmill', pace_at_hr, ...(corrected ? { corrected } : {}) })
        expect(referenceFor([s('2026-11-03', 330), s('2026-11-10', 340)], 'tempo', 'treadmill', '2026-11-18')).toBeNull()
        expect(referenceFor([s('2026-11-03', 290, true), s('2026-11-10', 300, true), s('2026-11-12', 340)], 'tempo', 'treadmill', '2026-11-18')).toBe(295)
    })
})
```

In `src/utils/running/plan/persist.test.ts`, `describe('lastTimeFrom', ...)`: the existing test expects `intervals: { treadmill: 260 }` from a treadmill row without `belt`. That is now deliberately wrong (spec §7.3). Change that row to `actual: { ...actual(260, 'structure'), belt: true }`, and add:

```ts
    it('skips a treadmill session without belt speeds: Garmin\'s slow reading never sets the belt (treadmill belt speeds §7.3)', () => {
        expect(lastTimeFrom([
            { kind: 'tempo', environment: 'treadmill', actual: actual(330, 'structure') },
            { kind: 'tempo', environment: 'treadmill', actual: { ...actual(290, 'structure'), belt: true } },
            { kind: 'tempo', environment: 'outdoor', actual: actual(285, 'structure') },
        ])).toEqual({ tempo: { treadmill: 290, outdoor: 285 } })
    })
```

In `src/utils/running/coach/prompt.test.ts`, in the principles list, replace `'pace is unreliable'` with `'uncorrected treadmill run'`.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/running/coach/signals.test.ts src/utils/running/coach/reconcile.test.ts src/utils/running/coach/history.test.ts src/utils/running/coach/prompt.test.ts src/utils/running/plan/persist.test.ts`
Expected: the new tests FAIL (a type error on `corrected` / `belt` counts), and everything else passes.

- [ ] **Step 3: Implement**

`src/utils/running/plan/types.ts`, in `WorkoutActual`, after `softened?: boolean`:

```ts
    /** Treadmill belt speeds §7.3: the run's distance and pace come from the belt speeds the owner entered. */
    belt?: boolean
```

`src/utils/running/coach/signals.ts`:
- In the header comment, replace "On the treadmill, pace is reported but never flagged." with "On an uncorrected treadmill run pace is reported but never flagged; a treadmill run with belt speeds (treadmill belt speeds §7.3) is judged like an outdoor one."
- In `SignalInput`, after `reference`, add:

```ts
    /** Treadmill belt speeds §7.3: the laps carry the belt speeds the owner entered. Absent means uncorrected. */
    corrected?: boolean
```

- Rename the boolean parameter of `blank`, `easySignals`, `hrSteered` and `paceSteered` from `treadmill` to `unreliable`, and its uses inside them (`pace_reliable: !unreliable`, `&& !unreliable`, `!unreliable && pace !== null`, `if (!unreliable)`). In `runSignals`:

```ts
export function runSignals(input: SignalInput): RunSignals {
    // Treadmill belt speeds §7.3: only an uncorrected treadmill run has pace the review cannot trust.
    const unreliable = isTreadmillSport(input.sport) && input.corrected !== true
    const out = blank(unreliable)
```

and pass `unreliable` to the three judges where `treadmill` was passed.

`src/utils/running/coach/reconcile.ts`:
- `ReconcileActivity`, after `laps`:

```ts
    /** Treadmill belt speeds §7.3: `belt_distance_km` is set. Absent means uncorrected. */
    corrected?: boolean
```

- `actualOf`: return `{ ...existing object..., ...(activity.corrected ? { belt: true } : {}) }`.
- `timeTrialResult(laps: readonly ReconcileLap[], treadmill: boolean, corrected = false)`: change `if (treadmill) {` to `if (treadmill && !corrected) {`, and extend the doc comment: "A corrected treadmill run (treadmill belt speeds §7.3) carries the belt's own distance, so it takes the outdoor rule."
- `trialVdot`: `timeTrialResult(activity.laps, treadmill, activity.corrected === true)`.
- Step 3 of `reconcile`: `timeTrialResult(activity.laps, treadmill, activity.corrected === true)`.

`src/utils/running/coach/history.ts`:
- `HistoryRun`: add `corrected?: boolean` (absent = uncorrected).
- `HistorySession`: add `corrected?: true`.
- In `historySessions`'s `out.push({...})`, add `...(run.corrected ? { corrected: true as const } : {})`.
- `referenceFor`: in the filter, add `&& (environment !== 'treadmill' || s.corrected === true)`. Extend its doc comment: "On the treadmill only corrected sessions count (treadmill belt speeds §7.3): Garmin's own treadmill pace reads slow."

`src/utils/running/plan/persist.ts`, `lastTimeFrom`: after the `source` check, add:

```ts
        // Treadmill belt speeds §7.3: a treadmill pace from Garmin alone reads slow, and would set next week's belt speed.
        if (r.environment === 'treadmill' && r.actual?.belt !== true) continue
```

`src/utils/running/coach/prompt.ts`: replace the line

```
- On the treadmill pace is unreliable (pace_reliable false): judge by HR.
```

with

```
- pace_reliable false means an uncorrected treadmill run: judge it by HR. A treadmill run with pace_reliable true carries belt speeds the athlete entered: judge its pace like an outdoor run's.
```

- [ ] **Step 4: Run them to verify they pass**

Run the same command as Step 2.
Expected: PASS. Then run `npx vitest run src/utils/running` and confirm nothing else broke. In particular, `review-brief.golden.json` must still match: no brief field changed.

- [ ] **Step 5: Commit**

`feat(running): judge corrected treadmill runs on pace`

---

### Task 4: Every reader prefers the belt values

**Files:**
- Modify: `src/utils/running/coach/review-load.ts`, `apply-reconcile.ts`, `review.ts`; `src/utils/running/plan/persist.ts` (`loadGenerationInputs`); `src/utils/running/tab/load.ts` (`loadRuns`); `src/utils/planner/agent/inputs.ts`
- Create: `src/utils/running/coach/review-load.test.ts`
- Modify (test): `src/utils/running/plan/persist.test.ts`

**Interfaces:**
- Consumes: `runDistanceKm`, `isCorrected` (Task 2); `corrected` fields (Task 3).
- Produces:
  - `SIGNAL_LAP_COLUMNS` includes `belt_speed_mps, belt_distance_m`
  - `toSignalLap` returns the belt distance and speed when set
  - `ReviewRun.corrected?: boolean`
  - the review passes `corrected` to `runSignals`, and the history passes it to `historySessions`

- [ ] **Step 1: Write the failing tests**

`src/utils/running/coach/review-load.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { SIGNAL_LAP_COLUMNS, toSignalLap } from './review-load'

const ROW = {
    lap_index: 2, duration_seconds: 600, moving_seconds: 600, distance_m: '1500.0', avg_speed_mps: '2.500',
    avg_hr: 158, max_hr: 163, avg_cadence: 172, elevation_gain_m: null, intensity_type: 'ACTIVE', wkt_step_index: 1,
}

describe('toSignalLap (treadmill belt speeds §7.1)', () => {
    it('reads the belt distance and speed when the lap carries them', () => {
        expect(toSignalLap({ ...ROW, belt_speed_mps: '3.556', belt_distance_m: '2133.6' })).toMatchObject({ distance_m: 2133.6, avg_speed_mps: 3.556 })
    })

    it("reads Garmin's distance and speed otherwise", () => {
        expect(toSignalLap({ ...ROW, belt_speed_mps: null, belt_distance_m: null })).toMatchObject({ distance_m: 1500, avg_speed_mps: 2.5 })
        expect(toSignalLap(ROW)).toMatchObject({ distance_m: 1500, avg_speed_mps: 2.5 })
    })

    it('selects the belt columns', () => {
        expect(SIGNAL_LAP_COLUMNS).toContain('belt_speed_mps')
        expect(SIGNAL_LAP_COLUMNS).toContain('belt_distance_m')
    })
})
```

In `src/utils/running/plan/persist.test.ts`, inside `describe.skipIf(!stackIsUp)('loadGenerationInputs after a race', ...)`, add:

```ts
    it('counts a corrected treadmill run at its belt distance (treadmill belt speeds §7.2)', async () => {
        const email = `running-plan-belt-${stamp}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const beltUserId = created.data.user!.id
        try {
            const user = await signIn(email)
            const { error } = await admin.from('garmin_activities').insert({
                user_id: beltUserId, garmin_activity_id: stamp * 10 + 7, sport: 'treadmill_running',
                started_at: '2026-11-07T08:00:00Z', distance_km: 14, belt_distance_km: 16,
            })
            expect(error).toBeNull()
            // One run of 16 belt km in the last four weeks: 16 / 4 = 4 a week.
            expect((await loadGenerationInputs(user, beltUserId, TODAY, TZ)).volume).toEqual({ recent_weekly_km: 4, longest_30d_km: 16 })
        } finally {
            await admin.auth.admin.deleteUser(beltUserId)
        }
    })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/running/coach/review-load.test.ts src/utils/running/plan/persist.test.ts`
Expected: FAIL (belt values ignored; volume 3.5 / 14).

- [ ] **Step 3: Implement the readers**

`src/utils/running/coach/review-load.ts`:
- Add `belt_speed_mps, belt_distance_m` to the end of `SIGNAL_LAP_COLUMNS`.
- In `toSignalLap`:

```ts
        // Treadmill belt speeds §7.1: the belt's distance and speed when the owner entered them.
        distance_m: num(row.belt_distance_m) ?? num(row.distance_m),
        avg_speed_mps: num(row.belt_speed_mps) ?? num(row.avg_speed_mps),
```

- In `loadReviewData`'s history read (`.select('garmin_activity_id, started_at, sport')`), select `'garmin_activity_id, started_at, sport, belt_distance_km'`. Carry `corrected: isCorrected(r)` through `past`, and set `corrected: r.corrected` on each `HistoryRun`. Import `isCorrected` from `@/utils/running/belt/distance`.

`src/utils/running/coach/apply-reconcile.ts`:
- `ReviewRun`: add `/** Treadmill belt speeds §7.3. Absent means uncorrected. */ corrected?: boolean`.
- The pending read selects `'garmin_activity_id, started_at, sport, distance_km, belt_distance_km, duration_minutes, avg_hr'`.
- In the `activities` map: `distance_km: runDistanceKm(a)` and `corrected: isCorrected(a)`. Import both from `@/utils/running/belt/distance`.
- In the `runs` map: add `corrected: a.corrected === true`.

`src/utils/running/coach/review.ts`, in the `runSignals({...})` call, add `corrected: run.corrected === true`.

`src/utils/running/plan/persist.ts`, `loadGenerationInputs`: select `'garmin_activity_id, started_at, distance_km, belt_distance_km'` and `km: runDistanceKm(r) ?? 0`.

`src/utils/running/tab/load.ts`, `loadRuns`: select `'started_at, distance_km, belt_distance_km'` and `km: runDistanceKm(r) ?? 0`.

`src/utils/planner/agent/inputs.ts`:
- The `garmin_activities` select becomes `'started_at, sport, duration_minutes, distance_km, belt_distance_km, avg_hr, aerobic_te, anaerobic_te, training_load'`.
- The mapping becomes:

```ts
                garminActivities: (activities.data ?? []).map(({ belt_distance_km, ...a }) => ({
                    ...a,
                    // Treadmill belt speeds §7.2: the belt's distance when the owner entered it.
                    distance_km: runDistanceKm({ distance_km: a.distance_km, belt_distance_km }),
                    aerobic_te: num(a.aerobic_te),
                    anaerobic_te: num(a.anaerobic_te),
                })),
```

- [ ] **Step 4: Run the tests and the type check**

Run: `npx vitest run src/utils/running src/utils/planner`
Expected: PASS. Every existing reconcile, review and planner test still passes unchanged.

Run: `npx tsc --noEmit`
Expected: no errors.

- [ ] **Step 5: Commit**

`feat(running): readers prefer belt distance and speed`

---

### Task 5: Applying an entry to a run

**Files:**
- Create: `src/utils/running/belt/apply.ts`, `src/utils/running/belt/apply.test.ts`, `src/utils/running/belt/__fixtures__/belt-db.ts` (shared database fixtures for Tasks 5–7)

**Interfaces:**
- Consumes:
  - `matchSteps`, `runDistanceKm`, `BELT_ERRORS`, `BeltStep`, `BeltApplyResult` (Task 2)
  - `ACTIVITY_DAYS`, `fitsNumeric`
  - `actualOf`, `runSignals` with `corrected` (Task 3)
  - `loadLaps` (review-load), `loadPlan`, `loadRestingMedian` (persist), `buildZones`, `effectiveHr` (zones)
- Produces:
  - `type BeltApplyOptions = { today: string; timezone: string; now: () => Date }`
  - `type BeltEntryRef = { id: string; running_workout_id: string; steps: BeltStep[]; garmin_activity_id: number | null }`
  - `applyBeltEntry(supabase: SupabaseClient, userId: string, entry: BeltEntryRef, opts: BeltApplyOptions): Promise<BeltApplyResult>`
  - `scheduledDate(supabase, userId, workoutId): Promise<string | null>`

- [ ] **Step 1: Write the failing tests**

First, the shared fixture module that Tasks 5, 6 and 7 all use: `src/utils/running/belt/__fixtures__/belt-db.ts`. A plain module, not a test file. `src/utils/running/coach/__fixtures__/review-context.ts` is the precedent.

```ts
import { expect } from 'vitest'
import type { SupabaseClient } from '@supabase/supabase-js'
import { PASSWORD, addActivityType, signIn } from '@/test/competition-fixtures'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import type { Fitness, Structure, WorkoutActual } from '@/utils/running/plan/types'
import type { BeltEntryRef } from '../apply'
import { expandSteps } from '../steps'
import type { BeltStep } from '../types'

/** Database fixtures for the belt speed suites (treadmill belt speeds §9). Each user is deleted by the suite's afterAll. */

const FITNESS: Fitness = {
    vdot: 45, source: 'manual', distance_m: 5000, seconds: 1308, date: '2026-11-20', confidence: 'high',
    last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
}
/** A treadmill 3×10 as the generator writes it: reps and jogs carry belt speeds, warm-up and cool-down an HR cap. */
export const TREADMILL_3X10: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152, incline_pct: 1 }] },
        {
            label: 'Main', repeat: 3, steps: [
                { kind: 'work', seconds: 600, hr_range: [158, 166], speed_kmh: 12.8, incline_pct: 1 },
                { kind: 'recover', seconds: 120, speed_kmh: 8, incline_pct: 1 },
            ],
        },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152, incline_pct: 1 }] },
    ],
}
export const SPEEDS = [9.5, 12.8, 8, 13, 8, 13.2, 8, 9]
export const STEPS: BeltStep[] = expandSteps(TREADMILL_3X10).map((t, i) => ({ label: t.label, segment: t.segment, kind: t.kind, speed_kmh: SPEEDS[i] }))
/** The Tuesday after the run, 08:00 in Helsinki. */
export const OPTS = { today: '2026-12-08', timezone: 'Europe/Helsinki', now: () => new Date('2026-12-08T06:00:00Z') }
export const mps = (kmh: number): number => Math.round((kmh / 3.6) * 1000) / 1000

export type BeltWorkout = { user: SupabaseClient; userId: string; planId: string; workoutId: string; runIds: number[] }
export type BeltSetup = BeltWorkout & { ref: BeltEntryRef }

export function makeBeltSetup(admin: SupabaseClient, stamp: number) {
    const users: string[] = []
    let nextId = stamp * 10
    const nextRunId = () => nextId++

    /**
     * A user with a treadmill 3×10 scheduled Monday 7 December 2026 and `runs` treadmill runs that
     * evening carrying `payload`'s laps (default 1, the real 3×10). `actual` makes the workout
     * completed with the first run, as the reconcile would have.
     */
    async function setupWorkout(over: { runs?: number; payload?: unknown; actual?: WorkoutActual } = {}): Promise<BeltWorkout> {
        const email = `belt-${stamp}-${users.length}@example.test`
        const created = await admin.auth.admin.createUser({ email, password: PASSWORD, email_confirm: true })
        expect(created.error).toBeNull()
        const userId = created.data.user!.id
        users.push(userId)
        const user = await signIn(email)
        const plan = await admin.from('running_plans').insert({ user_id: userId, kind: 'maintenance', start_week: '2026-12-07', fitness: FITNESS }).select('id').single()
        expect(plan.error).toBeNull()
        const runIds: number[] = []
        for (let i = 0; i < (over.runs ?? 1); i++) {
            const id = nextRunId()
            runIds.push(id)
            const startedAt = `2026-12-07T${15 + i}:00:00Z`
            expect((await admin.from('garmin_activities').insert({
                user_id: userId, garmin_activity_id: id, started_at: startedAt, sport: 'treadmill_running',
                distance_km: 7.3, duration_minutes: 54, avg_hr: 158, laps_synced_at: startedAt,
            })).error).toBeNull()
            expect((await admin.from('garmin_activity_laps').insert(mapLaps(userId, id, over.payload ?? splits3x10, startedAt))).error).toBeNull()
        }
        const workout = await admin.from('running_workouts').insert({
            user_id: userId, plan_id: plan.data!.id, week_start: '2026-12-07', slot: 1, phase: 'maintenance_distance',
            environment: 'treadmill', kind: 'tempo', intensity: 'moderate', distance_km: 9.5, est_minutes: 59,
            structure: TREADMILL_3X10, title: '3×10 min', notes: '',
            ...(over.actual ? { status: 'completed', garmin_activity_id: runIds[0], actual: over.actual } : {}),
        }).select('id').single()
        expect(workout.error).toBeNull()
        const type = await addActivityType(admin, userId, 'Treadmill', 'TREADMILL')
        expect((await admin.from('planned_sessions').insert({
            user_id: userId, activity_type_id: type, planned_date: '2026-12-07', planned_time: '17:00', source: 'agent',
            intensity: 'moderate', notes: '', duration_minutes: 59, running_workout_id: workout.data!.id,
        })).error).toBeNull()
        return { user, userId, planId: plan.data!.id as string, workoutId: workout.data!.id as string, runIds }
    }

    /** setupWorkout plus a saved, not yet applied entry of STEPS, written as the owner. */
    async function setup(over: Parameters<typeof setupWorkout>[0] = {}): Promise<BeltSetup> {
        const base = await setupWorkout(over)
        const entry = await base.user.from('treadmill_belt_entries').insert({ user_id: base.userId, running_workout_id: base.workoutId, steps: STEPS }).select('id').single()
        expect(entry.error).toBeNull()
        return { ...base, ref: { id: entry.data!.id as string, running_workout_id: base.workoutId, steps: STEPS, garmin_activity_id: null } }
    }

    async function lapsOf(userId: string, id: number) {
        const { data, error } = await admin.from('garmin_activity_laps').select('lap_index, belt_speed_mps, belt_distance_m').eq('user_id', userId).eq('garmin_activity_id', id).order('lap_index')
        expect(error).toBeNull()
        return (data ?? []).map(l => ({
            lap_index: Number(l.lap_index),
            belt_speed_mps: l.belt_speed_mps === null ? null : Number(l.belt_speed_mps),
            belt_distance_m: l.belt_distance_m === null ? null : Number(l.belt_distance_m),
        }))
    }

    async function activityOf(userId: string, id: number) {
        const { data } = await admin.from('garmin_activities').select('distance_km, belt_distance_km').eq('user_id', userId).eq('garmin_activity_id', id).single()
        return { distance_km: Number(data!.distance_km), belt_distance_km: data!.belt_distance_km === null ? null : Number(data!.belt_distance_km) }
    }

    return { users, nextRunId, setupWorkout, setup, lapsOf, activityOf }
}
```

Then `src/utils/running/belt/apply.test.ts`:

```ts
import { describe, it, expect, afterAll } from 'vitest'
import { checkStackIsUp, makeAdminClient } from '@/test/competition-fixtures'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import type { WorkoutActual } from '@/utils/running/plan/types'
import { makeBeltSetup, mps, OPTS, STEPS } from './__fixtures__/belt-db'
import { applyBeltEntry } from './apply'
import { matchSteps } from './match'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('applyBeltEntry (treadmill belt speeds §6)', () => {
    const admin = makeAdminClient()
    const { users, nextRunId, setup, lapsOf, activityOf } = makeBeltSetup(admin, Date.now())

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it("applies a planned workout's speeds to the one treadmill run on its day", async () => {
        const { user, userId, runIds, ref } = await setup()
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'applied', garmin_activity_id: runIds[0] })

        const mapped = mapLaps(userId, runIds[0], splits3x10, 'x')
        const match = matchSteps(STEPS, mapped)
        if (!match.ok) throw new Error('fixture does not match')
        const laps = await lapsOf(userId, runIds[0])
        for (const lap of laps) {
            const kmh = match.speeds.get(lap.lap_index) ?? null
            expect(lap.belt_speed_mps).toBe(kmh === null ? null : mps(kmh))
        }
        const metres = mapped.reduce((sum, l) => {
            const kmh = match.speeds.get(l.lap_index) ?? null
            return sum + (kmh === null ? (l.distance_m ?? 0) : Math.round(mps(kmh) * (l.duration_seconds ?? 0) * 10) / 10)
        }, 0)
        expect((await activityOf(userId, runIds[0])).belt_distance_km).toBe(Math.round(metres / 10) / 100)
        // Garmin's own column is never written (D8).
        expect((await activityOf(userId, runIds[0])).distance_km).toBe(7.3)

        const entry = await admin.from('treadmill_belt_entries').select('garmin_activity_id, applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toMatchObject({ garmin_activity_id: runIds[0], apply_error: null })
        expect(entry.data!.applied_at).not.toBeNull()
    })

    it('gives the same rows when applied twice', async () => {
        const { user, userId, runIds, ref } = await setup()
        await applyBeltEntry(user, userId, ref, OPTS)
        const once = { laps: await lapsOf(userId, runIds[0]), activity: await activityOf(userId, runIds[0]) }
        await applyBeltEntry(user, userId, { ...ref, garmin_activity_id: runIds[0] }, OPTS)
        expect({ laps: await lapsOf(userId, runIds[0]), activity: await activityOf(userId, runIds[0]) }).toEqual(once)
    })

    it('leaves the entry Saved while no run is in yet', async () => {
        const { user, userId, ref } = await setup({ runs: 0 })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'saved' })
        const entry = await admin.from('treadmill_belt_entries').select('applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toEqual({ applied_at: null, apply_error: null })
    })

    it('refuses two treadmill runs on the scheduled day, and writes no lap', async () => {
        const { user, userId, runIds, ref } = await setup({ runs: 2 })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'error', error: 'two treadmill runs on that day' })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null)).toBe(true)
        const entry = await admin.from('treadmill_belt_entries').select('apply_error').eq('id', ref.id).single()
        expect(entry.data!.apply_error).toBe('two treadmill runs on that day')
    })

    it('writes nothing to laps or activity when the laps carry no workout steps', async () => {
        const { user, userId, runIds, ref } = await setup({ payload: splitsOutdoor })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'error', error: "the run's laps carry no workout steps" })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null)).toBe(true)
        expect((await activityOf(userId, runIds[0])).belt_distance_km).toBeNull()
    })

    it("recalculates a completed run's stored numbers and keeps its verdict and the plan's fitness (D7)", async () => {
        const actual: WorkoutActual = {
            distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: ['quality_strong'],
            pace_at_hr: 999, work_source: 'structure', softened: false,
        }
        const { user, userId, planId, workoutId, runIds, ref } = await setup({ actual })
        const before = await admin.from('running_plans').select('fitness').eq('id', planId).single()
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toEqual({ status: 'applied', garmin_activity_id: runIds[0] })

        const row = await admin.from('running_workouts').select('actual').eq('id', workoutId).single()
        const after = row.data!.actual as WorkoutActual
        expect(after.distance_km).toBe((await activityOf(userId, runIds[0])).belt_distance_km)
        expect(after).toMatchObject({ flags: ['quality_strong'], softened: false, belt: true, work_source: 'structure' })
        expect(after.pace_at_hr).not.toBe(999)
        expect(typeof after.pace_at_hr).toBe('number')
        expect((await admin.from('running_plans').select('fitness').eq('id', planId).single()).data).toEqual(before.data)
    })

    it('clears the run an entry moves away from', async () => {
        const { user, userId, runIds, ref } = await setup()
        const old = nextRunId()
        expect((await admin.from('garmin_activities').insert({
            user_id: userId, garmin_activity_id: old, started_at: '2026-12-05T15:00:00Z', sport: 'treadmill_running', distance_km: 5, laps_synced_at: '2026-12-05T15:00:00Z', belt_distance_km: 5.5,
        })).error).toBeNull()
        expect((await admin.from('garmin_activity_laps').insert({ user_id: userId, garmin_activity_id: old, lap_index: 1, duration_seconds: 1800, distance_m: 5000, belt_speed_mps: 3.056 })).error).toBeNull()

        expect(await applyBeltEntry(user, userId, { ...ref, garmin_activity_id: old }, OPTS)).toEqual({ status: 'applied', garmin_activity_id: runIds[0] })
        expect((await activityOf(userId, old)).belt_distance_km).toBeNull()
        expect((await lapsOf(userId, old))[0].belt_speed_mps).toBeNull()
    })

    it("leaves no correction behind when a later save can no longer match the run it was applied to (§6.3, roborev review 426)", async () => {
        const actual: WorkoutActual = {
            distance_km: 7.3, moving_seconds: 3240, pace_s_per_km: 444, avg_hr: 158, flags: ['quality_strong'],
            pace_at_hr: 999, work_source: 'structure', softened: false,
        }
        const { user, userId, workoutId, runIds, ref } = await setup({ actual })
        expect(await applyBeltEntry(user, userId, ref, OPTS)).toMatchObject({ status: 'applied' })
        expect((await admin.from('garmin_activity_laps').update({ wkt_step_index: null }).eq('user_id', userId).eq('garmin_activity_id', runIds[0])).error).toBeNull()

        expect(await applyBeltEntry(user, userId, { ...ref, garmin_activity_id: runIds[0] }, OPTS))
            .toEqual({ status: 'error', error: "the run's laps carry no workout steps" })
        expect((await lapsOf(userId, runIds[0])).every(l => l.belt_speed_mps === null && l.belt_distance_m === null)).toBe(true)
        expect((await activityOf(userId, runIds[0])).belt_distance_km).toBeNull()
        const row = await admin.from('running_workouts').select('actual').eq('id', workoutId).single()
        const after = row.data!.actual as WorkoutActual
        // Back to Garmin's distance; the verdict stays.
        expect(after.distance_km).toBe(7.3)
        expect(after).not.toHaveProperty('belt')
        expect(after.flags).toEqual(['quality_strong'])
        const entry = await admin.from('treadmill_belt_entries').select('garmin_activity_id, applied_at, apply_error').eq('id', ref.id).single()
        expect(entry.data).toEqual({ garmin_activity_id: null, applied_at: null, apply_error: "the run's laps carry no workout steps" })
    })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/running/belt/apply.test.ts`
Expected: FAIL, `./apply` does not exist (and the suite must not be skipped: check Docker is up).

- [ ] **Step 3: Implement `apply.ts`**

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { formatInTimeZone, fromZonedTime } from 'date-fns-tz'
import { fitsNumeric } from '@/utils/garmin/mapping'
import { TREADMILL_SPORTS } from '@/utils/garmin/sports'
import { ACTIVITY_DAYS } from '@/utils/garmin/sync'
import { actualOf } from '@/utils/running/coach/reconcile'
import { loadLaps } from '@/utils/running/coach/review-load'
import { runSignals } from '@/utils/running/coach/signals'
import { loadPlan, loadRestingMedian } from '@/utils/running/plan/persist'
import { addDays } from '@/utils/running/plan/season'
import type { RunningWorkoutRow, WorkoutActual } from '@/utils/running/plan/types'
import { buildZones, effectiveHr } from '@/utils/running/plan/zones'
import { runDistanceKm } from './distance'
import { matchSteps, type MatchLap } from './match'
import { BELT_ERRORS, type BeltApplyResult, type BeltStep } from './types'

/**
 * Applying a belt entry to its run (treadmill belt speeds spec §6). Under the
 * caller's session. Writes only the belt columns and the entry; Garmin's own
 * columns are never written (D8). Every write names user_id. A database error
 * throws Error('<table> <step>: <code>'). Nothing is logged here.
 */

export type BeltApplyOptions = { today: string; timezone: string; now: () => Date }
export type BeltEntryRef = { id: string; running_workout_id: string; steps: BeltStep[]; garmin_activity_id: number | null }

type ApplyWorkout = Pick<RunningWorkoutRow, 'id' | 'kind' | 'status' | 'distance_km' | 'structure' | 'garmin_activity_id' | 'actual'>
type ApplyLap = MatchLap & { duration_seconds: number | null; distance_m: number | null }

const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))
const kmhToMps = (kmh: number): number => Math.round((kmh / 3.6) * 1000) / 1000

/** The workout's scheduled date: its live planned session's day, or null. */
export async function scheduledDate(supabase: SupabaseClient, userId: string, workoutId: string): Promise<string | null> {
    const { data, error } = await supabase
        .from('planned_sessions')
        .select('planned_date')
        .eq('user_id', userId)
        .eq('running_workout_id', workoutId)
        .eq('status', 'planned')
        .maybeSingle()
    if (error) throw new Error(`planned_sessions read: ${error.code}`)
    return (data?.planned_date as string | undefined) ?? null
}

/** §6.1: the synced treadmill runs that started on `date`, local time. */
async function treadmillRunsOn(supabase: SupabaseClient, userId: string, date: string, timezone: string): Promise<number[]> {
    const { data, error } = await supabase
        .from('garmin_activities')
        .select('garmin_activity_id')
        .eq('user_id', userId)
        .in('sport', [...TREADMILL_SPORTS])
        .not('laps_synced_at', 'is', null)
        .gte('started_at', fromZonedTime(`${date}T00:00:00`, timezone).toISOString())
        .lt('started_at', fromZonedTime(`${addDays(date, 1)}T00:00:00`, timezone).toISOString())
    if (error) throw new Error(`garmin_activities read: ${error.code}`)
    return (data ?? []).map(r => Number(r.garmin_activity_id))
}

async function recordError(supabase: SupabaseClient, userId: string, entryId: string, message: string, opts: BeltApplyOptions): Promise<BeltApplyResult> {
    const stamp = opts.now().toISOString()
    const { error } = await supabase
        .from('treadmill_belt_entries')
        .update({ apply_error: message, applied_at: null, garmin_activity_id: null, updated_at: stamp })
        .eq('user_id', userId)
        .eq('id', entryId)
    if (error) throw new Error(`treadmill_belt_entries error: ${error.code}`)
    return { status: 'error', error: message }
}

/** §6.3: an entry that moved to another run takes its belt values off the old one. */
async function clearRun(supabase: SupabaseClient, userId: string, activityId: number): Promise<void> {
    const laps = await supabase.from('garmin_activity_laps').update({ belt_speed_mps: null }).eq('user_id', userId).eq('garmin_activity_id', activityId)
    if (laps.error) throw new Error(`garmin_activity_laps clear: ${laps.error.code}`)
    const activity = await supabase.from('garmin_activities').update({ belt_distance_km: null }).eq('user_id', userId).eq('garmin_activity_id', activityId)
    if (activity.error) throw new Error(`garmin_activities clear: ${activity.error.code}`)
}

/**
 * §6.4 (D7): a completed run's numbers follow its belt speeds, or Garmin's
 * again when `corrected` is false (§6.3, roborev review 426). Its flags, the
 * review and the fitness stay.
 */
async function recomputeActual(supabase: SupabaseClient, userId: string, workout: ApplyWorkout, activityId: number, opts: BeltApplyOptions, corrected: boolean): Promise<void> {
    const row = await supabase
        .from('garmin_activities')
        .select('started_at, sport, distance_km, belt_distance_km, duration_minutes, avg_hr')
        .eq('user_id', userId)
        .eq('garmin_activity_id', activityId)
        .single()
    if (row.error) throw new Error(`garmin_activities read: ${row.error.code}`)
    const laps = (await loadLaps(supabase, userId, [activityId])).get(activityId) ?? []
    const sport = (row.data.sport as string | null) ?? null
    const base = actualOf({
        garmin_activity_id: activityId,
        date: formatInTimeZone(row.data.started_at as string, opts.timezone, 'yyyy-MM-dd'),
        sport,
        distance_km: runDistanceKm(row.data),
        duration_minutes: num(row.data.duration_minutes),
        avg_hr: num(row.data.avg_hr),
        laps,
        corrected,
    })
    const current: WorkoutActual | null = workout.actual
    let next: WorkoutActual = {
        ...(current ?? base),
        distance_km: base.distance_km,
        moving_seconds: base.moving_seconds,
        pace_s_per_km: base.pace_s_per_km,
    }
    if (corrected) next.belt = true
    else delete next.belt
    if ((workout.kind === 'tempo' || workout.kind === 'intervals') && current?.softened !== true) {
        const plan = await loadPlan(supabase, userId)
        if (plan) {
            const zones = buildZones(plan.fitness.vdot, effectiveHr(plan.hr, await loadRestingMedian(supabase, userId, opts.today)))
            const signals = runSignals({
                laps, sport, distance_km: base.distance_km,
                workout: { kind: workout.kind, distance_km: Number(workout.distance_km), structure: workout.structure },
                softened: null, hr: zones.hr, paces: zones.paces, reference: null, corrected,
            })
            next = { ...next, pace_at_hr: signals.pace_at_hr, work_source: signals.work_source }
        }
    }
    const { error } = await supabase
        .from('running_workouts')
        .update({ actual: next, updated_at: opts.now().toISOString() })
        .eq('user_id', userId)
        .eq('id', workout.id)
        .eq('status', 'completed')
    if (error) throw new Error(`running_workouts belt: ${error.code}`)
}

export async function applyBeltEntry(supabase: SupabaseClient, userId: string, entry: BeltEntryRef, opts: BeltApplyOptions): Promise<BeltApplyResult> {
    const read = await supabase
        .from('running_workouts')
        .select('id, kind, status, distance_km, structure, garmin_activity_id, actual')
        .eq('user_id', userId)
        .eq('id', entry.running_workout_id)
        .maybeSingle()
    if (read.error) throw new Error(`running_workouts read: ${read.error.code}`)
    if (!read.data) return { status: 'saved' }
    const workout = read.data as ApplyWorkout

    /**
     * §6.3 (roborev review 426): "Couldn't match" leaves no correction behind. A run this entry
     * was applied to before loses its belt values, and a workout completed with it goes back to
     * Garmin's numbers, before the error is recorded.
     */
    const fail = async (message: string): Promise<BeltApplyResult> => {
        const previous = entry.garmin_activity_id
        if (previous !== null) {
            await clearRun(supabase, userId, previous)
            if (workout.status === 'completed' && Number(workout.garmin_activity_id) === previous) {
                await recomputeActual(supabase, userId, workout, previous, opts, false)
            }
        }
        return recordError(supabase, userId, entry.id, message, opts)
    }

    // §6.1: the matched run, always, once there is one; else the one treadmill run on the scheduled day.
    let target = workout.garmin_activity_id === null ? null : Number(workout.garmin_activity_id)
    if (target === null) {
        const date = await scheduledDate(supabase, userId, workout.id)
        if (date === null || date < addDays(opts.today, -ACTIVITY_DAYS)) return { status: 'saved' }
        const runs = await treadmillRunsOn(supabase, userId, date, opts.timezone)
        if (runs.length === 0) return { status: 'saved' }
        if (runs.length > 1) return fail(BELT_ERRORS.twoRuns)
        target = runs[0]
    }

    // §6.2
    const lapRead = await supabase
        .from('garmin_activity_laps')
        .select('lap_index, duration_seconds, distance_m, intensity_type, wkt_step_index')
        .eq('user_id', userId)
        .eq('garmin_activity_id', target)
    if (lapRead.error) throw new Error(`garmin_activity_laps read: ${lapRead.error.code}`)
    const laps: ApplyLap[] = (lapRead.data ?? []).map(l => ({
        lap_index: Number(l.lap_index),
        duration_seconds: num(l.duration_seconds),
        distance_m: num(l.distance_m),
        intensity_type: (l.intensity_type as string | null) ?? null,
        wkt_step_index: num(l.wkt_step_index),
    }))
    const match = matchSteps(entry.steps, laps)
    if (!match.ok) return fail(match.error)

    // §6.3: the run's corrected total, each lap rounded as the generated column rounds it.
    let metres = 0
    for (const lap of laps) {
        const kmh = match.speeds.get(lap.lap_index) ?? null
        metres += kmh !== null && lap.duration_seconds !== null
            ? Math.round(kmhToMps(kmh) * lap.duration_seconds * 10) / 10
            : (lap.distance_m ?? 0)
    }
    const totalKm = fitsNumeric(Math.round(metres / 10) / 100, 6, 2)
    if (totalKm === null) return fail(BELT_ERRORS.tooLong)

    if (entry.garmin_activity_id !== null && entry.garmin_activity_id !== target) await clearRun(supabase, userId, entry.garmin_activity_id)
    for (const lap of laps) {
        const kmh = match.speeds.get(lap.lap_index) ?? null
        const { error } = await supabase
            .from('garmin_activity_laps')
            .update({ belt_speed_mps: kmh === null ? null : kmhToMps(kmh) })
            .eq('user_id', userId)
            .eq('garmin_activity_id', target)
            .eq('lap_index', lap.lap_index)
        if (error) throw new Error(`garmin_activity_laps belt: ${error.code}`)
    }
    const activity = await supabase.from('garmin_activities').update({ belt_distance_km: totalKm }).eq('user_id', userId).eq('garmin_activity_id', target)
    if (activity.error) throw new Error(`garmin_activities belt: ${activity.error.code}`)
    const stamp = opts.now().toISOString()
    const done = await supabase
        .from('treadmill_belt_entries')
        .update({ garmin_activity_id: target, applied_at: stamp, apply_error: null, updated_at: stamp })
        .eq('user_id', userId)
        .eq('id', entry.id)
    if (done.error) throw new Error(`treadmill_belt_entries applied: ${done.error.code}`)

    // §6.4
    if (workout.status === 'completed' && Number(workout.garmin_activity_id) === target) await recomputeActual(supabase, userId, workout, target, opts, true)
    return { status: 'applied', garmin_activity_id: target }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running/belt/apply.test.ts`
Expected: PASS, not skipped.

- [ ] **Step 5: Commit**

`feat(running): apply belt speed entries to treadmill runs`

---

### Task 6: The morning step

**Files:**
- Create: `src/utils/running/belt/morning.ts`, `src/utils/running/belt/morning.test.ts`
- Modify: `src/utils/running/coach/run.ts`, `src/utils/running/coach/run.test.ts`

**Interfaces:**
- Consumes: `applyBeltEntry`, `BeltApplyOptions` (Task 5); `applyReconcile` (Task 4 wiring).
- Produces:
  - `applyPendingBeltEntries(supabase, userId, opts: BeltApplyOptions & { deadline: number }, apply = applyBeltEntry): Promise<{ applied: number; warnings: string[] }>`
  - `RunningCoachDeps.applyBelt: typeof applyPendingBeltEntries`
  - `BELT_SLICE_MS = 5_000` (exported from run.ts)

- [ ] **Step 1: Write the failing tests**

`src/utils/running/belt/morning.test.ts`, using Task 5's fixture module:

```ts
import { describe, it, expect, afterAll, vi } from 'vitest'
import { checkStackIsUp, makeAdminClient } from '@/test/competition-fixtures'
import { applyReconcile } from '@/utils/running/coach/apply-reconcile'
import { runSignals } from '@/utils/running/coach/signals'
import type { RunningPlanRow } from '@/utils/running/plan/types'
import { paceZones } from '@/utils/running/plan/vdot'
import { hrZones } from '@/utils/running/plan/zones'
import { makeBeltSetup, OPTS, TREADMILL_3X10 } from './__fixtures__/belt-db'
import type { applyBeltEntry } from './apply'
import { applyPendingBeltEntries } from './morning'

const stackIsUp = await checkStackIsUp()

describe.skipIf(!stackIsUp)('applyPendingBeltEntries (treadmill belt speeds §6.5)', () => {
    const admin = makeAdminClient()
    const { setup, users } = makeBeltSetup(admin, Date.now())
    const morning = { ...OPTS, deadline: Number.MAX_SAFE_INTEGER }

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('applies a Saved entry once its run has synced, so the reconcile and the review read corrected laps', async () => {
        const { user, userId, planId, workoutId, runIds } = await setup()
        expect(await applyPendingBeltEntries(user, userId, morning)).toEqual({ applied: 1, warnings: [] })

        const plan = (await admin.from('running_plans').select('*').eq('id', planId).single()).data as RunningPlanRow
        const outcome = await applyReconcile(user, userId, { plan, today: OPTS.today, timezone: OPTS.timezone, hrChanged: false, now: OPTS.now })
        const run = outcome.runs.find(r => r.garmin_activity_id === runIds[0])!
        expect(run.corrected).toBe(true)
        const belt = await admin.from('garmin_activities').select('belt_distance_km').eq('garmin_activity_id', runIds[0]).single()
        expect(run.distance_km).toBe(Number(belt.data!.belt_distance_km))
        const workout = await admin.from('running_workouts').select('status, actual').eq('id', workoutId).single()
        expect(workout.data!.status).toBe('completed')
        expect(workout.data!.actual).toMatchObject({ belt: true })

        const signals = runSignals({
            laps: run.laps, sport: run.sport, distance_km: run.distance_km, workout: { kind: 'tempo', distance_km: 9.5, structure: TREADMILL_3X10 },
            softened: null, hr: hrZones({ max: null, rest: null, lthr: 176 }), paces: paceZones(45), reference: null, corrected: run.corrected,
        })
        expect(signals.pace_reliable).toBe(true)
    })

    it('leaves an entry Saved while its run has not synced, with nothing to report', async () => {
        const { user, userId } = await setup({ runs: 0 })
        expect(await applyPendingBeltEntries(user, userId, morning)).toEqual({ applied: 0, warnings: [] })
    })

    it("turns one entry's database failure into a warning and carries on", async () => {
        const { user, userId } = await setup()
        const failing = vi.fn<typeof applyBeltEntry>().mockRejectedValue(new Error('garmin_activity_laps belt: XX000'))
        expect(await applyPendingBeltEntries(user, userId, morning, failing)).toEqual({ applied: 0, warnings: ['belt: garmin_activity_laps belt: XX000'] })
    })

    it('stops at its deadline', async () => {
        const { user, userId } = await setup()
        expect(await applyPendingBeltEntries(user, userId, { ...morning, deadline: 0 })).toEqual({ applied: 0, warnings: ['belt: out of time'] })
    })
})
```

In `src/utils/running/coach/run.test.ts`:
- Import `type { applyPendingBeltEntries } from '@/utils/running/belt/morning'`.
- In `deps()`, add `applyBelt: vi.fn<typeof applyPendingBeltEntries>().mockResolvedValue({ applied: 0, warnings: [] }),`.
- In the describe block that uses `withPlan`, add:

```ts
        it('applies belt speeds after the laps and before the reconcile (treadmill belt speeds §6.5)', async () => {
            const d = deps()
            await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            const belt = vi.mocked(d.applyBelt).mock.invocationCallOrder[0]
            expect(belt).toBeGreaterThan(vi.mocked(d.syncLaps).mock.invocationCallOrder[0])
            expect(belt).toBeLessThan(vi.mocked(d.applyReconcile).mock.invocationCallOrder[0])
        })

        it('turns a belt failure into a warning, and the reconcile still runs', async () => {
            const d = deps({ applyBelt: vi.fn<typeof applyPendingBeltEntries>().mockRejectedValue(new Error('treadmill_belt_entries read: XX000')) })
            const result = await runRunningCoach(withPlan.user, withPlan.userId, args(withPlan.plannerRunId, new GarminClient()), d)
            expect(result.warnings).toContain('belt: treadmill_belt_entries read: XX000')
            expect(d.applyReconcile).toHaveBeenCalled()
        })
```

- In the describe block that uses `noPlan`, add:

```ts
        it('applies no belt speeds without a plan', async () => {
            const d = deps()
            await runRunningCoach(noPlan.user, noPlan.userId, args(noPlan.plannerRunId, new GarminClient()), d)
            expect(d.applyBelt).not.toHaveBeenCalled()
        })
```

(If a test in those blocks asserts the exact `warnings` array, the default `applyBelt` mock adds none, so it still holds.)

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/running/belt/morning.test.ts src/utils/running/coach/run.test.ts`
Expected: FAIL (the `morning` module and the `applyBelt` dep do not exist).

- [ ] **Step 3: Implement**

`src/utils/running/belt/morning.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import { applyBeltEntry, type BeltApplyOptions } from './apply'
import type { BeltStep } from './types'

/**
 * The morning job's belt step (treadmill belt speeds spec §6.5): every entry
 * not yet applied, before the reconcile reads the laps. It never throws past
 * an entry: one entry's failure is a warning and the next is tried. The read
 * of the entries itself throws; the stage turns that into a warning too.
 */
export async function applyPendingBeltEntries(
    supabase: SupabaseClient,
    userId: string,
    opts: BeltApplyOptions & { deadline: number },
    apply: typeof applyBeltEntry = applyBeltEntry,
): Promise<{ applied: number; warnings: string[] }> {
    const { data, error } = await supabase
        .from('treadmill_belt_entries')
        .select('id, running_workout_id, steps, garmin_activity_id')
        .eq('user_id', userId)
        .is('applied_at', null)
    if (error) throw new Error(`treadmill_belt_entries read: ${error.code}`)
    const warnings: string[] = []
    let applied = 0
    for (const row of data ?? []) {
        if (opts.now().getTime() >= opts.deadline) {
            warnings.push('belt: out of time')
            break
        }
        try {
            const result = await apply(supabase, userId, {
                id: row.id as string,
                running_workout_id: row.running_workout_id as string,
                steps: row.steps as BeltStep[],
                garmin_activity_id: row.garmin_activity_id === null ? null : Number(row.garmin_activity_id),
            }, opts)
            if (result.status === 'applied') applied += 1
        } catch (err) {
            const message = err instanceof Error && /^[a-z_]+ [a-z_ ]+: [0-9A-Za-z_]+$/.test(err.message) ? err.message : 'unexpected'
            warnings.push(`belt: ${message}`)
        }
    }
    return { applied, warnings }
}
```

`src/utils/running/coach/run.ts`:
- Import `applyPendingBeltEntries` from `@/utils/running/belt/morning`.
- After `HR_FETCH_SLICE_MS`, add `/** Treadmill belt speeds §6.5: the belt step's slice, after the HR fetch's. */ export const BELT_SLICE_MS = 5_000`.
- `RunningCoachDeps`: add `applyBelt: typeof applyPendingBeltEntries`. `DEFAULT_DEPS`: add `applyBelt: applyPendingBeltEntries`.
- In the header comment, after "fetches Garmin's HR inputs into it", add "applies the owner's treadmill belt speeds (treadmill belt speeds §6.5),".
- Inside `if (plan) {`, after the HR block and before `// c. The code steps (§7.2).`:

```ts
                // b2. Belt speeds (treadmill belt speeds §6.5): before the reconcile, so it reads corrected laps.
                // A failure is a warning; the reconcile runs on Garmin's numbers and the entry is retried tomorrow.
                try {
                    const belt = await deps.applyBelt(supabase, userId, {
                        today: args.today, timezone: args.timezone, now,
                        deadline: slice(LAP_SYNC_SLICE_MS + HR_FETCH_SLICE_MS + BELT_SLICE_MS),
                    })
                    warnings.push(...belt.warnings)
                } catch (err) {
                    warnings.push(`belt: ${stageError(err)}`)
                }
```

- [ ] **Step 4: Run them to verify they pass**

Run: `npx vitest run src/utils/running/belt src/utils/running/coach/run.test.ts`
Expected: PASS, not skipped.

- [ ] **Step 5: Commit**

`feat(running): apply belt speeds in the morning job before the reconcile`

---

### Task 7: Saving an entry (schema, save, Server Action)

**Files:**
- Create: `src/utils/running/belt/save.ts`, `src/utils/running/belt/save.test.ts`
- Modify: `src/app/plan/running/schemas.ts`, `schemas.test.ts`, `action-types.ts`, `actions.ts`, `actions.test.ts`

**Interfaces:**
- Consumes: `expandSteps` (Task 2); `applyBeltEntry`, `scheduledDate`, `BeltApplyOptions` (Task 5).
- Produces:
  - `beltSpeedsSchema`, `type BeltPayload = { workout_id: string; speeds: number[] }`, `parseSpeed(text: string): number | null` (schemas.ts)
  - `type BeltActionResult = { ok: true; status: BeltStatus; message: string | null } | { error: string }`, `BELT_SAVE_FAILED` (action-types.ts)
  - `saveBeltEntry(supabase, userId, input: BeltPayload, opts: BeltApplyOptions): Promise<BeltActionResult>`
  - `saveBeltSpeeds(payload: unknown): Promise<BeltActionResult>` (Server Action)

- [ ] **Step 1: Write the failing tests**

Append to `src/app/plan/running/schemas.test.ts` (add `beltSpeedsSchema, parseSpeed` to its import from `./schemas`):

```ts
describe('beltSpeedsSchema (treadmill belt speeds §4)', () => {
    const id = '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10'
    const issue = (speeds: unknown[]) => {
        const parsed = beltSpeedsSchema.safeParse({ workout_id: id, speeds })
        return parsed.success ? null : parsed.error.issues[0]
    }

    it('takes 3 to 25 km/h with one decimal', () => {
        expect(beltSpeedsSchema.safeParse({ workout_id: id, speeds: [3, 12.8, 25] }).success).toBe(true)
    })

    it('names the row and the reason for an empty, out-of-range or over-precise speed', () => {
        expect(issue([12, null])).toMatchObject({ path: ['speeds', 1], message: 'Enter a speed.' })
        expect(issue([2.9])).toMatchObject({ path: ['speeds', 0], message: 'Enter 3 to 25 km/h.' })
        expect(issue([25.1])).toMatchObject({ message: 'Enter 3 to 25 km/h.' })
        expect(issue([12.55])).toMatchObject({ message: 'Use one decimal, like 12.5.' })
    })

    it('reads a typed speed, a comma working as the decimal point', () => {
        expect(parseSpeed('12.5')).toBe(12.5)
        expect(parseSpeed(' 12,5 ')).toBe(12.5)
        expect(parseSpeed('')).toBeNull()
        expect(parseSpeed('fast')).toBeNull()
        expect(parseSpeed('1e1')).toBeNull()
    })
})
```

`src/utils/running/belt/save.test.ts`, using Task 5's fixture module (`setupWorkout` makes no entry):

```ts
import { describe, it, expect, afterAll } from 'vitest'
import { checkStackIsUp, makeAdminClient } from '@/test/competition-fixtures'
import { makeBeltSetup, OPTS } from './__fixtures__/belt-db'
import { saveBeltEntry } from './save'

const stackIsUp = await checkStackIsUp()
const SPEEDS = [9.5, 12.8, 8, 13, 8, 13.2, 8, 9]

describe.skipIf(!stackIsUp)('saveBeltEntry (treadmill belt speeds §6.5)', () => {
    const admin = makeAdminClient()
    const { setupWorkout, users } = makeBeltSetup(admin, Date.now())

    afterAll(async () => {
        for (const id of users) await admin.auth.admin.deleteUser(id)
    })

    it('saves and applies at once when the run is already in', async () => {
        const { user, userId, workoutId, runIds } = await setupWorkout()
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)).toEqual({ ok: true, status: 'applied', message: null })
        const entry = await admin.from('treadmill_belt_entries').select('steps, garmin_activity_id').eq('running_workout_id', workoutId).single()
        expect(entry.data!.garmin_activity_id).toBe(runIds[0])
        expect((entry.data!.steps as { label: string; speed_kmh: number }[]).map(s => [s.label, s.speed_kmh])[1]).toEqual(['Rep 1', 12.8])
    })

    it('saves without applying when no run is in yet', async () => {
        const { user, userId, workoutId } = await setupWorkout({ runs: 0 })
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)).toEqual({ ok: true, status: 'saved', message: null })
    })

    it("reports a matching error as the entry's status, not as a failed save", async () => {
        const { user, userId, workoutId } = await setupWorkout({ runs: 2 })
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)).toEqual({ ok: true, status: 'error', message: 'two treadmill runs on that day' })
    })

    it('replaces the speeds on a second save and keeps the run it was applied to', async () => {
        const { user, userId, workoutId, runIds } = await setupWorkout()
        await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: SPEEDS }, OPTS)
        const faster = [...SPEEDS.slice(0, 3), 13.6, ...SPEEDS.slice(4)]
        expect(await saveBeltEntry(user, userId, { workout_id: workoutId, speeds: faster }, OPTS)).toMatchObject({ status: 'applied' })
        const entry = await admin.from('treadmill_belt_entries').select('steps, garmin_activity_id').eq('running_workout_id', workoutId).single()
        expect(entry.data!.garmin_activity_id).toBe(runIds[0])
        expect((entry.data!.steps as { speed_kmh: number }[])[3].speed_kmh).toBe(13.6)
    })

    it('refuses an outdoor, missed, not-yet-due or changed workout, and an unknown one, saving nothing', async () => {
        const { user, userId, workoutId } = await setupWorkout()
        const save = (speeds = SPEEDS, opts = OPTS) => saveBeltEntry(user, userId, { workout_id: workoutId, speeds }, opts)
        expect(await save(SPEEDS.slice(1))).toEqual({ error: 'This workout changed. Close the form and open it again.' })
        expect(await save(SPEEDS, { ...OPTS, today: '2026-12-06' })).toEqual({ error: 'You can enter belt speeds from the day of the run.' })
        expect(await saveBeltEntry(user, userId, { workout_id: '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10', speeds: SPEEDS }, OPTS)).toEqual({ error: 'That run is no longer in your plan.' })
        await admin.from('running_workouts').update({ environment: 'outdoor' }).eq('id', workoutId)
        expect(await save()).toEqual({ error: 'Belt speeds are for treadmill runs only.' })
        await admin.from('running_workouts').update({ environment: 'treadmill', status: 'missed' }).eq('id', workoutId)
        expect(await save()).toEqual({ error: 'This run was missed, so it has no belt speeds.' })
        expect((await admin.from('treadmill_belt_entries').select('id').eq('running_workout_id', workoutId)).data).toEqual([])
    })
})
```

In `src/app/plan/running/actions.test.ts`:
- Add `const saveBeltEntry = vi.fn()` and `vi.mock('@/utils/running/belt/save', () => ({ saveBeltEntry: (...args: unknown[]) => saveBeltEntry(...args) }))`.
- Import `saveBeltSpeeds`, `BELT_SAVE_FAILED`.
- In `beforeEach`: `saveBeltEntry.mockResolvedValue({ ok: true, status: 'applied', message: null })`.
- Add:

```ts
describe('saveBeltSpeeds (treadmill belt speeds §6.5)', () => {
    const PAYLOAD = { workout_id: '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10', speeds: [9.5, 12.8] }

    it("saves as the signed-in user, never a user id from the payload, on the planner's today, and refreshes /plan", async () => {
        expect(await saveBeltSpeeds({ ...PAYLOAD, user_id: 'someone-else' })).toEqual({ ok: true, status: 'applied', message: null })
        expect(saveBeltEntry).toHaveBeenCalledWith(client, 'user-1', PAYLOAD, expect.objectContaining(CTX))
        expect(revalidatePath).toHaveBeenCalledWith('/plan')
    })

    it('refuses an invalid payload and a signed-out caller without saving', async () => {
        expect(await saveBeltSpeeds({ ...PAYLOAD, speeds: [40] })).toEqual({ error: 'Enter 3 to 25 km/h.' })
        getUser.mockResolvedValue({ data: { user: null } })
        expect(await saveBeltSpeeds(PAYLOAD)).toEqual({ error: 'Not authenticated' })
        expect(saveBeltEntry).not.toHaveBeenCalled()
    })

    it('turns a thrown save into a plain error and logs only its code', async () => {
        const log = vi.spyOn(console, 'error').mockImplementation(() => {})
        saveBeltEntry.mockRejectedValue(new Error('treadmill_belt_entries upsert: 42501'))
        expect(await saveBeltSpeeds(PAYLOAD)).toEqual({ error: BELT_SAVE_FAILED })
        expect(log).toHaveBeenCalledWith('saveBeltSpeeds failed:', 'treadmill_belt_entries upsert: 42501')
        log.mockRestore()
    })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/app/plan/running/schemas.test.ts src/app/plan/running/actions.test.ts src/utils/running/belt/save.test.ts`
Expected: FAIL (missing exports and modules).

- [ ] **Step 3: Implement**

`src/app/plan/running/schemas.ts` (import `BELT_SPEED_MIN_KMH, BELT_SPEED_MAX_KMH` from `@/utils/running/belt/types`):

```ts
const BELT_RANGE = `Enter ${BELT_SPEED_MIN_KMH} to ${BELT_SPEED_MAX_KMH} km/h.`

/** Treadmill belt speeds §4: one km/h per workout step, 3–25, one decimal. */
export const beltSpeedsSchema = z.object({
    workout_id: z.uuid(),
    speeds: z.array(
        z.number({ error: 'Enter a speed.' })
            .min(BELT_SPEED_MIN_KMH, BELT_RANGE)
            .max(BELT_SPEED_MAX_KMH, BELT_RANGE)
            .refine(n => Math.abs(n * 10 - Math.round(n * 10)) < 1e-9, 'Use one decimal, like 12.5.'),
    ).min(1).max(80),
})
export type BeltPayload = z.infer<typeof beltSpeedsSchema>

/** A typed speed: a plain decimal, a comma working as the point; anything else is null, which the schema refuses. */
export function parseSpeed(text: string): number | null {
    const t = text.trim().replace(',', '.')
    return /^\d{1,2}(\.\d+)?$/.test(t) ? Number(t) : null
}
```

`src/app/plan/running/action-types.ts`:

```ts
import type { BeltStatus } from '@/utils/running/belt/types'

/** Treadmill belt speeds §6.5: what saving belt speeds returns to its dialog. */
export type BeltActionResult = { ok: true; status: BeltStatus; message: string | null } | { error: string }

export const BELT_SAVE_FAILED = 'Could not save the belt speeds. Try again.'
```

`src/utils/running/belt/save.ts`:

```ts
import type { SupabaseClient } from '@supabase/supabase-js'
import type { Structure } from '@/utils/running/plan/types'
import { applyBeltEntry, scheduledDate, type BeltApplyOptions } from './apply'
import { expandSteps } from './steps'
import type { BeltStatus, BeltStep } from './types'

export type BeltSaveInput = { workout_id: string; speeds: number[] }
export type BeltSaveOutcome = { ok: true; status: BeltStatus; message: string | null } | { error: string }

/**
 * Saving a belt entry (treadmill belt speeds §6.5, steps 3–6), under the
 * caller's session: the workout must be the user's, on the treadmill, not
 * missed, and due; the steps are rebuilt from its structure; the entry is
 * upserted and applied at once when its run is in. `garmin_activity_id` is
 * kept on the upsert so applying can clear a run the entry moved away from.
 */
export async function saveBeltEntry(supabase: SupabaseClient, userId: string, input: BeltSaveInput, opts: BeltApplyOptions): Promise<BeltSaveOutcome> {
    const read = await supabase
        .from('running_workouts')
        .select('id, environment, status, structure')
        .eq('user_id', userId)
        .eq('id', input.workout_id)
        .maybeSingle()
    if (read.error) throw new Error(`running_workouts read: ${read.error.code}`)
    if (!read.data) return { error: 'That run is no longer in your plan.' }
    if (read.data.environment !== 'treadmill') return { error: 'Belt speeds are for treadmill runs only.' }
    if (read.data.status === 'missed') return { error: 'This run was missed, so it has no belt speeds.' }
    if (read.data.status === 'planned') {
        const date = await scheduledDate(supabase, userId, input.workout_id)
        if (date === null || date > opts.today) return { error: 'You can enter belt speeds from the day of the run.' }
    }
    const templates = expandSteps(read.data.structure as Structure)
    if (templates.length !== input.speeds.length) return { error: 'This workout changed. Close the form and open it again.' }
    const steps: BeltStep[] = templates.map((t, i) => ({ label: t.label, segment: t.segment, kind: t.kind, speed_kmh: input.speeds[i] }))

    const stamp = opts.now().toISOString()
    const saved = await supabase
        .from('treadmill_belt_entries')
        .upsert(
            { user_id: userId, running_workout_id: input.workout_id, steps, applied_at: null, apply_error: null, updated_at: stamp },
            { onConflict: 'user_id,running_workout_id' },
        )
        .select('id, garmin_activity_id')
        .single()
    if (saved.error) throw new Error(`treadmill_belt_entries upsert: ${saved.error.code}`)

    const result = await applyBeltEntry(supabase, userId, {
        id: saved.data.id as string,
        running_workout_id: input.workout_id,
        steps,
        garmin_activity_id: saved.data.garmin_activity_id === null ? null : Number(saved.data.garmin_activity_id),
    }, opts)
    return result.status === 'error' ? { ok: true, status: 'error', message: result.error } : { ok: true, status: result.status, message: null }
}
```

`src/app/plan/running/actions.ts`: import `saveBeltEntry` from `@/utils/running/belt/save`, `beltSpeedsSchema` from `./schemas`, and `BELT_SAVE_FAILED, type BeltActionResult` from `./action-types`. Add:

```ts
/** Treadmill belt speeds §6.5: the This week row's Belt speeds form. */
export async function saveBeltSpeeds(payload: unknown): Promise<BeltActionResult> {
    const s = await session()
    if ('error' in s) return s
    const parsed = beltSpeedsSchema.safeParse(payload)
    if (!parsed.success) return { error: firstIssue(parsed.error) }
    try {
        const outcome = await saveBeltEntry(s.supabase, s.userId, parsed.data, { ...s.ctx, now: () => new Date() })
        if ('ok' in outcome) revalidatePath('/plan')
        return outcome
    } catch (err) {
        console.error('saveBeltSpeeds failed:', saveErrorCode(err))
        return { error: BELT_SAVE_FAILED }
    }
}
```

(`parsed.data` holds only `workout_id` and `speeds`: Zod objects strip unknown keys, so a `user_id` in the payload never reaches the save.)

- [ ] **Step 4: Run them to verify they pass**

Run: `npx vitest run src/app/plan/running src/utils/running/belt`
Expected: PASS, the database suites not skipped.

- [ ] **Step 5: Commit**

`feat(running): save belt speeds through a Server Action`

---

### Task 8: The Running tab's view model

**Files:**
- Create: `src/utils/running/belt/view.ts`, `src/utils/running/belt/view.test.ts`
- Modify: `src/utils/running/tab/view.ts`, `src/utils/running/tab/load.ts`, `src/utils/running/tab/view.test.ts`

**Interfaces:**
- Consumes: `expandSteps`, `prefillKey`, `BeltEntryRow`, `BeltStatus` (Task 2).
- Produces:
  - `type BeltRowView = { label: string; amount: string; speed: string }`
  - `type BeltView = { rows: BeltRowView[]; status: 'none' | BeltStatus; statusText: string | null; note: string | null }`
  - `beltStatusText(status, message): string | null`
  - `lastSpeeds(entries): Map<string, number>`
  - `beltView(workout, plannedDate, today, entry, last): BeltView | null`
  - `TIME_TRIAL_NOTE`
  - `WorkoutView.belt?: BeltView`
  - `ViewInput.beltEntries?: readonly BeltEntryRow[]`

- [ ] **Step 1: Write the failing tests**

`src/utils/running/belt/view.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import type { Structure } from '@/utils/running/plan/types'
import type { BeltEntryRow } from './types'
import { beltStatusText, beltView, lastSpeeds, TIME_TRIAL_NOTE } from './view'

const TODAY = '2026-12-08'
const TEMPO: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 2, steps: [{ kind: 'work', seconds: 600, speed_kmh: 12.8 }, { kind: 'recover', seconds: 120, speed_kmh: 8 }] },
    ],
}
const workout = (over: Partial<{ environment: 'treadmill' | 'outdoor'; status: 'planned' | 'completed' | 'missed'; kind: 'tempo' | 'time_trial' }> = {}) =>
    ({ environment: 'treadmill' as const, status: 'planned' as const, kind: 'tempo' as const, structure: TEMPO, ...over })
const entry = (over: Partial<BeltEntryRow> = {}): BeltEntryRow => ({
    id: 'e', running_workout_id: 'w', garmin_activity_id: null, applied_at: null, apply_error: null, updated_at: '2026-12-07T20:00:00Z',
    steps: [
        { label: 'Warm-up', segment: 'Warm-up', kind: 'warmup', speed_kmh: 9.5 },
        { label: 'Rep 1', segment: 'Main', kind: 'work', speed_kmh: 13 }, { label: 'Recovery 1', segment: 'Main', kind: 'recover', speed_kmh: 8 },
        { label: 'Rep 2', segment: 'Main', kind: 'work', speed_kmh: 13.2 }, { label: 'Recovery 2', segment: 'Main', kind: 'recover', speed_kmh: 8 },
    ],
    ...over,
})

describe('beltView (treadmill belt speeds §4)', () => {
    it('shows only on a treadmill run that is completed, or planned for today or earlier, and never on a missed one', () => {
        const none = new Map<string, number>()
        expect(beltView(workout(), TODAY, TODAY, undefined, none)).not.toBeNull()
        expect(beltView(workout(), '2026-12-07', TODAY, undefined, none)).not.toBeNull()
        expect(beltView(workout(), '2026-12-09', TODAY, undefined, none)).toBeNull()
        expect(beltView(workout(), null, TODAY, undefined, none)).toBeNull()
        expect(beltView(workout({ status: 'completed' }), null, TODAY, undefined, none)).not.toBeNull()
        expect(beltView(workout({ status: 'missed' }), TODAY, TODAY, undefined, none)).toBeNull()
        expect(beltView(workout({ environment: 'outdoor' }), TODAY, TODAY, undefined, none)).toBeNull()
    })

    it('pre-fills the saved speeds first, then the prescribed ones, then the last saved for that kind of step, else nothing', () => {
        const prescribed = beltView(workout(), TODAY, TODAY, undefined, new Map())!
        expect(prescribed.rows).toEqual([
            { label: 'Warm-up', amount: '2 km', speed: '' },
            { label: 'Rep 1', amount: '10 min', speed: '12.8' }, { label: 'Recovery 1', amount: '2 min', speed: '8.0' },
            { label: 'Rep 2', amount: '10 min', speed: '12.8' }, { label: 'Recovery 2', amount: '2 min', speed: '8.0' },
        ])
        expect(beltView(workout(), TODAY, TODAY, undefined, new Map([['Warm-up/warmup', 9]]))!.rows[0].speed).toBe('9.0')
        expect(beltView(workout(), TODAY, TODAY, entry(), new Map())!.rows.map(r => r.speed)).toEqual(['9.5', '13.0', '8.0', '13.2', '8.0'])
        // A saved entry from before the workout changed shape is not used row by row.
        expect(beltView(workout(), TODAY, TODAY, entry({ steps: entry().steps.slice(0, 3) }), new Map())!.rows[1].speed).toBe('12.8')
    })

    it('reports the status of the saved entry, and notes a time trial already scored', () => {
        const none = new Map<string, number>()
        expect(beltView(workout(), TODAY, TODAY, undefined, none)).toMatchObject({ status: 'none', statusText: null, note: null })
        expect(beltView(workout(), TODAY, TODAY, entry(), none)).toMatchObject({ status: 'saved', statusText: 'Saved. It is applied when the run syncs.' })
        expect(beltView(workout(), TODAY, TODAY, entry({ applied_at: '2026-12-08T06:00:00Z' }), none)).toMatchObject({ status: 'applied', statusText: 'Applied to the run.' })
        expect(beltView(workout(), TODAY, TODAY, entry({ apply_error: 'two treadmill runs on that day' }), none))
            .toMatchObject({ status: 'error', statusText: "Couldn't match: two treadmill runs on that day." })
        expect(beltView(workout({ kind: 'time_trial', status: 'completed' }), null, TODAY, undefined, none)!.note).toBe(TIME_TRIAL_NOTE)
    })
})

describe('lastSpeeds', () => {
    it('keeps, per segment and kind, the speed from the most recently saved entry', () => {
        const older = entry({ updated_at: '2026-12-01T20:00:00Z' })
        const newer = entry({ updated_at: '2026-12-05T20:00:00Z', steps: [{ label: 'Warm-up', segment: 'Warm-up', kind: 'warmup', speed_kmh: 10 }] })
        const last = lastSpeeds([older, newer])
        expect(last.get('Warm-up/warmup')).toBe(10)
        expect(last.get('Main/work')).toBe(13)
    })
})

describe('beltStatusText', () => {
    it('says nothing without an entry', () => {
        expect(beltStatusText('none', null)).toBeNull()
    })
})
```

In `src/utils/running/tab/view.test.ts`, add:

```ts
    it("gives a treadmill run whose day has come its Belt speeds form, and leaves other rows as they were (treadmill belt speeds §4)", () => {
        const treadmill: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 8000, hr_max: 152 }] }] }
        const rows = [
            workout('t1', '2026-11-23', 1, 'easy', 8, { environment: 'treadmill', structure: treadmill }),
            workout('t2', '2026-11-23', 2, 'long', 14),
        ]
        const view = buildRunningView(input({
            workouts: rows,
            sessions: [{ planned_date: TODAY, running_workout_id: 't1' }, { planned_date: TODAY, running_workout_id: 't2' }],
            beltEntries: [],
        }))
        expect(view.thisWeek[0].belt).toEqual({ rows: [{ label: 'Run', amount: '8 km', speed: '' }], status: 'none', statusText: null, note: null })
        expect(view.thisWeek[1]).not.toHaveProperty('belt')
    })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/running/belt/view.test.ts src/utils/running/tab/view.test.ts`
Expected: FAIL.

- [ ] **Step 3: Implement**

`src/utils/running/belt/view.ts`:

```ts
import type { RunningWorkoutRow } from '@/utils/running/plan/types'
import { expandSteps, prefillKey } from './steps'
import type { BeltEntryRow, BeltStatus } from './types'

/** Treadmill belt speeds §4: the Belt speeds form as the Running tab shows it. Pure; plain JSON (it crosses into a client component). */
export type BeltRowView = { label: string; amount: string; speed: string }
export type BeltView = { rows: BeltRowView[]; status: 'none' | BeltStatus; statusText: string | null; note: string | null }

export const TIME_TRIAL_NOTE = "Fitness was already set from Garmin's numbers. Adjust it under Fitness if needed."

export function beltStatusText(status: 'none' | BeltStatus, message: string | null): string | null {
    if (status === 'saved') return 'Saved. It is applied when the run syncs.'
    if (status === 'applied') return 'Applied to the run.'
    if (status === 'error') return `Couldn't match: ${message ?? 'unknown reason'}.`
    return null
}

/** Prefill rule 2: per segment and kind, the speed from the most recently saved entry that has one. */
export function lastSpeeds(entries: readonly BeltEntryRow[]): Map<string, number> {
    const out = new Map<string, number>()
    for (const entry of [...entries].sort((a, b) => (a.updated_at < b.updated_at ? 1 : a.updated_at > b.updated_at ? -1 : 0))) {
        for (const step of entry.steps) {
            const key = prefillKey(step.segment, step.kind)
            if (!out.has(key)) out.set(key, step.speed_kmh)
        }
    }
    return out
}

function statusOf(entry: BeltEntryRow | undefined): 'none' | BeltStatus {
    if (!entry) return 'none'
    if (entry.applied_at !== null) return 'applied'
    if (entry.apply_error !== null) return 'error'
    return 'saved'
}

/**
 * The form for one workout, or null when it has none: only a treadmill run
 * that is completed, or planned for today or earlier, and never a missed one.
 * Speeds come from the saved entry, else the prescription, else the last
 * saved speed for that kind of step, else nothing.
 */
export function beltView(
    w: Pick<RunningWorkoutRow, 'environment' | 'status' | 'kind' | 'structure'>,
    plannedDate: string | null,
    today: string,
    entry: BeltEntryRow | undefined,
    last: ReadonlyMap<string, number>,
): BeltView | null {
    if (w.environment !== 'treadmill' || w.status === 'missed') return null
    if (w.status === 'planned' && (plannedDate === null || plannedDate > today)) return null
    const templates = expandSteps(w.structure)
    const saved = entry && entry.steps.length === templates.length ? entry.steps : null
    const rows = templates.map((t, i) => {
        const speed = saved?.[i]?.speed_kmh ?? t.prescribed_kmh ?? last.get(prefillKey(t.segment, t.kind)) ?? null
        return { label: t.label, amount: t.amount, speed: speed === null ? '' : speed.toFixed(1) }
    })
    const status = statusOf(entry)
    return {
        rows,
        status,
        statusText: beltStatusText(status, entry?.apply_error ?? null),
        note: w.kind === 'time_trial' && w.status === 'completed' ? TIME_TRIAL_NOTE : null,
    }
}
```

`src/utils/running/tab/view.ts`:
- Import `beltView, lastSpeeds, type BeltView` from `@/utils/running/belt/view`, and `type BeltEntryRow` from `@/utils/running/belt/types`.
- `WorkoutView`: add `/** Treadmill belt speeds §4: the Belt speeds form, on a treadmill run whose day has come; absent otherwise. */ belt?: BeltView`.
- `ViewInput`: add `/** Treadmill belt speeds: the owner's saved entries; absent reads as none. */ beltEntries?: readonly BeltEntryRow[]`.
- `workoutView(w, plannedDate, lthr, belt: BeltView | null = null)`: end its returned object with `...(belt ? { belt } : {})`.
- In `buildRunningView`, before `return {`:

```ts
    const entries = new Map((input.beltEntries ?? []).map(e => [e.running_workout_id, e]))
    const last = lastSpeeds(input.beltEntries ?? [])
```

  and the `thisWeek` map becomes:

```ts
            .map(w => {
                const plannedDate = scheduled.get(w.id) ?? null
                return workoutView(w, plannedDate, lthr, beltView(w, plannedDate, today, entries.get(w.id), last))
            }),
```

`src/utils/running/tab/load.ts`:

```ts
/** Treadmill belt speeds: every saved entry, for the This week forms and their prefill. */
async function loadBeltEntries(supabase: SupabaseClient, userId: string): Promise<BeltEntryRow[]> {
    const { data, error } = await supabase
        .from('treadmill_belt_entries')
        .select('id, running_workout_id, steps, garmin_activity_id, applied_at, apply_error, updated_at')
        .eq('user_id', userId)
    if (error) throw new Error(`treadmill_belt_entries read: ${error.code}`)
    return (data ?? []).map(r => ({ ...r, garmin_activity_id: r.garmin_activity_id === null ? null : Number(r.garmin_activity_id) }) as BeltEntryRow)
}
```

Add it to the second `Promise.all` in `loadRunningView` (`const [workouts, sessions, runs, reviews, beltEntries] = ...`) and pass `beltEntries` to `buildRunningView`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/running`
Expected: PASS. Every existing `view.test.ts` expectation is unchanged: non-treadmill rows carry no `belt` key.

- [ ] **Step 5: Commit**

`feat(running): belt speed form in the Running tab's view model`

---

### Task 9: The Belt speeds dialog and This week

**Files:**
- Create: `src/app/plan/running/belt-speeds-dialog.tsx`, `src/app/plan/running/belt-speeds-dialog.test.tsx`
- Modify: `src/app/plan/running/this-week.tsx`, `this-week.test.tsx`, `running-tab.tsx`, `running-tab.test.tsx`, `src/app/plan/page.tsx`

**Interfaces:**
- Consumes: `BeltView`, `beltStatusText` (Task 8); `beltSpeedsSchema`, `parseSpeed`, `BeltPayload`, `BeltActionResult`, `BELT_SAVE_FAILED`, `saveBeltSpeeds` (Task 7).
- Produces: `<BeltSpeedsDialog workoutId title belt onSaveBeltSpeedsAction />`; `ThisWeek` and `RunningTab` take `onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult>`.

- [ ] **Step 1: Write the failing tests**

`src/app/plan/running/belt-speeds-dialog.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import type { BeltView } from '@/utils/running/belt/view'
import { BELT_SAVE_FAILED } from './action-types'
import { BeltSpeedsDialog } from './belt-speeds-dialog'

const ID = '0b9d6f1e-6a43-4c55-9a39-2f4b1f6b8d10'
const BELT: BeltView = {
    rows: [{ label: 'Warm-up', amount: '2 km', speed: '' }, { label: 'Rep 1', amount: '10 min', speed: '12.0' }],
    status: 'none', statusText: null, note: null,
}

function open(belt = BELT, action = vi.fn().mockResolvedValue({ ok: true, status: 'applied', message: null })) {
    const user = userEvent.setup()
    render(<BeltSpeedsDialog workoutId={ID} title="3×10 min" belt={belt} onSaveBeltSpeedsAction={action} />)
    return { user, action, click: () => user.click(screen.getByRole('button', { name: 'Belt speeds' })) }
}

describe('BeltSpeedsDialog (treadmill belt speeds §4)', () => {
    it('opens on one row per step, pre-filled, with the pace beside a filled one', async () => {
        const { click } = open()
        await click()
        expect(screen.getByLabelText(/Rep 1/)).toHaveValue('12.0')
        expect(screen.getByLabelText(/Warm-up/)).toHaveValue('')
        expect(screen.getByText('km/h · 5:00/km')).toBeInTheDocument()
    })

    it('blocks saving with an empty row and names it', async () => {
        const { user, action, click } = open()
        await click()
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(screen.getByText('Enter a speed.')).toBeInTheDocument()
        expect(action).not.toHaveBeenCalled()
    })

    it('saves the typed speeds, a comma working as the point, and shows the outcome', async () => {
        const { user, action, click } = open()
        await click()
        await user.type(screen.getByLabelText(/Warm-up/), '9,5')
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(action).toHaveBeenCalledWith({ workout_id: ID, speeds: [9.5, 12] })
        expect(await screen.findByText('Applied to the run.')).toBeInTheDocument()
    })

    it("shows a matching error as Couldn't match, and a failed save as an error", async () => {
        const action = vi.fn()
            .mockResolvedValueOnce({ ok: true, status: 'error', message: "the run's laps carry no workout steps" })
            .mockRejectedValueOnce(new Error('network'))
        const { user, click } = open({ ...BELT, rows: [BELT.rows[1]] }, action)
        await click()
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByText("Couldn't match: the run's laps carry no workout steps.")).toBeInTheDocument()
        await user.click(screen.getByRole('button', { name: 'Save' }))
        expect(await screen.findByText(BELT_SAVE_FAILED)).toBeInTheDocument()
    })

    it("shows a time trial's note", async () => {
        const { click } = open({ ...BELT, note: "Fitness was already set from Garmin's numbers. Adjust it under Fitness if needed." })
        await click()
        expect(screen.getByText(/Fitness was already set/)).toBeInTheDocument()
    })
})
```

In `src/app/plan/running/this-week.test.tsx`:
- Pass `onSaveBeltSpeedsAction={vi.fn()}` in every `render(<ThisWeek ... />)` (import `vi`).
- Add:

```tsx
    it("offers Belt speeds on a row that has the form, with its status, and nowhere else (treadmill belt speeds §4)", () => {
        render(<ThisWeek startsOn={null} onSaveBeltSpeedsAction={vi.fn()} workouts={[
            row({ id: 'a', belt: { rows: [{ label: 'Run', amount: '8 km', speed: '' }], status: 'saved', statusText: 'Saved. It is applied when the run syncs.', note: null } }),
            row({ id: 'b', slot: 2 }),
        ]} />)
        const [treadmill, outdoor] = screen.getAllByRole('listitem')
        expect(within(treadmill).getByRole('button', { name: 'Belt speeds' })).toBeInTheDocument()
        expect(within(treadmill).getByText('Saved. It is applied when the run syncs.')).toBeInTheDocument()
        expect(within(outdoor).queryByRole('button', { name: 'Belt speeds' })).toBeNull()
    })
```

In `src/app/plan/running/running-tab.test.tsx`, add `onSaveBeltSpeedsAction: vi.fn().mockResolvedValue({ ok: true, status: 'saved', message: null }),` to the `actions` object.

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/app/plan/running`
Expected: FAIL (no dialog; `ThisWeek` has no such prop).

- [ ] **Step 3: Implement**

`src/app/plan/running/belt-speeds-dialog.tsx`:

```tsx
'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { beltStatusText, type BeltView } from '@/utils/running/belt/view'
import { formatPace } from '@/utils/running/tab/format'
import { BELT_SAVE_FAILED, type BeltActionResult } from './action-types'
import { beltSpeedsSchema, parseSpeed, type BeltPayload } from './schemas'

/** The pace a typed belt speed works out to, or nothing while it is not a usable speed. */
function paceOf(text: string): string | null {
    const kmh = parseSpeed(text)
    return kmh !== null && kmh > 0 ? formatPace(3600 / kmh) : null
}

/**
 * Belt speeds (treadmill belt speeds spec §4): one km/h per workout step, as
 * the treadmill showed it, for a treadmill run whose day has come. Saving
 * applies the speeds at once when the run is already in; the outcome shows
 * here, and the page refreshes behind it.
 */
export function BeltSpeedsDialog({ workoutId, title, belt, onSaveBeltSpeedsAction }: {
    workoutId: string
    title: string
    belt: BeltView
    onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult>
}) {
    const [open, setOpen] = useState(false)
    const [speeds, setSpeeds] = useState<string[]>(belt.rows.map(r => r.speed))
    const [errors, setErrors] = useState<Record<number, string>>({})
    const [failure, setFailure] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<string | null>(null)
    const [isPending, startTransition] = useTransition()

    /** Opens on the saved speeds: a dismissed draft or an old message does not come back. */
    function openDialog() {
        setSpeeds(belt.rows.map(r => r.speed))
        setErrors({})
        setFailure(null)
        setOutcome(null)
        setOpen(true)
    }

    function save() {
        setFailure(null)
        setOutcome(null)
        const parsed = beltSpeedsSchema.safeParse({ workout_id: workoutId, speeds: speeds.map(parseSpeed) })
        if (!parsed.success) {
            const next: Record<number, string> = {}
            for (const issue of parsed.error.issues) {
                const row = issue.path[1]
                if (typeof row === 'number' && next[row] === undefined) next[row] = issue.message
            }
            setErrors(next)
            return
        }
        setErrors({})
        startTransition(async () => {
            let res: BeltActionResult
            try {
                res = await onSaveBeltSpeedsAction(parsed.data)
            } catch {
                // A dropped connection or a stale action after a deploy: a failed save, never Next's error screen.
                res = { error: BELT_SAVE_FAILED }
            }
            if ('error' in res) {
                setFailure(res.error)
                return
            }
            setOutcome(beltStatusText(res.status, res.message))
        })
    }

    return (
        <>
            <Button type="button" variant="outline" className="h-11 w-full" onClick={openDialog}>
                Belt speeds
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-h-[100dvh] overflow-y-auto">
                    <DialogTitle>Belt speeds</DialogTitle>
                    <DialogDescription>
                        {title}: the speed the treadmill showed for each step. If you changed speed during a step, enter the average.
                    </DialogDescription>
                    <div className="mt-4 space-y-3">
                        {belt.rows.map((row, i) => {
                            const id = `belt-${workoutId}-${i}`
                            const pace = paceOf(speeds[i])
                            return (
                                <div key={id} className="space-y-1">
                                    <Label htmlFor={id} className="flex justify-between gap-2">
                                        <span>{row.label}</span>
                                        <span className="font-normal text-muted-foreground">{row.amount}</span>
                                    </Label>
                                    <div className="flex items-center gap-3">
                                        <Input
                                            id={id}
                                            inputMode="decimal"
                                            value={speeds[i]}
                                            onChange={e => setSpeeds(speeds.map((s, j) => (j === i ? e.target.value : s)))}
                                            aria-invalid={errors[i] ? true : undefined}
                                            aria-describedby={errors[i] ? `${id}-error` : undefined}
                                            className="h-11 w-28 text-base"
                                        />
                                        <span className="text-sm text-muted-foreground">{pace ? `km/h · ${pace}` : 'km/h'}</span>
                                    </div>
                                    {errors[i] && <p id={`${id}-error`} className="text-sm text-destructive">{errors[i]}</p>}
                                </div>
                            )
                        })}
                        {belt.note && <p className="text-sm text-muted-foreground">{belt.note}</p>}
                        <div>
                            <Button type="button" className="h-11 w-full" onClick={save} disabled={isPending}>
                                {isPending ? 'Saving…' : 'Save'}
                            </Button>
                            <p role="status" className="mt-4 text-sm empty:mt-0">{outcome}</p>
                            <p role="alert" className="mt-4 text-sm font-medium text-destructive empty:mt-0">{failure}</p>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}
```

`src/app/plan/running/this-week.tsx`:
- Import `BeltSpeedsDialog` from `./belt-speeds-dialog`, `type BeltActionResult` from `./action-types`, and `type BeltPayload` from `./schemas`.
- Props become `{ workouts, startsOn, onSaveBeltSpeedsAction }: { workouts: WorkoutView[]; startsOn: string | null; onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult> }`.
- In the summary's text block, after the `Missed` line: `{w.belt?.statusText && <span className="block text-sm">{w.belt.statusText}</span>}`.
- After the notes `<p>`, inside `<details>`:

```tsx
                                    {w.belt && (
                                        <div className="px-3 pb-3 pl-10">
                                            <BeltSpeedsDialog workoutId={w.id} title={w.title} belt={w.belt} onSaveBeltSpeedsAction={onSaveBeltSpeedsAction} />
                                        </div>
                                    )}
```

- Extend the doc comment: "A treadmill run whose day has come offers its Belt speeds form (treadmill belt speeds §4)."

`src/app/plan/running/running-tab.tsx`: add `onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult>` to `RunningTabProps`, destructure it, and pass it to `<ThisWeek ... onSaveBeltSpeedsAction={onSaveBeltSpeedsAction} />`. Import the two types.

`src/app/plan/page.tsx`: import `saveBeltSpeeds` with the other running actions, and pass `onSaveBeltSpeedsAction={saveBeltSpeeds}` to `<RunningTab>`.

- [ ] **Step 4: Run the tests, the type check and the build**

Run: `npx vitest run src/app/plan`
Expected: PASS.

Run: `npm run build`
Expected: success. This is the check vitest cannot make: a function crossing from the Server Component into `BeltSpeedsDialog` must be a Server Action, and `WorkoutView` must stay plain JSON (memory: RSC boundary is untested).

- [ ] **Step 5: Commit**

`feat(running): Belt speeds dialog on This week`

---

### Task 10: Seed, documents, and the full check

**Files:**
- Modify: `supabase/seed.sql`, `AGENTS.md`, `docs/superpowers/specs/2026-11-19-running-plan-design.md`

- [ ] **Step 1: Seed this week's first two slots as treadmill runs**

In `supabase/seed.sql`, the running plan section:

1. In `seed_running_week`'s `sized` CTE, replace

```sql
        CASE WHEN kind = 'race' OR NOT winter THEN 'outdoor' ELSE 'treadmill' END AS environment,
```

with

```sql
        -- Treadmill belt speeds §10: this week's first two slots are on the treadmill whatever the
        -- season, so the Belt speeds form always has something to show.
        CASE WHEN kind = 'race' THEN 'outdoor'
             WHEN winter OR (i = 6 AND slot <= 2) THEN 'treadmill'
             ELSE 'outdoor' END AS environment,
```

2. In the `built` CTE's `Main` segment for `tempo`, `intervals` and `race_pace`, replace the recovery step `jsonb_build_object('kind', 'recover', 'seconds', recover_s)` with

```sql
jsonb_build_object('kind', 'recover', 'seconds', recover_s,
    'speed_kmh', CASE WHEN tm THEN 8.0 END, 'incline_pct', CASE WHEN tm THEN 1 END)
```

   This matches the generator, whose treadmill jog carries the slow end of E as a belt speed. `jsonb_strip_nulls` drops both keys outdoors.

3. After the `UPDATE` that eases this week's long run to 10 km, add:

```sql
-- Treadmill belt speeds §10: this week's long run, on the treadmill, is scheduled today and has no
-- run yet, so its Belt speeds form saves without applying (Saved). This week's 3×10 (slot 1) is the
-- applied case: its Monday run already carries structured laps. Its review predates belt speeds,
-- so the smoke test enters them.
INSERT INTO public.planned_sessions
    (id, user_id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, running_workout_id)
SELECT 'b0000000-0000-4000-8000-000000000005', '11111111-1111-4111-8111-111111111111', 'a0000000-0000-4000-8000-000000000005',
       CURRENT_DATE, '18:00', w.est_minutes, w.title, w.notes, 'easy', 'agent', w.id
FROM public.running_workouts w
WHERE w.user_id = '11111111-1111-4111-8111-111111111111'
  AND w.week_start = date_trunc('week', CURRENT_DATE)::date AND w.slot = 2
ON CONFLICT (id) DO NOTHING;
```

4. Extend the section's header comment: "This week's first two slots are treadmill runs whatever the season (treadmill belt speeds §10)."

- [ ] **Step 2: Replay and check the seed**

Run: `npx supabase db reset` (bare, local)
Expected: clean replay.

Run:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT slot, environment, status, garmin_activity_id FROM public.running_workouts WHERE week_start = date_trunc('week', CURRENT_DATE)::date ORDER BY slot"
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT sport FROM public.garmin_activities WHERE garmin_activity_id = 9200000061"
docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT planned_date = CURRENT_DATE AS today FROM public.planned_sessions WHERE id = 'b0000000-0000-4000-8000-000000000005'"
```

Expected: slot 1 `treadmill completed 9200000061`, slot 2 `treadmill planned`, and slot 3 `outdoor planned` (absent in a winter week); `treadmill_running`; `t`.

- [ ] **Step 3: Documents**

- `AGENTS.md`, the project structure block: after the `running/tab/` line, add
  `    ├── running/belt/           # Treadmill belt speeds: form steps, lap matching, apply, the morning step, saves, the tab's form view`
  (keep the block's alignment).
- `docs/superpowers/specs/2026-11-19-running-plan-design.md`: after decision 14's row, and after the "Treadmill pace is unreliable." bullet near line 851, add one line each:
  `> Since 2026-11-26, a treadmill run with belt speeds entered is judged on pace: see 2026-11-26-treadmill-belt-speeds-design.md.`

- [ ] **Step 4: The full check, one after another**

Run, sequentially, never in parallel:

```bash
npm run lint
npm run build
npm run test
```

Expected: all three pass. Confirm in the test output that the stack-backed suites ran: ownership-rls, sync, persist, apply, morning, save, run.

Then check every touched file is UTF-8:

```bash
for f in $(git diff --name-only main...HEAD); do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null 2>&1 || echo "NOT UTF-8: $f"; done
```

Expected: no output.

- [ ] **Step 5: Commit, then check roborev**

`chore(seed,docs): treadmill belt speed seed and documents`

Then: `node .claude/hooks/roborev-open-findings.mjs </dev/null`. If any review of this branch is failing and open, **stop and report it to the owner**. They run `/roborev-fix`, which an agent never runs.

---

### Task 11: Smoke test for the owner. HARD STOP before any deployment.

**Files:** none (screenshots go to the owner).

- [ ] **Step 1: Run the app against the local stack**

Run `npx supabase db reset` (bare) for a fresh seed, then `npm run dev:local` in the background. Never plain `npm run dev`: `.env.local` points at production.

- [ ] **Step 2: Drive it on a phone viewport**

Use the Chrome DevTools MCP. Set the phone viewport with `emulate`, not `resize_page`, which does not change `innerWidth` (memory). Sign in as `ada@arena.test` / `password123!`, open `/plan`, then the Running tab. Take a screenshot after each step:

1. **This week.** The Belt speeds button shows on the 3×10 and the long run (expand each row), not on the slot-3 outdoor run.
2. **Open the 3×10.** Eight rows written out (Warm-up, Rep 1, Recovery 1 … Recovery 3, Cool-down). Reps show 12.8 (the seed's prescribed belt speed), recoveries 8.0, warm-up and cool-down empty. The pace shows beside each filled row. No horizontal overflow.
3. Press **Save** with the empty rows: "Enter a speed." on each. Type `30` in the warm-up: "Enter 3 to 25 km/h."
4. Fill in the warm-up `9,5` and the cool-down `9.0`, then Save: "Applied to the run." Check the database:
   `docker exec supabase_db_Sport-tracker psql -U postgres -c "SELECT lap_index, intensity_type, belt_speed_mps, belt_distance_m FROM public.garmin_activity_laps WHERE garmin_activity_id = 9200000061 ORDER BY lap_index"`
   and `... -c "SELECT distance_km, belt_distance_km FROM public.garmin_activities WHERE garmin_activity_id = 9200000061"`.
   Reload. The row's "Done:" line and the weekly distance chart show the corrected distance.
5. Reopen the 3×10: the saved speeds show. Change Rep 2 to `13.6` and save: still Applied, and that rep's two laps' `belt_speed_mps` changes to 3.778.
6. Open the long run: one row, empty. Enter `10` and save: "Saved. It is applied when the run syncs."
7. `docker exec supabase_db_Sport-tracker psql -U postgres -c "UPDATE public.garmin_activity_laps SET wkt_step_index = NULL WHERE garmin_activity_id = 9200000061"`, then reopen the 3×10 and save: "Couldn't match: the run's laps carry no workout steps." Re-run step 4's two queries: every `belt_speed_mps`, `belt_distance_m` and `belt_distance_km` is now empty. After a reload, the row's "Done:" line is back to Garmin's numbers (spec §6.3, roborev review 426).

- [ ] **Step 3: Clean up**

Stop the dev server. Memory: stopping `dev:local` can orphan `next` on :3000, so check and stop it. Run `npx supabase db reset` (bare) to restore the seed.

- [ ] **Step 4: STOP**

Send the owner the screenshots (SendUserFile) with one line per step: what was checked, and whether it passed. **Do not apply the migration to production, do not open or merge a PR, and do not push.** Wait for the owner's explicit yes to the smoke test (spec D9).

What follows the owner's yes is outside this plan. Each step needs its own explicit approval, per AGENTS.md:
1. Show the migration's SQL, `npx supabase migration list --linked` and `npx supabase db push --dry-run`. These are read-only and allowed.
2. Wait for an explicit yes to that deploy.
3. Run the deploy with the approval marker and confirm the lists match.
4. Push and open the PR.

The migration reaches production before the merge, because the morning job on `main` reads the new columns.

---

## Self-review notes (for the executor)

- **Deliberate behaviour change:** the `lastTimeFrom` test's treadmill row now needs `belt: true` (Task 3). It is the only existing test whose expectation changes. Anything else that breaks in an existing test is a bug in your change.
- **Optional `corrected` / `belt` / `beltEntries` fields:** absent means uncorrected / none. This keeps every existing fixture valid. Do not make them required.
- **roborev review 426 changed §6.3:** a failed apply clears the belt values of any run the entry was applied to before, and puts a completed workout's stored numbers back to Garmin's (`fail` and `recomputeActual(..., false)` in Task 5). The spec once said lap and activity columns were "left as they were"; that is no longer true.
- **Spec deviations made in planning** (already written into the spec): prefill rule 0 (a saved entry first); `garmin_activity_id` kept on upsert; the seed holds two treadmill workouts, and Couldn't match is produced by `psql` in the smoke test; the prompt has no golden file, so `prompt.test.ts`'s phrase changes instead.
