# Feature: Profiles & user identity

- **Spec source**: `docs/competition_ui_spec.md` §7, §8 (prerequisite for both)
- **Depends on**: nothing
- **Parallel with**: Arena design system (05)
- **Blocks**: User tiers (02), Competition foundation (03)

## Goal
Give every user a real identity row (`profiles`) with a display name, so a second
person can be shown in the app as something other than an email address.

## User problem
The app was built for one person. There is no user table beyond `auth.users`, so
there is no safe way to render "PLAYER 1" / "PLAYER 2" names, and email addresses
are PII that must never be exposed to another user (AGENTS.md § Sensitive Data).

## Desired behavior
Every authenticated user has exactly one `profiles` row, created automatically at
signup and backfilled for existing users. A user can set their own display name
from a settings screen. A display name is the only user-identifying field that
another user is ever allowed to see.

## Acceptance criteria
- [ ] `profiles` table exists with RLS enabled
- [ ] A row is created automatically for every new signup (no manual step)
- [ ] Existing `auth.users` rows are backfilled by the migration
- [ ] A user can read and update their own `display_name`
- [ ] A user cannot read another user's `profiles` row through the API
- [ ] Email address is never stored in or read from `profiles`
- [ ] `getMyProfile()` returns the current user's profile from a Server Component

## Main user flow
1. User signs up
2. A profile row is created with an empty display name
3. User opens `/settings` and enters a display name
4. Display name is saved and shown wherever the user is identified

## Edge cases
- Empty state: display name unset → fall back to the string `PLAYER` in UI, never the email
- Existing users created before this migration → backfilled with empty display name
- Duplicate display names between the two players → allowed, not enforced unique
- Auth state: `/settings` redirects to `/login` when logged out
- Display name of 40+ characters, or containing only whitespace → rejected by Zod

## Data requirements
New table `public.profiles`:

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | references `auth.users(id) ON DELETE CASCADE` |
| `display_name` | `text NOT NULL DEFAULT ''` | max 40 chars, enforced by CHECK and Zod |
| `created_at` | `timestamptz NOT NULL DEFAULT timezone('utc', now())` | |

RLS (ownership-based, matching every other table):
- SELECT / UPDATE `USING (auth.uid() = id)`
- INSERT `WITH CHECK (auth.uid() = id)`
- No DELETE policy — profile dies with the auth user via cascade

Row creation: a `SECURITY DEFINER` trigger function on `auth.users` AFTER INSERT.
Note that `src/app/(auth)/actions.ts` already does app-level seeding on both login
and signup (`seedActivities`); a profile upsert may be added there as a belt-and-
braces fallback, but the DB trigger is the source of truth.

Cross-user reads of `display_name` are **not** granted here. Feature 04 exposes the
opponent's display name through its aggregate RPC only.

## UI requirements
- New route `/settings` — mobile-first, single card, one text input + save button
- Reuse `@/components/ui/{card,input,label,button,form}` and `SubmitButton`
- No new bottom-nav entry required for this feature (link from `/goals` header is enough)

## Non-functional requirements
- Performance: profile fetch is a single indexed PK lookup
- Accessibility: labelled input, 44×44 px touch target on save
- Responsive: mobile-first per AGENTS.md

## Security/permissions
- Auth: authenticated users only
- Data visibility: a user sees only their own row. Email addresses stay in `auth.users`
- Input validation: Zod — `display_name` trimmed, 1–40 chars on save

## Migration plan
New migration `supabase/migrations/20260818000000_profiles.sql`. It creates the
table, policies, trigger, and backfills existing users with
`INSERT INTO public.profiles (id) SELECT id FROM auth.users ON CONFLICT DO NOTHING`.
No existing data is modified.

## Out of scope
- Avatars / profile pictures (spec §5 punishments are out of scope entirely)
- Tier column — added by feature 02
- Any competition tables — feature 03
