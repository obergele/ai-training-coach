# Feature: User tiers & route gating

- **Spec source**: `docs/competition_ui_spec.md` §7
- **Depends on**: Profiles (01)
- **Parallel with**: Competition foundation (03), Arena design system (05)
- **Conflict warning**: edits `src/components/bottom-nav.tsx`, which feature 06 also
  edits. Land one before starting the other.

## Goal
Introduce two user tiers so the app can be shared with a second person without
giving them the owner's full toolset.

## User problem
The app was built for one person's personal use. A second player needs to log
workouts and see the competition, but should not get the planner, Google Calendar
integration, imports, stats, goals, or warmup pages.

## Desired behavior
Every profile carries a tier. **Full** users keep every page they have today.
**Competitor** users can reach only the logging and competition pages. Restricted
pages are not merely hidden in the nav — a competitor who types the URL directly is
redirected. New signups default to `competitor`; the tier is only changeable
directly in the database (no admin UI in this feature).

## Tier definitions

| Tier | Allowed routes |
|---|---|
| `full` | everything (current behavior) |
| `competitor` | `/log`, `/arena`, `/history`, `/session/[id]`, `/settings`, `/workout`, `/workout/home`, `/gym`, `/login`, `/signup` |

Blocked for `competitor`: `/plan`, `/goals`, `/stats`, `/warmup`, `/api/import`,
`/api/google/*`.

## Acceptance criteria
- [ ] `profiles.tier` column exists, defaults to `competitor`, constrained to `full`/`competitor`
- [ ] The existing owner account is backfilled to `full` by the migration
- [ ] A competitor hitting `/plan`, `/goals`, `/stats`, or `/warmup` is redirected to `/log`
- [ ] A competitor calling `/api/import` or `/api/google/connect` gets 403, not data
- [ ] `BottomNav` renders only allowed destinations for the signed-in tier
- [ ] A full user sees no behavior change anywhere
- [ ] Gating is enforced server-side, not only by hiding nav links
- [ ] Tier is fetched once per request, not once per component

## Main user flow
1. A competitor-tier user logs in
2. Bottom nav shows only Log, History, Workout, Arena
3. They type `/stats` in the address bar
4. They are redirected to `/log`

## Edge cases
- Profile row missing (shouldn't happen after 01) → treat as `competitor`, the safe default
- Tier changed in the DB while the user has a live session → takes effect on next request
- Logged out → existing middleware redirect to `/login` wins, unchanged
- API routes must return a JSON 403, not an HTML redirect

## Data requirements
`ALTER TABLE public.profiles ADD COLUMN tier TEXT NOT NULL DEFAULT 'competitor'
CHECK (tier IN ('full', 'competitor'))`.

No RLS change: the column is covered by the existing ownership policies from 01. A
user can read their own tier; a user must **not** be able to UPDATE it. Replace the
blanket UPDATE policy from 01 with a policy that permits updating `display_name`
only — enforce with a `BEFORE UPDATE` trigger that rejects any change to `tier`
(RLS alone cannot restrict per-column).

Backfill: set `tier = 'full'` for the earliest-created user (the app owner). The
migration must document this explicitly in a SQL comment.

## UI requirements
- `src/components/bottom-nav.tsx` takes the allowed links as a prop (or reads a tier
  passed from the root layout) instead of hardcoding the full list
- No new pages. No "you are restricted" screen — a redirect is enough
- Keep touch targets at 44×44 px as the number of nav items changes

## Non-functional requirements
- Performance: one profile lookup per request; do not add a DB round-trip to `middleware.ts`
  for every asset request — gate in the Server Components / layout instead, or scope
  the middleware matcher tightly
- Accessibility: standard
- Responsive: nav must not overflow horizontally at 4 or 7 items

## Security/permissions
- Auth: authenticated users only
- Data visibility: a user can read their own tier only
- Escalation: a user must not be able to promote themselves to `full` through the API
- Input validation: N/A (no user input)

## Migration plan
`supabase/migrations/20260818010000_profiles_tier.sql`. Adds the column with a safe
default, backfills the owner to `full`, adds the column-guard trigger. Existing rows
all get `competitor` except the backfilled owner — verify the owner id before
running against production.

## Out of scope
- Any admin UI for changing tiers
- More than two tiers
- Per-feature granular permissions
