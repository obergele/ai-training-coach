# Feature Run: New scheduling logic for Weekly Planner

- **Date**: 2026-07-11
- **Type**: feature
- **Result**: approved (all non-blocking improvements addressed post-review)
- **Iterations**: 1 review cycle (approve)

## Input

Feature request: [docs/ai/feature-requests/2026-07-11-weekly-planner-logic.md](../feature-requests/2026-07-11-weekly-planner-logic.md)

Replace the Weekly Planner's "first available slot" scheduling with smarter, history-driven placement: pick the best time per exercise (most common historical time), derive each exercise's usual length from history in 30-minute steps, plan around rest days, avoid stacking multiple "heavy" exercises on one day, and let the user choose whether the plan starts today or tomorrow — all while keeping Google Calendar conflict-free.

## Agent Outputs

### Planner
Scope assessed as **medium** (~7 source files + 1 single-column migration; under the split threshold). Recommended a **deterministic pure algorithm over the AI-assist option** the request floated (faster, free, offline, testable, no new dependency/secret) and flagged the AI path as a larger separate design if the human gate preferred it. Reused `sessions.load`/`duration_minutes` (already captured) instead of new data. Flagged the heaviness threshold as a genuine tunable design decision, backward-compat of the existing `schedule.ts` tests as a hard constraint, and the tomorrow-start Google busy-window edge as top risks.

### Test Writer
Wrote 25 failing tests (21 red, 4 green as regression guards) across four focused, co-located files, following the repo's existing `schedule.test.ts` "contract under test (not yet implemented)" convention:
- `src/utils/planner/schedule-duration.test.ts` (11) — `preferredDurationMinutes` rounding/floor/per-activity/null, and per-exercise duration in calendar placement + packing without overlap.
- `src/utils/planner/schedule-preferred-time.test.ts` (7) — anchored `findFreeStart` (nearest-free-to-preference; earliest when omitted) and most-common-time placement in `buildWeeklySchedule`.
- `src/utils/planner/schedule-heaviness.test.ts` (3) — one-heavy-per-day, heavy+light co-location allowed, heavy-day spacing ≥2 days.
- `src/app/plan/weekly-planner-start-choice.test.tsx` (4) — Today/Tomorrow toggle default/selection, display-window shift, and the `'tomorrow'` argument threaded to `onScheduleWithGoogleAction` (installs jsdom pointer/scroll shims to drive the Radix Select).

Confirmed every new file failed for the right reason (missing export / earliest-slot vs preferred / same-day heavy / missing toggle) and the three existing suites stayed green.

### Builder
Implemented against the plan and tests in one pass (all checks green on iteration 1):
- `schedule.ts` — extended `HistorySession` (`duration_minutes`, `load`) and `PlannedSlot` (`durationMinutes`); added `preferredDurationMinutes` + internal `meanLoad`; added a `preferredTime` anchor to `findFreeStart`; rewrote `buildWeeklySchedule` with heavy-first stable ordering, per-day heaviness tracking, one-heavy-per-day (hard) + adjacent-heavy-day spacing (soft), and per-exercise duration in placement/busy accounting.
- `page.tsx` / `google-actions.ts` — history selects now include `duration_minutes, load`.
- `google-actions.ts` — `scheduleWithGoogle(efforts, start)` computes a TZ-aware `weekStart`; generalized busy fetch to an explicit `[rangeStart, rangeEnd)` window; `pushPlanToGoogle` uses each row's own `duration_minutes` and verifies against the calendar over the plan's actual date span.
- `persist-plan.ts` — writes `duration_minutes` per row.
- `weekly-planner.tsx` — Today/Tomorrow toggle (`aria-pressed`, 44px targets) threaded into both scheduling paths and the display window.
- New migration `planned_sessions.duration_minutes` (nullable, checked; covered by existing RLS).

No AI/API and no new dependency. 85 tests / lint (0 errors) / build all passed on iteration 1.

### Reviewer
**Approve** (no blocking issues). Verified every acceptance criterion against the diff. Corrected a diff-hygiene problem: the Builder's edit had flipped `page.tsx` LF→CRLF (a 160-line noise diff); restored to LF so the change is 2 lines. Non-blocking items raised and **all subsequently addressed**:
1. Heaviness was ranked only against the *requested* activities → made it a stable per-activity property ranked over the full history.
2. Redundant-looking `?? undefined` on the duration → normalized once into a named `historyDuration`.
3. Undocumented defensive relax branch in the placement loop → commented (unreachable for validated input).
4. ±1-day-only soft spacing → documented as an intentional soft preference.
5. Magic heaviness constants → doc comment tied to the `sessions.load` scale.

Test gaps noted (not blocking, consistent with repo convention): server actions (`scheduleWithGoogle` start param, push per-row duration/window) have no automated coverage; the duration-exceeds-timeframe → `unplaceable` branch is untested. Security/data: clean — nullable checked column on an RLS-protected table, auth verified in actions, client payload still re-validated on push, no service-role use, no sensitive logging.

## Files Changed

- `supabase/migrations/20260711020000_planned_sessions_duration.sql` (new) — `planned_sessions.duration_minutes`
- `src/utils/planner/schedule.ts` (modified) — per-exercise duration, most-common-time anchoring, heavy/light classification + heavy-day rules
- `src/utils/planner/schedule-duration.test.ts` (new, 11 tests)
- `src/utils/planner/schedule-preferred-time.test.ts` (new, 7 tests)
- `src/utils/planner/schedule-heaviness.test.ts` (new, 3 tests)
- `src/app/plan/google-actions.ts` (modified) — `start` param, plan-range busy window, per-row duration
- `src/app/plan/page.tsx` (modified) — history select fields
- `src/app/plan/persist-plan.ts` (modified) — persist `duration_minutes`
- `src/app/plan/weekly-planner.tsx` (modified) — Today/Tomorrow toggle + threading
- `src/app/plan/weekly-planner-start-choice.test.tsx` (new, 4 tests)

## Notes

- **Resolved a deferred follow-up from the prior Google run**: `pushPlanToGoogle`'s conflict re-check window is no longer a fixed `today..today+7` — it's now derived from the actual date range of the plan rows, which also correctly covers tomorrow-start plans (was tracked follow-up #2 in `2026-07-11_feature_weekly-planner-google.md`).
- **AI-assist path deliberately not taken.** The request offered AI as a fallback "if too hard to hard-code"; the deterministic algorithm covers every requirement, is unit-tested, adds no dependency/secret, and keeps scheduling fast/offline.
- **Heaviness is a tunable heuristic** (`HEAVY_LOAD_RATIO = 0.75`, `HEAVY_LOAD_FLOOR = 50`) over `sessions.load`; the tests assert placement behavior, not the constants, so they can be tuned against real data without breaking tests.
- **Not verified against real Google APIs / a live browser** (no OAuth credentials or running Supabase in this environment). A human should smoke-test connect → schedule (tomorrow) → push and confirm the toggle on a real mobile viewport before shipping.
- **Deferred, tracked follow-ups** (not blocking): server actions and route handlers remain untested (repo convention); the per-exercise-duration-exceeds-timeframe `unplaceable` branch is untested; per-weekday time preference was intentionally simplified to one most-common time per exercise.
