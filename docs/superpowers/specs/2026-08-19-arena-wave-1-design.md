# Arena Wave 1 — User tiers & competition foundation

- **Date**: 2026-08-19
- **Features**: `arena-02` (user tiers & route gating), `arena-03` (competition foundation)
- **Feature requests**: `docs/ai/feature-requests/2026-08-18-arena-02-user-tiers.md`,
  `docs/ai/feature-requests/2026-08-18-arena-03-competition-foundation.md`
- **Parent spec**: `docs/competition_ui_spec.md` §1, §5, §7
- **Predecessor**: `docs/superpowers/specs/2026-08-19-arena-wave-0-design.md`
- **Branch**: `arena-wave-1`, based on `main` at `3ed8525`, which already carries the
  Supabase CLI workflow and the deploy-approval hook Wave 1's two migrations depend on
- **Status**: design approved, ready for implementation planning

## 1. Scope

The two Wave 1 features of the Arena build, grouped because they share no files: 02
touches routing, navigation and `/log`; 03 touches the schema and `src/utils/competition/`.
Both depend only on Wave 0's `profiles` table, and both block everything after them.

- **arena-02** gives every profile a tier, so the app can be shared with a second person
  without handing them the owner's full toolset.
- **arena-03** establishes the competition data model and the pure scoring logic every
  Arena screen consumes. No UI.

## 2. Decisions

Taken during brainstorming on 2026-08-19 and confirmed by the owner.

| # | Decision | Rationale |
|---|---|---|
| D1 | The competitor tier is an **allow-list**, not a block-list | A block-list silently opens every page added later. With an allow-list a new route is closed to the competitor until someone adds it deliberately. |
| D2 | `/gym` and `/workout*` are **not** allowed for the competitor | Owner's call, narrowing the FR. The competitor logs sessions on `/log`; the gym and home-workout tools are owner-only. Competitor nav is Log + History, with Arena added by feature 06. |
| D3 | The **Log Weight** section of `/log` is hidden for competitors, and `addWeightLog` refuses them server-side | Weight logging is a section of an allowed page, so the route gate cannot reach it. See D4. |
| D4 | Server Actions get **their own** tier checks | A Server Action POSTs to its own page path — `/log` — which is on the allow-list, so it passes straight through the middleware gate. Hiding a form is not enforcement. |
| D5 | `tier` is protected by a **column-level UPDATE grant**, with the FR's trigger as defence in depth | RLS cannot restrict a column. `GRANT UPDATE (display_name)` can, and Wave 0 established that table ACLs are checked before policies in this project. |
| D6 | One route table module drives **both** enforcement and navigation | Two lists would drift, and the drift is invisible until a competitor sees a link they cannot open — or opens a page they should not see. |
| D7 | Both competition members are **seeded by migration**, now that the second account exists | Membership stays out of app code, so `competition_members` needs no INSERT policy and no `SECURITY DEFINER` writer. The seed resolves users by `created_at` order and is a no-op on a database with fewer than two users. |
| D8 | Both tables' RLS policies go through a `SECURITY DEFINER` membership helper | "You may read `competition_members` if you are a member of the same competition" is a policy on `competition_members` that queries `competition_members`. Postgres re-enters the policy and fails with infinite recursion. |
| D9 | `scores_points` lands in Wave 1, but the three existing `'sick'` call sites are **not** migrated | Wave 0 (D11) handed the column to arena-03. Rewriting `goals/page.tsx`, `history-list.tsx` and `stats/page.tsx` to read the flag would touch three working pages Wave 1 otherwise never opens. |
| D10 | `buildDayEntries` is added to `score.ts` | The `scores_points` filter needs exactly one tested home. Leaving it to feature 04's RPC is how the `Sick` defect gets re-introduced after Wave 0 found it. |

## 3. Feature A — arena-02: User tiers & route gating

### 3.1 Data model

New migration `supabase/migrations/20260819010000_profiles_tier.sql`. Every statement is
idempotent.

Note the timestamp: the feature request proposes `20260818010000`, which sorts *before*
the `20260819000000_profiles` migration it alters. It has to come after.

