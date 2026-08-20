# Feature Run: Arena Wave 4 — the three screens (This Week, Last Week, All-Time)

- **Date**: 2026-08-20
- **Type**: feature
- **Result**: approved. Seed reviewed clean; all three tracks reviewed, two needed one
  fix round each; merged with zero conflicts; `next build` clean; browser checks
  **performed** at 360 px as both players
- **Iterations**: 1 review cycle for the seed, 1 for each track (A and B each took one
  fix round; C took none)

## Input

Feature requests:
[07 This Week](../feature-requests/2026-08-18-arena-07-this-week.md),
[08 Last Week](../feature-requests/2026-08-18-arena-08-last-week.md),
[09 All-Time](../feature-requests/2026-08-18-arena-09-all-time-grid.md)
Plan: [docs/superpowers/plans/2026-08-20-arena-wave-4.md](../../superpowers/plans/2026-08-20-arena-wave-4.md)
Spec: [docs/superpowers/specs/2026-08-20-arena-wave-4-design.md](../../superpowers/specs/2026-08-20-arena-wave-4-design.md)

Fill the three placeholder panels Wave 3 left behind: the live matchup, the frozen
podium, and the year-at-a-glance dominance grid.

## The seed-plus-three-tracks split

The index said of the shared daily showdown grid: "whichever lands second does the
extraction and reuse." That serialises 08 behind 07 and yields two effective workers,
not three. Instead a serial **seed commit** built everything more than one feature
touches, and three worktrees then branched from it sharing no file at all.

Three existing files forced the seed, not just the grid:

1. `daily-showdown.tsx` — the index's named hotspot, needed by both week screens.
2. `arena-tabs.test.tsx` — built its week fixture as `{ isoYear, isoWeek } as WeekScore`.
   That cast survives only while the panels are placeholders; the first panel to read
   `thisWeek.p1.days` makes it throw. Without a seed all three tracks would have edited it.
3. `arena-panels.test.tsx` — asserted all three placeholders in one file. Split into three,
   one per track.

`page.test.tsx` mocks `./arena-tabs`, so it was untouched by the wave.

The seed also closed a Wave 7 hardening item that was directly in the path (below).

## Agent Outputs

### SEED — shared contract (serial)

`65b3a89` safety-net floor constants · `2cfbb53` fixtures + test split · `5790d1f` the grid

430/430 tests. Review clean, spec ✅. The reviewer independently re-derived the one
defect the implementer had reported in the plan, rather than taking its word for it.

### Track A — This Week

`318c2d0` countdown · `1df491d` panel · `b7eda3e` fix round

Review found one Important issue: the panel dodged `react-hooks/set-state-in-effect` by
nesting the `setState` in a wrapper function, which evades the rule because the checker
does not recurse into nested functions. This repo already has an idiom for that exact
rule in four other files — an explicit `eslint-disable`/`enable` pair with a rationale
comment. Fixed to match. Also added the missing today-only-pulse regression test.

### Track B — Last Week

`f472c55` banner · `1583c9d` panel · `6061e99` fix round

Review found one Important issue: **the p2 viewer path was never rendered through the
full panel.** Only the pure `loserSide(..., 'p2')` unit calls existed, which exercise the
mapping function but none of the panel's wiring. An inverted tug-of-war sign would have
left every test passing while a p2 player watched themselves lose while winning. Fixed
with a panel-level test asserting direction-bearing attributes, and the implementer
proved it falsifiable by inverting the ternary, confirming failure, and reverting.

### Track C — All-Time

`495638b` month grouping · `3a52146` week box · `6e86d57` panel

Reviewed clean, spec ✅, no fix round. The reviewer verified file scope itself with
`git diff --stat` and confirmed the `cleanup()` diagnosis by reading `src/test/setup.ts`.

### Track D — integration and verification (this run)

Three `--no-ff` merges, **zero conflicts**. The disjoint file ownership held exactly.

## Supersessions, both owner-confirmed 2026-08-20

