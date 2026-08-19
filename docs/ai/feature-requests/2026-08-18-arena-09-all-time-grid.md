# Feature: "All-Time" — dominance grid

- **Spec source**: `docs/competition_ui_spec.md` §4.C
- **Depends on**: Opponent data access (04), Design system (05), Arena shell (06)
- **Parallel with**: This Week (07), Last Week (08) — each owns a different panel file

## Goal
Fill the `all-time` panel with a full-year macro view: one box per ISO week, filled with
the winner's colour.

## User problem
Weekly scores are forgettable. A year-at-a-glance grid is what makes the rivalry feel
like a season rather than a series of disconnected weeks.

## Desired behavior
Twelve rows, one per month, each holding the 4–5 weeks that belong to it — 52 or 53
boxes for the year. Each finished week is filled solid in the winner's neon colour with
the week number in black. Tied weeks are split diagonally in both colours. Weeks that
have not happened yet are dark charcoal.

## Acceptance criteria
- [ ] The grid renders 52 boxes in a normal year and 53 in a long ISO year
- [ ] Boxes are grouped into 12 month rows, each row labelled
- [ ] A week won by a player is a solid fill of that player's accent
- [ ] The week number is rendered in black on top of the fill
- [ ] A tied week is a 50/50 diagonal split of both accents
- [ ] A tie box's week number is black and legible over both halves (subtle shadow)
- [ ] A points draw and the 3-runs-1-gym tie condition are visually distinguishable
- [ ] Weeks after the current one are dark charcoal and empty
- [ ] Weeks before `competitions.started_on` are also dark charcoal and empty
- [ ] A week inside the competition's life that neither player played (`outcome: 'empty'`)
      is blacked out, and is distinguishable from a genuine 0–0 contested draw
- [ ] The current, in-progress week is visually distinct from both finished and future
      weeks (it has no winner yet)
- [ ] The whole grid fits 360 px wide with no horizontal scroll
- [ ] The grid is not interactive — tapping a box does nothing in this feature

## Main user flow
1. User opens `/arena`
2. Taps ALL-TIME (or swipes left twice)
3. Sees the whole year of results as a colour block

## Interfaces consumed
- `YearGrid` and `YearWeek` from feature 04's `loadYearGrid()`
- `WeekOutcome` from feature 03
- Player accent tokens from feature 05
- The `yearGrid: YearGrid` prop passed into `ArenaTabs` by feature 06

## Week-to-month assignment
A week belongs to the month containing its **Monday** (its ISO week start), computed in
the competition's timezone. This makes the assignment unambiguous for weeks that
straddle a month boundary. State this rule in a comment — a reviewer will otherwise
reasonably ask why week 5 sits in January rather than February.

## Files
- Replaces the placeholder `src/app/arena/all-time-panel.tsx`
- May add `src/app/arena/week-box.tsx` for the individual square (distinct from
  feature 05's `<WorkoutBox>` — this one is a week result, not a workout)
- Touches no other feature's panel

## Edge cases
- ISO year with 53 weeks → the extra box must have a month row to live in
- Year boundary: ISO week 1 can start in late December → it belongs to the ISO year, and
  by the Monday rule may land in a December-looking row. Prefer correctness over
  prettiness and document it
- The competition started mid-year → all weeks before `started_on` are empty, not draws
- A finished week where both players logged nothing → renders blacked out, NOT as a draw.
  Feature 04 surfaces this as `outcome: 'empty'`, a distinct `WeekOutcome` variant, so the
  panel never has to infer it from 0–0. **Superseded 2026-08-19** by the owner: this bullet
  previously required a tie/draw box. See
  `docs/superpowers/specs/2026-08-19-arena-04-opponent-data-access-design.md` D7.
- The current week → in-progress styling, no winner colour
- Both players secured the safety net → tie box (same visual as a draw is acceptable
  only if the acceptance criterion above is met another way — pick one and be consistent)
- A year with no data at all → an entirely charcoal grid, no error

## Data requirements
No schema changes. Uses feature 04's `get_competition_year` RPC via `loadYearGrid()`.

Note the RPC returns per-slot points and counts per week; deriving each week's
`WeekOutcome` uses feature 03's `resolveOutcome()`, so the win/tie rules stay in exactly
one place. Do not reimplement the tie rule in SQL or in this panel.

## UI requirements
- Mobile-first. 12 rows × up to 5 boxes is the natural mobile layout; use CSS grid
- Month labels are short and uppercase (JAN, FEB, …)
- Week numbers must stay legible at small box sizes — this is the tightest typography
  in the whole feature
- No horizontal overflow at 360 px

## Non-functional requirements
- Performance: up to 53 boxes, all static; no per-box state
- Accessibility: colour alone must not convey the winner. Each box carries an accessible
  label such as "Week 33, Player 1 won". The diagonal split is decorative CSS, so the tie
  case must be stated in that label
- Responsive: 360 px → tablet, where boxes may grow rather than the grid reflowing

## Security/permissions
- Auth: authenticated members only; enforced upstream by feature 06's page guard
- Data visibility: aggregate per-week points only — no per-day or per-session data
- Input validation: the year is derived server-side, not taken from user input

## Migration plan
N/A — no schema changes.

## Out of scope
- Browsing years other than the current one — no year picker in this feature
- Tapping a week to open its detail
- Any change to the This Week or Last Week panels
