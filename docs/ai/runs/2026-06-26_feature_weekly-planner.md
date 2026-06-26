# Feature Run: Weekly Planner

- **Date**: 2026-06-26
- **Type**: feature
- **Result**: approved
- **Iterations**: 1 review cycle (approved; non-blocking improvements #1 and #2 applied as a post-approval follow-up)

## Input

Feature request: [docs/ai/feature-requests/2026-06-26-weekly-planner.md](../feature-requests/2026-06-26-weekly-planner.md)

A new `/plan` page where the user lists desired training efforts (activity + count) for the next 7 days, then clicks **Schedule** to auto-generate an optimal plan based on history.

## Agent Outputs

### Planner
Restated goal; chose a single new `planned_sessions` table (ownership RLS) for persistence and a pure, testable scheduler util. Added a 7th bottom-nav item. Acceptance criteria, edge cases (0 / >7 efforts, no history, auth, empty/error states), and a history-bias heuristic (preferred weekday + time mode, one-per-activity-per-day, even fallback). Scope: small–medium, no split needed.

### Test Writer
Stood up the Vitest + jsdom harness (no runner previously existed): `vitest.config.ts`, `src/test/setup.ts`, `test`/`test:watch` scripts, dev deps. Wrote 16 failing unit tests across two focused files against the pure scheduler contract.
- `src/utils/planner/validate.test.ts` (6) — 0/>7/boundary validation.
- `src/utils/planner/schedule.test.ts` (10) — count totals, window bounds, distinct-day rule, weekday bias, time mode, determinism, isolation.

### Builder
Implemented the feature; 0 fix iterations. Pure scheduler `schedule.ts` (`buildWeeklySchedule`, `validateRequests`, `MAX_WEEKLY_EFFORTS`), migration, Server Actions (`savePlan` delete-then-insert, `clearPlan`), Server-Component page, client `weekly-planner.tsx`, nav edit. 16/16 tests pass; build passes; new files lint clean (repo-wide lint has pre-existing unrelated failures).

### Reviewer
Recommendation: **approve**. No blocking issues — all acceptance criteria met, RLS sound, mutations in Server Actions with error checks, no `any`, mobile-first. Non-blocking improvements raised:
1. Timezone-sensitive weekday bias (date-only strings parsed as UTC, read with local `getDay`).
2. `savePlan` trusts client `slots[]` — no server-side count cap / activity ownership check.
3. `activity_type_id` ownership not enforced on `planned_sessions`.
4. Zod not used for planner inputs.
5. Minor UX (NaN count, Clear also resets efforts).

## Files Changed

- `supabase/migrations/20260626000000_planned_sessions.sql` (new)
- `src/utils/planner/schedule.ts` (new)
- `src/utils/planner/schedule.test.ts` (new)
- `src/utils/planner/validate.test.ts` (new)
- `src/app/plan/page.tsx` (new)
- `src/app/plan/actions.ts` (new)
- `src/app/plan/weekly-planner.tsx` (new)
- `src/components/bottom-nav.tsx` (modified — added `/plan` nav item)
- `vitest.config.ts`, `src/test/setup.ts` (new — test harness)
- `package.json`, `package-lock.json` (modified — test deps + scripts)

## Notes

- No prior test runner existed; introducing Vitest/jsdom was sanctioned by `AGENTS.md` testing rules. `@vitejs/plugin-react` was omitted (peer-dep conflict with the existing babel/shadcn tree; not needed for the pure-TS unit tests).
- Repo-wide `npm run lint` fails on **pre-existing** errors in unrelated files; new files are clean. Not addressed (AGENTS.md forbids unrelated refactors).
- Migration not applied to a live DB during the pipeline — this is the human verify gate.
- Post-approval: reviewer improvements **#1 (timezone)** and **#2 (server-side validation in `savePlan`)** were applied as follow-up hardening. Improvements #3–#5 left as future work.
