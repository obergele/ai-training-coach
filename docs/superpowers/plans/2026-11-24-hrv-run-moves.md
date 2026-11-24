# HRV-Guided Run Moves Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On a morning when last night's HRV is low against the owner's own 30 nights, the
Morning Coach swaps today's quality run with a later easy run of its week, and softens it only
when no swap is left.

**Architecture:** A pure module, `hrv.ts`, judges the morning: `low`, `normal` or `unknown`.
`buildBrief` puts that judgement in the brief as `hrv_check`, from a metrics read widened to 31
days. A new validator rule (rule 6 in `running-rules.ts`) enforces the low side. The system
prompt tells the coach how to act on all three states. Nothing downstream changes: the diff,
calendar, watch and running review already follow a run to its new date.

**Tech Stack:** TypeScript (strict), Next.js 16, Vitest, date-fns, Supabase (local stack for one
integration test).

**Spec:** `docs/superpowers/specs/2026-11-24-hrv-run-moves-design.md`. Read it before Task 1.
This plan argues from it, and section numbers below (§4, §7 …) are the spec's.

## Global Constraints

- TypeScript strict; no `any`.
- No new dependency, no migration, no new environment variable (spec §9).
- Tests sit next to their source as `*.test.ts`. Run them with `npx vitest run <path>`; the full
  suite is `npm run test`.
- `src/utils/planner/agent/inputs.test.ts` and `running-inputs.test.ts` run against the local
  Supabase stack and **self-skip when it is down**, which proves nothing. Before Task 2, check
  that `docker ps` lists `supabase_db_Sport-tracker`. If it does not, start Docker Desktop and run
  `npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime`.
- Files are UTF-8 with LF endings. `.gitattributes` normalises LF on commit. Check encoding
  before each commit with `iconv -f UTF-8 -t UTF-8 <file> >/dev/null || echo "NOT UTF-8: <file>"`.
  Write files with the Write/Edit tools, never PowerShell `Set-Content`/`Out-File`.
- Every commit message ends with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.
- Work on branch `hrv-run-moves`. It already holds the spec commit and is based on `main` after
  PR #48 (the Garmin zone labels). Do not push; the owner decides that.
- Constants, verbatim from the spec: `HRV_BASELINE_NIGHTS = 30`, `HRV_MIN_NIGHTS = 14`,
  `HRV_LOW_SDS = 1`.

## Plan decision

**P1. The prompt's `unknown` branch keeps "soften a run rather than skip it".** Spec §8's
`unknown` bullet says "readiness decides, as above". "Above" is the general readiness line, which
allows "a rest day", and for a run that means skipping it. Today's prompt prefers softening a run
over skipping it on a poor-readiness day, and nothing in the HRV design meant to drop that. So
the bullet reads "unknown: readiness decides, as above: on a poor-readiness day, soften a run
rather than skip it." Task 5 brings the spec's §8 into line.

## File map

| File | Change | Responsibility |
|---|---|---|
| `src/utils/planner/agent/hrv.ts` | create | The HRV check: constants, `HrvCheck`, `hrvCheck()`. Pure. |
| `src/utils/planner/agent/hrv.test.ts` | create | Its unit tests. |
| `src/utils/planner/agent/types.ts` | modify | `Brief` gains `hrv_check: HrvCheck`. |
| `src/utils/planner/agent/brief.ts` | modify | `buildBrief` computes `hrv_check`. |
| `src/utils/planner/agent/inputs.ts` | modify | The `garmin_daily_metrics` read covers today and the 30 days before it. |
| `src/utils/planner/agent/brief.test.ts`, `__fixtures__/brief.golden.json`, `__fixtures__/brief-running.golden.json` | modify | `hrv_check` in the brief. |
| `src/utils/planner/agent/inputs.test.ts` | modify | The widened read (local stack). |
| `src/utils/planner/agent/running-rules.ts`, `running-rules.test.ts` | modify | Rule 6. |
| `src/utils/planner/agent/prompt.ts`, `prompt.test.ts` | modify | The prompt's HRV guidance. |
| `docs/superpowers/specs/2026-11-19-running-plan-design.md` | modify | §8: rule 6 and the prompt bullet. |
| `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md` | modify | §6.2: `hrv_check`. |
| `docs/superpowers/specs/2026-11-24-hrv-run-moves-design.md` | modify | Status line; §8's `unknown` bullet (P1). |

The tasks run in order. Each depends on the one before it.

---

### Task 1: The HRV check

**Files:**
- Create: `src/utils/planner/agent/hrv.ts`
- Test: `src/utils/planner/agent/hrv.test.ts`

**Interfaces:**
- Consumes: nothing from this plan.
- Produces (Tasks 2–4 rely on these exact names):

