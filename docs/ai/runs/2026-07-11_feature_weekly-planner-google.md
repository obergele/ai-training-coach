# Feature Run: Google Calendar for Weekly Planner

- **Date**: 2026-07-11
- **Type**: feature
- **Result**: approved
- **Iterations**: 2 review cycles (round 1: approve with changes; round 2: approve)

## Input

Feature request: [docs/ai/feature-requests/2026-07-11-weekly-planner-google.md](../feature-requests/2026-07-11-weekly-planner-google.md)

Add Google Calendar integration to the existing Weekly Planner (`/plan`): a user-configurable daily timeframe, conflict-aware scheduling against the user's real Google Calendar events, and a one-tap "Add to Google Calendar" approval step that inserts the approved plan as events.

## Agent Outputs

### Planner
Scope assessed as **large — needs splitting** (~13 files, new schema, new OAuth surface). Proposed three ordered sub-features (A: connect account, B: conflict-aware scheduling, C: push to calendar) but the pipeline proceeded through all three together in one pass at the user's direction. Flagged timezone correctness and refresh-token handling as the top risks up front.

### Test Writer
Wrote failing tests before implementation, deliberately scoped to pure/mockable logic (no Supabase test harness exists in this repo):
- `src/utils/planner/schedule.test.ts` (+11) — `findFreeStart` and calendar-aware `buildWeeklySchedule` (conflict avoidance, day fallback, cross-activity collision avoidance, `unplaceable` flag, backward compatibility).
- `src/utils/google/calendar.test.ts` (10, new) — event → `BusyInterval` mapping, all-day/multi-day/cancelled exclusion, `fetchBusyIntervals`/`insertCalendarEvent` against a mocked `fetch`.
- `src/utils/google/oauth.test.ts` (5, new) — consent URL shape, token exchange/refresh success and error paths.
- `src/app/plan/weekly-planner.test.tsx` (9, new) — connect/connected UI states, timeframe save/validation, push success/error.

Defined the contracts (`BusyInterval`, `Timeframe`, extended `buildWeeklySchedule` signature, new component props) that the Builder then implemented against.

### Builder (round 1)
Implemented OAuth connect/callback routes, `google_calendar_credentials` + `planner_settings` tables (RLS), `src/utils/google/{oauth,calendar}.ts`, the calendar-aware scheduler extension, and the `/plan` UI (connect card, timeframe inputs, push button). Added `date-fns-tz` (justified: addresses the Planner's top-flagged timezone risk) — the client sets a `tz` cookie on mount, read server-side via `cookies()`, so Server Actions never assume the server's own timezone. All 54 tests, lint, and build passed on iteration 1.

### Reviewer (round 1)
**Approve with changes.** Three blocking issues:
1. `pushPlanToGoogle` could push a plan that was never conflict-checked (e.g. built before connecting Google).
2. Four Supabase queries silently dropped the `error` field, mapping transient DB failures to a misleading "not connected" message.
3. No idempotency guard — a partial push failure followed by a retry would insert duplicate Google Calendar events.

Plus six non-blocking items: component over the ~300-line guideline, a single shared `useTransition` mislabeling unrelated buttons, missing `HH:mm` format validation on `saveTimeframe`, a redundant auth round-trip, an oversized "not connected" prompt, and `actions.ts` spanning too many concerns.

### Builder (round 2)
Fixed all three blocking issues: added a `google_event_id` column (migration) and made `pushPlanToGoogle` idempotent by sourcing from persisted rows and skipping already-pushed ones; added a fresh conflict re-check against live Google Calendar data immediately before each insert; fixed all swallowed `error` fields (and caught one more instance beyond the four originally flagged). Addressed all six non-blocking items: split `actions.ts` into `actions.ts` (plan CRUD) + `google-actions.ts` (Google integration) + `persist-plan.ts` (shared, non-action helper — avoids the redundant auth round-trip); extracted `GoogleCalendarCard` and `PushToGoogleButton` as self-contained components with their own `useTransition`s; added `HH:mm` regex validation to `saveTimeframe`; compacted the disconnected-state prompt to a single row. `weekly-planner.tsx` reduced 486 → 343 lines (still over 300 — a documented, deliberate trade-off given the remaining code's tight coupling to shared scheduling state). All 54 tests, lint, and build passed on iteration 1.

### Reviewer (round 2)
**Approve.** All three blocking issues verified fixed by re-reading the code (not just re-running tests). One new, low-severity observation: the conflict re-check window in `pushPlanToGoogle` is a fixed `today..today+7` range, so a plan pushed more than a day after scheduling could have its tail-end sessions inserted without a genuine fresh check — flagged as a fast-follow, not blocking. New (small) test gap: the `skippedCount`/"already added" UI messaging paths added in round 2 have no test coverage. Plaintext refresh-token storage remains an explicitly tracked, deferred concern from round 1.

## Files Changed

- `supabase/migrations/20260711000000_google_calendar.sql` (new) — `google_calendar_credentials`, `planner_settings`
- `supabase/migrations/20260711010000_planned_sessions_google_event.sql` (new) — `planned_sessions.google_event_id`
- `src/utils/planner/schedule.ts` (modified) — `BusyInterval`, `Timeframe`, `findFreeStart`, calendar-aware `buildWeeklySchedule`
- `src/utils/planner/schedule.test.ts` (modified, +11 tests)
- `src/utils/google/oauth.ts`, `src/utils/google/oauth.test.ts` (new)
- `src/utils/google/calendar.ts`, `src/utils/google/calendar.test.ts` (new)
- `src/app/api/google/connect/route.ts`, `src/app/api/google/callback/route.ts` (new)
- `src/app/plan/actions.ts` (modified — trimmed to plan CRUD + timeframe)
- `src/app/plan/google-actions.ts` (new — Google OAuth/schedule/push actions)
- `src/app/plan/persist-plan.ts` (new — shared plan-persistence helper)
- `src/app/plan/action-types.ts` (new — shared `ActionResult` type)
- `src/app/plan/google-calendar-card.tsx` (new)
- `src/app/plan/push-to-google-button.tsx` (new)
- `src/app/plan/weekly-planner.tsx` (modified)
- `src/app/plan/weekly-planner.test.tsx` (new, 9 tests)
- `src/app/plan/page.tsx` (modified)
- `AGENTS.md` (modified — documented `GOOGLE_CLIENT_ID`/`GOOGLE_CLIENT_SECRET`)
- `package.json`, `package-lock.json` (modified — added `date-fns-tz`)

## Notes

- Not verified against real Google APIs or in a live browser (no Google OAuth credentials or running Supabase instance in this environment). A human must click through the actual OAuth consent flow and check the UI on a real mobile viewport before this ships.
- **Deferred, tracked follow-ups** (raised in review, not blocking):
  1. Refresh tokens are stored in plaintext in `google_calendar_credentials` — should be encrypted at rest before production use.
  2. `pushPlanToGoogle`'s conflict re-check window is a fixed 7-day offset from "now" rather than derived from the actual date range of the rows being pushed — narrow edge case when pushing more than a day after scheduling.
  3. Re-scheduling (deleting and reinserting `planned_sessions`) orphans any already-pushed Google Calendar events — they are not cleaned up.
  4. No automated test coverage for `google-actions.ts` itself or the OAuth route handlers (consistent with this repo's pre-existing convention of not unit-testing `actions.ts`/route handlers — flagged both review rounds, not addressed).
  5. `weekly-planner.tsx` is 343 lines, still over the project's ~300-line component guideline; reviewer accepted the Builder's stated trade-off rather than forcing further extraction.
