# Gym Progression Hints Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Weighted gym cards get a Wathen-based "how to beat last time" hint with a live tag; time cards prefill last + 5%; plyometric drills become their own exercise type with no weight and no progression.

**Architecture:** All arithmetic lives in one pure module, `src/utils/gym/progression.ts`, that runs in the client card. The live tag must recalculate on every keystroke, so the hint uses the same code. The server keeps sending only the last log per exercise, as it does today. One idempotent migration widens `gym_exercises.exercise_type` and re-types eight drills, and it also adds the `active` column that production has but no migration does. `ExerciseCard` moves out of the oversized `GymWorkout.tsx` before it grows.

**Tech Stack:** Next.js 16 App Router, React 19, TypeScript strict, Tailwind 4 plus the hand-written `.gym-*` classes in `globals.css`, lucide-react, Supabase (Postgres, RLS, local CLI stack), vitest + jsdom + @testing-library/react + user-event.

**Spec:** `docs/superpowers/specs/2026-10-11-gym-progression-design.md`. Read it in full before Task 1. Section numbers below (§3.4 etc.) refer to it.

## Global Constraints

- Mobile first. Verify at a 360 px viewport before anything wider. There must be no horizontal overflow. The hint is read-only text, so it adds no touch targets.
- No new dependencies. Everything here uses packages already in `package.json`.
- TypeScript strict, no `any`. Use `@/` imports for anything under `src/` outside the current folder.
- User-facing copy, exact characters:
  - `×` is U+00D7 and `…` is U+2026.
  - The down tag uses a real minus sign, U+2212 (`−`), not a hyphen.
  - The exact strings: `4 × 86 kg … 8 × 76 kg`, `Next: 11 reps`, `Next: 8 × 1 kg`, `= last`, `▲ +3.1%`, `▼ −2.5%`, `▲ +1 rep`, `▲ +2 reps`, `▲ +2.5 kg`, `Plyo`.
- Rep ranges: default ≤ 8 → 4–8; 9–12 → 8–12; ≥ 13 → 12–20. Suggestions are whole kg and **strictly** greater than the baseline 1RM. The comparison margin is `1e-6`.
- Time prefill: `max(last + 1, round(last × 1.05))`; with no log, the default unchanged.
- **Local database only.**
  - A bare `npx supabase db reset` targets the local stack and is safe.
  - Never add `--linked`, `--db-url` or `--project-ref` to a reset.
  - Never push a migration to production. That is Task 7, and only the owner starts it.
- Browser checks use `npm run dev:local`, **never** `npm run dev`, because `.env.local` points at production.
- `psql` is not on PATH. Use `docker exec supabase_db_Sport-tracker psql -U postgres ...`.
- Before trusting a green `npm run test`, run `docker ps`. Stack-backed suites skip silently when Docker is down.
- End every commit message with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Where this plan departs from the spec

The owner should confirm or reject these in review.

| # | Spec says | This plan does | Why |
|---|---|---|---|
| D1 | The integration test proves that an unknown `exercise_type` is rejected by the CHECK (§7) | That rejection is proven by a `psql` probe in Task 2, Step 5. The vitest integration test proves the eight re-typed rows and the `active` column. | `service_role` holds only SELECT on `gym_exercises` (`20260820005000_pre_cli_table_grants.sql`, deliberately). An INSERT from the suite would fail with `42501` before reaching the CHECK, so it would pass for the wrong reason. Confirmed on the local stack on 2026-10-11. |
| D2 | `progression.ts` exports five functions (§6) | It also exports `formatSuggestion` and `formatComparison` | The copy rules (the `0.1%` floor, `rep`/`reps`, the U+2212 minus) are then unit-tested as plain strings, not through rendered DOM |

These tests go beyond what the spec lists:
- `src/app/gym/GymWorkout.test.tsx` proves the save path: plyometric sends reps and no weight.
- One case in `src/utils/planner/agent/brief.test.ts` proves the Morning Coach brief prints a plyometric log as `2×10`.
- A shared test helper lives in `src/test/gym-fixtures.ts`, following `src/test/arena-fixtures.ts`.

## Before you start

1. **Measure the machine (AGENTS.md wave rule 1).** Run this three times:
   ```bash
   s=$(date +%s%N); bash -lc true; e=$(date +%s%N); echo $(( (e-s)/1000000 ))ms
   ```
   Each run should be well under 2000 ms. If it isn't, stop and find out why before dispatching anything.
2. **Check what is competing for the machine.**
   - `docker ps`: the five `*_Sport-tracker` containers should be up. If Docker is down, start `%LOCALAPPDATA%\Programs\DockerDesktop\Docker Desktop.exe` and wait about 20 s.
   - `roborev status`.
   - Look for any orphaned `next dev`.
3. **Branch:** `gym-progression` already exists with the spec and this plan on it. Work there.
4. **Concurrency:** at most two implementation agents at once (wave rule 3).
   - Tasks 1, 2 and 3 touch disjoint files and may run two at a time.
   - Task 4 needs Tasks 1 and 3. Task 5 needs 1, 3 and 4. Task 6 needs all of them.
   - Running serially is fine and simpler.

---

### Task 1: Progression math

**Files:**
- Create: `src/utils/gym/progression.ts`
- Test: `src/utils/gym/progression.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces, all exported from `@/utils/gym/progression`:
  ```ts
  interface RepRange { min: number; max: number }
  interface LastSet { reps: number | null; weight_kg: number | null }
  type Suggestion =
      | { kind: 'weighted'; low: { reps: number; kg: number }; high: { reps: number; kg: number } }
      | { kind: 'more-reps'; reps: number }
      | { kind: 'add-weight'; reps: number; kg: 1 }
  interface Comparison { status: 'up' | 'same' | 'down'; unit: 'percent' | 'reps' | 'kg'; delta: number }
  function wathen1RM(weightKg: number, reps: number): number
  function repRangeFor(defaultReps: number | null, lastReps: number | null): RepRange | null
  function suggestProgression(last: LastSet, range: RepRange | null): Suggestion | null
  function compareToLast(last: LastSet, repsField: string, kgField: string): Comparison | null
  function formatSuggestion(suggestion: Suggestion): string
  function formatComparison(comparison: Comparison): string
  function nextDurationSeconds(lastSeconds: number | null, defaultSeconds: number | null): number | null
  ```

- [ ] **Step 1: Write the failing tests**

Create `src/utils/gym/progression.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import {
    wathen1RM,
    repRangeFor,
    suggestProgression,
    compareToLast,
    formatSuggestion,
    formatComparison,
    nextDurationSeconds,
    type Comparison,
    type RepRange,
    type Suggestion,
} from './progression'

describe('wathen1RM', () => {
    it.each([
        [4, 1.128],
        [6, 1.2033],
        [8, 1.2767],
        [10, 1.3475],
        [12, 1.415],
        [20, 1.6446],
    ])('has the rep factor f(%i) = %f', (reps, factor) => {
        expect(wathen1RM(1, reps)).toBeCloseTo(factor, 4)
    })

    it('scales linearly with the weight', () => {
        expect(wathen1RM(80, 6)).toBeCloseTo(96.2645, 4)
    })
})

describe('repRangeFor', () => {
    it.each([
        [3, { min: 4, max: 8 }],
        [6, { min: 4, max: 8 }],
        [8, { min: 4, max: 8 }],
        [9, { min: 8, max: 12 }],
        [12, { min: 8, max: 12 }],
        [13, { min: 12, max: 20 }],
        [20, { min: 12, max: 20 }],
    ])('puts default_reps %i in %o', (defaultReps, range) => {
        expect(repRangeFor(defaultReps, null)).toEqual(range)
    })

    it('prefers default_reps over the last logged reps', () => {
        expect(repRangeFor(10, 15)).toEqual({ min: 8, max: 12 })
    })

    it('falls back to the last logged reps when default_reps is null', () => {
        expect(repRangeFor(null, 15)).toEqual({ min: 12, max: 20 })
    })

    it('has no range when both are null', () => {
        expect(repRangeFor(null, null)).toBeNull()
    })
})

describe('suggestProgression - weighted baseline (spec §3.4)', () => {
    const cases: [string, number, number, RepRange, Suggestion][] = [
        ['Squats', 6, 80, { min: 4, max: 8 }, { kind: 'weighted', low: { reps: 4, kg: 86 }, high: { reps: 8, kg: 76 } }],
        ['Leg Press', 10, 130, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 138 }, high: { reps: 12, kg: 124 } }],
        ['Calf Raises', 10, 160, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 169 }, high: { reps: 12, kg: 153 } }],
        ['Med Ball Sit-Ups', 10, 3, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 4 }, high: { reps: 12, kg: 3 } }],
        ['Russian Twist', 20, 9, { min: 12, max: 20 }, { kind: 'weighted', low: { reps: 12, kg: 11 }, high: { reps: 20, kg: 10 } }],
        ['the 1 kg handover', 8, 1, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 2 }, high: { reps: 12, kg: 1 } }],
        ['last reps outside the range', 15, 20, { min: 8, max: 12 }, { kind: 'weighted', low: { reps: 8, kg: 24 }, high: { reps: 12, kg: 22 } }],
    ]

    it.each(cases)('%s: last %i reps × %i kg', (_name, reps, kg, range, expected) => {
        expect(suggestProgression({ reps, weight_kg: kg }, range)).toEqual(expected)
    })

    it('beats the last weight by exactly 1 kg at the same rep count, for every whole weight to 400 kg', () => {
        // The floating-point guard. A naive floor(P / f(r)) + 1 gets 91 of
        // these 1600 wrong, e.g. suggesting 3 kg again after 12 × 3 kg.
        for (let kg = 1; kg <= 400; kg++) {
            expect(suggestProgression({ reps: 4, weight_kg: kg }, { min: 4, max: 8 })).toMatchObject({ low: { reps: 4, kg: kg + 1 } })
            expect(suggestProgression({ reps: 8, weight_kg: kg }, { min: 4, max: 8 })).toMatchObject({ high: { reps: 8, kg: kg + 1 } })
            expect(suggestProgression({ reps: 12, weight_kg: kg }, { min: 8, max: 12 })).toMatchObject({ high: { reps: 12, kg: kg + 1 } })
            expect(suggestProgression({ reps: 20, weight_kg: kg }, { min: 12, max: 20 })).toMatchObject({ high: { reps: 20, kg: kg + 1 } })
        }
    })
})