```ts
export const HRV_BASELINE_NIGHTS = 30
export const HRV_MIN_NIGHTS = 14
export const HRV_LOW_SDS = 1
export type HrvState = 'low' | 'normal' | 'unknown'
export type HrvCheck = {
    state: HrvState
    last_night: number | null
    mean: number | null
    sd: number | null
    threshold: number | null
    nights: number
}
export function hrvCheck(today: string, metrics: readonly { date: string; hrv_last_night: number | null }[]): HrvCheck
```

- [ ] **Step 1: Write the failing tests**

Create `src/utils/planner/agent/hrv.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { addDays, format, parseISO } from 'date-fns'
import { HRV_BASELINE_NIGHTS, HRV_MIN_NIGHTS, hrvCheck } from './hrv'

const TODAY = '2026-10-06'
/** The date `offset` days before TODAY. */
const before = (offset: number) => format(addDays(parseISO(TODAY), -offset), 'yyyy-MM-dd')
/** values[i] is the night that ended i + 1 days before today. */
const nights = (values: (number | null)[]) => values.map((v, i) => ({ date: before(i + 1), hrv_last_night: v }))
const lastNight = (v: number | null) => ({ date: TODAY, hrv_last_night: v })
/** 8 × 60, 8 × 50 and one 55: mean 55, sample SD exactly 5, threshold exactly 50. */
const SEVENTEEN = [...Array<number>(8).fill(60), ...Array<number>(8).fill(50), 55]

describe('hrvCheck (HRV-guided run moves spec §4)', () => {
    it('is low when last night is under mean − 1 SD, and gives the numbers', () => {
        expect(hrvCheck(TODAY, [lastNight(49), ...nights(SEVENTEEN)])).toEqual({
            state: 'low', last_night: 49, mean: 55, sd: 5, threshold: 50, nights: 17,
        })
    })

    it('is normal exactly on the threshold, and above it', () => {
        expect(hrvCheck(TODAY, [lastNight(50), ...nights(SEVENTEEN)]).state).toBe('normal')
        expect(hrvCheck(TODAY, [lastNight(70), ...nights(SEVENTEEN)]).state).toBe('normal')
    })

    it('skips nights the watch did not record', () => {
        const withGaps = nights([null, ...SEVENTEEN.slice(0, 8), null, ...SEVENTEEN.slice(8)])
        expect(hrvCheck(TODAY, [lastNight(49), ...withGaps])).toMatchObject({ state: 'low', mean: 55, sd: 5, nights: 17 })
    })

    it(`needs ${HRV_MIN_NIGHTS} baseline nights: 13 give unknown with no numbers, 14 decide`, () => {
        const thirteen = [...Array<number>(6).fill(60), ...Array<number>(6).fill(50), 55]
        expect(hrvCheck(TODAY, [lastNight(40), ...nights(thirteen)])).toEqual({
            state: 'unknown', last_night: 40, mean: null, sd: null, threshold: null, nights: 13,
        })
        const fourteen = [...Array<number>(7).fill(60), ...Array<number>(7).fill(50)]
        expect(hrvCheck(TODAY, [lastNight(40), ...nights(fourteen)]).state).toBe('low')
    })

    it('is unknown when last night has no HRV, and still reports the baseline', () => {
        expect(hrvCheck(TODAY, nights(SEVENTEEN))).toEqual({
            state: 'unknown', last_night: null, mean: 55, sd: 5, threshold: 50, nights: 17,
        })
        expect(hrvCheck(TODAY, [lastNight(null), ...nights(SEVENTEEN)]).state).toBe('unknown')
    })

    it("never counts today's night in its own baseline", () => {
        expect(hrvCheck(TODAY, [lastNight(20), ...nights(SEVENTEEN)])).toMatchObject({ mean: 55, nights: 17 })
    })

    it(`reads the ${HRV_BASELINE_NIGHTS} nights before today and nothing older`, () => {
        const edge = { date: before(HRV_BASELINE_NIGHTS), hrv_last_night: 55 }
        const older = { date: before(HRV_BASELINE_NIGHTS + 1), hrv_last_night: 10 }
        expect(hrvCheck(TODAY, [lastNight(49), ...nights(SEVENTEEN), edge, older])).toMatchObject({ mean: 55, nights: 18 })
    })

    it('rounds mean, SD and threshold to one decimal, and compares unrounded', () => {
        // 7 × 60 and 7 × 50: mean 55, SD √(350/13) = 5.1887…, threshold 49.8113…
        // 49.8 is not a value Garmin stores (it stores integers); it is here only because it sits
        // between the rounded threshold (49.8) and the real one (49.8113…).
        const fourteen = nights([...Array<number>(7).fill(60), ...Array<number>(7).fill(50)])
        expect(hrvCheck(TODAY, [lastNight(49.8), ...fourteen])).toEqual({
            state: 'low', last_night: 49.8, mean: 55, sd: 5.2, threshold: 49.8, nights: 14,
        })
    })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/planner/agent/hrv.test.ts`
