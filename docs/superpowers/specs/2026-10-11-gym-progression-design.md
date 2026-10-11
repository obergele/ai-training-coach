# Gym progression hints

- **Date**: 2026-10-11
- **Branch**: `gym-progression`, based on `main` at `f042646`
- **Status**: approved by the owner on 2026-10-11; implemented on branch `gym-progression`

## 1. Scope

Three changes to the `/gym` exercise cards, plus one small schema change to support them:

1. **Weighted exercises** (`sets_reps_kg`) show one line under the fields: a suggestion
   for how to beat the previous session's estimated one-rep max (1RM), and a live tag
   saying whether the reps and kg currently typed beat it.
2. **Time exercises** (`sets_time`) prefill the Seconds field with the previous duration
   plus 5%.
3. **Plyometric exercises** become their own `exercise_type`, with no weight field and no
   progression.

The purpose is motivational: small, concrete, whole-number targets for the next set.

Nothing else depends on this feature, and it depends only on code already on `main`.

## 2. Decisions

All made by the owner during brainstorming on 2026-10-11.

| Question | Decision |
|---|---|
| Estimation formula | Wathen |
| Baseline to beat | The **last session's** log for that exercise, not the best ever |
| Rep ranges | 4–8, 8–12 and 12–20, picked from `gym_exercises.default_reps` |
| Range boundaries | A default of 8 belongs to 4–8 and a default of 12 to 8–12 |
| Suggestion granularity | Whole reps and whole kg only; the smallest improvement at each end of the range |
| Plyometric drills | A new `exercise_type = 'plyometric'`: reps carry over, no weight, no progression |
| 0 kg `sets_reps_kg` exercises | +1 rep per session up to the top of the range, then range minimum × 1 kg |
| Time exercises | Prefill round(last × 1.05), but never less than last + 1 s |
| Suggestion interaction | Read-only text, not tappable |
| 1RM on the card | **Not shown.** The weighted tag shows the change as a percentage instead |
| Previous session on the card | **Not shown as text.** The fields prefill with it; the tag sits on the hint line |

## 3. Rules

All of these live in `src/utils/gym/progression.ts` as pure functions (§6).

### 3.1 Wathen

```
1RM(w, r) = 100·w / (48.8 + 53.8·e^(−0.075·r))
```

`w` is kg lifted and `r` is reps per set. The number of sets is ignored. Reference values
of the rep factor `f(r) = 1RM(1, r)`: f(4) = 1.1280, f(6) = 1.2033, f(8) = 1.2767,
f(10) = 1.3475, f(12) = 1.4150 and f(20) = 1.6446.

### 3.2 Baseline

The baseline is the exercise's most recent `gym_logs` row. The page already computes it
(`last_reps`, `last_weight_kg` on `GymExercise`).

- A baseline exists only if `last_reps` is an integer ≥ 1.
- `last_weight_kg = null` is treated as 0 kg.
- With no baseline, the card shows no hint line (so no tag either), and looks the way it
  does today.

### 3.3 Rep range

| `default_reps` | Range |
|---|---|
| ≤ 8 | 4–8 |
| 9–12 | 8–12 |
| ≥ 13 | 12–20 |
| null | Use the same table with `last_reps` instead |

If both `default_reps` and `last_reps` are null there is no range. That case has no
baseline either, so the card shows nothing (§3.2).

### 3.4 Suggestion when the baseline weight is > 0

Let `P = 1RM(last_weight_kg, last_reps)`. For each end `r` of the range (`rMin`, `rMax`),
the suggested weight is the **smallest integer kg `w` with `1RM(w, r) > P`**, strictly
greater.

A floating-point hazard needs explicit handling. When `r` equals `last_reps`, `P / f(r)`
is mathematically exactly `last_weight_kg`, and in floating point it can land a hair
either side. The algorithm must not depend on which side:

```
w = max(0, floor(P / f(r)))
while 1RM(w, r) <= P + 1e-6: w += 1
```

