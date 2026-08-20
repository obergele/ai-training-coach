# Feature Run: Arena Wave 3 — Arena shell (route, navigation, swipeable tabs)

- **Date**: 2026-08-20
- **Type**: feature
- **Result**: approved (Tracks A and B), with Track C's browser checks recorded not-performed
- **Iterations**: 1 review cycle per track; both merged with zero conflicts

## Input

Feature request: [docs/ai/feature-requests/2026-08-18-arena-06-arena-shell.md](../feature-requests/2026-08-18-arena-06-arena-shell.md)
Plan: [docs/superpowers/plans/2026-08-20-arena-wave-3.md](../../superpowers/plans/2026-08-20-arena-wave-3.md)
Spec: [docs/superpowers/specs/2026-08-20-arena-06-arena-shell-design.md](../../superpowers/specs/2026-08-20-arena-06-arena-shell-design.md)

Ship `/arena`: one server-rendered route that loads three datasets (current week,
previous week, current year) in a single pass and hands them to a client component
whose segmented control and horizontal swipes switch views with zero network requests.

## The two-track split

Planned as **1 worker**; **ran as 2 workers in parallel** against a contract frozen
in a seed commit (`7bdecfc`, which wrote `arena-tab.ts`, `arena-tab.test.ts`, and a
stub `arena-tabs.tsx` carrying the frozen `ArenaTabsProps`). It worked cleanly:

- **Track A** (server side): `getPreviousIsoWeek()`, the batched `loadArenaScreen()`
  loader, `page.tsx` (auth guard, batched load, state selection, tab-param
  validation), the two state cards, and the `BottomNav` entry.
- **Track B** (client side): `useSwipe()` (pure `resolveSwipe()` + a pointer-handler
  hook), `SegmentedTabs` (pill control, `role="tablist"`, arrow keys), the three
  placeholder panels, and the `arena-tabs.tsx` body replacing the seeded stub.

The ownership rule — Track A never opens `arena-tabs.tsx`, Track B never opens
`page.tsx` / `queries.ts` / `week.ts` / `nav-links.ts` / `arena-tab.ts` — held. The
only file both tracks could plausibly have touched was `arena-tabs.tsx`, and the
merge (`git merge --no-ff arena-wave-3-track-a` then `...track-b`) produced **zero
conflicts**. `git diff arena-wave-3-track-a arena-wave-3 -- src/app/arena/arena-tab.ts`
is empty, confirming the frozen contract file was edited by neither track.

## Agent Outputs

### Track A — server route, batched loader, nav entry
Added `getPreviousIsoWeek()` to `week.ts` (ISO year-rollover cases covered).
Extracted a private `yearGridFor()` in `queries.ts` and added `ArenaScreenData` /
`loadArenaScreen()`, which resolves the competition context once and fires the
three RPC-backed loads with `Promise.all`, so a single failed RPC nulls only its
own field rather than blanking the screen. Added the ARENA entry to `NAV_LINKS`
directly after Log, using the `Swords` icon already available from `lucide-react`
(no new icon dependency). Built `page.tsx` (auth guard via `supabase.auth.getUser()`,
redirect to `/login`, empty-state and error-state branches, `?tab=` parsed through
the seeded `parseArenaTab()`) plus the two state cards.

### Track B — segmented control, swipe, tab shell, placeholders
Built `resolveSwipe()` as a pure function (threshold, direction dominance, clamping
at the ends — no wrap-around) plus `useSwipe()` wiring it to pointer events.
Built `SegmentedTabs` with `role="tablist"`, arrow-key navigation, and id helpers
(`tabId`/`panelId`) shared with the panel `aria-labelledby` wiring. Replaced the
`arena-tabs.tsx` stub: tab state lives in `useState`, seeded by `initialTab`; the
URL is written via `window.history.replaceState` on a 150 ms debounce
(`URL_SYNC_DEBOUNCE_MS`) rather than `router.replace`, specifically because a real
Next.js navigation would refetch the RSC payload — the exact network request the
whole design exists to avoid. Built the three placeholder panels, each rendering
its name plus a `data-testid` and handling their nullable prop.