Expected: FAIL. The module `./hrv` cannot be resolved.

- [ ] **Step 3: Write the module**

Create `src/utils/planner/agent/hrv.ts`:

```ts
import { addDays, format, parseISO } from 'date-fns'

/**
 * Last night's HRV against the owner's own recent nights (HRV-guided run moves
 * spec §4). Pure. A morning is low when last night is more than HRV_LOW_SDS
 * sample standard deviations below the mean of the HRV_BASELINE_NIGHTS nights
 * before it, and unknown without last night's value or with fewer than
 * HRV_MIN_NIGHTS baseline nights. Garmin dates a night by the morning it ends,
 * so today's row is last night.
 */

export const HRV_BASELINE_NIGHTS = 30
export const HRV_MIN_NIGHTS = 14
export const HRV_LOW_SDS = 1

export type HrvState = 'low' | 'normal' | 'unknown'

export type HrvCheck = {
    state: HrvState
    /** Today's hrv_last_night: the night that ended this morning. */
    last_night: number | null
    /** The baseline's mean, its sample SD, and mean − HRV_LOW_SDS × sd, to 1 decimal. Null when the baseline is too short. */
    mean: number | null
    sd: number | null
    threshold: number | null
    /** Baseline nights that held a value. */
    nights: number
}

const round1 = (n: number) => Math.round(n * 10) / 10

export function hrvCheck(today: string, metrics: readonly { date: string; hrv_last_night: number | null }[]): HrvCheck {
    const from = format(addDays(parseISO(today), -HRV_BASELINE_NIGHTS), 'yyyy-MM-dd')
    const lastNight = metrics.find(m => m.date === today)?.hrv_last_night ?? null
    const baseline = metrics
        .filter(m => m.date >= from && m.date < today)
        .flatMap(m => (m.hrv_last_night === null ? [] : [m.hrv_last_night]))
    const nights = baseline.length
    if (nights < HRV_MIN_NIGHTS) {
        return { state: 'unknown', last_night: lastNight, mean: null, sd: null, threshold: null, nights }
    }
    const mean = baseline.reduce((sum, v) => sum + v, 0) / nights
    const sd = Math.sqrt(baseline.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (nights - 1))
    const threshold = mean - HRV_LOW_SDS * sd
    const state: HrvState = lastNight === null ? 'unknown' : lastNight < threshold ? 'low' : 'normal'
    return { state, last_night: lastNight, mean: round1(mean), sd: round1(sd), threshold: round1(threshold), nights }
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/planner/agent/hrv.test.ts`
Expected: PASS, 8 tests.

- [ ] **Step 5: Commit**

```bash
iconv -f UTF-8 -t UTF-8 src/utils/planner/agent/hrv.ts >/dev/null && iconv -f UTF-8 -t UTF-8 src/utils/planner/agent/hrv.test.ts >/dev/null
git add src/utils/planner/agent/hrv.ts src/utils/planner/agent/hrv.test.ts
git commit -F - <<'EOF'
feat(planner): the HRV check — last night against the 30 nights before it

Low when last night is more than one sample SD under the baseline mean;
unknown without last night or with fewer than 14 baseline nights. Pure
(HRV-guided run moves spec §4).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 2: `hrv_check` in the brief, from a 31-day metrics read

**Files:**
- Modify: `src/utils/planner/agent/types.ts` (the `Brief` type, around line 313)
- Modify: `src/utils/planner/agent/brief.ts` (imports; the `readiness:` entry of the returned object)
- Modify: `src/utils/planner/agent/inputs.ts` (lines 39, 56 and 70: `READINESS_DAYS`, `readinessFrom` and the metrics `.gte`)
- Test: `src/utils/planner/agent/brief.test.ts`, `src/utils/planner/agent/__fixtures__/brief.golden.json`, `src/utils/planner/agent/__fixtures__/brief-running.golden.json`, `src/utils/planner/agent/inputs.test.ts`

**Interfaces:**
- Consumes: `hrvCheck`, `HrvCheck`, `HRV_BASELINE_NIGHTS` from Task 1.
- Produces: `Brief['hrv_check']: HrvCheck`, always present. Task 3's rule reads
  `brief.hrv_check.state`.

- [ ] **Step 1: Write the failing brief test**

In `src/utils/planner/agent/brief.test.ts`, change the imports at the top to:

```ts
import { describe, it, expect } from 'vitest'
import { addDays, format, parseISO } from 'date-fns'
import { buildBrief } from './brief'
import { CLOCK, GYM, RUN, baseInputs, metric, planRow, runningInput } from './__fixtures__/fixtures'
```

and add this test inside `describe('buildBrief', …)`, after "keeps the last seven days of
readiness …":

```ts
    it('judges last night against the 30 nights before it, while readiness keeps seven days (HRV spec §4–§6)', () => {
        // 8 × 60, 8 × 50 and one 55 before today: mean 55, SD 5, threshold 50.
        const nights = Array.from({ length: 17 }, (_, i) =>
            metric(format(addDays(parseISO(CLOCK.today), -(i + 1)), 'yyyy-MM-dd'), { hrv_last_night: i < 8 ? 60 : i < 16 ? 50 : 55 }))
        const brief = buildBrief(baseInputs({ metrics: [metric(CLOCK.today, { hrv_last_night: 49 }), ...nights] }))
        expect(brief.hrv_check).toEqual({ state: 'low', last_night: 49, mean: 55, sd: 5, threshold: 50, nights: 17 })
        expect(brief.readiness.map(r => r.date)).toEqual(['2026-09-30', '2026-10-01', '2026-10-02', '2026-10-03', '2026-10-04', '2026-10-05', '2026-10-06'])
    })
