# Feature Run: Home Workout page

- **Date**: 2026-07-16
- **Type**: feature
- **Result**: approved
- **Iterations**: 1 review cycle (approve on first review)

## Input

Feature request: [docs/ai/feature-requests/2026-07-15-home-workout.md](../feature-requests/2026-07-15-home-workout.md)

Split workout entry into two flows: keep the existing Gym page and add a bodyweight Home Workout that can be done at home. A new selector page offers both; the home page shows three always-randomized exercise cards (re-drawn every time one is marked done, unlike the gym's staleness-based rotation), each with an openable physio-instruction note, logging completions to the database.

## Agent Outputs

### Planner
Proposed a `/workout` selector page linked from the bottom nav (replacing the direct Gym tab) plus `/workout/home` mirroring the gym page trio (server page → server action → client card component). Chose **new tables** (`home_exercises`, `home_logs`) over extending the gym tables because sharing `gym_logs` would break the gym page's "logged today → hide warmup" check and force edits the request explicitly ruled out. Key decisions: initial random draw happens **server-side** (no hydration mismatch); the just-completed exercise is excluded from the next draw only when the pool can still fill 3 cards; rep-range prescriptions ("10-12") seed the lower bound with the full range kept in the instructions text; `CardTimer`/`playDing` extracted from GymWorkout as a shared component (behavior-neutral, sanctioned touch of an out-of-scope file). Flagged pre-existing schema drift: `gym_exercises.active` is queried by code but absent from migrations. Scope: medium (~9 files + 1 migration).

### Test Writer
22 failing tests across 4 files, written against explicit contracts before any implementation:
- `src/utils/workout/random.test.ts` (9) — `pickRandomExercises`: distinct draws, small/empty pools, non-mutation, exclusion rules, injectable-rng determinism, draw variety.
- `src/app/workout/home/home-workout.test.tsx` (7) — card rendering, empty state, prefill from defaults and last log, no kg field, seconds input for holds, `/side` indicator, instructions toggle.
- `src/app/workout/home/home-workout-complete.test.tsx` (6) — logs edited values, sends `duration_seconds` for holds, in-flight double-tap guard, deterministic full-redraw-with-exclusion (pool of 4), pool-of-exactly-3 fallback, error alert with no redraw.
- `src/components/bottom-nav.test.tsx` (6) — Workout entry replaces Gym, other entries kept, `aria-current` active state on `/workout`, `/workout/home`, `/gym`.

Notable testability contracts the Builder implemented: server action passed as an `onLogExerciseAction` prop (WeeklyPlanner convention, no Supabase mocks needed); cards as `<article>`s accessibly named by exercise; label/input association via `htmlFor`; `role="alert"` for save failures; kebab-case `home-workout.tsx` (AGENTS.md) instead of the planner's `HomeWorkout.tsx` sketch.

### Builder
Implemented per plan with zero deviations beyond the Test Writer's contracts. One migration (`home_exercises` + `home_logs`, ownership-based RLS, 12 seeded physio exercises), the randomization util, the shared card-timer extraction (verbatim move; GymWorkout's only diff is an import), the server action, the two new pages, the client component (redraws keyed by a `drawId` so repeated exercises remount fresh), bottom-nav update, and 4 small `home-*` CSS classes reusing the existing `gym-*` styles. **All checks passed on iteration 1**: 116/116 tests, lint 0 errors, build clean with both new routes.

### Reviewer
**Approve**, no blocking issues. All acceptance criteria verified against the diff; gym behavior confirmed untouched. Non-blocking items (tracked below): CRLF line-ending churn inflating the diff (incl. a content-free `docs/ai/HOW-TO-RUN.md` change to be reverted before commit), a low-likelihood cross-card completion race in local pool state, no Zod validation in the server action (matches the gym precedent but not AGENTS.md's letter), duplicated `LogHomeExerciseInput` type and `CARD_ACCENT_COLORS`, ignored `error` fields on the page's reads (gym-pattern parity), missing trailing newline in `globals.css`.

## Files Changed

- `supabase/migrations/20260716000000_home_exercises.sql` (new) — `home_exercises`, `home_logs`, RLS, seed of 12 exercises
- `src/utils/workout/random.ts` (new) + `random.test.ts` (new, 9 tests)
- `src/components/workout-card-timer.tsx` (new) — `CardTimer` + `playDing` extracted from GymWorkout
- `src/app/gym/GymWorkout.tsx` (modified) — import the shared timer; no behavior change
- `src/app/workout/page.tsx` (new) — Gym / Home Workout selector
- `src/app/workout/home/page.tsx` (new) — fetch, last-log merge, server-side initial draw
- `src/app/workout/home/home-workout.tsx` (new) — client component
- `src/app/workout/home/actions.ts` (new) — `logHomeExercise` server action
- `src/app/workout/home/home-workout.test.tsx` (new, 7 tests), `home-workout-complete.test.tsx` (new, 6 tests)
- `src/components/bottom-nav.tsx` (modified) — Workout entry, `aria-current`, nested-route matching
- `src/components/bottom-nav.test.tsx` (new, 6 tests)
- `src/app/globals.css` (modified) — 4 `home-*` classes appended

## Notes

- **Migration not yet applied to the live database** — `/workout/home` renders the empty state until it runs; logging fails with the error banner.
- The request's exercise content is two numbered physio lists (1–5 mobility, 1–7 rehab/strength); the pipeline seeded them as **one pool of 12** per the planner's stated assumption. If they were meant as separate A/B routines, a `group` column and draw change are needed.
- Deferred, tracked follow-ups from review (all non-blocking): Zod schema + CHECK constraints for log inputs; functional-update fix for the cross-card completion race; single-source the `LogHomeExerciseInput` type; consider `.gitattributes` to stop CRLF diff churn; `console.error` on the page's ignored Supabase read errors.
- Pre-existing drift still open: `gym_exercises.active` exists in the live DB but in no migration; `AGENTS.md`'s testing section still claims no test runner is configured though Vitest is fully set up.
- Mobile viewport verified structurally only; a human glance at `/workout` and `/workout/home` on a small screen remains per Definition of Done.