The hint reads `rMin × w(rMin) kg … rMax × w(rMax) kg`. Verified examples:

| Last log | Range | Hint |
|---|---|---|
| Squats 6 × 80 | 4–8 | 4 × 86 kg … 8 × 76 kg |
| Leg Press 10 × 130 | 8–12 | 8 × 138 kg … 12 × 124 kg |
| Calf Raises 10 × 160 | 8–12 | 8 × 169 kg … 12 × 153 kg |
| Med Ball Sit-Ups 10 × 3 | 8–12 | 8 × 4 kg … 12 × 3 kg |
| Russian Twist 20 × 9 | 12–20 | 12 × 11 kg … 20 × 10 kg |
| (any) 8 × 1 | 8–12 | 8 × 2 kg … 12 × 1 kg |

The higher-rep end can suggest less weight than was last lifted (Squats: 8 × 76 after
6 × 80). That is correct under the formula and intended.

The last log's reps can fall outside the range, for example 15 reps on an exercise whose
default is 10. The rule above still applies unchanged.

### 3.5 Suggestion when the baseline weight is 0

This applies only to `sets_reps_kg` exercises; plyometric exercises never get a suggestion.

- `last_reps < rMax`: the hint is **`Next: (last_reps + 1) reps`**, at 0 kg. That includes
  a `last_reps` below `rMin`.
- `last_reps ≥ rMax`: the hint is **`Next: rMin × 1 kg`**.

Once 1 kg has been logged, §3.4 takes over.

### 3.6 Live tag

The tag recalculates from the current Reps and kg fields on every change.

**Input validity:**
- Reps are valid when the trimmed field is non-empty and parses to an integer ≥ 1.
- kg is valid when the trimmed field is non-empty and parses to a finite number ≥ 0.
- If either is invalid, or there is no baseline, there is no tag.

**Weighted baseline (> 0 kg).** Let `C = 1RM(kg, reps)` and `Δ = (C − P) / P × 100`.

| Condition | Tag |
|---|---|
| `C > P + 1e-6` | **up**: `▲ +3.1%` |
| `abs(C − P) ≤ 1e-6` | **same**: `= last` |
| `C < P − 1e-6` | **down**: `▼ −2.5%` |

- The percentage has one decimal place.
- A non-zero change never displays as `0.0%`: an up or down whose magnitude rounds to 0.0
  shows as `0.1%`.
- Examples against 6 × 80: 7 × 80 shows `▲ +3.1%`; 6 × 78 shows `▼ −2.5%`.

**0 kg baseline.**

| Condition | Tag |
|---|---|
| `kg > 0` | **up**: `▲ +2 kg`. The literal kg added, to the column's two decimals with trailing zeros dropped (`▲ +2.5 kg`, `▲ +0.03 kg`). Floored at `0.01` so an up never reads `+0 kg`; the `0.1` floor above is for percentages only. |
| `kg = 0`, `reps > last_reps` | **up**: `▲ +1 rep` / `▲ +3 reps` |
| `kg = 0`, `reps = last_reps` | **same**: `= last` |
| `kg = 0`, `reps < last_reps` | **down**: `▼ −1 rep` / `▼ −2 reps` |

The fields prefill with the last session's values, using the same NULL-as-0 kg rule as the baseline (§3.2), so every weighted card with a baseline opens on `= last`. A never-done card prefills its defaults and has no tag.

### 3.7 Plyometric

- The card shows Sets and Reps, with no kg field.
- Sets and reps prefill exactly as today (last log, else defaults).
- No hint line and no tag.
- Logs are saved with `weight_kg = NULL`, as `home_logs` does for `sets_reps`. Old logs of
  these exercises keep their stored 0, which is harmless.

### 3.8 Time

The Seconds field prefills with `nextDurationSeconds(last_duration_seconds,
default_duration_seconds)`:

- If `last ≥ 1`: `max(last + 1, round(last × 1.05))`. Examples: 20 → 21, 40 → 42,
  300 → 315, 10 → 11, 8 → 9.
- Otherwise: `default_duration_seconds`, unchanged.

The value is only a prefill; whatever the owner saves is what gets logged. `CardTimer`
already reads the field, so the countdown follows automatically. Time exercises get no tag
and no hint.

After a completion the queue updates `last_duration_seconds`, so an exercise that comes
round again in the same visit prefills another 5% higher. This is consistent and intended.

## 4. Data

`gym_logs` does not change.

### 4.1 Migration `20261011000000_gym_plyometric_type.sql`

Idempotent, like every migration here. The header comment states the RLS intent: unchanged.
No table is created, `gym_exercises` keeps its single authenticated-SELECT policy, and
`gym_logs` keeps its four ownership policies.

1. **`ALTER TABLE public.gym_exercises ADD COLUMN IF NOT EXISTS active BOOLEAN NOT NULL DEFAULT true;`**
   This repairs known drift: the column exists in production but in no migration. It is a
   no-op on production. Locally it is required, because `/gym` filters on `active`.
   Without it PostgREST returns an error, the page renders zero cards, and this feature
   cannot be checked in a browser.
2. **Widen the `exercise_type` CHECK.** Production's table was created by hand from the
   original SQL, so the migration must not depend on the constraint's name. A `DO` block
   drops every CHECK constraint on `public.gym_exercises` whose
   `pg_get_constraintdef(oid)` mentions `exercise_type`. The migration then adds
   `gym_exercises_exercise_type_check CHECK (exercise_type IN ('sets_reps_kg', 'sets_time', 'plyometric'))`.
3. **Re-type the plyometric exercises:**
   `UPDATE public.gym_exercises SET exercise_type = 'plyometric', default_weight_kg = NULL WHERE name IN (...)`
   for exactly these 8 names, confirmed by the owner against production:
   - Tuck Jumps
   - 180-Degree Jumps
   - Mountain Climbers
   - Forward Jump to High Jump
   - Drop Squats
   - Back Leg Elevated SL Jumps
   - Lateral Jump to SL Hop
   - Half-Kneel to SL Hop
4. **Fail loudly on a name mismatch.** A misspelt name in an `UPDATE ... WHERE name IN`
   matches nothing without any error. A `DO` block therefore raises an exception unless
   all 8 names exist and all 8 rows now have `exercise_type = 'plyometric'`.

Patrick Step, Poliquin Step and Peterson Step are deliberately not in the list. If they
are active they stay `sets_reps_kg` and follow §3.5.

### 4.2 Code that reads `exercise_type`

| Location | Change |
|---|---|
| `src/app/gym/page.tsx`, `GymExercise.exercise_type` | Union gains `'plyometric'` |
| `src/utils/planner/agent/types.ts`, `GymLogInput.exercise_type` | Union gains `'plyometric'`. `brief.ts`'s `topSet` already prints `2×10` when `weight_kg` is null, so new plyometric logs read correctly and old ones still print `@ 0 kg` as they do today. |
| `src/utils/gym/rotation.ts` | Type-agnostic, no change |

### 4.3 Local seed

`supabase/seed.sql` gains `gym_logs` rows for Ada (`11111111-1111-4111-8111-111111111111`).
Their purpose is to show every card state on a local reset:

| State | Seeded log |
|---|---|
| Weighted | Squats 3 × 6 × 80 kg |
| 0 kg, climbing reps | Lunges 3 × 10 × 0 kg |
| 0 kg at the range top, so the hint is 1 kg | Bulgarian Split Squat 3 × 12 × 0 kg |
| Time +5% | Plank 2 × 20 s |
| Plyometric | Tuck Jumps 2 × 10, `weight_kg` NULL |