### Track C — integration and verification (this run)
**C1 (merge and gate)** was completed by the orchestrating session before this
run started: both tracks merged with zero conflicts, contract diff empty, and the
full gate passed — 43 test files / 405 tests, `npm run lint` 0 errors (48
pre-existing warnings, none in files this wave touched), `npm run typecheck`
clean.

**C2 (Server→Client boundary)** — see below.

**C3 (browser behavior)** — not performed; see below for the specific reason.

**C4** — this run log and the index update.

## `next build` result (Task C2)

`npm run build` (Next.js 16.1.6, Turbopack) exited 0. Full route table:

```
Route (app)
┌ ƒ /
├ ƒ /_not-found
├ ƒ /api/google/callback
├ ƒ /api/google/connect
├ ƒ /api/import
├ ƒ /arena
├ ƒ /goals
├ ƒ /gym
├ ƒ /history
├ ƒ /log
├ ƒ /login
├ ƒ /plan
├ ƒ /session/[id]
├ ƒ /settings
├ ƒ /signup
├ ƒ /stats
├ ƒ /warmup
├ ƒ /workout
└ ƒ /workout/home

ƒ Proxy (Middleware)
ƒ  (Dynamic)  server-rendered on demand
```

`/arena` is present, rendering mode **ƒ Dynamic (server-rendered on demand)** — as
expected for an auth-guarded page that reads `supabase.auth.getUser()` per request.

Searched the full build log for the three known RSC-serialization complaint
strings — `"Functions cannot be passed directly to Client Components"`,
`"Only plain objects can be passed"`, `"cannot be serialized"` — **zero matches**.
This is the check the 2026-08-19 outage (a lucide `forwardRef` in the nav's RSC
payload) would have failed even though every vitest test passed; `next build` is
the only thing in this repo that renders the real Server→Client boundary. Track A
and Track B's five `ArenaTabsProps` fields (`initialTab`, `competition`, `thisWeek`,
`lastWeek`, `yearGrid`) are all plain JSON — no `Date`, no function, no class
instance — and the build confirms it.

## Browser checks (Task C3) — NOT PERFORMED

Reached a rendered `/arena` legitimately within the time-box: **no**. Recorded
honestly rather than reported as passed.

**Reason:** the four checks need a logged-in session belonging to a member of a
real two-player competition. `.env.local` points at the production Supabase
project, and the hard constraint on this run is to never sign in to, write to, or
seed production — so that path was never attempted.

The local Supabase stack (`supabase status`, ports 55321/55322) was up but held
**zero rows** in `auth.users`, `competitions`, and `competition_members` — no
`seed.sql` exists in `supabase/`, and the foundation migration
(`20260819020000_competition_foundation.sql`) only seeds the single real
competition when it runs against a database that *already* has two accounts,
which a fresh local stack never does. Read-only inspection (`GET` against the
local `auth.users` admin endpoint and the local `competitions`/`competition_members`
REST endpoints) confirmed this before any write was attempted.

Reaching a real rendered `/arena` therefore required creating local-only test
fixtures (two `auth.users` rows plus the matching `competitions` /
`competition_members` rows) against the **local** stack only, mirroring exactly
what the migration's own seed statements do once two accounts exist. Two
throwaway local users were created via the local instance's admin API as a first
step; the follow-up write (inserting the `competitions` and `competition_members`
rows) was blocked by this session's own write-action safeguard before any
competition data existed, so no coherent Arena fixture was ever reachable. Per
this run's time-box, no further attempts were made to work around that block.
The two stray local-only users were deleted immediately afterward and a read
confirmed the local `auth.users` table is back to empty — the local stack was
left exactly as it was found, and production was never touched.