describe('suggestProgression - 0 kg baseline (spec §3.5)', () => {
    const range = { min: 8, max: 12 }

    it('adds one rep below the top of the range', () => {
        expect(suggestProgression({ reps: 10, weight_kg: 0 }, range)).toEqual({ kind: 'more-reps', reps: 11 })
    })

    it('adds one rep from below the bottom of the range too', () => {
        expect(suggestProgression({ reps: 5, weight_kg: 0 }, range)).toEqual({ kind: 'more-reps', reps: 6 })
    })

    it('moves to 1 kg at the bottom of the range once the top is reached', () => {
        expect(suggestProgression({ reps: 12, weight_kg: 0 }, range)).toEqual({ kind: 'add-weight', reps: 8, kg: 1 })
    })

    it('moves to 1 kg from above the top as well', () => {
        expect(suggestProgression({ reps: 15, weight_kg: 0 }, range)).toEqual({ kind: 'add-weight', reps: 8, kg: 1 })
    })

    it('treats a null weight as 0 kg', () => {
        expect(suggestProgression({ reps: 10, weight_kg: null }, range)).toEqual({ kind: 'more-reps', reps: 11 })
    })
})

describe('suggestProgression - no baseline (spec §3.2)', () => {
    it.each([
        [{ reps: null, weight_kg: null }],
        [{ reps: 0, weight_kg: 50 }],
        [{ reps: 7.5, weight_kg: 50 }],
    ])('suggests nothing after %o', (last) => {
        expect(suggestProgression(last, { min: 4, max: 8 })).toBeNull()
    })

    it('suggests nothing without a range', () => {
        expect(suggestProgression({ reps: 6, weight_kg: 80 }, null)).toBeNull()
    })
})

describe('compareToLast - weighted baseline (spec §3.6)', () => {
    const last = { reps: 6, weight_kg: 80 }

    it('is up when the typed set has the higher 1RM', () => {
        const comparison = compareToLast(last, '7', '80')
        expect(comparison).toMatchObject({ status: 'up', unit: 'percent' })
        expect(comparison!.delta).toBeCloseTo(3.0744, 3)
    })

    it('is the same for the identical set', () => {
        expect(compareToLast(last, '6', '80')).toEqual({ status: 'same', unit: 'percent', delta: 0 })
    })

    it('is down when the typed set has the lower 1RM', () => {
        const comparison = compareToLast(last, '6', '78')
        expect(comparison).toMatchObject({ status: 'down', unit: 'percent' })
        expect(comparison!.delta).toBeCloseTo(-2.5, 6)
    })

    it('judges more reps at less weight by the formula, not by the bar', () => {
        expect(compareToLast(last, '8', '76')).toMatchObject({ status: 'up' })
    })

    it('accepts surrounding whitespace', () => {
        expect(compareToLast(last, ' 6 ', ' 80 ')).toMatchObject({ status: 'same' })
    })
})

describe('compareToLast - 0 kg baseline (spec §3.6)', () => {
    const last = { reps: 10, weight_kg: 0 }
    const cases: [string, string, Comparison][] = [
        ['12', '0', { status: 'up', unit: 'reps', delta: 2 }],
        ['10', '0', { status: 'same', unit: 'reps', delta: 0 }],
        ['9', '0', { status: 'down', unit: 'reps', delta: -1 }],
        ['8', '2.5', { status: 'up', unit: 'kg', delta: 2.5 }],
    ]

    it.each(cases)('reps %s at %s kg', (reps, kg, expected) => {
        expect(compareToLast(last, reps, kg)).toEqual(expected)
    })
})

describe('compareToLast - no tag', () => {
    const last = { reps: 6, weight_kg: 80 }

    it.each([
        ['', '80'],
        ['  ', '80'],
        ['6', ''],
        ['0', '80'],
        ['6.5', '80'],
        ['abc', '80'],
        ['6', '-5'],
    ])('has no tag for reps %j and kg %j', (reps, kg) => {
        expect(compareToLast(last, reps, kg)).toBeNull()
    })

    it('has no tag without a baseline', () => {
        expect(compareToLast({ reps: null, weight_kg: null }, '6', '80')).toBeNull()
    })
})

describe('formatSuggestion', () => {
    it('joins the two ends of a weighted suggestion', () => {
        expect(formatSuggestion({ kind: 'weighted', low: { reps: 4, kg: 86 }, high: { reps: 8, kg: 76 } })).toBe('4 × 86 kg … 8 × 76 kg')
    })

    it('names the next rep count', () => {
        expect(formatSuggestion({ kind: 'more-reps', reps: 11 })).toBe('Next: 11 reps')
    })

    it('names the first weighted set', () => {
        expect(formatSuggestion({ kind: 'add-weight', reps: 8, kg: 1 })).toBe('Next: 8 × 1 kg')
    })
})

describe('formatComparison', () => {
    const cases: [Comparison, string][] = [
        [{ status: 'up', unit: 'percent', delta: 3.0744 }, '▲ +3.1%'],
        [{ status: 'down', unit: 'percent', delta: -2.4999999999999885 }, '▼ −2.5%'],
        [{ status: 'up', unit: 'percent', delta: 0.0125 }, '▲ +0.1%'],
        [{ status: 'down', unit: 'percent', delta: -0.0125 }, '▼ −0.1%'],
        [{ status: 'same', unit: 'percent', delta: 0 }, '= last'],
        [{ status: 'up', unit: 'reps', delta: 1 }, '▲ +1 rep'],
        [{ status: 'up', unit: 'reps', delta: 2 }, '▲ +2 reps'],
        [{ status: 'down', unit: 'reps', delta: -1 }, '▼ −1 rep'],
        [{ status: 'down', unit: 'reps', delta: -2 }, '▼ −2 reps'],
        [{ status: 'same', unit: 'reps', delta: 0 }, '= last'],
        [{ status: 'up', unit: 'kg', delta: 2 }, '▲ +2 kg'],
        [{ status: 'up', unit: 'kg', delta: 2.5 }, '▲ +2.5 kg'],
        [{ status: 'up', unit: 'kg', delta: 2.25 }, '▲ +2.25 kg'],
        // Literal, not floored to a tenth (roborev job 203): +0.1 kg would
        // overstate a 0.03 kg entry more than threefold.
        [{ status: 'up', unit: 'kg', delta: 0.03 }, '▲ +0.03 kg'],
        [{ status: 'up', unit: 'kg', delta: 0.001 }, '▲ +0.01 kg'],
    ]

    it.each(cases)('%o reads %s', (comparison, text) => {
        expect(formatComparison(comparison)).toBe(text)
    })

    it('uses a real minus sign, U+2212, on a down tag', () => {
        expect(formatComparison({ status: 'down', unit: 'reps', delta: -1 })).toContain('−')
    })
})

describe('nextDurationSeconds (spec §3.8)', () => {
    it.each([
        [20, 21],
        [40, 42],
        [300, 315],
        [10, 11],
        [8, 9],
    ])('prefills %i s as %i s', (last, next) => {
        expect(nextDurationSeconds(last, 60)).toBe(next)
    })

    it('falls back to the default with no previous log', () => {
        expect(nextDurationSeconds(null, 40)).toBe(40)
    })

    it('falls back to the default after a 0 s log', () => {
        expect(nextDurationSeconds(0, 40)).toBe(40)
    })

    it('has nothing without a log or a default', () => {
        expect(nextDurationSeconds(null, null)).toBeNull()
    })
})
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run src/utils/gym/progression.test.ts`
Expected: FAIL, `Failed to resolve import "./progression"`.

- [ ] **Step 3: Write the implementation**

Create `src/utils/gym/progression.ts`:

```ts
/**
 * Gym progression: Wathen one-rep-max estimates, the rep range an exercise
 * trains in, the smallest whole-number set that beats the last session, and
 * how a typed set compares with it. Pure functions, no React, no Supabase.
 *
 * Spec: docs/superpowers/specs/2026-10-11-gym-progression-design.md §3.
 */

/** Two estimates closer than this are the same lift; it is also the "strictly greater" margin. */
const EPSILON = 1e-6

/** U+2212. A hyphen-minus reads as a dash next to a number. */
const MINUS = '−'

export interface RepRange {
    min: number
    max: number
}

/** The last session's set, as `GymExercise.last_reps` / `last_weight_kg` carry it. */
export interface LastSet {
    reps: number | null
    weight_kg: number | null
}

export type Suggestion =
    | { kind: 'weighted'; low: { reps: number; kg: number }; high: { reps: number; kg: number } }
    | { kind: 'more-reps'; reps: number }
    | { kind: 'add-weight'; reps: number; kg: 1 }

export interface Comparison {
    status: 'up' | 'same' | 'down'
    /** percent: change of the estimated 1RM. reps: rep difference at 0 kg. kg: weight added to a 0 kg baseline. */
    unit: 'percent' | 'reps' | 'kg'
    /** Signed. */
    delta: number
}

/** Wathen's rep factor: the estimated 1RM per kg lifted for `reps` reps. */
function repFactor(reps: number): number {
    return 100 / (48.8 + 53.8 * Math.exp(-0.075 * reps))
}

/** Wathen 1RM estimate for one set of `reps` reps at `weightKg`. */
export function wathen1RM(weightKg: number, reps: number): number {
    return weightKg * repFactor(reps)
}

