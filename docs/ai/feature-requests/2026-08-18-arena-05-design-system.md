# Feature: Arena design system — player accents & presentational components

- **Spec source**: `docs/competition_ui_spec.md` §2, and the box/bar primitives in §4
- **Depends on**: nothing
- **Parallel with**: everything in waves 0–2 (this is pure presentation, no data)
- **Blocks**: Arena shell (06), This Week (07), Last Week (08), All-Time (09)

## Goal
Build the "Typographic Brutalism" visual vocabulary once, as prop-driven components
with no data dependencies, so the three Arena screens can then be built in parallel by
different workers without redesigning the same boxes three times.

## User problem
The three Arena screens reuse the same primitives in different states. Without a shared
kit, the "This Week" and "Last Week" screens will drift apart visually and the frozen /
desaturated variants will be reimplemented inconsistently.

## Desired behavior
A small set of dumb, fully-tested React components that take explicit props and render
the spec's visuals. Every state named in the spec — single, double, ghost, empty,
frozen, desaturated, secured — is a prop, not a separate component.

## Design tokens
Add to `src/app/globals.css` inside the existing `.dark` block and `@theme inline`:

- `--player-1` — Electric Cyan
- `--player-2` — Neon Orange
- `--player-1-contrast` / `--player-2-contrast` — near-black text for use **on** the neon fills
- `--arena-empty` — faint charcoal border for empty days
- `--arena-ghost` — dim dotted outline colour for the taunt state

Backgrounds keep the current values per spec §2 ("Match current"). The app already
renders `<html className="dark">` in `src/app/layout.tsx`, so no theme toggle work is
needed. Define the colours in `oklch()` to match the existing token style.

Typography: large, bold, uppercase sans. Reuse the existing `--font-geist-sans`; do not
add a font dependency.

## Acceptance criteria
- [ ] Player accent tokens exist and are usable as Tailwind classes (e.g. `text-player-1`)
- [ ] `<WorkoutBox>` renders all five variants: `single`, `double`, `ghost`, `empty`, `locked`
- [ ] A `single` box is a solid neon fill with black bold uppercase text
- [ ] A `double` box is transparent with a thick double border and two stacked labels
- [ ] A `ghost` box is a dim dotted outline that slow-pulses
- [ ] `empty` renders identically whether the day is past or future
- [ ] `<TugOfWarBar>` fills outward from centre and accepts `position` in -1…1
- [ ] `<TugOfWarBar frozen>` disables transitions and shows the centre start line
- [ ] `<SafetyNetPips>` shows hollow pips, fills them as counts rise, and switches to a
      glowing locked shield when `secured`
- [ ] `<HeroScoreboard>` renders two massive accent-coloured numbers side by side
- [ ] Every component has a `desaturated` (50% opacity) prop for the Last Week loser
- [ ] All animation is suppressed under `prefers-reduced-motion: reduce`
- [ ] No component imports Supabase, fetches data, or reads a route
- [ ] Each component has RTL tests covering every variant

## Interfaces produced

`src/components/arena/workout-box.tsx`
```tsx
type WorkoutBoxProps = {
  variant: 'single' | 'double' | 'ghost' | 'empty' | 'locked'
  categories?: WorkoutCategory[]     // up to 2 shown; required for single/double
  accent: PlayerAccent
  desaturated?: boolean
  animate?: boolean                  // drives the fill-in on the dopamine hit
}
```

`src/components/arena/tug-of-war-bar.tsx`
```tsx
type TugOfWarBarProps = {
  position: number                   // -1 = p1 dominant … 0 even … 1 = p2 dominant
  p1Accent: PlayerAccent
  p2Accent: PlayerAccent
  frozen?: boolean                   // Last Week: no transition, show centre line
  locked?: boolean                   // tie condition secured: freeze at centre
}
```

`src/components/arena/safety-net-pips.tsx`
```tsx
type SafetyNetPipsProps = {
  runCount: number
  gymCount: number
  runTarget: number                  // 3
  gymTarget: number                  // 1
  secured: boolean
  accent: PlayerAccent
  desaturated?: boolean
}
```

`src/components/arena/hero-scoreboard.tsx`
```tsx
type HeroScoreboardProps = {
  p1Points: number
  p2Points: number
  p1Accent: PlayerAccent
  p2Accent: PlayerAccent
  p1Name: string
  p2Name: string
  loser?: PlayerSlot | null          // Last Week: which side is desaturated
}
```

The `WorkoutCategory`, `PlayerAccent`, and `PlayerSlot` types come from feature 03's
`src/utils/competition/types.ts`. If 03 has not landed yet, define them locally in
`types.ts` first and let 03 be the one that moves them — do not duplicate.

## Main user flow
No user flow. Components are consumed by features 06–09.

## Edge cases
- `categories` longer than 2 → render the first two, drop the rest silently
- `categories` empty on a `single` variant → render as `empty` rather than an empty box
- `position` outside -1…1 → clamp
- Very long category names → `OTHER` is the longest at 5 characters; keep boxes fixed-width
- Both players at 0 points → `HeroScoreboard` shows `0 - 0`, tug bar centred
- Reduced motion → ghost box shows a static dotted outline instead of pulsing

## Data requirements
No data changes.

## UI requirements
- Mobile-first per AGENTS.md. The Daily Showdown grid these boxes sit in is three
  columns (P1 | day spine | P2) and must not overflow horizontally at 360 px wide
- Touch targets: boxes are display-only and not interactive in this feature, so the
  44×44 px rule does not bind, but keep boxes at least 44 px tall for legibility
- Follow the naming convention: kebab-case files under `src/components/arena/`
- Do **not** edit anything in `src/components/ui/` (shadcn primitives, per AGENTS.md)

## Non-functional requirements
- Performance: CSS-only animations; no animation library, no new dependency
- Accessibility: colour is not the only signal — every box carries its category as text,
  and the scoreboard has an `aria-label` reading the score. Neon-on-black must clear
  WCAG AA for large text
- Responsive: 360 px → tablet

## Security/permissions
- Auth: N/A, no data access
- Data visibility: N/A
- Input validation: N/A

## Migration plan
N/A — no schema changes.

## Out of scope
- Assembling the components into a screen (features 07–09)
- The dopamine-hit animation choreography (feature 10) — this feature only exposes the
  `animate` prop the choreography will drive
- Any change to existing pages' styling
