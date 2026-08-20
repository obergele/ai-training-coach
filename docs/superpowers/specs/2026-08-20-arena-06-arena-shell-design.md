# Arena Wave 3 — Arena shell (route, navigation, swipeable tabs)

- **Date**: 2026-08-20
- **Feature**: `arena-06` (arena shell)
- **Feature request**: `docs/ai/feature-requests/2026-08-18-arena-06-arena-shell.md`
- **Parent spec**: `docs/competition_ui_spec.md` §3
- **Predecessor**: `docs/superpowers/specs/2026-08-19-arena-04-opponent-data-access-design.md`
- **Branch**: `arena-wave-3`, based on `main` at `bf78df4`
- **Status**: design approved by the owner on 2026-08-20, ready for implementation planning

## 1. Scope

The first Arena UI. One server-rendered `/arena` route that loads the current week, the
previous week and the current year in a single pass, and one client component that swaps
between them with no network request and no reload.

The three panels are **placeholders**. Features 07, 08 and 09 each replace exactly one of
them, which is what lets those three be built in parallel in Wave 4.

No schema changes. No new dependencies. No RLS policy touched. Every byte of competition
data arrives through Wave 2's loaders.

Blocks features 07, 08, 09 and 11.

## 2. Decisions

Taken during brainstorming on 2026-08-20 and confirmed by the owner.

| # | Decision | Rationale |
|---|---|---|
| D1 | Built by **two parallel workers** plus a serial verification pass, not one worker | The server page and the client tab machinery share no logic and meet at a fixed props shape. Same seam Wave 2 used. The index's "1 worker" note predates knowing what the seam looks like. |
| D2 | **Custom segmented control**, not `@/components/ui/tabs` | The FR asks for a justification either way. The swipe requires all three panels mounted side by side in a `translateX` track; Radix's `TabsContent` unmounts inactive panels, and `forceMount` still stamps `hidden` on them, so a slide means fighting the primitive. Hand-writing `role="tablist"`/`role="tab"`/`aria-selected` plus arrow keys is ~50 lines and is unit-tested. It also reaches the spec's pill styling without overriding shadcn defaults. |
| D3 | Add **`loadArenaScreen()`** to `queries.ts` rather than calling the four Wave 2 loaders | Each existing loader independently re-resolves the competition context, so the FR's literal reading costs 7 RPC round trips and 4 Supabase clients per page load. `queries.ts` already has the private `loadContext()` and `weekScoreFor()` helpers this needs. One context RPC plus three aggregate RPCs in parallel, on one client. Purely additive — the four existing exports keep their signatures and their tests. |
| D4 | The `?tab=` URL is written with **`window.history.replaceState`**, never `router.replace` | `router.replace('/arena?tab=x')` is a real App Router navigation: it refetches the route's RSC payload. That directly violates the FR's "switching tabs triggers zero network requests". Next 16 supports calling `window.history.replaceState` for shallow URL updates without tearing the router state. `replaceState` (not `pushState`) is also what satisfies "no new history entry per swipe". |
| D5 | **Threshold snap** swipe, not follow-the-finger | Pointer position is recorded on `pointerdown` and read once on `pointerup`. Nothing re-renders during the drag, vertical page scroll is never captured, and the whole decision is a pure function that jsdom can test. Follow-the-finger would need per-move state, a scroll-direction lock, and a browser to test. |
| D6 | A new **`getPreviousIsoWeek()`** in `week.ts` | `week.ts` cannot currently step backwards, and "the previous ISO week" is exactly the calculation that gets fumbled: week 1 of 2027 is preceded by week **53** of 2026, not week 52. Derived by taking `getWeekStartFor()` minus 7 days and re-reading the ISO year and week off that date, so it reuses the tested path rather than adding arithmetic. |
| D7 | `ARENA` sits **directly after `Log`** in `NAV_LINKS` | Owner's call: the competitor tier must read `History · Log · Arena` left to right. `navLinksFor()` filters while preserving list order, so this position produces exactly that for the competitor and keeps Arena prominent (third of eight) for the full tier. |
| D8 | The nav icon is **`Swords`** from `lucide-react` | Already a dependency. AGENTS.md forbids adding an icon dependency, and the FR repeats the ban. |
| D9 | Empty and error are **distinct** states | "No competition" is a normal condition with a designed empty state and no tab control. "Context resolved but a dataset did not" is a failure. Wave 2's loaders return `null` for both, so `loadArenaScreen()` must distinguish them by *which* value is null, not by throwing. |
| D10 | `page.tsx` re-verifies the user with `createClient()` even though middleware already did | Required by the FR's security section. Defence in depth: the middleware matcher is a regex that a future edit could narrow. |
| D11 | The frozen props take **`yearGrid: YearGrid \| null`**, widening the FR's `yearGrid: YearGrid` | The FR's own edge-case list says an RPC failure must "render an error card, do not crash the whole page", but its props table leaves `yearGrid` non-nullable — so a failed year RPC would have no legal representation short of blanking the entire Arena, including This Week, which is the screen people actually open. Widening by one character makes `yearGrid` symmetric with `lastWeek` and confines the failure to the All-Time panel. **This supersedes the props block in feature 06's "Interfaces produced" section.** `thisWeek` stays non-nullable: the shell genuinely cannot function without the current week, so that case is the error card (§5.4). Feature 09 must handle a `null` grid. |