The rotation shows never-done exercises first. So every other exercise also gets a log at
its defaults, and the timestamps are arranged so the showcase rows are the oldest:
`CURRENT_DATE - 10` for the showcase and `CURRENT_DATE - 1` for the rest. Both are under
the two-week shuffle threshold, so the showcase cards come up first. Dates are relative to
`CURRENT_DATE`, following the seed's existing convention.

## 5. UI

The card layout at 360 px:

```
┌────────────────────────────────────────┐
│ ① Squats                  [🏋 Weights] │
│   Last done: 4 Oct                     │
│                                        │
│   SETS       REPS       KG             │
│  [  3  ]   [  6  ]   [  80 ]           │
│                                        │
│  ↗ 4 × 86 kg  …  8 × 76 kg   [ = last ]│  ← hint + live tag
│                                        │
│ [          ✓ Mark Complete           ] │
└────────────────────────────────────────┘
```

The card has one new line. The previous session's reps and kg are not shown as text; the
fields already prefill with them, and the tag compares against them.

- **Hint line:** lucide `TrendingUp` icon followed by the §3.4 or §3.5 text. Read-only.
- **Tag:** right-aligned on the hint line, a small pill with `aria-live="polite"`.

  | State | Colour |
  |---|---|
  | Up | Green, the same hue as the saved "Done!" button (`oklch(0.5 0.18 145)`) |
  | Same | Neutral grey |
  | Down | Muted grey, **never red**, because the feature is motivational |

- **0 kg variants:** `↗ Next: 11 reps [= last]` after 10 × 0 kg, and
  `↗ Next: 8 × 1 kg [= last]` after 12 × 0 kg.
- **Plyometric card:** a badge reading `Plyo` with lucide `Zap`, then the Sets and Reps
  fields. No hint line.
- **Time card:** looks the same as today, with the prefilled value.
- **Mobile:** the hint line wraps rather than overflowing; when it wraps, the tag drops to
  its own row, still right-aligned. Text is about 0.75 rem, matching `.gym-card-last`. The
  longest realistic line, `8 × 138 kg … 12 × 124 kg` plus the icon and a `▼ −12.5%` tag,
  is about 260 px against roughly 300 px of card content width at a 360 px viewport.
- **Styling:** new classes in `src/app/globals.css` next to the existing `.gym-*` block
  (`.gym-progress`, `.gym-tag`, `.gym-tag-up`, `.gym-tag-same`, `.gym-tag-down`).

## 6. Code structure

| File | Status | Responsibility |
|---|---|---|
| `src/utils/gym/progression.ts` | new | `wathen1RM`, `repRangeFor`, `suggestProgression`, `compareToLast`, `nextDurationSeconds`. Pure: no React, no Supabase. |
| `src/utils/gym/progression.test.ts` | new | Unit tests (§7) |
| `src/app/gym/exercise-card.tsx` | new | `ExerciseCard`, `CardFields`, `makeDefaultFields` and `CARD_ACCENT_COLORS`, moved out of `GymWorkout.tsx`. Gains the plyometric layout and the §3.8 prefill. |
| `src/app/gym/progression-hint.tsx` | new | Display only. Takes the exercise and the current fields, renders the hint line with its tag. |
| `src/app/gym/exercise-card.test.tsx` | new | Component tests (§7) |
| `src/app/gym/GymWorkout.tsx` | changed | Imports the card. In `handleComplete`, reps are sent for both `sets_reps_kg` and `plyometric`, and `weight_kg` only for `sets_reps_kg`. |
| `src/app/gym/page.tsx` | changed | Type union (§4.2) |
| `src/utils/planner/agent/types.ts` | changed | Type union (§4.2) |
| `src/app/globals.css` | changed | §5 styles |
| `supabase/migrations/20261011000000_gym_plyometric_type.sql` | new | §4.1 |
| `supabase/seed.sql` | changed | §4.3 |

`src/app/gym/actions.ts` does not change: `reps` and `weight_kg` are already optional.