```

- [ ] **Step 2: Run it to verify it fails**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts -t "30 nights"`
Expected: FAIL. `brief.hrv_check` is `undefined`.

- [ ] **Step 3: Add `hrv_check` to the type and the brief**

In `src/utils/planner/agent/types.ts`, add the import with the file's other imports:

```ts
import type { HrvCheck } from './hrv'
```

and in `export type Brief = { … }`, directly after `readiness: BriefReadiness[]`:

```ts
    /** Last night's HRV against the 30 nights before it (HRV-guided run moves spec §4, §6). */
    hrv_check: HrvCheck
```

In `src/utils/planner/agent/brief.ts`, add the import:

```ts
import { hrvCheck } from './hrv'
```

and in the object `buildBrief` returns, directly after the `readiness: inputs.metrics … ,` entry
(before `garmin_activities:`):

```ts
        hrv_check: hrvCheck(clock.today, inputs.metrics),
```

- [ ] **Step 4: Run the brief tests; update the golden files and read their diff**

Run: `npx vitest run src/utils/planner/agent/brief.test.ts`
Expected: the new test PASSES; the two golden-file tests FAIL, because both briefs gained
`hrv_check`.

Run: `npx vitest run src/utils/planner/agent/brief.test.ts -u`, then
`git diff src/utils/planner/agent/__fixtures__/`.
Expected: each golden file gains exactly this block between `"readiness"` and
`"garmin_activities"`, and nothing else changes. The fixture's metrics hold two nights before
today, so the baseline is too short:

```json
  "hrv_check": {
    "state": "unknown",
    "last_night": 41,
    "mean": null,
    "sd": null,
    "threshold": null,
    "nights": 2
  },
```

If anything else changed in a golden file, stop and find out why before going on.

- [ ] **Step 5: Write the failing loader test**

The stack must be up (Global Constraints). In `src/utils/planner/agent/inputs.test.ts`, in
`beforeAll`, replace the `garmin_daily_metrics` insert with one that adds a row 31 days before
today, just outside the read:

```ts
        await insert('garmin_daily_metrics', [
            metric('2026-10-06', '2026-10-06T03:15:00Z'),
            metric('2026-09-20', '2026-09-20T03:15:00Z'), // inside the HRV baseline's 30 days
            metric('2026-09-05', '2026-09-05T03:15:00Z'), // 31 days before today: outside it
        ])
```

and in "loads every input, each filtered to its window", replace
`expect(inputs.metrics.map(m => m.date)).toEqual(['2026-10-06'])` with:

```ts
        // Today and the 30 days before it, for hrv_check (HRV spec §5); the brief keeps its own 7 readiness days.
        expect(inputs.metrics.map(m => m.date).sort()).toEqual(['2026-09-20', '2026-10-06'])
```

Run: `npx vitest run src/utils/planner/agent/inputs.test.ts`
Expected: FAIL. The read returns `['2026-10-06']` only. If the suite reports itself
**skipped**, the stack is down; start it and run again.

- [ ] **Step 6: Widen the metrics read**

In `src/utils/planner/agent/inputs.ts`:
- add `import { HRV_BASELINE_NIGHTS } from './hrv'` with the other `./` imports;
- delete `const READINESS_DAYS = 7` (line 39);
- replace `const readinessFrom = format(addDays(today, -(READINESS_DAYS - 1)), 'yyyy-MM-dd')`
  with:

```ts
    // Today and the HRV check's baseline nights before it (HRV-guided run moves spec §5).
    // buildBrief filters readiness back to its own 7 days.
    const metricsFrom = format(addDays(today, -HRV_BASELINE_NIGHTS), 'yyyy-MM-dd')
```

- in the `garmin_daily_metrics` query, replace `.gte('date', readinessFrom)` with
  `.gte('date', metricsFrom)`.

- [ ] **Step 7: Run the tests and the type check**

Run: `npx vitest run src/utils/planner/agent/inputs.test.ts src/utils/planner/agent/brief.test.ts`
Expected: PASS, with the `loadPlannerContext` suite **not** skipped.