```sql
ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'competitor';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_tier_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_tier_check CHECK (tier IN ('full', 'competitor'));

-- The app owner is the earliest-created account. Every other user, present and
-- future, is a competitor. Verify this id before running against production.
UPDATE public.profiles SET tier = 'full'
WHERE id = (SELECT id FROM auth.users ORDER BY created_at LIMIT 1);

-- Per-column privilege, not a policy: RLS grants or denies whole rows, so it
-- cannot express "may change display_name but not tier". A column-level UPDATE
-- grant can, and in this project the table ACL is what actually stops the write
-- (see the profiles migration's note on auto_expose_new_tables).
REVOKE INSERT, UPDATE ON public.profiles FROM authenticated;
GRANT INSERT (id, display_name) ON public.profiles TO authenticated;
GRANT UPDATE (display_name) ON public.profiles TO authenticated;
```

INSERT is revoked alongside UPDATE: the profiles INSERT policy lets a user insert
their own row, so a table-wide INSERT grant would let someone whose row was deleted
re-create it with `tier = 'full'`. The column grant closes that path too.

Plus a `BEFORE UPDATE` trigger as defence in depth, rejecting a `tier` change when
`auth.uid()` is non-null. The carve-out keeps the column changeable from psql and the
SQL editor — the only intended way to promote someone — while closing it to every
API-role caller.

### 3.2 The route table

New `src/utils/profile/tier.ts`. Pure, no database, unit-testable on its own.

```ts
export type UserTier = 'full' | 'competitor'

export type NavLink = { href: string; label: string; icon: LucideIcon }

/** Every destination the bottom nav can show, in display order. */
export const NAV_LINKS: readonly NavLink[]

/** Route prefixes a competitor may reach. Anything absent is denied. */
export const COMPETITOR_ROUTES: readonly string[]

export function isRouteAllowed(tier: UserTier, pathname: string): boolean
export function navLinksFor(tier: UserTier): NavLink[]
```

Competitor routes: `/log`, `/arena`, `/history`, `/session`, `/settings`, `/login`,
`/signup`. A path matches an entry when it equals it or starts with it followed by `/`,
so `/session/abc` is allowed while `/settings-admin` is not — a bare `startsWith` would
open the second. No `/api` prefix appears, so every API route is denied to a competitor.
Verified during design that no allowed page calls one: the only `/api/*` consumer in the
app is `/plan`'s Google Calendar card.

`/arena` is listed before the route exists — feature 06 creates it. Listing it now costs
nothing and keeps 06 from having to edit this table under merge pressure. The nav entry
is **not** added; the index assigns that to 06.

### 3.3 Enforcement

`src/utils/supabase/middleware.ts`'s `updateSession` currently returns a response. It
changes to return `{ response, user, supabase }` so the caller can reuse the client it
already built — the alternative is a second `getUser()` round trip per request.

`src/middleware.ts` then, for a signed-in user on a path that fails `isRouteAllowed`:

- `/api/*` → `NextResponse.json({ error: 'Forbidden' }, { status: 403 })`
- anything else → redirect to `/log`

The `profiles.tier` read happens only on a request that already failed the allow-list, so
allowed traffic pays nothing for the gate. A missing profile row is treated as
`competitor`, the safe default.

### 3.4 Navigation and `/log`

- New `src/utils/profile/get-tier.ts` exports `getMyTier(): Promise<UserTier>`, wrapped in
  React's `cache()` so the layout, `/log` and any Server Action share one lookup per
  request. It follows `get-profile.ts`'s shape and returns `competitor` when there is no
  session or no row.
- `src/app/layout.tsx` becomes `async`, reads the tier through `getMyTier()`, and passes
  `navLinksFor(tier)` into `BottomNav` as a prop.
- `src/components/bottom-nav.tsx` takes `links` as a prop. It keeps its own auth-route
  hiding and active-state logic, including the `/workout` + `/gym` grouping — dead for a
  competitor, unchanged for the owner.
- `src/app/log/page.tsx` renders the `<WeightForm>` block only for `full`, reading the
  same cached helper.
- `addWeightLog` in `src/app/log/actions.ts` returns `{ error }` when the caller is a
  competitor (D4).