function rangeForReps(reps: number): RepRange {
    if (reps <= 8) return { min: 4, max: 8 }
    if (reps <= 12) return { min: 8, max: 12 }
    return { min: 12, max: 20 }
}

/** §3.3: the range comes from default_reps, else from the last logged reps. */
export function repRangeFor(defaultReps: number | null, lastReps: number | null): RepRange | null {
    if (defaultReps != null) return rangeForReps(defaultReps)
    if (lastReps != null) return rangeForReps(lastReps)
    return null
}

/** §3.2: a last set is a baseline only with a whole rep count of at least one. */
function baselineOf(last: LastSet): { reps: number; kg: number } | null {
    if (last.reps == null || !Number.isInteger(last.reps) || last.reps < 1) return null
    return { reps: last.reps, kg: last.weight_kg ?? 0 }
}

/**
 * The smallest whole kg at `reps` whose 1RM is strictly above `target` (§3.4).
 * When `reps` equals the baseline's reps, target / f(reps) is mathematically
 * the baseline weight exactly, and in floating point lands a hair either side
 * of it, so the answer is found by checking, never by floor + 1.
 */
function smallestWinningKg(target: number, reps: number): number {
    let kg = Math.max(0, Math.floor(target / repFactor(reps)))
    while (wathen1RM(kg, reps) <= target + EPSILON) kg += 1
    return kg
}

export function suggestProgression(last: LastSet, range: RepRange | null): Suggestion | null {
    const base = baselineOf(last)
    if (!base || !range) return null
    if (base.kg > 0) {
        const target = wathen1RM(base.kg, base.reps)
        return {
            kind: 'weighted',
            low: { reps: range.min, kg: smallestWinningKg(target, range.min) },
            high: { reps: range.max, kg: smallestWinningKg(target, range.max) },
        }
    }
    // §3.5: at 0 kg the formula gives 0 for any rep count, so climb the
    // range a rep at a time, then start loading at its bottom.
    if (base.reps < range.max) return { kind: 'more-reps', reps: base.reps + 1 }
    return { kind: 'add-weight', reps: range.min, kg: 1 }
}

function parseReps(field: string): number | null {
    const text = field.trim()
    if (text === '') return null
    const reps = Number(text)
    return Number.isInteger(reps) && reps >= 1 ? reps : null
}

function parseKg(field: string): number | null {
    const text = field.trim()
    if (text === '') return null
    const kg = Number(text)
    return Number.isFinite(kg) && kg >= 0 ? kg : null
}

function statusOf(difference: number): Comparison['status'] {
    if (difference > EPSILON) return 'up'
    if (difference < -EPSILON) return 'down'
    return 'same'
}

/** §3.6: how the typed reps and kg compare with the last session, or null for no tag. */
export function compareToLast(last: LastSet, repsField: string, kgField: string): Comparison | null {
    const base = baselineOf(last)
    const reps = parseReps(repsField)
    const kg = parseKg(kgField)
    if (!base || reps == null || kg == null) return null
    if (base.kg > 0) {
        const before = wathen1RM(base.kg, base.reps)
        const difference = wathen1RM(kg, reps) - before
        return { status: statusOf(difference), unit: 'percent', delta: (difference / before) * 100 }
    }
    if (kg > 0) return { status: 'up', unit: 'kg', delta: kg }
    const difference = reps - base.reps
    return { status: statusOf(difference), unit: 'reps', delta: difference }
}

export function formatSuggestion(suggestion: Suggestion): string {
    if (suggestion.kind === 'weighted') {
        const { low, high } = suggestion
        return `${low.reps} × ${low.kg} kg … ${high.reps} × ${high.kg} kg`
    }
    if (suggestion.kind === 'more-reps') return `Next: ${suggestion.reps} reps`
    return `Next: ${suggestion.reps} × ${suggestion.kg} kg`
}

export function formatComparison(comparison: Comparison): string {
    if (comparison.status === 'same') return '= last'
    const sign = comparison.status === 'up' ? '▲ +' : `▼ ${MINUS}`
    const size = Math.abs(comparison.delta)
    if (comparison.unit === 'percent') {
        // One decimal, but a real change never reads as 0.0%.
        return `${sign}${Math.max(0.1, Math.round(size * 10) / 10).toFixed(1)}%`
    }
    if (comparison.unit === 'kg') {
        // The literal weight added, to the column's precision (NUMERIC(6,2)),
        // trailing zeros dropped: 2, 2.5, 0.03. Floored at 0.01 so an "up"
        // never reads +0 kg.
        return `${sign}${Math.max(0.01, Math.round(size * 100) / 100)} kg`
    }
    return `${sign}${size} ${size === 1 ? 'rep' : 'reps'}`
}