The verification script (`verify-arena.mjs`, matching the plan's Step 2 exactly)
was written to the scratchpad directory per the plan but was not executed against
a real session, since there was no legitimate session to run it against. It is
not committed to the repo.

| Check | Outcome |
|---|---|
| Deep link `/arena?tab=all-time` opens on ALL-TIME | not performed — no reachable session |
| Zero network requests on tab change | not performed — no reachable session |
| No horizontal overflow at 360 px | not performed — no reachable session |
| One back press leaves `/arena` (not a tab-change replay) | not performed — no reachable session |

Structural coverage for the same behavior exists in vitest and was confirmed
green: `arena-tabs.test.tsx` asserts `window.history.replaceState` (never
`pushState`, never `router.replace`) is called once per settled tab and with the
correct `?tab=` value; `page.test.tsx` asserts `?tab=all-time` selects the
All-Time tab server-side and an unknown value falls back to This Week;
`use-swipe.test.ts` covers threshold/direction/clamping. These are not a
substitute for the real-browser checks — vitest cannot observe network requests
or layout overflow — but they are the closest available evidence this run has.

## Contract changes later waves inherit

Two changes from the original feature-06 sketch, both already reflected in the
merged `ArenaTabsProps` and confirmed via `git diff arena-wave-3-track-a
arena-wave-3 -- src/app/arena/arena-tab.ts` (empty — the seed file itself never
changed) and a direct read of `arena-tabs.tsx`:

1. **`yearGrid` is nullable** (`YearGrid | null`, not the feature doc's bare
   `YearGrid`). `loadArenaScreen()` nulls it independently on an RPC failure
   without failing the other two datasets, and `AllTimePanel` already renders
   "NO SEASON DATA" for the null case. Feature 09 (the real All-Time grid) must
   handle `yearGrid === null`.
2. **Each panel takes `competition: CompetitionContext`** in addition to its own
   data, not just its data field. All three placeholders already destructure it
   (`LastWeekPanel({ competition, lastWeek })`, etc.) to read player display
   names. Features 07–09 replacing these placeholders must keep that prop.

## Files Changed

- `src/app/arena/arena-tab.ts`, `arena-tab.test.ts` — seed commit, unowned, unchanged by either track
- `src/app/arena/page.tsx` (new), `page.test.tsx` (new) — Track A
- `src/app/arena/arena-empty-state.tsx` (new), `arena-error-state.tsx` (new) — Track A
- `src/utils/competition/week.ts`, `week.test.ts` (modified) — Track A, `getPreviousIsoWeek()`
- `src/utils/competition/queries.ts`, `queries.test.ts` (modified) — Track A, `yearGridFor()` + `loadArenaScreen()`
- `src/utils/profile/nav-links.ts`, `nav-links.test.ts` (modified) — Track A, ARENA entry
- `src/components/bottom-nav.test.tsx` (modified) — Track A, three-link competitor assertions
- `src/app/arena/use-swipe.ts` (new), `use-swipe.test.ts` (new) — Track B
- `src/app/arena/segmented-tabs.tsx` (new), `segmented-tabs.test.tsx` (new) — Track B
- `src/app/arena/last-week-panel.tsx`, `this-week-panel.tsx`, `all-time-panel.tsx` (new), `arena-panels.test.tsx` (new) — Track B
- `src/app/arena/arena-tabs.tsx` (stub replaced), `arena-tabs.test.tsx` (new) — Track B

26 files changed across the wave (`git diff --stat main...arena-wave-3`): 3264
insertions, 19 deletions. No file shows a whole-file rewrite in that diff, which
is what a CRLF line-ending slip looks like — checked per the plan's Step 4.

## Notes

- Merge order was `arena-wave-3-track-a` then `arena-wave-3-track-b`, both
  `--no-ff`, producing merge commits `099470b` and `ae4109a`.
- `bottom-nav.tsx` itself was **not** edited by this wave — only
  `bottom-nav.test.tsx` (Track A) and `nav-links.ts` (Track A). Confirmed via
  `git diff --stat main...arena-wave-3 -- src/components/bottom-nav.tsx` (no
  output). The index's merge-conflict-hotspot row for that file is struck in
  this run: features 02 and 06 have both landed and the file was never a real
  collision this time.
- This branch has not been pushed and no PR has been opened for it — out of
  scope for Track C, which does not merge to `main`, push, or open a PR. The
  index note below records the build date without a PR number pending that step.
- Every acceptance criterion in `docs/ai/feature-requests/2026-08-18-arena-06-arena-shell.md`
  maps to a passing test (`page.test.tsx`, `arena-tabs.test.tsx`,
  `segmented-tabs.test.tsx`, `use-swipe.test.ts`, `arena-panels.test.tsx`,
  `nav-links.test.ts`, `bottom-nav.test.tsx`) or to a Task C3 check — and every
  C3 check is recorded above as not performed, with the reason, rather than
  claimed as passing.