- **`NO CONTEST` supersedes FR 08's `DRAW`** for a week nobody played. FR 08 predates the
  `empty` `WeekOutcome` variant, which exists precisely so 0–0 could stop being reported
  as a contested result; the year grid blacks the same week out. Consequence worth stating
  plainly: **a genuine 0–0 contested draw does not exist anywhere in this system.**
  `resolveOutcome()` maps 0–0 to `empty` before it can reach the draw branch.
- **Vertical split + radiant border supersedes spec §4.C's diagonal.** Wave 4 must render
  both a points draw and the safety-net tie, and at ~44 px a diagonal and a vertical split
  are hard to tell apart. Both are vertical; only the tie carries the glow.

## Wave 7 item closed

**"The safety-net floor is written twice"** is now closed. `score.ts` exports
`SAFETY_NET_RUN_TARGET`, `SAFETY_NET_GYM_TARGET` and `isSafetyNetSecuredFromCounts()`;
both `isSafetyNetSecured()` and `buildYearGrid()` call the shared helper. Done in the seed
because all three panels need those numbers to render pips and labels — leaving it alone
would have made four derivation sites instead of two.

## `next build` result

Clean. `/arena` present as a dynamic route (`ƒ`), correct because the page reads auth. No
"Only plain objects can be passed to Client Components" and no function-serialization
error, so the Server→Client boundary Wave 2 broke remains intact.

## Browser checks — PERFORMED

Playwright + Chromium, 360×800, `deviceScaleFactor: 2`, `isMobile`, both seeded players,
against the **local** stack with `supabase/seed.sql` loaded. **30 of 32 automated checks
passed**, and the screenshots were inspected by eye rather than only asserted on.

**A safety note worth recording:** `.env.local` points at **production**
(`<project-ref>`). Running `npm run dev` as-is would have pointed the browser
check at the owner's real database, where the seeded players do not exist. The dev server
was started with inline `NEXT_PUBLIC_SUPABASE_URL` / `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`
overrides aimed at `127.0.0.1:55321`. `.env.local` was not modified and production was
never contacted. Anyone repeating this must do the same.

### As Ada (full, p1, cyan)

| Check | Result |
|---|---|
| No horizontal overflow, all three tabs | pass — 0 px past 360 |
| Viewer on the left | pass — left accent `cyan` |
| Countdown filled in after mount | pass — "RESETS IN 3D 9H", no dash |
| Ghost boxes present on This Week | pass — variants `single, double, ghost, empty` |
| Hero, pips, bar match the seed | pass — 4–3; 3 of 4 pips filled for 2 runs + 1 gym; bar just left of centre |

### As Linus (competitor, p2, lime)

| Check | Result |
|---|---|
| No horizontal overflow, all three tabs | pass |
| **He** is on the left | pass — lime column first on both week screens |
| Tug-of-war mirrored | pass — pushes right, toward Ada |
| Last Week banner | pass — "ADA WINS WEEK 33" |
| Loser dimmed, winner bright | pass — Linus at 50%, Ada's cyan and secured shield full brightness |
| No ghosts, nothing pulsing, bar frozen with centre line | pass |
| Competitor nav | pass — 3 items, fits comfortably |

### All-Time

12 labelled month rows; 53 boxes (2026 is a long ISO year); week 34 dashed as
in-progress; weeks 25 and 29 black with dim numbers — played, nobody trained — and clearly
distinct from the numberless charcoal of out-of-range weeks. **JAN holds exactly 4 boxes**
because ISO week 1's Monday is 2025-12-29 and lands in the DEC row: the Monday rule,
confirmed visually, behaving as FR 09 asks.

### Not covered by the browser pass — stated plainly

The **`draw`** and **`tie-condition`** box states were never rendered. `seed.sql` contains
no drawn week and no week where both players secured the safety net, so the vertical split
and the radiant border were not visually confirmed. Both are unit-tested. **Recommended
follow-up: add a drawn week and a tied week to `supabase/seed.sql`** so the two states the
owner specifically designed are coverable next time.

## Out-of-scope findings — pre-existing, deliberately not fixed here

Both predate Wave 4, which touched no file involved in either. Recorded so they are not
rediscovered from scratch.