Run: `npx tsc --noEmit -p .`
Expected: no output. Every `Brief` in the codebase comes from `buildBrief` (checked 2026-11-24),
so no literal needs the new field.

Run: `npx vitest run src/utils/planner`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
for f in src/utils/planner/agent/types.ts src/utils/planner/agent/brief.ts src/utils/planner/agent/inputs.ts src/utils/planner/agent/brief.test.ts src/utils/planner/agent/inputs.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/planner/agent/types.ts src/utils/planner/agent/brief.ts src/utils/planner/agent/inputs.ts src/utils/planner/agent/brief.test.ts src/utils/planner/agent/inputs.test.ts src/utils/planner/agent/__fixtures__/brief.golden.json src/utils/planner/agent/__fixtures__/brief-running.golden.json
git commit -F - <<'EOF'
feat(planner): the brief carries hrv_check, from a 31-day metrics read

The loader reads garmin_daily_metrics for today and the 30 days before
it; buildBrief judges last night against them (hrv_check) and still
filters readiness to its 7 days (HRV-guided run moves spec §5, §6).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 3: Rule 6, on a low morning

**Files:**
- Modify: `src/utils/planner/agent/running-rules.ts`
- Test: `src/utils/planner/agent/running-rules.test.ts`

**Interfaces:**
- Consumes: `Brief['hrv_check']` (Task 2), `HrvCheck` (Task 1), and the existing
  `PrescribedRun` fields `workout_id`, `week_start`, `week_end`, `slot`, `intensity` and
  `fixed_date`.
- Produces: two violation sentences, word for word as below; the prompt (Task 4) describes the
  same behaviour.

The fixture (`__fixtures__/fixtures.ts`, `runningInput()`): today is Tuesday 2026-10-06. This
week (Monday 10-05 to Sunday 10-11) prescribes `w-tempo` (3×10, `moderate`, slot 1) and `w-long`
(`easy`, slot 2). `w-easy` is completed, so it is not prescribed. Next week holds `w-intervals`
(`hard`).

- [ ] **Step 1: Write the failing tests**

In `src/utils/planner/agent/running-rules.test.ts`, change the type import to
`import type { Brief, ProposedSession } from './types'`, add
`import type { HrvCheck } from './hrv'`, and append this block at the end of the file:

```ts
describe('rule 6: a low-HRV morning (HRV-guided run moves spec §7)', () => {
    const LOW: HrvCheck = { state: 'low', last_night: 41, mean: 55, sd: 5, threshold: 50, nights: 30 }
    const withHrv = (brief: Brief, hrv: HrvCheck = LOW): Brief => ({ ...brief, hrv_check: hrv })
    const lowBrief = withHrv(runBrief)
    /** This week with the long run already done: no easy run left to swap with. */
    const noEasyLeft = withHrv(buildBrief(baseInputs({
        running: runningInput({ workouts: runningInput().workouts.map(w => (w.id === 'w-long' ? { ...w, status: 'completed' as const } : w)) }),
    })))
    const today = { date: '2026-10-06', start_time: '10:00' }

    it('6a: refuses a quality run today at its prescribed intensity, naming the easy runs left', () => {
        expect(violationsOf([tempo(today)], lowBrief)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check), so quality run w-tempo must not run today as prescribed. Swap it with a later easy run of its week (w-long), or soften it only when none is left.',
        ])
    })

    it('6a: names no easy run when the week has none left', () => {
        expect(violationsOf([tempo(today)], noEasyLeft)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check), so quality run w-tempo must not run today as prescribed. Swap it with a later easy run of its week, or soften it only when none is left.',
        ])
    })

    it('6b: refuses softening while an easy run of the week is still to run', () => {
        expect(violationsOf([tempo({ ...today, intensity: 'easy', duration_minutes: 40 })], lowBrief)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check) and easy run w-long is still to run this week, so swap instead of softening: place w-long today and quality run w-tempo on a later day of its week.',
        ])
    })

    it('allows softening when the week has no easy run left', () => {
        expect(violationsOf([tempo({ ...today, intensity: 'easy', duration_minutes: 40 })], noEasyLeft)).toEqual([])
    })

    it("allows softening on the run's week_end, when no later day is left", () => {
        const sunday: Brief = { ...lowBrief, today: { ...lowBrief.today, date: '2026-10-11', weekday: 'Sunday' } }
        expect(violationsOf([tempo({ date: '2026-10-11', start_time: '10:00', intensity: 'easy', duration_minutes: 40 })], sunday)).toEqual([])
    })

    it('accepts the swap: the easy run today, the quality run on a later day of its week', () => {
        expect(violationsOf([long(today), tempo({ date: '2026-10-08' })], lowBrief)).toEqual([])
        expect(validateAgentPlan(agentPlan([long(today), tempo({ date: '2026-10-08' })]), lowBrief)).toEqual({ ok: true })
    })

    it('accepts leaving the quality run out (the prompt asks for a reason)', () => {
        expect(violationsOf([long(today)], lowBrief)).toEqual([])
    })

    it('leaves the race on its day', () => {
        const race = runWorkout({ id: 'w-race', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 105, title: 'Race: half marathon' })
        const brief = withHrv(buildBrief(baseInputs({ running: runningInput({ race_date: '2026-10-06', workouts: [race] }) })))
        const placed = proposed({ date: '2026-10-06', start_time: '10:00', duration_minutes: 105, intensity: 'hard', running_workout_id: 'w-race' })
        expect(violationsOf([placed], brief)).toEqual([])
    })

    it('adds nothing on a normal or unknown morning', () => {
        expect(violationsOf([tempo(today)], withHrv(runBrief, { ...LOW, state: 'normal' }))).toEqual([])
        expect(runBrief.hrv_check.state).toBe('unknown')
        expect(violationsOf([tempo(today)], runBrief)).toEqual([])
    })

    it('adds nothing without a running plan', () => {
        const brief = withHrv(buildBrief(baseInputs()))
        expect(runViolations(agentPlan([proposed(today)]), brief)).toEqual([])
    })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/planner/agent/running-rules.test.ts -t "rule 6"`
