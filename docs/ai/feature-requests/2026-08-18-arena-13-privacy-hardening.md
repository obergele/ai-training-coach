# Feature: Multi-user data privacy hardening

- **Spec source**: `docs/competition_ui_spec.md` §8
- **Depends on**: Opponent data access (04) — the audit must cover the new RPCs
- **Parallel with**: Dopamine hit (10), Events & toasts (11), Web push (12)

## Goal
Prove, with tests, that the invariant "a user can only access, edit, and delete their own
data" still holds now that a second person uses the app — and close any gap the audit finds.

## User problem
This app was single-user. Ownership rules were never adversarially tested because there
was no adversary. With two accounts, every unscoped query becomes a real leak, and the
Arena work deliberately opens the first cross-user data path in the app's history.

## Desired behavior
An automated test suite asserts ownership on every table and every route. Any gap found
is fixed. The rules are written down so future features inherit them.

## Acceptance criteria
- [ ] For every user-owned table, a test asserts user B cannot SELECT user A's rows
- [ ] For every user-owned table, a test asserts user B cannot UPDATE or DELETE user A's rows
- [ ] Tables covered: `sessions`, `activity_types`, `weekly_goals`, `weight_logs`,
      `gym_logs`, `home_logs`, `planned_sessions`, `google_calendar_credentials`,
      `planner_settings`, `profiles`, `push_subscriptions` (if 12 has landed)
- [ ] Shared lookup tables (`gym_exercises`, `home_exercises`) are confirmed read-only to
      the API — a test asserts an authenticated user cannot INSERT or UPDATE them
- [ ] A test asserts the feature 04 RPCs return zero rows for a non-member
- [ ] A test asserts the feature 04 RPCs never return a column outside their documented
      signature (guards against a future careless `SELECT *`)
- [ ] Every Server Action that writes verifies `auth.getUser()` before touching the DB
- [ ] Every Server Action that updates or deletes by id also filters by `user_id`
- [ ] `src/app/api/import/route.ts` scopes every read and write to the calling user
- [ ] `src/app/api/google/*` routes are scoped to the calling user
- [ ] No route or action uses the service role key
- [ ] No `console.log`/`console.error` call in the codebase emits an email address, token,
      or session payload
- [ ] `AGENTS.md` gains a short "Multi-user rules" section recording the invariants

## Known audit targets
These are the specific places to look, from a read of the current code:

- `src/app/session/actions.ts` — `updateSession` and `deleteSession` already chain
  `.eq('user_id', ...)`. Good; lock the behavior in with a regression test
- `src/app/log/actions.ts` — inserts set `user_id` from the session. Verify a forged
  `activity_type_id` belonging to the *other* user is rejected. RLS on `sessions` checks
  `user_id` but the `activity_type_id` foreign key does **not** check ownership, so
  user B could reference user A's activity type. Low impact, but it is a real
  cross-user reference. Consider a CHECK or a trigger
- `src/app/api/import/route.ts` — bulk import path; confirm scoping and that it cannot
  write rows for another user
- `src/app/(auth)/actions.ts` — `seedActivities` runs on every login; confirm it cannot
  seed for another user id
- `src/app/goals/page.tsx`, `stats/page.tsx`, `history/page.tsx` — confirm each query
  filters by the current user rather than relying on RLS alone (defence in depth, and it
  makes the intent readable)
- Feature 04's RPCs — `SECURITY DEFINER` bypasses RLS by definition, so these need the
  most adversarial tests in the suite

## Main user flow
No user-facing flow. This is a verification and hardening pass.

## Edge cases
- A user's own data must remain fully accessible — an over-tight fix that breaks the
  owner's own pages is a failed implementation, so the suite needs positive tests too
- The Arena's cross-user reads are the one sanctioned exception and must be asserted as
  *working*, not blocked
- Deleting a user cascades to every owned table — confirm no orphan rows survive,
  especially `competition_members` and `competition_events`

## Testing approach
The existing Vitest suite is unit-level with mocked Supabase, which cannot prove an RLS
policy works. Choose one and state the reason in the plan:

1. **SQL tests against a local Supabase instance** — genuinely proves RLS. Highest
   confidence, requires the Supabase CLI in the loop
2. **Integration tests with two real test accounts** against a dev project — also proves
   RLS, but needs credentials and a cleanup story
3. **Unit tests asserting query shape** (that `.eq('user_id', …)` is present) — cheap,
   fast, and proves nothing about the database

Option 3 alone is not sufficient for a feature whose entire purpose is proving the
invariant. Prefer 1, and fall back to 3 only for the Server Action layer.

## Data requirements
No new tables. Possible additions if the audit finds gaps:
- A trigger or CHECK ensuring `sessions.activity_type_id` belongs to `sessions.user_id`
- Tightened policies on any table the audit finds under-protected

Any policy change is additive-safe: it must not remove a user's access to their own data.

## UI requirements
None.

## Non-functional requirements
- Performance: the added tests must not make `npm run test` unusably slow; if a local
  Supabase instance is required, keep those tests in a separate script
- Accessibility: N/A
- Responsive: N/A

## Security/permissions
This feature *is* the security pass. It should be reviewed by a human, not only by the
reviewer agent, and it is a good candidate for `/security-review` on the final diff.

## Migration plan
Only if the audit finds a gap. Any migration is additive and must be documented with the
RLS intent comment AGENTS.md requires.

## Out of scope
- Building any new user-facing feature
- A data export or account deletion UI — worth doing eventually, not here
- Refactoring unrelated code (AGENTS.md forbids it during feature work)