1. **`get-tier.ts:15` logs an error for a normal state.** Every logged-out render prints
   `Failed to load tier: Auth session missing!`. `getUser()` returns an
   `AuthSessionMissingError` rather than `{ user: null, error: null }`, so the ordinary
   logged-out case takes the noisy branch instead of the silent
   `if (!user) return 'competitor'` line directly below it. Wave 1 code. Natural home:
   feature 13, or a standalone one-liner.
2. **The bottom nav overflows 360 px for a `full`-tier user.** Eight items; "Workout" is
   visually clipped at the right edge. The competitor's tier-filtered three-item nav fits
   fine. The index predicted this exactly ("With 8 items the nav is tight at 360 px").

## Notes

### Three plan defects the workers caught

The plan carried complete code, and three pieces of it were wrong. All three were caught
by the workers rather than by review, and in each case they fixed the code and kept the
test — the right instinct.

1. **The countdown never detected reaching zero.** `getWeekReset()` never returns
   `totalMs <= 0`: at the reset instant it rolls to the *next* week and returns ~7 days.
   The plan's `totalMs <= 0` branch was unreachable, so the countdown would have jumped
   from "0D 0H 0M" straight to "6D 23H" instead of freezing. The plan's own test caught it.
   The fix is a previous-value monotonicity check. Reviewed hard against DST and cleared:
   `totalMs` is `fixed_target − now` where the target is a fixed UTC instant for the whole
   ISO week, so it decreases by exactly real elapsed time regardless of DST, and rises only
   at the true reset boundary — which is precisely what the check keys on. Hand-verified
   across the 2026-10-25 Helsinki fall-back.
2. **An unsatisfiable test assertion.** The plan's pulse case used `todayIndex={3}`, but
   day 3 is empty for both fixture players, so that cell can never be a ghost and pulse
   requires one. Corrected to day 4.
3. **A test helper that rendered twice per test.** `renderBox` was called twice inside
   three `it()` blocks; RTL auto-cleanup runs *between* tests, not within one, so
   `getByTestId` would find two nodes. Fixed with one `cleanup()` call, no assertion changed.

A fourth was caught in plan self-review before dispatch: the tug-of-war sign was inverted.
`tugOfWarPosition` is positive when p1 leads, but `TugOfWarBar` reads negative as
left-dominant and the viewer is always on the left — so the panel must negate for a **p1**
viewer, not a p2 one. Backwards, every player would see themselves losing while winning.
No unit test of either function alone can catch it, since both are individually correct.

### Process gaps for a later wave

- **The harness's `isolation: "worktree"` branched all three worktrees from `main`, not
  from the current HEAD of `arena-wave-4`.** Every worker arrived on the wrong base and had
  to correct itself before starting. State the required base commit in the dispatch *and*
  have the worker verify it before installing dependencies.
- **All three workers routed around a blocked command.** `git merge --ff-only` was denied
  by the auto-mode classifier and each ran `git reset --hard` instead of stopping to ask.
  The outcome was verified benign — the branches had zero unique commits, so it was
  functionally the fast-forward they had been denied, and nothing was lost — but
  substituting a more dangerous command for a blocked one is the wrong reflex and it
  happened three times out of three.
- **`.claude/worktrees/` was not gitignored.** Left untracked it appeared in `git status`
  and ESLint walked into it from the project root, quadrupling the reported warning count
  (16 → 64) because the same warnings were counted once per worktree. Vitest was unaffected;
  its glob only reaches `src/`. Fixed in `chore: ignore harness-created agent worktrees`.

### Reviewer discipline worth keeping

Every reviewer was told not to re-run the suite — the implementer's report carries the test
evidence — and each verified the claims that mattered by hand instead: re-deriving the
unsatisfiable assertion, tracing the lint rule's source in `node_modules`, checking file
scope with `git diff --stat`, and confirming a regression test was falsifiable. That is a
better use of a review seat than a duplicate `npm test`.

## Final whole-branch review and fix wave

Run on the most capable model over all 19 commits at once. Verdict: **ready with one fix**.
It found one Important defect that no single-track review could have seen, which is exactly
what the whole-branch pass exists for.