### 3.5 Tests

- `tier.test.ts` — allow-list behaviour, prefix matching (`/session/abc` allowed,
  `/settings-x` not), `/api` denial, `full` allowed everywhere, missing tier → competitor.
- `middleware` test — a `NextRequest` through both branches: page redirect and JSON 403.
- Extension of the `profile-rls.test.ts` pattern — a signed-in user updates
  `display_name` successfully and **fails** to update `tier`.
- `addWeightLog` refuses a competitor.

## 4. Feature B — arena-03: Competition foundation

### 4.1 Data model

New migration `supabase/migrations/20260819020000_competition_foundation.sql`. Additive
and idempotent.

**`public.competitions`** — `id UUID PK`, `name TEXT NOT NULL DEFAULT 'Arena'`,
`timezone TEXT NOT NULL DEFAULT 'Europe/Helsinki'`, `started_on DATE NOT NULL DEFAULT
CURRENT_DATE`, `created_at TIMESTAMPTZ NOT NULL`.

**`public.competition_members`** — `id UUID PK`, `competition_id` referencing
`competitions ON DELETE CASCADE`, `user_id` referencing `auth.users ON DELETE CASCADE`,
`slot TEXT CHECK (slot IN ('p1','p2'))`, `accent TEXT CHECK (accent IN ('cyan','lime'))`.
`UNIQUE (competition_id, slot)`, `UNIQUE (competition_id, user_id)`,
`UNIQUE (competition_id, accent)`. A `BEFORE INSERT` trigger rejects a third member —
defence in depth behind the slot constraint, documented as such in a SQL comment.

**RLS.** Both tables are SELECT-only for members, through one helper:

```sql
CREATE OR REPLACE FUNCTION public.is_competition_member(target UUID)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = ''
AS $fn$
    SELECT EXISTS (
        SELECT 1 FROM public.competition_members m
        WHERE m.competition_id = target AND m.user_id = auth.uid()
    );
$fn$;
```

`SECURITY DEFINER` is not a convenience here. A policy on `competition_members` whose
`USING` clause queries `competition_members` re-enters row security and fails with
infinite recursion; the definer context breaks the cycle. `search_path` is emptied and
every identifier schema-qualified, matching `handle_new_user` in the profiles migration.

**Grants.** `authenticated` gets `SELECT` only. No INSERT, UPDATE or DELETE grant:
competitions are created by migration, never by the app, and the absent grant — not a
missing policy — is what enforces that. `service_role` gets full DML, because migrations,
the integration tests and any future admin work need it; that key is server-only and
never reaches a browser, matching how the profiles migration grants it.

**`activity_types`** gains two columns:

```sql
ALTER TABLE public.activity_types
    ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'OTHER',
    ADD COLUMN IF NOT EXISTS scores_points BOOLEAN NOT NULL DEFAULT true;
```

with a CHECK on the eight categories, a backfill mapping the seven seeded names
(Run→RUN, Gym→GYM, Tennis→TENNIS, Cycling→CYCLING, Swim→SWIM, Ice Skating→SKATING,
Treadmill→TREADMILL), and `scores_points = false` for `Sick`. `seedActivities` in
`src/app/(auth)/actions.ts` sets both columns for new signups.

**Seed.** A fixed literal competition UUID inserted `ON CONFLICT (id) DO NOTHING`, then
both members resolved from `auth.users` ordered by `created_at`: earliest → `p1`/`cyan`
(the owner, and the `full`-tier backfill of §3.1), second → `p2`/`lime`. The block is a
no-op when fewer than two users exist, so a fresh local `db reset` stays clean and the
integration tests create their own fixtures. The resolved rows are shown to the owner
before the production deploy, which is separately gated by `AGENTS.md`.

### 4.2 Pure logic

`src/utils/competition/types.ts` — **extends** the file Wave 0 created. `WorkoutCategory`,
`PlayerSlot`, `PlayerAccent` and `PlayerSide` are already there and are not redefined.
Added: `DayIndex`, `DayEntry`, `WeekOutcome`, `PlayerWeek`, `WeekScore`, exactly as the
feature request specifies.

