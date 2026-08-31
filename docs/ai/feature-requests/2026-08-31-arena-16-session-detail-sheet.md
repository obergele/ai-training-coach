# Feature: Session detail sheet

- **Design source**: `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md` §6
- **Depends on**: Session detail access (14), Box face numbers (15)
- **Parallel with**: nothing — shares `daily-showdown.tsx` with 15, which lands first
- **Blocks**: nothing

## Goal
Make every box with real workouts tappable, opening a bottom sheet with the full stats of
each session that player logged that day.

## User problem
The box face answers "how much"; it cannot answer "what, when, and how hard". Both players
want the detail behind the other's numbers without leaving the Arena.

## Desired behavior
Tapping a filled box opens a bottom sheet titled with the player and the date, listing one
card per session that day — activity name, date, time, duration, distance where the
session has one, aerobic TE, anaerobic TE and load. Dismissing it returns to the grid with
focus back on the box that opened it.

## Acceptance criteria
- [ ] A box with at least one workout is a `<button>` with `aria-haspopup="dialog"`
- [ ] Ghost and empty boxes keep `role="img"` and are not focusable or tappable
- [ ] The sheet header names the player and the date
- [ ] Each session card shows all eight fields; a null renders as an em dash
- [ ] A session with no distance omits the distance row rather than showing `0 km`
- [ ] A two-session day renders two cards, in chronological order
- [ ] Distance renders with two decimals here, unlike the box face's one
- [ ] The sheet is read-only — no edit control, no delete control, no link to
      `/session/[id]`, for either player's sessions
- [ ] Backdrop tap, Escape and the close control all dismiss it
- [ ] Focus is trapped while open and returns to the originating box on close
- [ ] Works on both This Week and Last Week, for both columns
- [ ] Uses the `radix-ui` package already in `package.json` — **no new dependency**
- [ ] No horizontal overflow at 360 px
- [ ] `npm run build` passes — `DailyShowdown` becomes a client component inside
      `LastWeekPanel`, which is a server component, and vitest cannot see that boundary

## Main user flow
1. User opens `/arena` and sees their rival trained on Tuesday for 62 minutes
2. They tap the rival's Tuesday box
3. A sheet slides up: "LINUS — TUE 26 AUG 2026", one card, "Evening Run", 18:40, 1h 02m,
   11.10 km, aerobic 2.9, anaerobic 1.1, load 148
4. They dismiss it and tap their own Wednesday box to compare

## Interfaces consumed
- `DayEntry.sessions` (`SessionDetail[]`) from feature 14
- `formatDuration`, `formatDistance`, `formatTe`, `formatSessionDate` from
  `src/utils/competition/format.ts`
- `PlayerWeek.displayName` and `accent` for the header

## Files
- Adds `src/components/ui/dialog.tsx` (shadcn-ui dialog primitive, from `radix-ui`)
- Adds `src/app/arena/session-detail-sheet.tsx` and its test
- Edits `src/app/arena/daily-showdown.tsx` and `daily-showdown.test.tsx` — adds
  `'use client'`, the button, and the open/close state
- Touches neither panel

## Edge cases
- Three or more sessions in a day → three or more cards; the sheet body scrolls, the page
  behind it does not
- A very long activity name → wraps or truncates, never overflows
- Tapping a box, dismissing, and tapping another → the second sheet shows the second day's
  data, not stale content from the first
- Opening a sheet on Last Week's desaturated loser side → the sheet itself is fully legible;
  desaturation is a grid affordance, not a data one
- A session with null duration **and** null load → the card still renders, with dashes

## Data requirements
None. Feature 14 supplies everything, and it is already in the page payload — there is no
fetch on tap and therefore no loading or error state inside the sheet.

## UI requirements
Mobile-first, per AGENTS.md. The sheet is the primary interaction of this feature and is
verified on a 360 px viewport before desktop.