## 3. The frozen contract

This section is the seam between the two workers. **Neither may change it unilaterally.**

Track A's `page.tsx` imports Track B's `arena-tabs.tsx`, so Track A cannot typecheck
against a worktree where that file does not exist. Both files below are therefore written
into a **seed commit on `arena-wave-3` before either worktree is created**, and both
worktrees branch from it.

### 3.1 `src/app/arena/arena-tab.ts`

Owned by neither track. **Edited by neither track.** Consumed by both.

```ts
export const ARENA_TABS = ['last-week', 'this-week', 'all-time'] as const
export type ArenaTab = (typeof ARENA_TABS)[number]

/** Anything that is not one of the three values falls back to 'this-week'. */
export function parseArenaTab(value: string | string[] | undefined): ArenaTab
```

`parseArenaTab` accepts `string[]` because Next's `searchParams` yields an array when a
query key repeats (`/arena?tab=a&tab=b`). An array is not a valid tab and falls back.

### 3.2 `src/app/arena/arena-tabs.tsx`

Seeded as a **stub** carrying the exact final props signature and rendering a
`data-testid="arena-tabs"` marker. Track B replaces its body wholesale. Track A never
opens it, so the merge is one-sided by construction.

```tsx
'use client'

export type ArenaTabsProps = {
  initialTab: ArenaTab
  competition: CompetitionContext
  thisWeek: WeekScore
  lastWeek: WeekScore | null
  yearGrid: YearGrid | null
}

export function ArenaTabs(props: ArenaTabsProps): React.JSX.Element
```

Every prop is plain JSON — strings, numbers, booleans, arrays and object literals. No
`Date`, no function, no class instance crosses the boundary. This is deliberate and is
what Track C's `next build` exists to prove.

### 3.3 `loadArenaScreen()`

Track A owns the implementation, but the shape is fixed here because the seeded stub's
props are derived from it.

```ts
export type ArenaScreenData = {
  competition: CompetitionContext
  thisWeek: WeekScore | null
  lastWeek: WeekScore | null
  yearGrid: YearGrid | null
}

/** null = the caller is in no competition. A null field = that RPC failed. */
export async function loadArenaScreen(now: Date): Promise<ArenaScreenData | null>
```

`now` is a parameter, not a clock read, for the reason `compose.ts` already documents: a
function that reads the clock twice can straddle Sunday midnight and disagree with itself
about which week is current.

## 4. Architecture

```
/arena (Server Component)
  ├─ createClient().auth.getUser()      → redirect('/login') if absent
  ├─ loadArenaScreen(new Date())        → 4 RPC round trips, one client
  │    null            → <ArenaEmptyState/>      (no tab control, per the FR)
  │    thisWeek null   → <ArenaErrorState/>
  └─ <ArenaTabs initialTab={parseArenaTab(searchParams.tab)} .../>   (Client)
       ├─ <SegmentedTabs/>        role=tablist, pill, arrow keys
       └─ swipe track             three panels mounted, translateX(-index * 100%)
            ├─ <LastWeekPanel/>   placeholder
            ├─ <ThisWeekPanel/>   placeholder
            └─ <AllTimePanel/>    placeholder
```