Expected: FAIL in the three tests that expect a violation (both 6a tests and 6b); they get `[]`.
The other seven pass already. They guard what rule 6 must not refuse.

- [ ] **Step 3: Write rule 6**

In `src/utils/planner/agent/running-rules.ts`:

Change the type import to:

```ts
import type { AgentPlan, Brief, Intensity, PrescribedRun } from './types'
```

Below the imports, add:

```ts
/** HRV-guided run moves spec §7: the intensities a quality run is prescribed at. The race is excluded by its fixed_date. */
const QUALITY: readonly Intensity[] = ['moderate', 'hard']
```

In `runViolations`, directly after
`const prescribed = new Map(brief.running.prescribed.map(run => [run.workout_id, run]))`, add:

```ts
    const running = brief.running
    const low = brief.hrv_check.state === 'low'
    /** The easy runs still prescribed in a run's week, other than itself, by slot: rule 6's swap partners. */
    const easyLeft = (run: PrescribedRun) => running.prescribed
        .filter(p => p.week_start === run.week_start && p.workout_id !== run.workout_id && p.intensity === 'easy' && p.fixed_date === null)
        .sort((a, b) => a.slot - b.slot)
        .map(p => p.workout_id)
```

At the end of the `plan.plan.forEach((session, index) => { … })` callback, after the
`if (raised) { … } else if … ` chain of rules 4 and 5, add:

```ts

        // Rule 6 (HRV-guided run moves spec §7): on a low morning a quality run does not run today as
        // prescribed, and is softened only when no swap is left: no easy run in its week, or today is
        // its week_end. Moving it to a later day of its week, or leaving it out, always passes.
        if (low && session.date === brief.today.date && QUALITY.includes(run.intensity)) {
            const partners = easyLeft(run)
            if (!softened) {
                violations.push(`${label(index)}: HRV is low this morning (hrv_check), so quality run ${id} must not run today as prescribed. Swap it with a later easy run of its week${partners.length > 0 ? ` (${partners.join(', ')})` : ''}, or soften it only when none is left.`)
            } else if (brief.today.date < run.week_end && partners.length > 0) {
                violations.push(`${label(index)}: HRV is low this morning (hrv_check) and easy run ${partners[0]} is still to run this week, so swap instead of softening: place ${partners[0]} today and quality run ${id} on a later day of its week.`)
            }
        }
```

`run`, `id`, `label`, `softened` and `violations` already exist in that scope. The race never
reaches this block: the callback returns early for a run with a `fixed_date`.

Also update the file's header comment, whose first line names "rules 1–5", to say
"rules 1–6, rule 6 from the HRV-guided run moves spec §7".

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/planner/agent/running-rules.test.ts`
Expected: PASS, every test in the file, old and new.

Run: `npx tsc --noEmit -p .`
Expected: no output.

- [ ] **Step 5: Commit**

```bash
for f in src/utils/planner/agent/running-rules.ts src/utils/planner/agent/running-rules.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/planner/agent/running-rules.ts src/utils/planner/agent/running-rules.test.ts
git commit -F - <<'EOF'
feat(planner): rule 6 — no quality run today on a low-HRV morning

On a low morning a quality run (moderate or hard, not the race) placed
today must not keep its prescribed intensity, and may be softened only
when its week has no easy run left or today is its week_end. Moving it
later in its week, or leaving it out, passes (HRV-guided run moves
spec §7).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 4: The prompt

**Files:**
- Modify: `src/utils/planner/agent/prompt.ts` (`SYSTEM_PROMPT`: the "Readiness decides" line in
  "How to coach", and the third bullet of "Running plan")