`src/utils/competition/week.ts` — `getCompetitionWeek`, `getWeekStartFor`, `getWeekReset`,
built on `date-fns` and `date-fns-tz`. ISO weeks, Monday start, computed in the
competition's own timezone. The per-user `tz` cookie is never read.

`src/utils/competition/score.ts` — `countPoints`, `countCategory`, `isSafetyNetSecured`,
`resolveOutcome`, `tugOfWarPosition`, `categoryFromName`, plus `buildDayEntries` (D10),
which assembles seven days from session rows and drops `scores_points = false` rows.

### 4.3 Tests

Unit: one point per session including double days; at least 3 RUN and at least 1 GYM
secures the net; a 4th run keeps it secured; 3 runs and 0 gyms does not; `tie-condition`
beats points; `tugOfWarPosition` is 0 at parity and clamped to the -1…1 range; an
unmapped name is `OTHER` and still scores; a `scores_points = false` row is excluded by
`buildDayEntries`.

Week: both real `Europe/Helsinki` DST transitions (2026-03-29 and 2026-10-25) leave the
countdown undrifted; ISO week 53; weeks straddling a year boundary.

Integration `competition-rls.test.ts`, self-skipping like `profile-rls.test.ts`: a member
reads the competition and both member rows; a non-member and `anon` read zero rows; a
member's INSERT, UPDATE and DELETE on either table fail; a third member insert is
rejected.

## 5. Deviations from the feature requests

| Deviation | FR text | Reason |
|---|---|---|
| `/gym` and `/workout*` denied to competitors | arena-02 lists both as allowed and shows Workout in the competitor nav | D2, owner's call. |
| Log Weight hidden and refused for competitors | not in the FR | D3. The FR gates routes only and does not notice that `/log` carries a second, unrelated tool. |
| Column grant as the primary `tier` guard | arena-02 specifies a `BEFORE UPDATE` trigger | D5. The trigger is kept, demoted to defence in depth. |
| Migration timestamps `20260819010000` / `20260819020000` | arena-02 says `20260818010000`, arena-03 says `20260818020000` | Both would sort before `20260819000000_profiles`, which they depend on. |
| `is_competition_member` helper | not in the FR | D8. Without it the FR's stated policy does not run at all. |
| `scores_points` column | not in arena-03's FR | Assigned to arena-03 by Wave 0's D11. |
| `buildDayEntries` in `score.ts` | not in the FR's interface list | D10. |
| `INSERT` on `profiles` also narrowed to columns | arena-02 guards UPDATE only | Found while planning: the row-owner INSERT policy from Wave 0 would otherwise let a user re-create a deleted profile row with `tier = 'full'`. |
| `service_role` holds DML on the competition tables | the spec's own §4.1 first said SELECT only | Fixture creation in `competition-rls.test.ts` and any future admin work go through that key. The boundary that matters — `authenticated` cannot write — is unchanged. |
| No `/arena` nav entry | arena-02's flow says the competitor nav shows Arena | The index assigns the ARENA entry to feature 06, and the route does not exist yet. |

## 6. Out of scope

- Cross-user reads of workout data — feature 04 owns every one of them
- Any Arena UI, route or component — features 06 through 09
- An admin UI for changing tiers; a third tier
- Migrating `goals`, `history-list` and `stats` off the literal `'sick'` string (D9)
- Making the Gym and Home Workout pages write `sessions` rows
- Sign-out, still homeless since Wave 0's D3

## 7. Verification checklist

- [ ] `npm run lint` passes
- [ ] `npm run build` passes
- [ ] `npm run test` passes, and stays green with the local stack stopped
- [ ] `npx supabase db reset` applies all twelve migrations from scratch without error
- [ ] Both RLS integration tests run — not skip — with the stack up, and pass
- [ ] A competitor is redirected from `/stats`, `/plan`, `/goals`, `/warmup`, `/gym`, `/workout`
- [ ] A competitor gets JSON 403, not HTML, from `/api/import` and `/api/google/connect`
- [ ] A competitor cannot see or submit Log Weight; the owner sees no change anywhere
- [ ] The two-item competitor nav keeps 44×44 px touch targets at 360 px