### 4.1 Track A owns these files and nothing else

| File | Responsibility |
|---|---|
| `src/utils/competition/week.ts` *(modify)* | Add `getPreviousIsoWeek()`. |
| `src/utils/competition/week.test.ts` *(modify)* | Cases including the 2027-W01 → 2026-W53 rollover. |
| `src/utils/competition/queries.ts` *(modify)* | Add `loadArenaScreen()` and the `ArenaScreenData` type. Additive only. |
| `src/utils/competition/queries.test.ts` *(modify)* | Round-trip count, null-on-failure, and the no-competition case, with the client mocked. |
| `src/app/arena/page.tsx` *(create)* | Auth guard, data load, state selection, tab-param validation. |
| `src/app/arena/page.test.tsx` *(create)* | Redirect, empty, error, happy path, and `?tab=` handling, with `ArenaTabs` mocked. |
| `src/app/arena/arena-empty-state.tsx` *(create)* | The "Arena is not set up" card. |
| `src/app/arena/arena-error-state.tsx` *(create)* | The "could not load" card. |
| `src/utils/profile/nav-links.ts` *(modify)* | Add the `ARENA` entry after `Log`. |
| `src/utils/profile/nav-links.test.ts` *(modify)* | Assert the competitor tier resolves to `History · Log · Arena`, in that order. |
| `src/components/bottom-nav.test.tsx` *(modify)* | Assert `/arena` is highlighted on the Arena route. |

`bottom-nav.tsx` itself needs **no edit** — it renders whatever `navLinksFor()` returns and
its active check already handles an exact path match. The FR's conflict warning is spent:
feature 02 landed first and pre-allow-listed `/arena` in `COMPETITOR_ROUTES`.

### 4.2 Track B owns these files and nothing else

| File | Responsibility |
|---|---|
| `src/app/arena/arena-tabs.tsx` *(replace the stub)* | Tab state, URL sync, wiring. Props signature is frozen — do not change it. |
| `src/app/arena/arena-tabs.test.tsx` *(create)* | Initial tab, tab switching, URL writes, panel mounting. |
| `src/app/arena/segmented-tabs.tsx` *(create)* | Presentational control. `role="tablist"`, three `role="tab"`, `aria-selected`, arrow keys, 44 px targets. |
| `src/app/arena/segmented-tabs.test.tsx` *(create)* | Semantics, keyboard, click. |
| `src/app/arena/use-swipe.ts` *(create)* | Pointer handlers plus the pure `resolveSwipe()` decision function. |
| `src/app/arena/use-swipe.test.ts` *(create)* | Threshold, direction dominance, no wrap-around at either end. |
| `src/app/arena/this-week-panel.tsx` *(create)* | Placeholder. Name plus `data-testid="this-week-panel"`. |
| `src/app/arena/last-week-panel.tsx` *(create)* | Placeholder. Renders `NO PREVIOUS WEEK` when `lastWeek` is null. |
| `src/app/arena/all-time-panel.tsx` *(create)* | Placeholder. |

Track B does **not** open `page.tsx`, `queries.ts`, `week.ts`, `nav-links.ts`, or
`arena-tab.ts`.

### 4.3 Track C — serial, after A and B merge

Owns no source file. Verifies what unit tests structurally cannot. See §6.

## 5. Behaviour

### 5.1 Tab state and the URL

`arena-tabs.tsx` holds the active tab in `useState`, seeded from `initialTab`. On every
change it schedules a debounced (~150 ms) `window.history.replaceState` writing
`/arena?tab=<value>`. The debounce is what stops rapid swiping from thrashing the URL;
`replaceState` is what stops each swipe becoming a back-button step.

The component never reads `useSearchParams()`. The URL is an output, not an input, after
first render — reading it back would couple the panel to a value it just wrote.

