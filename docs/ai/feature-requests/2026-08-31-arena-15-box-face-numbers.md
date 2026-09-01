# Feature: Duration and distance on the workout boxes

- **Design source**: `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md` §5
- **Depends on**: Session detail access (14)
- **Parallel with**: nothing — shares `daily-showdown.tsx` with 16, land 15 first
- **Blocks**: nothing

## Goal
Put each day's total duration, and its total distance where it has one, on the face of
every workout box in This Week and Last Week, for both players.

## User problem
"They trained on Tuesday" is a much weaker taunt than "they ran 12 km on Tuesday". The
grid currently shows only the category.

## Desired behavior
Every filled box carries a second line under the category words: the day's total duration,
and the day's total distance if any session that day recorded one. Both players' columns
show it. Ghost and empty boxes are unchanged.

## Acceptance criteria
- [ ] A single-workout day shows that workout's duration, e.g. `45m`
- [ ] A day with a distance shows it too, e.g. `45m · 8.2 km`, one decimal place
- [ ] A day with two or more workouts shows the summed duration and summed distance
- [ ] A gym-only day shows a duration and no distance at all — never `0 km`
- [ ] A day whose durations are all null shows an em dash, not `0m`
- [ ] The numbers line is `tabular-nums` and does not inherit the category line's
      `tracking-wider font-black`
- [ ] `ghost`, `empty` and `locked` variants render no numbers
- [ ] Both This Week and Last Week show them, including Last Week's desaturated loser side
- [ ] The accessible label for a filled box includes the totals
- [ ] **No horizontal overflow at 360 px**, verified in a browser
- [ ] Touch targets remain at least 44 px

## Main user flow
1. User opens `/arena`
2. THIS WEEK is already selected
3. Without tapping anything, they can see how long each of them trained each day, and how
   far where distance applies

## Interfaces consumed
- `DayEntry.totalDurationMinutes`, `DayEntry.totalDistanceKm` from feature 14
- `formatDuration`, `formatDistance` from `src/utils/competition/format.ts`

## Files
- Edits `src/components/arena/workout-box.tsx` and `workout-box.test.tsx`
- Edits `src/app/arena/daily-showdown.tsx` and `daily-showdown.test.tsx` — passes the
  totals through and extends `cellLabel`
- Touches neither panel

## Edge cases
- A three-workout day → the box still shows the first two categories, and the totals cover
  **all three** sessions
- A very long total, e.g. `3h 20m · 42.2 km` at 360 px → must wrap or shrink rather than
  overflow; this is the tightest case and is the one to check in the browser
- Last Week's loser side → numbers desaturate with the rest of the box
- A day where one player has a distance and the other does not → the two boxes are
  different heights, which is acceptable as long as the day spine stays centred

## Data requirements
None. Feature 14 supplies everything.

## UI requirements
Mobile-first, per AGENTS.md. 360 px is the binding constraint and the design's §5 records
that a column is roughly 148 px wide there.