`GymWorkout.tsx` is 402 lines today, over AGENTS.md's ~300-line split threshold. Moving the
card out brings it to roughly 230 lines, so the new UI lands in a file of its own instead
of growing an already oversized one.

Suggested return shapes for `progression.ts`; the plan may refine names but not semantics:

```ts
type RepRange = { min: number; max: number }

type Suggestion =
  | { kind: 'weighted'; low: { reps: number; kg: number }; high: { reps: number; kg: number } }
  | { kind: 'more-reps'; reps: number }   // §3.5, below the range top
  | { kind: 'add-weight'; reps: number; kg: 1 } // §3.5, at the range top

type Comparison =
  | { status: 'up' | 'same' | 'down'; unit: 'percent'; delta: number } // §3.6 weighted
  | { status: 'up' | 'same' | 'down'; unit: 'reps' | 'kg'; delta: number } // §3.6 0 kg
```

## 7. Testing

**Unit tests, `progression.test.ts`:**
- Every row of the §3.4 table.
- The §3.1 reference factors, to four decimals.
- Range boundaries: `default_reps` of 3, 8, 9, 12, 13 and 20, and null with a fallback to
  `last_reps`.
- The floating-point case: with `r = last_reps` the suggestion is exactly
  `last_weight_kg + 1` for several weights, and never `last_weight_kg`.
- §3.5: climbing, below `rMin`, exactly at `rMax`, above `rMax`.
- §3.6:
  - Every tag state for both baseline kinds.
  - Invalid input: empty fields, `0` reps, fractional reps, negative kg.
  - The `0.1%` floor.
- §3.8: 8 → 9, 10 → 11, 20 → 21, 300 → 315, and null → the default.

**Component tests, `exercise-card.test.tsx`**, following the `src/app/arena/*.test.tsx` pattern:
- A weighted card renders the hint line, and no `Last … kg` text. Typing reps and kg
  flips the tag through up, same and down.
- A 0 kg card renders `Next: … reps` and the 1 kg variant.
- A plyometric card has no kg input and no hint line.
- A time card's Seconds input is prefilled at +5%.
- A never-done card renders no hint line or tag.

**Integration test against the local stack**, self-skipping when it is unreachable, like
`src/utils/ownership-rls.test.ts`. After a reset:
- the 8 names have `exercise_type = 'plyometric'`;
- inserting an unknown `exercise_type` is rejected by the CHECK;
- `gym_exercises.active` exists.

**Gates:**
- `npx supabase db reset` replays every migration cleanly.
- `npm run lint`, `npm run test` and a real `npm run build`. vitest does not exercise the
  Server-to-Client prop boundary.

**Browser check:**
- Run against the local stack with `npm run dev:local`, signed in as Ada, mobile viewport
  (360 px) first.
- Each §4.3 showcase card shows the right state.
- Typing flips the tag.
- No horizontal overflow.

## 8. Deploy order

Today's card renders every type that isn't `sets_reps_kg` as a time exercise. If the
migration reached production before the new code, the 8 plyometric cards would show a
Seconds field. So:

1. **Ship the app code first.** It handles all three types; until the migration lands,
   nothing is plyometric and the cards behave as today.
2. **Then the migration**, through the AGENTS.md approval sequence: local reset, show the
   SQL, `migration list --linked`, `db push --dry-run`, then an explicit yes from the owner
   before the push.
3. **Confirm in production** that exactly 8 rows have `exercise_type = 'plyometric'`. The
   §4.1 step 4 guard should make this redundant; check it anyway.

## 9. Out of scope

- Any tag or hint on time exercises beyond the prefill.
- Best-ever / PR tracking, or a rolling baseline window.
- Equipment-specific weight steps (plates, dumbbell pairs). Suggestions always use 1 kg.
- Per-set logging. `gym_logs` keeps one reps/kg pair per exercise per session.
- Tappable suggestions.
- `home_exercises` / `/home`.
- Changing an exercise's type from inside the app.