### 5.2 Swipe

`resolveSwipe({ dx, dy, index, count })` is pure and returns the next index:

- Ignore the gesture unless `|dx| >= 48` and `|dx| > |dy|` — the dominance check is what
  keeps a vertical page scroll from being read as a tab change.
- Swiping left (negative `dx`) moves **forward** one tab, right moves back one.
- Clamp at both ends. No wrap-around: a swipe past `all-time` does nothing.

Handlers are `onPointerDown` / `onPointerUp` on the track container only.

### 5.3 Accessibility

The control is fully operable without swiping: `ArrowLeft` / `ArrowRight` move between
tabs, `Home` / `End` jump to the ends, and focus follows selection. Each tab carries
`aria-controls` pointing at its panel and each panel carries `role="tabpanel"` and
`aria-labelledby`. Inactive panels are `aria-hidden` and removed from the tab order —
they are mounted for the slide, which must not mean they are readable by a screen reader.

### 5.4 Empty and error states

| Condition | Render |
|---|---|
| `loadArenaScreen()` returns `null` | Empty-state card explaining the Arena is not set up. **No tab control.** |
| `thisWeek` is `null` | Error card. The screen cannot function without the current week. |
| `lastWeek` is `null` | Normal render. The `last-week` tab shows `NO PREVIOUS WEEK`. |
| `yearGrid` is `null` | Normal render. The `all-time` placeholder shows its own empty text. |

`lastWeek` is `null` both before the competition's first full week and when that RPC
failed. The shell does not distinguish them; feature 08 may.

### 5.5 Layout

Mobile-first, 360 px with no horizontal page overflow. The swipe track is the only
horizontally-transformed element and its container is `overflow-hidden`. Tab labels are
bold uppercase. Touch targets are at least 44×44 px. The page reserves bottom padding for
`BottomNav`, matching the `pb-24` other pages use.

## 6. Testing and verification

Vitest, co-located, per the repo convention. `src/lint-gate.test.ts` runs ESLint as part of
the suite, so an unused import is a test failure.

Track C then runs the checks no unit test can reach:

1. **`npm run build`.** The only thing that catches a Server→Client serialization break at
   the `page.tsx` → `arena-tabs.tsx` boundary. Vitest renders both sides in one jsdom
   process and has no RSC boundary to violate, so a green suite proves nothing here.
2. **A throwaway Playwright script** against `npm run dev`, at 360 px:
   - tab change and swipe issue **zero network requests** (the FR's headline requirement,
     and the one D4 exists to satisfy)
   - `/arena?tab=all-time` cold-loads on the All-Time tab
   - `document.documentElement.scrollWidth <= 360`
   - the back button leaves `/arena` rather than stepping through tab changes

   `playwright` is already an unused devDependency, so this adds nothing to
   `package.json`. The script is verification scaffolding, not a committed test harness —
   it lives in the scratchpad and its results go in the run log.
3. `npm run lint`, `npm run typecheck`, `npm run test` over the merged branch.

## 7. Out of scope

- The contents of the three panels (features 07, 08, 09)
- The dopamine-hit animation (10), toasts and realtime (11), web push (12)
- Any schema change, migration, or RLS edit
- The Wave 7 hardening follow-ups recorded in the index
- Committing a Playwright test harness or adding a browser-test npm script

## 8. Risks

| Risk | Mitigation |
|---|---|
| `history.replaceState` conflicting with the App Router's own history bookkeeping | Track C's back-button assertion is precisely this test. If it misbehaves, fall back to writing the URL only on tab settle rather than debounced. |
| Track B changing the frozen props signature to suit its implementation | The stub is committed before dispatch and Track A compiles against it. A signature change breaks Track A's build at merge, loudly. |
| The mounted-but-inactive panels being announced by screen readers | `aria-hidden` plus removal from the tab order, asserted in `arena-tabs.test.tsx`. |
| Pointer handlers swallowing vertical scroll on a long panel | The `\|dx\| > \|dy\|` dominance check, unit-tested in `use-swipe.test.ts`. |
