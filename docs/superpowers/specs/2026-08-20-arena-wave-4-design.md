# Arena Wave 4 — the three screens

Design for features 07 (This Week), 08 (Last Week) and 09 (All-Time), built as one
wave off `main` at `d8947cc`.

- **Feature requests**: `docs/ai/feature-requests/2026-08-18-arena-07-this-week.md`,
  `…-08-last-week.md`, `…-09-all-time-grid.md`
- **Spec source**: `docs/competition_ui_spec.md` §4.A, §4.B, §4.C
- **Depends on**: Waves 0–3 (PRs #19, #22) — all landed
- **Branch**: `arena-wave-4`, one PR

## Why this shape

Wave 3 proved the pattern: freeze everything more than one worker touches in a seed
commit, then let the workers run in worktrees that share no file. Its merge was a
zero-conflict fast case. Wave 4 has more shared surface than Wave 3 did, so the seed
is correspondingly larger — but the principle is unchanged, and it is what turns the
index's "whichever lands second does the extraction" into three genuinely parallel
tracks instead of two.

Three existing files force the seed:

1. `src/app/arena/daily-showdown.tsx` does not exist yet and both 07 and 08 need it.
   The index flags it as the wave's one merge hotspot.
2. `src/app/arena/arena-tabs.test.tsx` builds its week fixture as
   `{ isoYear: 2026, isoWeek: 24 } as WeekScore`. That cast survives only while the
   panels are placeholders. The first panel that reads `thisWeek.p1.days` makes the
   fixture throw, so without a seed all three tracks would edit this file.
3. `src/app/arena/arena-panels.test.tsx` asserts all three placeholders in one file.

`src/app/arena/page.test.tsx` mocks `./arena-tabs`, so it is untouched by this wave.

## Track ownership

No file appears in two rows. A worker that finds itself opening a file outside its row
has misread the plan.

### SEED — serial, before any worktree exists

| File | Responsibility |
|---|---|
| `src/utils/competition/score.ts` *(modify)* | Export `SAFETY_NET_RUN_TARGET = 3` and `SAFETY_NET_GYM_TARGET = 1`; point `isSafetyNetSecured()` at them. |
| `src/utils/competition/compose.ts` *(modify)* | Point `buildYearGrid()`'s inline `>= 3` / `>= 1` at the same constants. |
| `src/utils/competition/score.test.ts` *(modify)* | Assert the constants are what the floor uses. |
| `src/test/arena-fixtures.ts` *(create)* | Pure object builders: `makeCompetition()`, `makePlayerWeek()`, `makeWeekScore()`, `makeYearGrid()`. No Supabase import. |
| `src/app/arena/daily-showdown.tsx` *(create)* | The shared seven-day grid. Props frozen below. |
| `src/app/arena/daily-showdown.test.tsx` *(create)* | Variant selection, ghost rules, pulse, desaturation, a11y labels. |
| `src/app/arena/arena-tabs.test.tsx` *(modify)* | Swap the two shallow casts for `makeWeekScore()` / `makeYearGrid()`. No assertion changes. |
| `src/app/arena/arena-panels.test.tsx` *(delete)* | Split into the three files below, each carrying that panel's existing assertions unchanged. |
| `src/app/arena/this-week-panel.test.tsx` *(create)* | Track A's file from here on. |
| `src/app/arena/last-week-panel.test.tsx` *(create)* | Track B's file from here on. |
| `src/app/arena/all-time-panel.test.tsx` *(create)* | Track C's file from here on. |

### TRACK A — feature 07, This Week

| File | Responsibility |
|---|---|
| `src/app/arena/this-week-panel.tsx` *(replace body)* | Compose the five blocks. |
| `src/app/arena/this-week-panel.test.tsx` *(replace)* | Panel composition, tie state, viewer-relative ordering. |
| `src/app/arena/week-countdown.tsx` *(create)* | Week label plus the ticking reset countdown. |
| `src/app/arena/week-countdown.test.tsx` *(create)* | Formatting, cadence, zero, tie override. |

### TRACK B — feature 08, Last Week

| File | Responsibility |
|---|---|
| `src/app/arena/last-week-panel.tsx` *(replace body)* | Frozen podium; empty states. |
| `src/app/arena/last-week-panel.test.tsx` *(replace)* | Both empty states, desaturation, no ghosts, no animation. |
| `src/app/arena/glory-banner.tsx` *(create)* | Outcome → banner text. |
| `src/app/arena/glory-banner.test.tsx` *(create)* | Every `WeekOutcome` branch, long-name truncation. |

### TRACK C — feature 09, All-Time

| File | Responsibility |
|---|---|
| `src/utils/competition/year-grid-months.ts` *(create)* | Pure month grouping and box-state derivation. |
| `src/utils/competition/year-grid-months.test.ts` *(create)* | 52/53 weeks, Monday rule, December week 1, out-of-range. |
| `src/app/arena/week-box.tsx` *(create)* | One week square, seven visual states. |
| `src/app/arena/week-box.test.tsx` *(create)* | Each state's markup and aria-label. |
| `src/app/arena/all-time-panel.tsx` *(replace body)* | 12 month rows. |
| `src/app/arena/all-time-panel.test.tsx` *(replace)* | Row count, box count, null grid. |
| `src/app/globals.css` *(modify)* | The radiant-tie utility. Track C owns this file for the wave. |

### TRACK D — serial, after the three merge

| Artifact | Responsibility |
|---|---|
| `next build` | Prove the Server→Client boundary. Vitest cannot see it; Wave 2 broke it. |
| Browser pass | 360 px, both players, three screens, against local Supabase with `supabase/seed.sql`. |
| `docs/ai/runs/2026-08-20_feature_arena-wave-4.md` *(create)* | Run log. |
| `docs/ai/feature-requests/2026-08-18-arena-00-index.md` *(modify)* | Mark Wave 4 built; close the Wave 7 duplicate-floor item. |

## The frozen grid contract

```ts
export type DailyShowdownProps = {
    /** Always the viewer. Panels map slot → side; the grid never sees a PlayerSlot. */
    left: PlayerWeek
    right: PlayerWeek
    /** This Week: true. Last Week: false — spec §4.B forbids ghosts. */
    showGhosts?: boolean
    /** Last Week only: which side drops to 50%. Null on draw, tie and no-contest. */
    loser?: PlayerSide | null
    /** This Week only: 0–6 in the competition timezone. Only today's ghost pulses. */
    todayIndex?: DayIndex | null
}
```

Layout is a three-column CSS grid, `grid-cols-[1fr_auto_1fr]`, seven rows: left player's
boxes, a narrow centre spine carrying M T W T F S S, right player's boxes.

Variant selection per cell, in order:

| Condition | `WorkoutBox variant` |
|---|---|
| exactly 1 category | `single` |
| 2 or more categories | `double` (renders the first two; all still score) |
| 0 categories, `showGhosts`, other side has ≥ 1 that day | `ghost` |
| otherwise | `empty` |

`pulse` is set only when the variant is `ghost` **and** `day === todayIndex`, so a past
taunt stays static. `desaturated` is set on the losing side's boxes when `loser` names it.

Passing `PlayerWeek` rather than a slot is what makes viewer-relativity unforgeable: the
grid has no way to render the wrong player on the left, because it is never told which
slot it is holding.

**Accessibility.** Each filled or empty box carries an accessible label naming the day,
the player and the categories — `"Monday, Ada: RUN"`, `"Wednesday, Ada: no workout"`.
The ghost box is decoration: `aria-hidden`, with the underlying empty state announced
normally, so a screen-reader user hears the same facts without the taunt.

## Feature 07 — This Week

Vertical order, per FR: countdown → hero scoreboard → safety-net pips → tug-of-war →
daily showdown.

### The countdown

`WeekCountdown` is the only ticking state in the whole wave.

`now` cannot be server-rendered without adding a prop to `ArenaTabsProps`, which Wave 3
froze and which page.tsx and arena-tabs.tsx both depend on — unfreezing it would drag
two other tracks' files into this one. So the component paints `RESETS IN —` on first
render and fills the real value in from a `useEffect` on mount. Both server and client
render the identical first paint, so there is no hydration mismatch, and the fill-in
lands in the same frame as hydration.

Cadence follows the FR's performance requirement: above the hour mark it re-computes
once per **minute**; below it, once per second, so the final hour reads
`RESETS IN 0D 0H 42M` and moves. At or past zero it shows `RESETS IN 0D 0H` and stops.
It never refetches — the next navigation picks up the new week.

The sub-hour second-level cadence is intentional even though the display has only
minute resolution, and it buys two concrete things. A 60-second timer started at an
arbitrary offset shows a minutes value that can be up to 59 seconds stale, which matters
most in the final hour when someone is actually watching the number. And the reset instant
is detected by noticing that the remaining time has *grown* — `getWeekReset()` rolls to the
next week rather than returning zero — so a 1 Hz tick freezes the readout within a second
of the boundary instead of up to a minute late. The cost is at most 3600 extra wakeups in
the last hour of a week, and only while the Arena is open.

All arithmetic goes through feature 03's `getWeekReset(now, timezone)`, which is already
DST-tested. This component does no date maths of its own.

When `thisWeek.outcome === 'tie-condition'` the countdown is replaced by **WEEK TIED!**
and the tug-of-war bar receives `tieSecured`, freezing it at centre. This is spec §5's
stated UI impact.

### Composition

- `HeroScoreboard` — viewer on the left, so `leftPoints` is `thisWeek[competition.me]`.
- `SafetyNetPips` — one per player, `runTarget={SAFETY_NET_RUN_TARGET}`,
  `gymTarget={SAFETY_NET_GYM_TARGET}`.
- `TugOfWarBar` — `position` is `tugOfWarPosition(p1Points, p2Points)`, whose sign is
  slot-absolute and **positive when p1 leads**. The bar's own contract is viewer-relative
  and inverted from that: negative means the *left* player dominates, and the left player
  is always the viewer. So the panel negates when the viewer is `p1` — their own lead has
  to push left — and passes the value through unchanged for `p2`, where a p1-positive
  value already points at the right side, which is where p1 is sitting. Getting this
  backwards shows each player losing while they are winning, and no unit test of either
  function on its own can catch it.
- `DailyShowdown` — `showGhosts`, `todayIndex` derived from the competition timezone.

### The safety-net floor, written once

`isSafetyNetSecured()` and `buildYearGrid()` currently derive "≥ 3 runs and ≥ 1 gym"
independently — a Wave 7 hardening item, harmless today because both are tested, but a
rule change that edits one site passes green. All three Wave 4 panels need those numbers
to render pips and labels, so leaving it alone would make it four sites.

The seed exports the two constants from `score.ts` and points both existing derivations
at them. Five lines, no behaviour change, and Wave 7's item closes instead of growing.
This is the one refactor in scope; AGENTS.md's ban on unrelated refactoring stands for
everything else.

## Feature 08 — Last Week

The same vertical order as This Week, with `GloryBanner` in the countdown's slot.

### Empty states

Two distinct paths render `NO PREVIOUS WEEK` and nothing else — no banner, no grid:

1. `lastWeek === null`. The shell hands null both before the rivalry's first full week
   and when that one RPC failed; this panel does not distinguish them either.
2. `lastWeek.weekStart < competition.startedOn`. The previous week predates the
   competition, so there is no result to show.

### Banner text

| `WeekOutcome` | Banner |
|---|---|
| `p1` | `ADA WINS WEEK 33` |
| `p2` | `LINUS WINS WEEK 33` |
| `draw` | `DRAW` |
| `tie-condition` | `WEEK TIED` |
| `empty` | `NO CONTEST` |
| `in-progress` | `WEEK 33` (unreachable; defensive branch) |

Names come from `CompetitionContext`, never from an email — spec §8 and AGENTS.md both
forbid surfacing an address. Long names truncate with an ellipsis rather than wrapping
to a third line.

**`NO CONTEST` supersedes FR 08.** The feature request says a week where neither player
logged anything renders `DRAW`. It was written before `WeekOutcome` gained the `empty`
variant, which the 2026-08-19 opponent-data-access decision (D7) added precisely so that
0–0 could stop being reported as a contested result. `resolveOutcome()` now maps 0–0 to
`empty` before it can ever reach the draw branch, so FR 08's wording is unreachable as
well as inconsistent with the year grid, which blacks the same week out. Owner confirmed
`NO CONTEST` on 2026-08-20. A consequence worth stating plainly: a genuine 0–0 contested
draw does not exist anywhere in this system, on any screen.

### Frozen presentation

- `TugOfWarBar` gets `frozen`, which removes the width transition and draws the vertical
  white centre line marking the starting position. `tieSecured` on the tie outcome.
- `DailyShowdown` gets `showGhosts={false}` and the `loser` side.
- Desaturation is per-component via the `desaturated` / `loser` props that feature 05
  already ships. The panel is never wrapped in a filter — the winner must stay bright.
- `loser` is derived from the outcome alone: `p1` → the side holding p2, `p2` → the side
  holding p1, everything else → `null`. Draw, tie and no-contest desaturate nobody.
- Nothing on this screen animates. No timers, no ticking state, no pulse.
- **`WorkoutBox`'s `locked` variant is deliberately unused in this wave.** Feature 05 ships
  it, and its own test frames it as "for a settled week" — which is exactly this screen. It
  is left unused anyway: `DailyShowdownProps` is frozen in the seed and has no discriminator
  to select it, and adding one would mean a Track B edit to a seed-owned file, which is the
  ambiguity the seed strategy exists to prevent. An un-trained day therefore renders `empty`
  on both week screens, identical in both. If the settled screen should dim its empty days,
  that is a follow-up that adds the prop deliberately, not something a track invents
  mid-wave.

Because desaturation is a colour-only signal, the banner states the outcome in words —
it is the panel's accessible heading, and it is the only thing a screen-reader user needs
in order to know who won.

## Feature 09 — All-Time

### Month grouping

A pure function in `src/utils/competition/year-grid-months.ts`, not in the panel:

```ts
export type WeekBoxState =
    | 'p1' | 'p2' | 'draw' | 'tie-condition' | 'empty' | 'in-progress' | 'out-of-range'

export type WeekBox = { isoWeek: number; state: WeekBoxState }
export type MonthRow = { month: number; label: string; weeks: WeekBox[] }

export function groupWeeksByMonth(grid: YearGrid | null, timezone: string): MonthRow[]
```

`WeekBox` deliberately carries no points: the grid renders only a week number and a
fill, and `YearWeek` still holds the points for any later feature that needs them.

It takes no `now`. It does not need one: `YearGrid.weeks` already stops at the current
week, so every future week is simply absent, and `resolveOutcome()` already stamped the
current week `in-progress` when the grid was built server-side. A second clock read here
could only disagree with the first. The box state is therefore just the week's outcome,
or `out-of-range` when the grid does not carry that week at all.

It always returns twelve rows, and it covers **every** ISO week of the year — 52 or 53
boxes — not merely the competition's range. Weeks the grid does not carry become
`out-of-range`, which is how "before `started_on`" and "still in the future" are told
apart from "played, nobody trained".

**A week belongs to the month containing its Monday**, resolved through feature 03's
already-tested `getWeekStartFor(isoYear, isoWeek, timezone)` in the competition's
timezone. This makes weeks that straddle a month boundary unambiguous, and the rule is
stated in a comment in the file — a reviewer will otherwise reasonably ask why week 5
sits in January rather than February.

The consequence FR 09 explicitly blesses: ISO week 1 can start in late December, so by
the Monday rule it lands in the DEC row of its own ISO year's grid, and the JAN row then
starts at week 2. Correctness over prettiness. A month row therefore holds at most six
boxes — five Mondays in a 31-day month, plus that case.

The current week's box is `in-progress` regardless of who is ahead. Its outcome from
`resolveOutcome()` is already `in-progress` unless both players have secured, in which
case it is `tie-condition` — and that is correct to show early, since the tie condition
can only ever become true.

### The seven box states

| State | Fill | Week number | Notes |
|---|---|---|---|
| `p1` / `p2` | solid winner accent | black | spec §4.C "Winner Box" |
| `draw` | vertical 50/50 split of both accents | black | equal points, both non-zero |
| `tie-condition` | same vertical split **plus a radiant border** | black | both secured 3 runs + 1 gym |
| `empty` | near-black | ~35% opacity | played, nobody trained |
| `in-progress` | charcoal, dashed foreground border | foreground | current week, no winner yet |
| `out-of-range` | dark charcoal (`--arena-empty`) | none | before `started_on`, or future |

**This supersedes spec §4.C's diagonal split.** The spec gave the diagonal to a single
"Tie Box" written before draw and tie-condition were distinguished. Wave 4 must render
both, and at ~44 px a diagonal and a vertical split are hard to tell apart. Owner's call
on 2026-08-20: vertical for both, and the tie-condition carries a radiant border.

The radiant border is a crisp white hairline hugging the box with a soft two-colour halo
bleeding outward — one utility in `globals.css`, layered box-shadows: a white ring at
~1.5 px, then a cyan and a lime glow at ~8 px blur. It deliberately echoes the
`drop-shadow` already on the secured safety-net shield, so the two screens say "secured"
the same way. It respects `prefers-reduced-motion` trivially, because it does not move.

The halo bleeds outside the box, so the grid runs `gap-1.5` rather than a hairline gap;
at a tighter gap the glow collides with the neighbouring week.

### Layout

`grid-cols-[2.25rem_repeat(6,1fr)]` — a short uppercase month label, then six week
columns. At 360 px with the page's `p-4`, that puts each box near 44 px, which is also
the minimum touch target AGENTS.md requires even though this grid is not interactive.
Boxes are `aspect-square` and `min-w-0` so a long week number cannot force overflow.

Week numbers are the tightest typography in the feature. They are the one place where
uppercase-bold has to give way to whatever stays legible at that size.

### Accessibility

Colour never carries the result alone. Every box has an accessible label naming the week
and the outcome in words — `"Week 33, Ada won"`, `"Week 35, draw"`, `"Week 36, tied"`,
`"Week 37, no workouts"`, `"Week 38, in progress"`. The split fill and the radiant border
are both decorative CSS; the label is the fact.

### Not interactive

Tapping a box does nothing. No year picker, no week detail. Both are out of scope.

## Data and security

No schema changes, no migrations, no RLS edits anywhere in this wave. A worker that
opens `supabase/migrations/` has misread the plan.

Every panel renders only what the Wave 2 RPCs already returned and Wave 3 already loaded:
per-day category and count for the week screens, per-week points and counts for the year
grid. No panel requests or displays the opponent's duration, distance or load. No panel
fetches anything client-side. Auth is enforced upstream by `page.tsx`'s guard.

## Testing

Vitest with jsdom and `@testing-library/react`, tests beside their source.

`src/test/arena-fixtures.ts` gives every track complete, valid builders for
`CompetitionContext`, `PlayerWeek`, `WeekScore` and `YearGrid`, so no two tracks invent
conflicting fixtures and no test needs an `as WeekScore` cast over an incomplete object.
It imports nothing from Supabase, so a UI test does not pull the database client into
jsdom.

What unit tests cannot reach, Track D does:

- A real `next build`, because the Server→Client serialization boundary is invisible to
  vitest by construction. Wave 2 broke it; Wave 3 added this check for that reason.
- A browser pass at 360 px against the local stack with `supabase/seed.sql` loaded,
  signed in as both Ada (`full`, p1, cyan) and Linus (`competitor`, p2, lime). The seed
  file exists specifically because Wave 3 shipped its four browser checks unperformed.

## Out of scope

- Feature 10's dopamine animation. `WorkoutBox` already carries the `animate` prop as a
  hook; Wave 4 renders the steady state and never sets it.
- Feature 11's realtime updates and toasts. Nothing here subscribes.
- Feature 12's push and deep linking.
- Feature 13's privacy hardening, and the remaining Wave 7 items other than the
  duplicated safety-net floor.
- Any history browser, year picker or week-detail view.
