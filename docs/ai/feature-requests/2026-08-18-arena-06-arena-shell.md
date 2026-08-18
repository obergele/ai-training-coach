# Feature: Arena shell — route, navigation, and swipeable tabs

- **Spec source**: `docs/competition_ui_spec.md` §3
- **Depends on**: Competition foundation (03), Opponent data access (04),
  Design system (05)
- **Conflict warning**: edits `src/components/bottom-nav.tsx`, which feature 02 also
  edits. Land one before starting the other.
- **Blocks**: This Week (07), Last Week (08), All-Time (09), Toasts (11)

## Goal
Create the `/arena` route, put ARENA in the bottom nav, and build the segmented
tab control that swaps between the three views instantly — with all three datasets
fetched once on the server.

## User problem
The three competition views are variations on one screen. Making each a separate route
would cause a full page load on every tab change, which the spec explicitly rules out.

## Desired behavior
`/arena` is one server-rendered page that loads the current week, last week, and the
current year in a single pass, then hands all three to a client component. The
segmented control and horizontal swipes switch views with no network request and no
reload. The active tab is reflected in the URL so notifications can deep-link to it.

## Acceptance criteria
- [ ] `/arena` route exists and is auth-guarded server-side
- [ ] ARENA appears in `BottomNav` and is highlighted on `/arena`
- [ ] The pill-shaped segmented control shows `LAST WEEK | THIS WEEK | ALL-TIME`
- [ ] `THIS WEEK` is the default tab
- [ ] Tapping a tab swaps the view with no page reload and no refetch
- [ ] Swiping horizontally moves one tab in the swipe direction
- [ ] Swiping past the first or last tab does nothing (no wrap-around)
- [ ] The URL reflects the active tab via `?tab=last-week|this-week|all-time`
- [ ] Loading `/arena?tab=all-time` directly opens on the All-Time tab
- [ ] Changing tabs updates the URL without pushing a new history entry per swipe
- [ ] A user in no competition sees an empty state, not an error
- [ ] All three tab panels are rendered by placeholder components in this feature

## Main user flow
1. User taps ARENA in the bottom nav
2. `/arena` loads showing THIS WEEK
3. User swipes left
4. ALL-TIME slides in instantly; the URL becomes `/arena?tab=all-time`

## Interfaces produced

`src/app/arena/page.tsx` — Server Component. Calls `loadMyCompetition()`,
`loadCurrentWeekScore()`, `loadWeekScore()` for the previous ISO week, and
`loadYearGrid()` for the current ISO year, then renders:

`src/app/arena/arena-tabs.tsx` — Client Component:
```tsx
type ArenaTab = 'last-week' | 'this-week' | 'all-time'

type ArenaTabsProps = {
  initialTab: ArenaTab
  competition: CompetitionContext
  thisWeek: WeekScore
  lastWeek: WeekScore | null
  yearGrid: YearGrid
}
```

Feature 07 replaces the `this-week` placeholder, 08 the `last-week` placeholder, and 09
the `all-time` placeholder. Each of those features touches **only its own panel
component**, which is what makes them safe to build in parallel.

Placeholder components created here (each just renders its name plus a `data-testid`):
- `src/app/arena/this-week-panel.tsx`
- `src/app/arena/last-week-panel.tsx`
- `src/app/arena/all-time-panel.tsx`

## Edge cases
- Empty state: no competition → a single card explaining the Arena is not set up.
  Do not render the tab control
- Last week has no data (first week of the rivalry) → `lastWeek` is `null`; the tab is
  still shown and its panel renders "NO PREVIOUS WEEK"
- Error state: an RPC fails → render an error card, do not crash the whole page
- Auth state: logged out → existing middleware redirects to `/login`
- A `?tab=` value that is not one of the three → fall back to `this-week`
- Rapid swiping → debounce so the URL does not thrash

## Data requirements
No schema changes. Consumes feature 04's query wrappers only.

## UI requirements
- Mobile-first. The whole screen must work at 360 px wide with no horizontal overflow
  (the swipe container itself is the only horizontally-scrolling element)
- Segmented control: pill-shaped, dark gray, per spec §3. Consider
  `@/components/ui/tabs` (already in the repo) before building a custom control, but the
  swipe requirement may make a custom implementation simpler — justify whichever is chosen
- Tab labels are bold uppercase
- Touch targets at least 44×44 px
- `BottomNav` gains an ARENA entry. Pick an existing `lucide-react` icon — do not add a
  new icon dependency. Note that with 8 items the nav is tight at 360 px; either shorten
  labels or, preferably, land feature 02 first so competitor-tier users see only four
- Swipe: implement with plain pointer/touch handlers. **Do not add a gesture library** —
  AGENTS.md requires justifying every new dependency

## Non-functional requirements
- Performance: exactly one server render fetches all three datasets; switching tabs
  triggers zero network requests
- Accessibility: the segmented control uses proper `role="tablist"` / `role="tab"` /
  `aria-selected` semantics and is operable by keyboard, not swipe alone
- Responsive: 360 px → tablet

## Security/permissions
- Auth: authenticated users only; the page verifies the user server-side with
  `createClient()` in addition to the middleware check
- Data visibility: all data arrives pre-filtered from feature 04's RPCs
- Input validation: the `tab` query parameter is validated against the three allowed
  values before use

## Migration plan
N/A — no schema changes.

## Out of scope
- The actual contents of the three panels (features 07, 08, 09)
- The dopamine-hit animation (feature 10)
- Toasts and realtime (feature 11)