- Test: `src/utils/planner/agent/prompt.test.ts`

**Interfaces:**
- Consumes: `HRV_BASELINE_NIGHTS` (Task 1).
- Produces: prompt text only.

- [ ] **Step 1: Write the failing tests**

In `src/utils/planner/agent/prompt.test.ts`, add `import { HRV_BASELINE_NIGHTS } from './hrv'`.
In "teaches the running plan the validator enforces", replace

```ts
        expect(SYSTEM_PROMPT).toContain('soften it rather than skip it: intensity easy, and duration_minutes at most its est_minutes')
```

with

```ts
        expect(SYSTEM_PROMPT).toContain('To soften a run, set intensity easy and duration_minutes at most its est_minutes.')
```

and add this test inside `describe('SYSTEM_PROMPT', …)`:

```ts
    it('teaches hrv_check: swap a quality run on a low morning, soften only when no swap is left (HRV spec §8)', () => {
        expect(SYSTEM_PROMPT).toContain('For runs, hrv_check comes first: see Running plan.')
        expect(SYSTEM_PROMPT).toContain(`hrv_check compares last night's HRV with the athlete's own ${HRV_BASELINE_NIGHTS} nights before it.`)
        expect(SYSTEM_PROMPT).toContain('A quality run is a run prescribed moderate or hard, other than the race.')
        expect(SYSTEM_PROMPT).toContain('low: no quality run today. Swap it with a later easy run of its week')
        expect(SYSTEM_PROMPT).toContain('Soften it only when its week has no easy run left, or today is its week_end.')
        expect(SYSTEM_PROMPT).toContain("normal: run today's quality run as planned.")
        expect(SYSTEM_PROMPT).toContain('unknown: readiness decides, as above: on a poor-readiness day, soften a run rather than skip it.')
        expect(SYSTEM_PROMPT).toContain('in today.guidance give last_night against mean')
    })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/utils/planner/agent/prompt.test.ts`
Expected: FAIL in "teaches the running plan …" and in the new test.

- [ ] **Step 3: Rewrite the two passages**

In `src/utils/planner/agent/prompt.ts`, add `import { HRV_BASELINE_NIGHTS } from './hrv'` below
the existing import.

In "How to coach", replace the line

```
- Readiness decides today and tomorrow. When sleep, HRV or body battery are poor against the athlete's own recent days, make the day easier or a rest day rather than piling on. A null metric means the watch did not record it; do not guess it.
```

with

```
- Readiness decides today and tomorrow. When sleep, HRV or body battery are poor against the athlete's own recent days, make the day easier or a rest day rather than piling on. A null metric means the watch did not record it; do not guess it. For runs, hrv_check comes first: see Running plan.
```

In "Running plan", replace the line

```
- A run keeps its prescribed intensity and lasts exactly its est_minutes. On a poor-readiness day, soften it rather than skip it: intensity easy, and duration_minutes at most its est_minutes. A run prescribed as easy is placed as prescribed or left out.
```

with these lines. The nested bullets are indented by two spaces, and `${HRV_BASELINE_NIGHTS}` is
a real interpolation inside the template literal:

```
- A run keeps its prescribed intensity and lasts exactly its est_minutes. To soften a run, set intensity easy and duration_minutes at most its est_minutes. A run prescribed as easy is placed as prescribed or left out.
- hrv_check compares last night's HRV with the athlete's own ${HRV_BASELINE_NIGHTS} nights before it. A quality run is a run prescribed moderate or hard, other than the race.
  - low: no quality run today. Swap it with a later easy run of its week: the easy run today, the quality run on that run's day or another later day of its week with room. Soften it only when its week has no easy run left, or today is its week_end. Leave it out only when neither fits, and say why.
  - normal: run today's quality run as planned. Soften it only for clearly poor sleep or body battery, and name the reason in changes.
  - unknown: readiness decides, as above: on a poor-readiness day, soften a run rather than skip it.
  - When hrv_check moved or softened a run, say so in changes, and in today.guidance give last_night against mean (for example "HRV 41 against your usual 55").
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/planner/agent/prompt.test.ts`
Expected: PASS, including "carries nothing that varies per run". The new text holds no date.

- [ ] **Step 5: Commit**