/** §3.8: last time plus 5%, at least one second more; with no log, the default. */
export function nextDurationSeconds(lastSeconds: number | null, defaultSeconds: number | null): number | null {
    if (lastSeconds != null && lastSeconds >= 1) {
        return Math.max(lastSeconds + 1, Math.round(lastSeconds * 1.05))
    }
    return defaultSeconds
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run src/utils/gym/progression.test.ts`
Expected: PASS, every test.

- [ ] **Step 5: Typecheck and lint the new files**

Run: `npx tsc --noEmit` and `npx eslint src/utils/gym/progression.ts src/utils/gym/progression.test.ts`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add src/utils/gym/progression.ts src/utils/gym/progression.test.ts
git commit -m "feat(gym): Wathen progression math" -m "Rep ranges, whole-kg suggestions that strictly beat the last session's 1RM, the live comparison, tag copy, and the +5% time prefill. Pure functions." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 2: Migration, integration test, local seed

**Files:**
- Create: `supabase/migrations/20261011000000_gym_plyometric_type.sql`
- Create: `src/utils/gym/plyometric-migration.test.ts`
- Modify: `supabase/seed.sql` (append a section at the end)

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `gym_exercises.exercise_type` accepts `'plyometric'`.
  - Eight rows carry it.
  - `gym_exercises.active` exists locally.
  - The local seed gives Ada (`11111111-1111-4111-8111-111111111111`) one `gym_logs` row per exercise.

- [ ] **Step 1: Write the failing integration test**

Create `src/utils/gym/plyometric-migration.test.ts`:

```ts
import { describe, it, expect } from 'vitest'
import { checkStackIsUp, guardCIStackDown, makeAdminClient } from '@/test/competition-fixtures'

/**
 * 20261011000000_gym_plyometric_type.sql, against the local stack after a
 * reset. The CHECK's rejection of an unknown type is proven by a psql probe
 * instead (plan D1): service_role holds only SELECT on gym_exercises, so an
 * INSERT from here would fail on privilege before it reached the CHECK.
 */

const stackIsUp = await checkStackIsUp()

guardCIStackDown(
    stackIsUp,
    'plyometric-migration.test.ts proves the gym_exercises migration replays as written.',
)

// Named by the owner against production on 2026-10-11 (spec §4.1).
const PLYOMETRIC = [
    'Tuck Jumps',
    '180-Degree Jumps',
    'Mountain Climbers',
    'Forward Jump to High Jump',
    'Drop Squats',
    'Back Leg Elevated SL Jumps',
    'Lateral Jump to SL Hop',
    'Half-Kneel to SL Hop',
]

describe.skipIf(!stackIsUp)('gym_exercises after the plyometric migration', () => {
    const admin = makeAdminClient()

    it('types exactly the eight owner-named drills as plyometric', async () => {
        const { data, error } = await admin.from('gym_exercises').select('name').eq('exercise_type', 'plyometric')
        expect(error).toBeNull()
        expect(data!.map((row) => row.name).sort()).toEqual([...PLYOMETRIC].sort())
    })

    it('clears the default weight on every plyometric drill', async () => {
        const { data, error } = await admin.from('gym_exercises').select('default_weight_kg').eq('exercise_type', 'plyometric')
        expect(error).toBeNull()
        expect(data!.every((row) => row.default_weight_kg === null)).toBe(true)
    })

    it('has the active column the gym page filters on', async () => {
        const { data, error } = await admin.from('gym_exercises').select('id, active').limit(1)
        expect(error).toBeNull()
        expect(typeof data![0].active).toBe('boolean')
    })
})
```

- [ ] **Step 2: Run it to verify it fails**

Run: `docker ps` (the stack must be up), then `npx vitest run src/utils/gym/plyometric-migration.test.ts`.
Expected: FAIL.
- The plyometric test gets `[]`.
- The `active` test gets a PostgREST error: column `gym_exercises.active` does not exist.

- [ ] **Step 3: Write the migration**

Create `supabase/migrations/20261011000000_gym_plyometric_type.sql`:

```sql
-- Gym progression hints: a plyometric exercise type, and the missing
-- gym_exercises.active column.
-- Spec: docs/superpowers/specs/2026-10-11-gym-progression-design.md §4.1.
--
-- RLS intent: unchanged. No table is created. gym_exercises keeps its single
-- policy (SELECT for authenticated; rows are managed only through
-- migrations) and gym_logs keeps its four ownership policies
-- (auth.uid() = user_id).
--
-- 1. gym_exercises.active exists in production (added by hand before the CLI
--    took over) but in no migration, so a local reset lacks it and /gym,
--    which filters on it, renders no cards. IF NOT EXISTS makes this a no-op
--    in production.
-- 2. A third exercise_type, 'plyometric': sets and reps only, no weight, no
--    progression hints.
-- 3. The eight plyometric drills, named by the owner against production on
--    2026-10-11, move to it.
-- 4. A guard. An UPDATE ... WHERE name IN (...) with a misspelt name matches
--    nothing and raises nothing, so the migration checks its own result.
--
-- Idempotent: every step is safe to re-run.

ALTER TABLE public.gym_exercises
    ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;

-- Production's table was created by hand from the original SQL, so do not
-- rely on the constraint's generated name: drop every CHECK that mentions
-- exercise_type, then add the widened one under a fixed name.
DO $$
DECLARE
    check_name text;
BEGIN
    FOR check_name IN
        SELECT conname
        FROM pg_constraint
        WHERE conrelid = 'public.gym_exercises'::regclass
          AND contype = 'c'
          AND pg_get_constraintdef(oid) LIKE '%exercise_type%'
    LOOP
        EXECUTE format('ALTER TABLE public.gym_exercises DROP CONSTRAINT %I', check_name);
    END LOOP;
END
$$;

ALTER TABLE public.gym_exercises
    ADD CONSTRAINT gym_exercises_exercise_type_check
    CHECK (exercise_type IN ('sets_reps_kg', 'sets_time', 'plyometric'));

UPDATE public.gym_exercises
SET exercise_type = 'plyometric',
    default_weight_kg = NULL
WHERE name IN (
    'Tuck Jumps',
    '180-Degree Jumps',
    'Mountain Climbers',
    'Forward Jump to High Jump',
    'Drop Squats',
    'Back Leg Elevated SL Jumps',
    'Lateral Jump to SL Hop',
    'Half-Kneel to SL Hop'
);

DO $$
DECLARE
    retyped integer;
BEGIN
    SELECT count(*) INTO retyped
    FROM public.gym_exercises
    WHERE exercise_type = 'plyometric'
      AND name IN (
          'Tuck Jumps',
          '180-Degree Jumps',
          'Mountain Climbers',
          'Forward Jump to High Jump',
          'Drop Squats',
          'Back Leg Elevated SL Jumps',
          'Lateral Jump to SL Hop',
          'Half-Kneel to SL Hop'
      );
    IF retyped <> 8 THEN
        RAISE EXCEPTION 'gym_plyometric_type: expected 8 plyometric exercises, found %', retyped;
    END IF;
END
$$;
```

- [ ] **Step 4: Append the local seed**

Append to the end of `supabase/seed.sql`:

```sql

-- ---------------------------------------------------------------------------
-- Gym progression: one log per exercise for Ada, so /gym shows every hint
-- state (docs/superpowers/specs/2026-10-11-gym-progression-design.md §4.3).
-- The rotation puts never-done exercises first, so every exercise gets a
-- log. The five showcase rows are the oldest, ten days back and inside the
-- two-week shuffle threshold, so their cards come up first. Per-exercise
-- NOT EXISTS keeps both inserts safe to re-run, like the rest of this file.
-- ---------------------------------------------------------------------------

-- The showcase: one card per hint state.
INSERT INTO public.gym_logs (user_id, exercise_id, completed_at, sets, reps, weight_kg, duration_seconds)
SELECT '11111111-1111-4111-8111-111111111111', e.id, (CURRENT_DATE - 10) + time '17:00',
       s.sets, s.reps, s.weight_kg, s.duration_seconds
FROM (VALUES
    ('Squats',                3, 6,             80::numeric, NULL::integer), -- 4 × 86 kg … 8 × 76 kg
    ('Lunges',                3, 10,            0,           NULL),          -- Next: 11 reps
    ('Bulgarian Split Squat', 3, 12,            0,           NULL),          -- Next: 8 × 1 kg
    ('Plank',                 2, NULL::integer, NULL,        20),            -- Seconds prefilled 21
    ('Tuck Jumps',            2, 10,            NULL,        NULL)           -- plyometric: no hint
) AS s(name, sets, reps, weight_kg, duration_seconds)
JOIN public.gym_exercises e ON e.name = s.name
WHERE NOT EXISTS (
    SELECT 1 FROM public.gym_logs g
    WHERE g.user_id = '11111111-1111-4111-8111-111111111111' AND g.exercise_id = e.id
);

-- Every other exercise, yesterday, at its defaults.
INSERT INTO public.gym_logs (user_id, exercise_id, completed_at, sets, reps, weight_kg, duration_seconds)
SELECT '11111111-1111-4111-8111-111111111111', e.id, (CURRENT_DATE - 1) + time '17:00',
       e.default_sets, e.default_reps, e.default_weight_kg, e.default_duration_seconds
FROM public.gym_exercises e
WHERE NOT EXISTS (
    SELECT 1 FROM public.gym_logs g
    WHERE g.user_id = '11111111-1111-4111-8111-111111111111' AND g.exercise_id = e.id
);
```

- [ ] **Step 5: Reset locally and probe the database**

Run: `npx supabase db reset` (bare, so it targets the local stack).
Expected: every migration replays, then the seed loads, with no error.

Run each probe and check its expected result:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -tA -c "SELECT name FROM public.gym_exercises WHERE exercise_type = 'plyometric' ORDER BY name;"
```
Expected: exactly the eight names.

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -c "BEGIN; INSERT INTO public.gym_exercises (name, exercise_type) VALUES ('probe', 'bogus'); ROLLBACK;"
```
Expected: `ERROR:  new row for relation "gym_exercises" violates check constraint "gym_exercises_exercise_type_check"`. This is plan D1.

```bash
docker exec -i supabase_db_Sport-tracker psql -U postgres -v ON_ERROR_STOP=1 < supabase/migrations/20261011000000_gym_plyometric_type.sql
```
Expected: it succeeds a second time. This proves idempotence.

```bash
( echo "BEGIN; UPDATE public.gym_exercises SET name = 'Tuck Jumpz' WHERE name = 'Tuck Jumps';"; cat supabase/migrations/20261011000000_gym_plyometric_type.sql ) | docker exec -i supabase_db_Sport-tracker psql -U postgres -v ON_ERROR_STOP=1
```
Expected: `ERROR:  gym_plyometric_type: expected 8 plyometric exercises, found 7`. This proves the guard fires. psql stops on the error and the open transaction is discarded, so nothing persists.

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -tA -c "SELECT count(*) FROM public.gym_logs WHERE user_id = '11111111-1111-4111-8111-111111111111';" -c "SELECT count(*) FROM public.gym_exercises;"
```
Expected: two equal numbers, 25 and 25 on a fresh reset.

- [ ] **Step 6: Run the integration test to verify it passes**

Run: `npx vitest run src/utils/gym/plyometric-migration.test.ts`
Expected: PASS, three tests, none skipped.

- [ ] **Step 7: Run the whole suite**

Run: `npm run test`
Expected: PASS. The stack-backed suites (`ownership-rls`, `planner/agent/inputs`, and so on) must run, not skip, because the reset replaced their data.

- [ ] **Step 8: Commit**

```bash
git add supabase/migrations/20261011000000_gym_plyometric_type.sql supabase/seed.sql src/utils/gym/plyometric-migration.test.ts
git commit -m "feat(gym): plyometric exercise type, active column, seeded gym logs" -m "Widens the exercise_type CHECK without relying on its generated name, re-types the eight owner-named drills and fails loudly on a name mismatch. Adds gym_exercises.active, which production has but no migration did. Seeds one gym log per exercise for Ada so every progression state renders locally." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Move `ExerciseCard` into its own file (no behaviour change)

`GymWorkout.tsx` is 402 lines, over AGENTS.md's ~300-line threshold. This task moves the card out unchanged, under characterization tests, so that Tasks 4 and 5 change a small file.

**Files:**
- Create: `src/app/gym/exercise-card.tsx`
- Create: `src/test/gym-fixtures.ts`
- Create: `src/app/gym/exercise-card.test.tsx`
- Modify: `src/app/gym/GymWorkout.tsx` (imports at lines 3–7; delete lines 125–300)

**Interfaces:**
- Consumes: `GymExercise` from `src/app/gym/page.tsx`.
- Produces:
  - `export interface CardFields { sets: string; reps: string; weight_kg: string; duration_seconds: string }`
  - `export function ExerciseCard(props: { exercise: GymExercise; index: number; onComplete: (ex: GymExercise, fields: CardFields) => Promise<void> })`, from `src/app/gym/exercise-card.tsx`.
  - `makeGymExercise(overrides?: Partial<GymExercise>): GymExercise` and `lastDone(sets: number, reps: number | null, weightKg: number | null, durationSeconds?: number | null): Partial<GymExercise>`, from `@/test/gym-fixtures`.
  - Input ids stay `gym-${id}-sets`, `gym-${id}-reps`, `gym-${id}-kg` and `gym-${id}-seconds`.

- [ ] **Step 1: Write the test fixture**

Create `src/test/gym-fixtures.ts`:

```ts
import type { GymExercise } from '@/app/gym/page'

/** A gym exercise for component tests: Squats, never done, unless overridden. */
export function makeGymExercise(overrides: Partial<GymExercise> = {}): GymExercise {
    return {
        id: 'ex-1',
        name: 'Squats',
        exercise_type: 'sets_reps_kg',
        default_sets: 3,
        default_reps: 6,
        default_weight_kg: 80,
        default_duration_seconds: null,
        sort_order: 18,
        last_completed_at: null,
        last_sets: null,
        last_reps: null,
        last_weight_kg: null,
        last_duration_seconds: null,
        ...overrides,
    }
}

/** The `last_*` fields of an exercise last done on 1 October. */
export function lastDone(
    sets: number,
    reps: number | null,
    weightKg: number | null,
    durationSeconds: number | null = null,
): Partial<GymExercise> {
    return {
        last_completed_at: '2026-10-01T17:00:00.000Z',
        last_sets: sets,
        last_reps: reps,
        last_weight_kg: weightKg,
        last_duration_seconds: durationSeconds,
    }
}
```

- [ ] **Step 2: Write the failing characterization tests**

Create `src/app/gym/exercise-card.test.tsx`:

```tsx
import { describe, it, expect, vi } from 'vitest'
import { render, screen } from '@testing-library/react'
import { ExerciseCard } from './exercise-card'
import { makeGymExercise, lastDone } from '@/test/gym-fixtures'
import type { GymExercise } from './page'

function renderCard(exercise: GymExercise) {
    render(<ExerciseCard exercise={exercise} index={0} onComplete={vi.fn().mockResolvedValue(undefined)} />)
}

/** The card's labels are not associated with its inputs, so tests address inputs by id. */
function input(field: 'sets' | 'reps' | 'kg' | 'seconds'): HTMLInputElement | null {
    return document.getElementById(`gym-ex-1-${field}`) as HTMLInputElement | null
}

const plank = { name: 'Plank', exercise_type: 'sets_time', default_sets: 2, default_reps: null, default_weight_kg: null, default_duration_seconds: 20 } as const

describe('ExerciseCard', () => {
    it('prefills a weighted card from the last log', () => {
        renderCard(makeGymExercise(lastDone(3, 6, 80)))

        expect(input('sets')!.value).toBe('3')
        expect(input('reps')!.value).toBe('6')
        expect(input('kg')!.value).toBe('80')
        expect(screen.getByText('Weights')).toBeInTheDocument()
    })

    it('prefills a never-done weighted card from the defaults', () => {
        renderCard(makeGymExercise())

        expect(screen.getByText('Never done')).toBeInTheDocument()
        expect(input('reps')!.value).toBe('6')
        expect(input('kg')!.value).toBe('80')
    })

    it('shows a seconds field and no reps or kg on a time card', () => {
        renderCard(makeGymExercise(plank))

        expect(input('seconds')!.value).toBe('20')
        expect(input('reps')).toBeNull()
        expect(input('kg')).toBeNull()
        expect(screen.getByText('Time')).toBeInTheDocument()
    })
})
```

- [ ] **Step 3: Run them to verify they fail**

Run: `npx vitest run src/app/gym/exercise-card.test.tsx`
Expected: FAIL, `Failed to resolve import "./exercise-card"`.

- [ ] **Step 4: Create `src/app/gym/exercise-card.tsx`**

This is the code from `GymWorkout.tsx` lines 125–300, moved verbatim, plus imports. `CardFields` becomes exported.

```tsx
'use client'

import { useState, useEffect } from 'react'
import { CheckCircle2, Dumbbell, Timer } from 'lucide-react'
import { CardTimer } from '@/components/workout-card-timer'
import type { GymExercise } from './page'

// ─── Card field state ─────────────────────────────────────────────────────────

export interface CardFields {
    sets: string
    reps: string
    weight_kg: string
    duration_seconds: string
}

function makeDefaultFields(ex: GymExercise): CardFields {
    return {
        sets: String(ex.last_sets ?? ex.default_sets),
        reps: ex.exercise_type === 'sets_reps_kg'
            ? String(ex.last_reps ?? ex.default_reps ?? '')
            : '',
        weight_kg: ex.exercise_type === 'sets_reps_kg'
            ? String(ex.last_weight_kg ?? ex.default_weight_kg ?? '0')
            : '',
        duration_seconds: ex.exercise_type === 'sets_time'
            ? String(ex.last_duration_seconds ?? ex.default_duration_seconds ?? '')
            : '',
    }
}

// ─── Exercise Card ─────────────────────────────────────────────────────────────

interface ExerciseCardProps {
    exercise: GymExercise
    index: number
    onComplete: (ex: GymExercise, fields: CardFields) => Promise<void>
}

const CARD_ACCENT_COLORS = [
    { border: 'from-violet-500/30 to-purple-500/10 border-violet-500/30', badge: 'bg-violet-500/20 text-violet-300', pill: 'bg-violet-500' },
    { border: 'from-cyan-500/30 to-blue-500/10 border-cyan-500/30', badge: 'bg-cyan-500/20 text-cyan-300', pill: 'bg-cyan-500' },
    { border: 'from-amber-500/30 to-orange-500/10 border-amber-500/30', badge: 'bg-amber-500/20 text-amber-300', pill: 'bg-amber-500' },
]

export function ExerciseCard({ exercise: ex, index, onComplete }: ExerciseCardProps) {
    const [fields, setFields] = useState<CardFields>(() => makeDefaultFields(ex))
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    const accent = CARD_ACCENT_COLORS[index % CARD_ACCENT_COLORS.length]

    // Reset fields when exercise changes: intentionally re-sync local field state
    // to the new exercise prop.
    /* eslint-disable react-hooks/set-state-in-effect */
    useEffect(() => {
        setFields(makeDefaultFields(ex))
        setSaved(false)
    }, [ex.id])
    /* eslint-enable react-hooks/set-state-in-effect */

    const setField = (name: keyof CardFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setFields((prev) => ({ ...prev, [name]: e.target.value }))

    async function handleDone() {
        if (saving || saved) return
        setSaving(true)
        await onComplete(ex, fields)
        setSaved(true)
        setSaving(false)
    }

    const lastLog = ex.last_completed_at
        ? new Date(ex.last_completed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : null

    return (
        <div
            id={`gym-card-${ex.id}`}
            className={`gym-card bg-gradient-to-br ${accent.border}`}
            style={{ animationDelay: `${index * 60}ms` }}
        >
            {/* Card header */}
            <div className="gym-card-header">
                <div className="gym-card-title-wrap">
                    <span className="gym-card-num">{index + 1}</span>
                    <div>
                        <h2 className="gym-card-name">{ex.name}</h2>
                        {lastLog ? (
                            <p className="gym-card-last">Last done: {lastLog}</p>
                        ) : (
                            <p className="gym-card-last gym-card-never">Never done</p>
                        )}
                    </div>
                </div>
                <span className={`gym-type-badge ${accent.badge}`}>
                    {ex.exercise_type === 'sets_time' ? <><Timer className="w-3 h-3" /> Time</> : <><Dumbbell className="w-3 h-3" /> Weights</>}
                </span>
            </div>

            {/* Fields */}
            <div className="gym-fields">
                <div className="gym-field">
                    <label className="gym-field-label">Sets</label>
                    <input
                        id={`gym-${ex.id}-sets`}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        className="gym-input"
                        value={fields.sets}
                        onChange={setField('sets')}
                    />
                </div>

                {ex.exercise_type === 'sets_reps_kg' ? (
                    <>
                        <div className="gym-field">
                            <label className="gym-field-label">Reps</label>
                            <input
                                id={`gym-${ex.id}-reps`}
                                type="number"
                                inputMode="numeric"
                                min="1"
                                className="gym-input"
                                value={fields.reps}
                                onChange={setField('reps')}
                            />
                        </div>
                        <div className="gym-field">
                            <label className="gym-field-label">kg</label>
                            <input
                                id={`gym-${ex.id}-kg`}
                                type="number"
                                inputMode="decimal"
                                min="0"
                                step="0.5"
                                className="gym-input"
                                value={fields.weight_kg}
                                onChange={setField('weight_kg')}
                            />
                        </div>
                    </>
                ) : (
                    <div className="gym-field gym-field-wide">
                        <label className="gym-field-label">Seconds</label>
                        <input
                            id={`gym-${ex.id}-seconds`}
                            type="number"
                            inputMode="numeric"
                            min="1"
                            className="gym-input"
                            value={fields.duration_seconds}
                            onChange={setField('duration_seconds')}
                        />
                    </div>
                )}

            {/* Compact countdown timer for time-based exercises */}
            {ex.exercise_type === 'sets_time' && (
                <CardTimer
                    durationSeconds={Math.max(1, parseInt(fields.duration_seconds) || 0)}
                />
            )}
            </div>

            {/* Done button */}
            <button
                id={`gym-done-${ex.id}`}
                onClick={handleDone}
                disabled={saving || saved}
                className={`gym-done-btn ${saved ? 'gym-done-btn-saved' : ''} ${accent.pill}`}
            >
                {saved ? (
                    <><CheckCircle2 className="w-5 h-5" /> Done!</>
                ) : saving ? (
                    <span className="gym-spinner" />
                ) : (
                    <><CheckCircle2 className="w-5 h-5" /> Mark Complete</>
                )}
            </button>
        </div>
    )
}
```

- [ ] **Step 5: Remove the card from `GymWorkout.tsx`**

Replace the import block (lines 3–7):

```tsx
import { useState, useEffect, useRef, useCallback } from 'react'
import { CheckCircle2, Play, Pause, RotateCcw, Dumbbell, Timer, ChevronRight } from 'lucide-react'
import { CardTimer, playDing } from '@/components/workout-card-timer'
import { logGymExercise } from './actions'
import type { GymExercise } from './page'
```

with:

```tsx
import { useState, useEffect, useRef, useCallback } from 'react'
import { CheckCircle2, Play, Pause, RotateCcw, ChevronRight } from 'lucide-react'
import { playDing } from '@/components/workout-card-timer'
import { logGymExercise } from './actions'
import { ExerciseCard, type CardFields } from './exercise-card'
import type { GymExercise } from './page'
```

Then delete from the line `// ─── Card field state ───...` (line 125) through the closing `}` of `function ExerciseCard` (line 300), inclusive. Keep the blank line before `// ─── Main Client Component ───...`. `WarmupBlock` and `GymWorkout` stay as they are.

- [ ] **Step 6: Run the tests, typecheck and lint**

Run: `npx vitest run src/app/gym/exercise-card.test.tsx`
Expected: PASS, 3 tests.

Run: `npx tsc --noEmit` and `npx eslint src/app/gym src/test/gym-fixtures.ts`
Expected: no errors and no unused-import warnings. `wc -l src/app/gym/GymWorkout.tsx` reports about 226.

- [ ] **Step 7: Commit**

```bash
git add src/app/gym/exercise-card.tsx src/app/gym/exercise-card.test.tsx src/app/gym/GymWorkout.tsx src/test/gym-fixtures.ts
git commit -m "refactor(gym): move ExerciseCard into its own file" -m "No behaviour change. GymWorkout.tsx was 402 lines, over the ~300-line split threshold, and the card is about to grow. Characterization tests pin the current prefill and field layout." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Plyometric card and +5% seconds prefill

**Files:**
- Modify: `src/app/gym/page.tsx:14` (the `exercise_type` union)
- Modify: `src/utils/planner/agent/types.ts:199` (the `GymLogInput.exercise_type` union)
- Modify: `src/app/gym/exercise-card.tsx` (full replacement below)
- Modify: `src/app/gym/GymWorkout.tsx` (in `handleComplete`, the `reps` line)
- Test: `src/app/gym/exercise-card.test.tsx` (add tests)
- Create: `src/app/gym/GymWorkout.test.tsx`
- Test: `src/utils/planner/agent/brief.test.ts` (add one test)

**Interfaces:**
- Consumes: `nextDurationSeconds` from `@/utils/gym/progression` (Task 1). `ExerciseCard`, `CardFields`, `makeGymExercise` and `lastDone` (Task 3).
- Produces:
  - `GymExercise['exercise_type']` is `'sets_reps_kg' | 'sets_time' | 'plyometric'`.
  - The plyometric card renders `gym-ex-1-sets` and `gym-ex-1-reps`, but no `gym-ex-1-kg`.

- [ ] **Step 1: Write the failing tests**

In `src/app/gym/exercise-card.test.tsx`, add these tests inside `describe('ExerciseCard', ...)`:

```tsx
    it('prefills a time card at last time plus 5%', () => {
        renderCard(makeGymExercise({ ...plank, ...lastDone(2, null, null, 20) }))

        expect(input('seconds')!.value).toBe('21')
    })

    it('adds at least one second to a short hold', () => {
        renderCard(makeGymExercise({ ...plank, ...lastDone(2, null, null, 8) }))

        expect(input('seconds')!.value).toBe('9')
    })

    it('shows sets and reps but no kg on a plyometric card', () => {
        renderCard(makeGymExercise({
            name: 'Tuck Jumps', exercise_type: 'plyometric', default_sets: 2, default_reps: 10, default_weight_kg: null,
            ...lastDone(2, 12, null),
        }))

        expect(input('sets')!.value).toBe('2')
        expect(input('reps')!.value).toBe('12')
        expect(input('kg')).toBeNull()
        expect(input('seconds')).toBeNull()
        expect(screen.getByText('Plyo')).toBeInTheDocument()
    })
```

The existing test `'shows a seconds field and no reps or kg on a time card'` stays as written: a never-done Plank still prefills its default, 20.

Create `src/app/gym/GymWorkout.test.tsx`:

```tsx
import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { makeGymExercise, lastDone } from '@/test/gym-fixtures'
import type { GymExercise } from './page'

const { logGymExercise } = vi.hoisted(() => ({ logGymExercise: vi.fn() }))
vi.mock('./actions', () => ({ logGymExercise }))

import { GymWorkout } from './GymWorkout'

beforeEach(() => {
    logGymExercise.mockReset()
    logGymExercise.mockResolvedValue({ completed_at: '2026-10-11T17:00:00.000Z' })
})

async function completeOnly(exercise: GymExercise) {
    const user = userEvent.setup()
    render(<GymWorkout initialExercises={[exercise]} hasLoggedToday daysSinceLastSession={1} />)
    await user.click(screen.getByRole('button', { name: /mark complete/i }))
    await waitFor(() => expect(screen.getByText('Done!')).toBeInTheDocument())
}

describe('GymWorkout - saving a card', () => {
    it('saves a plyometric drill with reps and no weight', async () => {
        await completeOnly(makeGymExercise({
            name: 'Tuck Jumps', exercise_type: 'plyometric', default_sets: 2, default_reps: 10, default_weight_kg: null,
        }))

        expect(logGymExercise).toHaveBeenCalledWith({
            exercise_id: 'ex-1', sets: 2, reps: 10, weight_kg: undefined, duration_seconds: undefined,
        })
    })

    it('still saves reps and kg for a weighted exercise', async () => {
        await completeOnly(makeGymExercise(lastDone(3, 6, 80)))

        expect(logGymExercise).toHaveBeenCalledWith({
            exercise_id: 'ex-1', sets: 3, reps: 6, weight_kg: 80, duration_seconds: undefined,
        })
    })
})
```

In `src/utils/planner/agent/brief.test.ts`, add inside `describe('buildBrief', ...)`, after `'reduces a gym day to each exercise at its top set'`:

```ts
    it('prints a plyometric drill as sets × reps, with no weight', () => {
        const brief = buildBrief(baseInputs({
            gymLogs: [
                ...baseInputs().gymLogs,
                { completed_at: '2026-10-03T14:40:00Z', exercise_name: 'Tuck Jumps', exercise_type: 'plyometric', sets: 2, reps: 10, weight_kg: null, duration_seconds: null },
            ],
        }))

        expect(brief.gym_days[0].exercises).toContainEqual({ name: 'Tuck Jumps', top_set: '2×10' })
    })
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/app/gym src/utils/planner/agent/brief.test.ts`
Expected: FAIL.
- The time card prefills `'20'`, not `'21'`, and `'8'`, not `'9'`.
- The plyometric card renders a Seconds field and no reps.
- The plyometric save sends `reps: undefined`.
- The brief test passes at runtime, because types are erased.

Run: `npx tsc --noEmit`
Expected: FAIL, `Type '"plyometric"' is not assignable to type '"sets_reps_kg" | "sets_time"'`, in `exercise-card.test.tsx`, `GymWorkout.test.tsx` and `brief.test.ts`. That is the red for the type change.

- [ ] **Step 3: Widen the two unions**

In `src/app/gym/page.tsx`, change:

```ts
    exercise_type: 'sets_reps_kg' | 'sets_time'
```

to:

```ts
    exercise_type: 'sets_reps_kg' | 'sets_time' | 'plyometric'
```

In `src/utils/planner/agent/types.ts`, inside `export type GymLogInput`, make the same change to its `exercise_type` line. `brief.ts`'s `topSet` already prints `${sets}×${reps}` when `weight_kg` is null, so it needs no change.

- [ ] **Step 4: Replace `src/app/gym/exercise-card.tsx`**

The full file after this task:

```tsx
'use client'

import { useState, useEffect } from 'react'
import { CheckCircle2, Dumbbell, Timer, Zap, type LucideIcon } from 'lucide-react'
import { CardTimer } from '@/components/workout-card-timer'
import { nextDurationSeconds } from '@/utils/gym/progression'
import type { GymExercise } from './page'

// ─── Card field state ─────────────────────────────────────────────────────────

export interface CardFields {
    sets: string
    reps: string
    weight_kg: string
    duration_seconds: string
}

function makeDefaultFields(ex: GymExercise): CardFields {
    return {
        sets: String(ex.last_sets ?? ex.default_sets),
        // Plyometric drills log reps too; only time exercises have none.
        reps: ex.exercise_type !== 'sets_time'
            ? String(ex.last_reps ?? ex.default_reps ?? '')
            : '',
        weight_kg: ex.exercise_type === 'sets_reps_kg'
            ? String(ex.last_weight_kg ?? ex.default_weight_kg ?? '0')
            : '',
        // Last time plus 5%, at least one second more (spec §3.8).
        duration_seconds: ex.exercise_type === 'sets_time'
            ? String(nextDurationSeconds(ex.last_duration_seconds, ex.default_duration_seconds) ?? '')
            : '',
    }
}

// ─── Exercise Card ─────────────────────────────────────────────────────────────

interface ExerciseCardProps {
    exercise: GymExercise
    index: number
    onComplete: (ex: GymExercise, fields: CardFields) => Promise<void>
}

const CARD_ACCENT_COLORS = [
    { border: 'from-violet-500/30 to-purple-500/10 border-violet-500/30', badge: 'bg-violet-500/20 text-violet-300', pill: 'bg-violet-500' },
    { border: 'from-cyan-500/30 to-blue-500/10 border-cyan-500/30', badge: 'bg-cyan-500/20 text-cyan-300', pill: 'bg-cyan-500' },
    { border: 'from-amber-500/30 to-orange-500/10 border-amber-500/30', badge: 'bg-amber-500/20 text-amber-300', pill: 'bg-amber-500' },
]

const TYPE_BADGES: Record<GymExercise['exercise_type'], { Icon: LucideIcon; label: string }> = {
    sets_reps_kg: { Icon: Dumbbell, label: 'Weights' },
    sets_time: { Icon: Timer, label: 'Time' },
    plyometric: { Icon: Zap, label: 'Plyo' },
}

export function ExerciseCard({ exercise: ex, index, onComplete }: ExerciseCardProps) {
    const [fields, setFields] = useState<CardFields>(() => makeDefaultFields(ex))
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useState(false)
    const accent = CARD_ACCENT_COLORS[index % CARD_ACCENT_COLORS.length]
    const badge = TYPE_BADGES[ex.exercise_type]

    // Reset fields when exercise changes: intentionally re-sync local field state
    // to the new exercise prop.
    /* eslint-disable react-hooks/set-state-in-effect */
    useEffect(() => {
        setFields(makeDefaultFields(ex))
        setSaved(false)
    }, [ex.id])
    /* eslint-enable react-hooks/set-state-in-effect */

    const setField = (name: keyof CardFields) => (e: React.ChangeEvent<HTMLInputElement>) =>
        setFields((prev) => ({ ...prev, [name]: e.target.value }))

    async function handleDone() {
        if (saving || saved) return
        setSaving(true)
        await onComplete(ex, fields)
        setSaved(true)
        setSaving(false)
    }

    const lastLog = ex.last_completed_at
        ? new Date(ex.last_completed_at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
        : null

    return (
        <div
            id={`gym-card-${ex.id}`}
            className={`gym-card bg-gradient-to-br ${accent.border}`}
            style={{ animationDelay: `${index * 60}ms` }}
        >
            {/* Card header */}
            <div className="gym-card-header">
                <div className="gym-card-title-wrap">
                    <span className="gym-card-num">{index + 1}</span>
                    <div>
                        <h2 className="gym-card-name">{ex.name}</h2>
                        {lastLog ? (
                            <p className="gym-card-last">Last done: {lastLog}</p>
                        ) : (
                            <p className="gym-card-last gym-card-never">Never done</p>
                        )}
                    </div>
                </div>
                <span className={`gym-type-badge ${accent.badge}`}>
                    <badge.Icon className="w-3 h-3" /> {badge.label}
                </span>
            </div>

            {/* Fields */}
            <div className="gym-fields">
                <div className="gym-field">
                    <label className="gym-field-label">Sets</label>
                    <input
                        id={`gym-${ex.id}-sets`}
                        type="number"
                        inputMode="numeric"
                        min="1"
                        className="gym-input"
                        value={fields.sets}
                        onChange={setField('sets')}
                    />
                </div>

                {ex.exercise_type === 'sets_time' ? (
                    <div className="gym-field gym-field-wide">
                        <label className="gym-field-label">Seconds</label>
                        <input
                            id={`gym-${ex.id}-seconds`}
                            type="number"
                            inputMode="numeric"
                            min="1"
                            className="gym-input"
                            value={fields.duration_seconds}
                            onChange={setField('duration_seconds')}
                        />
                    </div>
                ) : (
                    <>
                        <div className="gym-field">
                            <label className="gym-field-label">Reps</label>
                            <input
                                id={`gym-${ex.id}-reps`}
                                type="number"
                                inputMode="numeric"
                                min="1"
                                className="gym-input"
                                value={fields.reps}
                                onChange={setField('reps')}
                            />
                        </div>
                        {ex.exercise_type === 'sets_reps_kg' && (
                            <div className="gym-field">
                                <label className="gym-field-label">kg</label>
                                <input
                                    id={`gym-${ex.id}-kg`}
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    step="0.5"
                                    className="gym-input"
                                    value={fields.weight_kg}
                                    onChange={setField('weight_kg')}
                                />
                            </div>
                        )}
                    </>
                )}

            {/* Compact countdown timer for time-based exercises */}
            {ex.exercise_type === 'sets_time' && (
                <CardTimer
                    durationSeconds={Math.max(1, parseInt(fields.duration_seconds) || 0)}
                />
            )}
            </div>

            {/* Done button */}
            <button
                id={`gym-done-${ex.id}`}
                onClick={handleDone}
                disabled={saving || saved}
                className={`gym-done-btn ${saved ? 'gym-done-btn-saved' : ''} ${accent.pill}`}
            >
                {saved ? (
                    <><CheckCircle2 className="w-5 h-5" /> Done!</>
                ) : saving ? (
                    <span className="gym-spinner" />
                ) : (
                    <><CheckCircle2 className="w-5 h-5" /> Mark Complete</>
                )}
            </button>
        </div>
    )
}
```

- [ ] **Step 5: Send reps for plyometric drills in `GymWorkout.tsx`**

In `handleComplete`, replace:

```ts
        const reps = ex.exercise_type === 'sets_reps_kg' ? ((parseInt(fields.reps) || ex.default_reps) ?? undefined) : undefined
```

with:

```ts
        // Plyometric drills log reps but never a weight (spec §3.7).
        const reps = ex.exercise_type !== 'sets_time' ? ((parseInt(fields.reps) || ex.default_reps) ?? undefined) : undefined
```

Leave the `weight_kg` line as it is: it already sends a weight only for `sets_reps_kg`. `actions.ts` needs no change, because `reps` and `weight_kg` are already optional and stored as `null` when absent.

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/app/gym src/utils/planner/agent/brief.test.ts`
Expected: PASS. That includes the golden-file test in `brief.test.ts`, which this task does not change.

Run: `npx tsc --noEmit` and `npx eslint src/app/gym src/utils/planner/agent`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/app/gym/page.tsx src/app/gym/exercise-card.tsx src/app/gym/exercise-card.test.tsx src/app/gym/GymWorkout.tsx src/app/gym/GymWorkout.test.tsx src/utils/planner/agent/types.ts src/utils/planner/agent/brief.test.ts
git commit -m "feat(gym): plyometric cards and +5% seconds prefill" -m "Plyometric drills show sets and reps with a Plyo badge, and save no weight. Time cards prefill last time plus 5%, at least one second more. The Morning Coach brief prints a plyometric log as sets x reps." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Progression hint and live tag

**Files:**
- Create: `src/app/gym/progression-hint.tsx`
- Modify: `src/app/gym/exercise-card.tsx` (one import, one element)
- Modify: `src/app/globals.css` (insert after the `.gym-input:focus` rule, currently ending at line 462)
- Test: `src/app/gym/exercise-card.test.tsx` (add a `describe` block)

**Interfaces:**
- Consumes: `repRangeFor`, `suggestProgression`, `compareToLast`, `formatSuggestion` and `formatComparison` from `@/utils/gym/progression` (Task 1). `ExerciseCard`, `makeGymExercise` and `lastDone` (Tasks 3 and 4).
- Produces: `export function ProgressionHint(props: { exercise: GymExercise; reps: string; weightKg: string }): JSX.Element | null`. It renders only for `sets_reps_kg` exercises that have a baseline.

- [ ] **Step 1: Write the failing tests**

In `src/app/gym/exercise-card.test.tsx`:
- add `import userEvent from '@testing-library/user-event'` to the imports;
- append this block at the end of the file:

```tsx
describe('ExerciseCard - progression hint (spec §3.4–3.6, §5)', () => {
    const squats = makeGymExercise(lastDone(3, 6, 80))

    it('suggests both ends of the rep range and opens on "= last"', () => {
        renderCard(squats)

        expect(screen.getByText('4 × 86 kg … 8 × 76 kg')).toBeInTheDocument()
        expect(screen.getByText('= last')).toBeInTheDocument()
    })

    it('does not print the last session as text', () => {
        renderCard(squats)

        expect(screen.queryByText(/Last 6 × 80/)).toBeNull()
    })

    it('flips the tag as reps and kg are typed', async () => {
        const user = userEvent.setup()
        renderCard(squats)

        await user.clear(input('reps')!)
        await user.type(input('reps')!, '7')
        expect(screen.getByText('▲ +3.1%')).toBeInTheDocument()

        await user.clear(input('reps')!)
        await user.type(input('reps')!, '6')
        expect(screen.getByText('= last')).toBeInTheDocument()

        await user.clear(input('kg')!)
        await user.type(input('kg')!, '78')
        expect(screen.getByText('▼ −2.5%')).toBeInTheDocument()
    })

    it('drops the tag but keeps the hint while a field is empty', async () => {
        const user = userEvent.setup()
        renderCard(squats)

        await user.clear(input('kg')!)

        expect(screen.queryByText('= last')).toBeNull()
        expect(screen.getByText('4 × 86 kg … 8 × 76 kg')).toBeInTheDocument()
    })

    it('announces tag changes politely', () => {
        renderCard(squats)

        expect(screen.getByText('= last').closest('[aria-live]')).toHaveAttribute('aria-live', 'polite')
    })

    it('climbs reps on a 0 kg exercise', () => {
        renderCard(makeGymExercise({ name: 'Lunges', default_reps: 10, default_weight_kg: 0, ...lastDone(3, 10, 0) }))

        expect(screen.getByText('Next: 11 reps')).toBeInTheDocument()
        expect(screen.getByText('= last')).toBeInTheDocument()
    })

    it('tags one more rep at 0 kg', async () => {
        const user = userEvent.setup()
        renderCard(makeGymExercise({ name: 'Lunges', default_reps: 10, default_weight_kg: 0, ...lastDone(3, 10, 0) }))

        await user.clear(input('reps')!)
        await user.type(input('reps')!, '11')

        expect(screen.getByText('▲ +1 rep')).toBeInTheDocument()
    })

    it('moves to 1 kg once a 0 kg exercise reaches the top of its range', () => {
        renderCard(makeGymExercise({ name: 'Bulgarian Split Squat', default_reps: 10, default_weight_kg: 0, ...lastDone(3, 12, 0) }))

        expect(screen.getByText('Next: 8 × 1 kg')).toBeInTheDocument()
    })

    it('shows no hint or tag on a never-done exercise', () => {
        renderCard(makeGymExercise())

        expect(screen.queryByText(/ kg … /)).toBeNull()
        expect(screen.queryByText('= last')).toBeNull()
    })

    it('shows no hint or tag on a plyometric card', () => {
        renderCard(makeGymExercise({
            name: 'Tuck Jumps', exercise_type: 'plyometric', default_sets: 2, default_reps: 10, default_weight_kg: null,
            ...lastDone(2, 10, null),
        }))

        expect(screen.queryByText(/Next:/)).toBeNull()
        expect(screen.queryByText('= last')).toBeNull()
    })

    it('shows no hint or tag on a time card', () => {
        renderCard(makeGymExercise({ ...plank, ...lastDone(2, null, null, 20) }))

        expect(screen.queryByText(/Next:|kg …/)).toBeNull()
        expect(screen.queryByText('= last')).toBeNull()
    })
})
```

- [ ] **Step 2: Run them to verify they fail**

Run: `npx vitest run src/app/gym/exercise-card.test.tsx`
Expected: FAIL. The tests that look for hint text or tags fail with "Unable to find an element with the text: 4 × 86 kg … 8 × 76 kg" and similar. The "shows no hint" and "does not print" tests already pass.

- [ ] **Step 3: Create `src/app/gym/progression-hint.tsx`**

```tsx
import { TrendingUp } from 'lucide-react'
import {
    compareToLast,
    formatComparison,
    formatSuggestion,
    repRangeFor,
    suggestProgression,
} from '@/utils/gym/progression'
import type { GymExercise } from './page'

interface ProgressionHintProps {
    exercise: GymExercise
    /** The card's current Reps field, as typed. */
    reps: string
    /** The card's current kg field, as typed. */
    weightKg: string
}

/**
 * One line under a weighted card's fields: the smallest whole-number set
 * that beats the last session, and a live tag comparing what is typed now
 * with it. Spec §3.4–3.6 and §5. Plyometric, time and never-done cards get
 * nothing.
 */
export function ProgressionHint({ exercise: ex, reps, weightKg }: ProgressionHintProps) {
    if (ex.exercise_type !== 'sets_reps_kg') return null

    const last = { reps: ex.last_reps, weight_kg: ex.last_weight_kg }
    const suggestion = suggestProgression(last, repRangeFor(ex.default_reps, ex.last_reps))
    if (!suggestion) return null

    const comparison = compareToLast(last, reps, weightKg)

    return (
        <div className="gym-progress">
            <span className="gym-progress-hint">
                <TrendingUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                {formatSuggestion(suggestion)}
            </span>
            {/* The live region stays mounted so screen readers hear each change. */}
            <span className="gym-tag-slot" aria-live="polite">
                {comparison && (
                    <span className={`gym-tag gym-tag-${comparison.status}`}>
                        {formatComparison(comparison)}
                    </span>
                )}
            </span>
        </div>
    )
}
```

No `'use client'` is needed: the component has no hooks and is only rendered by the client `ExerciseCard`.

- [ ] **Step 4: Render it in the card**

In `src/app/gym/exercise-card.tsx`, add to the imports, after `import { nextDurationSeconds } from '@/utils/gym/progression'`:

```tsx
import { ProgressionHint } from './progression-hint'
```

Then replace the kg block:

```tsx
                        {ex.exercise_type === 'sets_reps_kg' && (
                            <div className="gym-field">
                                <label className="gym-field-label">kg</label>
                                <input
                                    id={`gym-${ex.id}-kg`}
                                    type="number"
                                    inputMode="decimal"
                                    min="0"
                                    step="0.5"
                                    className="gym-input"
                                    value={fields.weight_kg}
                                    onChange={setField('weight_kg')}
                                />
                            </div>
                        )}
```

with:

```tsx
                        {ex.exercise_type === 'sets_reps_kg' && (
                            <>
                                <div className="gym-field">
                                    <label className="gym-field-label">kg</label>
                                    <input
                                        id={`gym-${ex.id}-kg`}
                                        type="number"
                                        inputMode="decimal"
                                        min="0"
                                        step="0.5"
                                        className="gym-input"
                                        value={fields.weight_kg}
                                        onChange={setField('weight_kg')}
                                    />
                                </div>
                                <ProgressionHint exercise={ex} reps={fields.reps} weightKg={fields.weight_kg} />
                            </>
                        )}
```

The hint sits inside `.gym-fields`, a wrapping flex row, and takes a full row of its own (`flex-basis: 100%` below). That puts it directly under the inputs, 0.6 rem below them, rather than at the card's 1 rem gap.

- [ ] **Step 5: Add the styles**

In `src/app/globals.css`, directly after this rule:

```css
.gym-input:focus {
  border-color: oklch(0.65 0.2 265 / 70%);
  background: oklch(1 0 0 / 8%);
}
```

insert:

```css

/* Progression hint: one full-width row under a weighted card's fields.
   When it wraps at 360 px, the tag drops to its own row, still right-aligned. */
.gym-progress {
  flex-basis: 100%;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.35rem 0.5rem;
  font-size: 0.75rem;
  color: var(--muted-foreground);
}
.gym-progress-hint {
  display: inline-flex;
  align-items: center;
  gap: 0.35rem;
  min-width: 0;
}
.gym-tag-slot { margin-left: auto; }
.gym-tag {
  display: inline-flex;
  align-items: center;
  padding: 0.15rem 0.5rem;
  border-radius: 9999px;
  font-size: 0.7rem;
  font-weight: 700;
  white-space: nowrap;
  font-variant-numeric: tabular-nums;
}
/* Up shares the saved "Done!" button's green. Down is muted grey, never red. */
.gym-tag-up   { background: oklch(0.5 0.18 145 / 25%); color: oklch(0.82 0.16 145); }
.gym-tag-same { background: oklch(1 0 0 / 8%); color: var(--muted-foreground); }
.gym-tag-down { background: oklch(1 0 0 / 5%); color: oklch(0.68 0 0); }
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run src/app/gym`
Expected: PASS, every test in `exercise-card.test.tsx` and `GymWorkout.test.tsx`.

Run: `npx tsc --noEmit` and `npx eslint src/app/gym`
Expected: no errors.

- [ ] **Step 7: Commit**

```bash
git add src/app/gym/progression-hint.tsx src/app/gym/exercise-card.tsx src/app/gym/exercise-card.test.tsx src/app/globals.css
git commit -m "feat(gym): progression hint and live tag on weighted cards" -m "One line under the reps and kg: the smallest whole-number set at each end of the rep range that beats the last session's Wathen 1RM, or the next rep / first kg on a 0 kg exercise, with a live up/same/down tag." -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"
```

---

### Task 6: Verify the whole branch

**Files:** none changed, unless a check fails. A fix gets its own commit naming the check it fixes.

- [ ] **Step 1: Replay the database from scratch**

Run: `docker ps` (expect the `*_Sport-tracker` containers), then `npx supabase db reset`.
Expected: clean replay and seed.

- [ ] **Step 2: Lint, typecheck, test**

Run: `npm run lint`, then `npm run typecheck`, then `npm run test`.
Expected: all three pass. In the test output, `plyometric-migration.test.ts`, `ownership-rls.test.ts` and `planner/agent/inputs.test.ts` must show as run, not skipped.

- [ ] **Step 3: Production build**

Make sure no `next dev` is running (the two fight over `.next`), then run `npm run build`.
Expected: success. This is the only check that exercises the Server-to-Client prop boundary (`page.tsx` passing `GymExercise[]` to `GymWorkout`); vitest cannot.

- [ ] **Step 4: Browser check at 360 px**

1. Run `npm run dev:local` in the background.
2. With the Chrome DevTools MCP tools:
   - `new_page` → `http://localhost:3000/login`.
   - `emulate` with a 360×740 mobile viewport. Not `resize_page`: it leaves `window.innerWidth` at desktop width.
   - Sign in as `ada@arena.test` / `password123!`, open `/gym` and press **Skip warmup**.
3. The first three cards are three of the five showcase exercises, in shuffled order. Check each against this table:

   | Card | Fields | Hint line |
   |---|---|---|
   | Squats | 3 / 6 / 80 | `4 × 86 kg … 8 × 76 kg` with `= last` on the right |
   | Lunges | 3 / 10 / 0 | `Next: 11 reps` with `= last` |
   | Bulgarian Split Squat | 3 / 12 / 0 | `Next: 8 × 1 kg` with `= last` |
   | Plank | Sets 2, Seconds **21**, timer reads 0:21 | none |
   | Tuck Jumps | `Plyo` badge, Sets 2, Reps 10, no kg field | none |

4. Press **Mark Complete** on cards to rotate the other showcase cards into view. This writes local rows only.
5. On Squats, change Reps to 7: the tag reads `▲ +3.1%` in green. Change kg to 78 with Reps 6: it reads `▼ −2.5%` in grey.
6. Run `evaluate_script` with `() => [window.innerWidth, document.documentElement.scrollWidth]`. Expected: `[360, 360]`, meaning no horizontal overflow.
7. Take a screenshot of each showcase card for the report.
8. Stop the dev server. Run `npx supabase db reset` to discard the rows the check wrote.

If `new_page` refuses because the profile is locked, an orphaned `chrome-devtools-mcp` process holds it. Kill it and retry.

- [ ] **Step 5: roborev**

Run: `node .claude/hooks/roborev-open-findings.mjs`
Expected: no open failing review for this repository. If there are any, list them in the report and **stop**. `/roborev-fix` is user-invoked, and an agent must never trigger it.

- [ ] **Step 6: Report**

Report to the owner:
- the commit list;
- test counts;
- the build result;
- the screenshots;
- the roborev state.

Do not open a PR, push, or merge without the owner asking.

---

### Task 7: Production deploy (owner-started only, NOT part of agent execution)

The order matters (spec §8). Today's card renders every type that isn't `sets_reps_kg` as a time exercise, so the code must be live before the migration.

1. The owner merges the PR, and Vercel deploys the app. Until the migration lands, nothing is plyometric and every card behaves as before.
2. Then the AGENTS.md approval sequence:
   - first have the owner run, in the dashboard's SQL editor, `SELECT conname, pg_get_constraintdef(oid) FROM pg_constraint WHERE conrelid = 'public.gym_exercises'::regclass;`. Expect exactly one CHECK, and expect it to be on `exercise_type`. The migration drops every CHECK that mentions `exercise_type`, so a second one would be dropped silently;
   - show the owner the full SQL of `20261011000000_gym_plyometric_type.sql`;
   - run `npx supabase migration list --linked` and `npx supabase db push --dry-run`;
   - **ask, and wait for an explicit yes**;
   - only then run `SUPABASE_DEPLOY_APPROVED=1 npx supabase db push`;
   - confirm with `npx supabase migration list --linked`.
3. The migration's own guard fails the push if any of the eight names is missing in production. If it passes, the owner can confirm in the dashboard's SQL editor with `SELECT name FROM public.gym_exercises WHERE exercise_type = 'plyometric' ORDER BY name;`. Expect eight rows. Then open `/gym` and look for the `Plyo` badges.
4. Rollback caveat: once the migration is applied, rolling the Vercel deployment back past this merge brings back old code on new data. The eight drills would render as Seconds cards and save sets only. Roll forward instead. Also confirm in the Supabase dashboard that no GitHub integration applies migrations automatically on merge, since the order in step 1 depends on that.
5. Optional read-only data check (dashboard): `SELECT e.name, count(*) FROM gym_logs l JOIN gym_exercises e ON e.id = l.exercise_id WHERE e.exercise_type = 'sets_reps_kg' AND l.weight_kg IS NULL AND l.reps IS NOT NULL GROUP BY 1;`. Rows here are weighted logs saved with an empty kg field. After this branch they prefill as 0 kg and climb reps.
