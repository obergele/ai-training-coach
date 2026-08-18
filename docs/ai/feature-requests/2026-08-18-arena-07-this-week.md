# Feature: "This Week" — active matchup screen

- **Spec source**: `docs/competition_ui_spec.md` §4.A
- **Depends on**: Opponent data access (04), Design system (05), Arena shell (06)
- **Parallel with**: Last Week (08), All-Time (09) — each owns a different panel file
- **Blocks**: Dopamine hit (10)

## Goal
Fill the `this-week` panel with the live matchup: countdown, hero scoreboard, safety-net
tracker, tug-of-war bar, and the daily showdown grid.

## User problem
This is the screen the whole feature exists for — the at-a-glance answer to "am I
winning, and what do I need to do about it?"

## Desired behavior
The default Arena view shows the current ISO week's state for both players: how long
until reset, the score, whether the tie shield is secured, who is dominating, and a
seven-day grid of exactly what each player did — including the taunt when one player
trained and the other did not.

## Acceptance criteria
- [ ] Header shows the current week number and a live countdown, e.g. "Resets in 2d 14h"
- [ ] The countdown ticks down without a page refresh and is computed in the
      competition's timezone
- [ ] Hero scoreboard shows both point totals, massive, in each player's accent
- [ ] Safety-net pips show 3 run slots and 1 gym slot per player, filling as completed
- [ ] When a player's safety net is secured, their pips become a glowing locked shield
- [ ] When **both** players are secured, the header reads "Week Tied!" and the
      tug-of-war bar is frozen at centre
- [ ] Tug-of-war bar pushes outward from the centre line toward whoever is ahead
- [ ] Daily showdown renders three columns: P1 boxes, a centre day spine (M T W T F S S),
      P2 boxes
- [ ] A day with one workout renders a solid neon box with the category in black
- [ ] A day with two or more workouts renders the transparent double-border box
- [ ] A day where the opponent trained and this player did not renders a pulsing ghost box
- [ ] A day where neither trained renders an empty charcoal box
- [ ] Past and future empty days are visually identical
- [ ] The current day is not specially highlighted (the spec does not ask for it)
- [ ] No horizontal overflow at 360 px

## Main user flow
1. User opens `/arena`
2. THIS WEEK is already selected
3. They see the score, how far off the tie shield they are, and which days their
   opponent beat them on

## Interfaces consumed
- `WeekScore`, `PlayerWeek`, `DayEntry`, `WeekOutcome` from feature 03
- `getWeekReset()` from feature 03 for the countdown
- `tugOfWarPosition()` from feature 03
- `<WorkoutBox>`, `<TugOfWarBar>`, `<SafetyNetPips>`, `<HeroScoreboard>` from feature 05
- The `thisWeek: WeekScore` and `competition: CompetitionContext` props already passed
  into `ArenaTabs` by feature 06

## Files
- Replaces the placeholder `src/app/arena/this-week-panel.tsx`
- May add `src/app/arena/daily-showdown.tsx` and `src/app/arena/week-countdown.tsx`
  if the panel exceeds ~200 lines (AGENTS.md caps components at ~300)
- Touches no other feature's panel

## Edge cases
- Both players at 0 points → `0 - 0`, bar centred, no ghost boxes anywhere
- Ghost box logic is per-day and per-player: it appears only when the *other* player has
  at least one workout that day and this player has none
- Both players trained on the same day → two solid boxes, no ghosts
- A player secures the safety net but is behind on points → the shield still shows;
  the outcome is only decided when both are secured
- Countdown reaching zero while the page is open → show "Resets in 0d 0h"; do not
  auto-refresh the data (the next navigation picks up the new week)
- DST change inside the week → countdown stays correct (guaranteed by feature 03's tests)
- A category of `OTHER` → renders the literal text `OTHER` in the box
- Three or more workouts in one day → double box showing the first two categories;
  the point total still counts all of them

## Data requirements
No schema changes. All data arrives via feature 04's `loadCurrentWeekScore()`.

## UI requirements
- Mobile-first, per AGENTS.md, and this is the primary screen of the feature
- Vertical order per spec: header/countdown → hero scoreboard → safety net → tug-of-war
  → daily showdown
- Bold uppercase text throughout; no icons for workout types (spec §2)
- The daily grid must fit 360 px: two workout columns plus a narrow centre spine
- Bottom padding must clear the fixed `BottomNav` (the root layout already applies `pb-16`)

## Non-functional requirements
- Performance: no client-side data fetching; the countdown is the only ticking state and
  should update once per minute, not once per second, above the hour mark
- Accessibility: the scoreboard has an `aria-label` stating the score in words; each
  workout box exposes its day and category to screen readers; the ghost box is
  `aria-hidden` decoration with the empty state announced normally
- Responsive: 360 px → tablet

## Security/permissions
- Auth: authenticated members only; enforced upstream by feature 06's page guard
- Data visibility: renders only what feature 04's RPC returns — category and count.
  This panel must never request or display opponent duration, distance, or load
- Input validation: N/A

## Migration plan
N/A — no schema changes.

## Out of scope
- The celebratory animation on logging (feature 10) — this feature renders the
  steady state only
- Realtime updates while the page is open (feature 11)
- Any change to the Last Week or All-Time panels