```bash
for f in src/utils/planner/agent/prompt.ts src/utils/planner/agent/prompt.test.ts; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add src/utils/planner/agent/prompt.ts src/utils/planner/agent/prompt.test.ts
git commit -F - <<'EOF'
feat(planner): the prompt teaches hrv_check

Low: swap today's quality run with a later easy run of its week, and
soften it only when no swap is left. Normal: run it as planned, softening
only for clearly poor sleep or body battery, with the reason. Unknown:
readiness as before, softening a run rather than skipping it (plan
decision P1). The coach quotes last night against the mean (HRV-guided
run moves spec §8).

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

---

### Task 5: Documents, and the whole-repo checks

**Files:**
- Modify: `docs/superpowers/specs/2026-11-19-running-plan-design.md` (§8)
- Modify: `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md` (§6.2)
- Modify: `docs/superpowers/specs/2026-11-24-hrv-run-moves-design.md` (status line, §8)

**Interfaces:** none; documents only.

- [ ] **Step 1: Running plan spec §8**

In `docs/superpowers/specs/2026-11-19-running-plan-design.md`, §8 "Validator rules": after rule
5 (the `duration_minutes` rule), add:

```
6. On a low-HRV morning (`hrv_check.state` is `low`; added 2026-11-24, HRV-guided run moves
   spec §7), a quality run (prescribed `moderate` or `hard`, not the race) placed today must
   not keep its prescribed intensity. It may be softened only when today is its `week_end` or
   its week has no easy run left; otherwise it is swapped with one.
```

In §8 "Prompt", replace the bullet
`- On a poor-readiness day, soften a run (lower intensity, shorter) rather than skipping it.`
with:

```
- `hrv_check` decides quality runs (added 2026-11-24, HRV-guided run moves spec §8): on a low
  morning, swap a quality run with a later easy run of its week, softening it only when none
  is left; on a normal morning, run it as planned; on an unknown morning, soften a run rather
  than skipping it when readiness is poor.
```

- [ ] **Step 2: Morning Coach spec §6.2**

In `docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md`, §6.2, in the brief's
shape, add a line directly after the `readiness: [ … ]  // last 7 days, oldest first` entry:

```
  hrv_check: { state, last_night, mean, sd, threshold, nights }  // HRV-guided run moves spec §4
```

and after the paragraph that begins "`locked` is true for commitments", add:

```
`hrv_check` (added 2026-11-24) judges last night's HRV against the 30 nights before it. The
loader reads `garmin_daily_metrics` for today and those 30 days; `readiness` still keeps the
last 7.
```

- [ ] **Step 3: The HRV spec itself**

In `docs/superpowers/specs/2026-11-24-hrv-run-moves-design.md`:
- replace the status line
  `Date: 2026-11-24. Status: design approved by the owner in conversation; implementation plan not yet written.`
  (it wraps over two lines in the file) with
  `Date: 2026-11-24. Status: approved by the owner; implemented per`
  `` `docs/superpowers/plans/2026-11-24-hrv-run-moves.md`. ``
- in §8, replace the quoted bullet `>   - unknown: readiness decides, as above.` with
  `>   - unknown: readiness decides, as above: on a poor-readiness day, soften a run rather than skip it.`
  and add below the quoted block:
  `The `unknown` bullet keeps today's "soften rather than skip" (plan decision P1).`

- [ ] **Step 4: The whole-repo checks**

Run each and read the result:
1. `npm run lint`. Expected: 0 errors. Warnings that existed before this branch are not this
   plan's.
2. `npm run test`. Expected: all pass, with the stack up (check that `loadPlannerContext` and
   `loadRunningInput` did not skip).
3. `npm run build`. Expected: exit 0. Stop any `next dev` first: the two clash over `.next`.

- [ ] **Step 5: Commit**

```bash
for f in docs/superpowers/specs/2026-11-19-running-plan-design.md docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md docs/superpowers/specs/2026-11-24-hrv-run-moves-design.md; do iconv -f UTF-8 -t UTF-8 "$f" >/dev/null || echo "NOT UTF-8: $f"; done
git add docs/superpowers/specs/2026-11-19-running-plan-design.md docs/superpowers/specs/2026-09-28-planner-2-morning-coach-design.md docs/superpowers/specs/2026-11-24-hrv-run-moves-design.md
git commit -F - <<'EOF'
docs: the specs say what HRV-guided run moves shipped

Running plan spec §8 gains rule 6 and the hrv_check prompt bullet; the
Morning Coach spec's brief gains hrv_check; the HRV spec records plan
decision P1 and its status.

Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>
EOF
```

- [ ] **Step 6: roborev, repository-wide**

Run: `node .claude/hooks/roborev-open-findings.mjs </dev/null` once roborev has reviewed every
commit of this branch (`roborev status` lists each SHA as `done`).
Expected: no output. Any open failing review is reported to the owner, who runs
`/roborev-fix`. An agent never runs it.

---

## After the plan

- **Optional live check, the owner's call (it spends money).** `PLANNER_LIVE=1` with
  `ANTHROPIC_API_KEY` set runs `live.test.ts` against the made-up fixture. To see the coach
  choose a swap, give that fixture a low `hrv_check` locally. It is not part of
  `npm run test`.
- **After deploy (spec §11):** on the first low morning, read that day's
  `planner_runs.brief.hrv_check` and the coach's `changes`. Then check that the swapped runs
  sit on their new dates in the planner, Google Calendar and the watch.
