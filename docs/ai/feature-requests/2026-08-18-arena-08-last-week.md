# Feature: "Last Week" — frozen podium screen

- **Spec source**: `docs/competition_ui_spec.md` §4.B
- **Depends on**: Opponent data access (04), Design system (05), Arena shell (06)
- **Parallel with**: This Week (07), All-Time (09) — each owns a different panel file

## Goal
Fill the `last-week` panel with a frozen, settled version of the weekly screen that
declares a winner and visually demotes the loser.

## User problem
A competition needs a scoreboard that stays put. The active screen resets every Monday;
without this, last week's result vanishes the moment it is decided.

## Desired behavior
The same layout as This Week, but settled: the countdown is replaced by a verdict
banner, the loser's side is desaturated, the tug-of-war is locked in its final position
with the starting centre marked, and nothing pulses or animates.

## Acceptance criteria
- [ ] The countdown is replaced by a banner of glory, e.g. "PLAYER 1 WINS WEEK 33"
- [ ] A points draw renders "DRAW"
- [ ] The tie condition renders a distinct banner, e.g. "WEEK TIED", not "DRAW"
- [ ] The winner's UI elements render at full brightness
- [ ] The loser's colours drop to 50% opacity
- [ ] On a draw or a tie, neither side is desaturated
- [ ] The tug-of-war bar is frozen: no transition, plus a vertical white line at centre
      marking the starting position
- [ ] No ghost boxes are rendered anywhere on this screen
- [ ] No pulsing or other animation runs on this screen
- [ ] The daily showdown grid otherwise matches This Week's rendering
- [ ] Player names in the banner come from `CompetitionContext`, never from an email

## Main user flow
1. User opens `/arena`
2. Taps LAST WEEK (or swipes right)
3. Sees who won the previous week and on which days it was decided

## Interfaces consumed
- `WeekScore` (for the previous ISO week) and `WeekOutcome` from feature 03
- `<WorkoutBox desaturated>`, `<TugOfWarBar frozen>`, `<SafetyNetPips desaturated>`,
  `<HeroScoreboard loser>` from feature 05 — every "frozen"/"desaturated" affordance
  this screen needs is already a prop
- The `lastWeek: WeekScore | null` prop passed into `ArenaTabs` by feature 06

## Files
- Replaces the placeholder `src/app/arena/last-week-panel.tsx`
- May add `src/app/arena/glory-banner.tsx`
- If This Week (07) has already extracted a shared `daily-showdown.tsx`, reuse it and
  drive the differences through props (`showGhosts={false}`, `desaturateLoser`). Do not
  copy the grid. If 07 has not landed, build the grid here and let 07 reuse it — the two
  workers must agree on who extracts it, so **whichever lands second does the reuse**

## Edge cases
- Empty state: no previous week (first week of the rivalry) → render "NO PREVIOUS WEEK"
  and nothing else; do not render a banner or an empty grid
- The previous week is before `competitions.started_on` → same empty state
- A week where neither player logged anything → "DRAW" with a centred frozen bar
- The tie condition fired even though one player had more points → the banner must say
  the week was tied, and the scoreboard still shows the real point totals
- Both players secured **and** points are equal → still the tie banner, not "DRAW"
- Very long display names in the banner → truncate with ellipsis rather than wrap to
  three lines
- Week 1 of a year, where "last week" is week 52 or 53 of the previous ISO year

## Data requirements
No schema changes. The previous week's `WeekScore` is fetched by feature 06's page via
`loadWeekScore(prevIsoYear, prevIsoWeek)`.

## UI requirements
- Mobile-first, same vertical order as This Week with the banner in the countdown's slot
- The banner is the loudest element on the screen: large, bold, uppercase
- Desaturation is applied via the components' `desaturated` prop, not by wrapping the
  panel in a filter — the winner must stay fully bright
- No horizontal overflow at 360 px

## Non-functional requirements
- Performance: fully static once rendered; no timers, no ticking state
- Accessibility: the banner is the panel's accessible heading. Since desaturation is a
  colour-only signal, the banner text must state the outcome explicitly
- Responsive: 360 px → tablet

## Security/permissions
- Auth: authenticated members only; enforced upstream by feature 06's page guard
- Data visibility: same opponent data as This Week — aggregate-only until Wave 8
  (2026-08-31) added a fourth RPC returning per-session detail; see AGENTS.md rule 6
- Input validation: N/A

## Migration plan
N/A — no schema changes.

## Out of scope
- Any week other than the immediately previous one — there is no history browser
- Punishments and the Wall of Shame (spec §5 is out of scope for this whole project)
- Any change to the This Week or All-Time panels