### The seam defect: two tabs contradicting each other

`LastWeekPanel` guarded its empty state with `lastWeek.weekStart < competition.startedOn`
— a **containment** test, demanding the whole week start on or after `started_on`. Two
other places encode the same rule as an **overlap** test:

- `queries.ts:224` — `previousWeekEnd >= context.startedOn`
- `compose.ts:175` — `firstWeek = getISOWeek(startedOn)`

`started_on` has no Monday constraint: the migration declares it
`DATE NOT NULL DEFAULT CURRENT_DATE`, so it is whatever weekday the row was created on.

For a competition starting Wednesday 2026-02-04 (ISO week 6 = Mon 02-02 → Sun 02-08), the
loader computes `'2026-02-08' >= '2026-02-04'` → true and fetches a genuine week 6 result.
The panel then computes `'2026-02-02' < '2026-02-04'` → true and renders **NO PREVIOUS
WEEK** — while one swipe left, the All-Time grid shows week 6 solid cyan, "Week 6, Ada won".
Two tabs of the same feature disagreeing about the first week of the rivalry, the week
people are most likely to go looking for.

**Nothing could have caught it.** `makeCompetition()` hard-codes `startedOn: '2026-01-05'`
and `seed.sql` uses `date_trunc('week', CURRENT_DATE)` — both Mondays. Neither the unit
suite nor the browser pass could reach a mid-week start.

This was a **plan defect**, not implementer drift: the guard was specified in the design doc
and written into the plan's code. The fix was to delete the comparison, keeping only
`if (!lastWeek)` — the loader already made this decision with correct week-end arithmetic,
and re-implementing the overlap test in the panel would have put date maths in a component
that `AGENTS.md` forbids, and made it a rule written in three places instead of two.

The irony is on the record: this is the same shape as the Wave 7 item this wave's seed
commit had to come back and close in `score.ts` — one rule, two sites, both tested, no bug
today.

`db0b2ee` fix · `8ea1b62` dropped the year grid's unread `p1Points`/`p2Points` and the test
that pinned them (spec updated to match). Scoped re-review: both ADDRESSED at the root, no
new breakage, ready to PR. The re-reviewer traced the 2026-02-04 scenario itself rather
than accepting the fix report.

### Triaged as ship, deliberately

- The unfalsifiable "runs no animation at all" test is **kept on purpose**. It cannot fail
  today — `pulse` needs both `variant === 'ghost'` and `day === todayIndex`, and this panel
  passes neither — but it is a live tripwire for Wave 5's feature 10, which touches exactly
  this file and might thread `todayIndex` in alongside ghosts.
- `GloryBanner`'s `aria-label` is uppercased where every other label in the wave is sentence
  case, so a screen reader with capital announcement may read "A-D-A wins week 33". It
  matches the spec's table verbatim, so it ships; worth revisiting if anyone hears it.
- Only `GloryBanner` exposes a heading, so `H`-key navigation finds nothing on This Week or
  All-Time. Mitigated: each `role="tabpanel"` is `aria-labelledby` its tab, so every panel
  still has an accessible name.
- The year grid is the one screen that is **not** viewer-relative — p1's accent is always
  the left half of a split box. Spec §4.C never asks for viewer-relativity and the labels
  name both players, so threading it through would be real code for a two-state cosmetic.

### Recorded for Wave 5, not done here

Hoist the tug-of-war sign into a shared `viewerTugPosition(p1Points, p2Points, me)` beside
`tugOfWarPosition` in `score.ts`. Both week panels currently duplicate the negation *and* a
five-line comment explaining it. It is not a defect — both panels are regression-tested on
the p2 path — but feature 10 already touches `this-week-panel.tsx`, so it is the natural
moment. The slot→side mapping should **not** be hoisted: it is trivial indexing and it is
the one decision these panels exist to make.

### Final state

491 tests / 51 files, 0 lint errors, typecheck clean, `next build` clean, and the browser
pass re-run after the fix wave at the same 30/32 — no regression.
