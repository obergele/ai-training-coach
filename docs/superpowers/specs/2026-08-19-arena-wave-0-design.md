# Arena Wave 0 — Profiles & Design System

- **Date**: 2026-08-19
- **Features**: `arena-01` (profiles & user identity), `arena-05` (Arena design system)
- **Feature requests**: `docs/ai/feature-requests/2026-08-18-arena-01-profiles.md`,
  `docs/ai/feature-requests/2026-08-18-arena-05-design-system.md`
- **Parent spec**: `docs/competition_ui_spec.md` §2, §4, §7, §8
- **Status**: design approved, ready for implementation planning

## 1. Scope

The two Wave 0 features of the Arena build. They are grouped because they share zero
files — that is the entire reason the index makes them Wave 0 — and can therefore be
built and reviewed together without merge risk.

- **arena-01** gives every user a `profiles` row with a display name, so a second person
  can be shown as something other than an email address.
- **arena-05** builds the "Typographic Brutalism" component kit once, so the three Arena
  screens (07, 08, 09) can later be built in parallel without redesigning the same boxes.

Neither feature depends on the other. Both block later features.

## 2. Decisions

Taken during brainstorming on 2026-08-19 and confirmed by the owner. Recorded so a
reviewer does not re-litigate them.

| # | Decision | Rationale |
|---|---|---|
| D1 | `/settings` is reached by a gear icon in the **`/log`** header only — not `/goals` | arena-01 proposed `/goals`, but arena-02 blocks `/goals` for the `competitor` tier, which would strand the second player — the only user who actually needs to set a display name. `/log` is allowed for every tier. |
| D2 | Arena components use **CVA + Tailwind**, with `data-*` attributes for tests | The repo has both precedents (hand-written `.gym-*` CSS vs. Tailwind utilities). CVA is already a dependency via shadcn's button, so no new dependency. Tests assert on `data-variant`/`data-accent`, never on class strings, which keeps them from breaking on a styling tweak. |
| D3 | `/settings` carries the display name field **only** | Sign-out does not exist anywhere in the app and is a real gap, but it is not arena-01's scope. It gets its own feature request (§9). |
| D4 | Player accents are **Electric Cyan** and **Acid Lime** | Chosen from three rendered candidates. Departs from the parent spec's named "Neon Orange" (§2); see §8. |
| D5 | **Colour follows the person; position mirrors per viewer** | Each player sees themselves on the left of their own screen, but accent stays glued to the person. Both players' All-Time grids therefore render identically, so "I won the cyan week" means one thing to both of them, and push copy may name a colour. Matches how arena-03 already models accent — a stored property of a competition member. |
| D6 | The ghost box pulses **only on today** | On a Sunday, a week of ghost boxes all pulsing at once is noise, not a taunt. Past ghost days in the current week keep a static dotted outline so the record of "they trained, you didn't" survives. |
| D7 | `locked` means **"belongs to a settled week"** | The FR lists `locked` as a `WorkoutBox` variant but never defines it. It is a *week*-level property, not a day-level one: inside the current week a past empty day can still be filled in, so it stays `empty`. Only previous weeks are locked. |
| D8 | Tokens are named `--arena-cyan` / `--arena-lime`, not `--player-1` / `--player-2` | With colour bound to the person rather than the side (D5), `--player-1` invites the exact bug D5 designs away — reading it as "the left one". See §8. |
| D9 | Both features land on **one branch**, `arena-wave-0`, as two self-contained commits | They share zero files and are reviewed together. |
| D10 | Local verification uses the **Supabase CLI** against Docker | Upgrades arena-01's central security claim from an assertion to an executed test. See §7. |
| D11 | Non-scoring activity types are handled by **`activity_types.scores_points`**, not by a `SICK` member of `WorkoutCategory` | Confirmed by the owner. Sickness is not a kind of workout; a flag filters in one place and generalises to rest, injury and physio types without touching the enum or arena-05. Owned by arena-03 — see §9.5. |

## 3. Feature A — arena-01: Profiles & user identity

### 3.1 Data model

New migration `supabase/migrations/20260819000000_profiles.sql`. Every statement is
idempotent so re-running it is safe.

```sql
-- RLS intent: profiles holds per-user identity. Ownership-based policies, matching
-- every other table in this schema: a user reads and writes only their own row.
-- display_name is the ONLY user-identifying field another user may ever see, and
-- only through the SECURITY DEFINER aggregate RPC added by feature 04 — never
-- directly. Email addresses stay in auth.users and are never copied here.

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 40),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now()) NOT NULL
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own profile"
    ON public.profiles FOR SELECT USING (auth.uid() = id);
CREATE POLICY "Users can insert their own profile"
    ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
CREATE POLICY "Users can update their own profile"
    ON public.profiles FOR UPDATE USING (auth.uid() = id) WITH CHECK (auth.uid() = id);
-- No DELETE policy: the profile dies with the auth user via ON DELETE CASCADE.

CREATE OR REPLACE FUNCTION public.handle_new_user() RETURNS TRIGGER
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
BEGIN
    INSERT INTO public.profiles (id) VALUES (NEW.id) ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END; $$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

INSERT INTO public.profiles (id) SELECT id FROM auth.users ON CONFLICT DO NOTHING;
```

`SET search_path = ''` is why every identifier is schema-qualified. It is the hardening
that stops a `SECURITY DEFINER` function being hijacked through a shadowed table name.

The `CHECK` permits `''` (the default for a fresh row); Zod enforces 1–40 characters at
save time, so a user can never *store* an empty name but a newly created row may hold one.

### 3.2 Redundant application-level creation

`ensureProfile(supabase, userId)` is added to `src/app/(auth)/actions.ts` beside the
existing `seedActivities`, and called from both `login` and `signup`.

The DB trigger remains the source of truth. The upsert is insurance against a profile row
never being created — for a user made through the Supabase dashboard, or on a project
where the migration was applied without the trigger. The failure it prevents is silent:
the Arena would render `PLAYER` for a real person with nothing in the logs. Cost is one
indexed no-op upsert per login.

### 3.3 Server-side API

`src/utils/profile/profile.ts`:

```ts
export type Profile = { id: string; display_name: string; created_at: string }

getMyProfile(): Promise<Profile | null>      // server client, single PK lookup
resolveDisplayName(profile: Profile | null): string   // '' or null -> 'PLAYER'
displayNameSchema: ZodType<string>           // trim -> min 1 -> max 40
```

`resolveDisplayName` is a pure function with no Supabase import. It is the piece every
Arena screen depends on, and keeping it pure makes it unit-testable with no database.

### 3.4 Routes and UI

| File | Purpose |
|---|---|
| `src/app/settings/page.tsx` | Server Component. Redirects to `/login` when logged out, else renders the form with the current display name. |
| `src/app/settings/actions.ts` | `updateDisplayName(prevState, formData)` — auth check, Zod parse, update, `revalidatePath('/settings')`. Returns `{ error }` or `{ success: true }`. |
| `src/app/settings/display-name-form.tsx` | Client Component using `useActionState` + `SubmitButton`, matching the existing login page pattern. |
| `src/app/log/page.tsx` | Header becomes a flex row: existing `<h1>Log Session</h1>` plus a gear `Link` to `/settings` at 44×44 px. |

The one-field form uses `useActionState` rather than React Hook Form + Zod. Both patterns
exist in the repo; RHF earns its weight on `weight-form.tsx`'s four fields and date picker,
not on a single text input. Zod still validates, on the server.

Reuses `@/components/ui/{card,input,label,button}` and `SubmitButton`. Nothing under
`src/components/ui/` is edited.

### 3.5 Tests

Written before the implementation.

**Unit — `src/utils/profile/profile.test.ts`**
- `resolveDisplayName` returns `PLAYER` for `null`, for `''`, and for whitespace-only
- `resolveDisplayName` never returns an email-shaped string for any input
- `displayNameSchema` rejects whitespace-only, rejects 41 characters, accepts exactly 40, trims surrounding whitespace

**Component — `src/app/settings/display-name-form.test.tsx`** (RTL)
- renders a labelled text input and a save control
- submitting sends the entered value to the action
- renders the error returned by the action
- renders confirmation on success

**Integration — `src/utils/profile/profile-rls.test.ts`**

Proves the acceptance criterion "a user cannot read another user's `profiles` row through
the API". Uses `@supabase/supabase-js`, already a dependency, against the local stack
through PostgREST — the same path the app uses.

1. Create two users via the admin API (service-role key)
2. Assert the trigger created a `profiles` row for each, with an empty display name
3. Sign in as user A with the anon key; select all of `profiles`; assert exactly one row and that it is A's
4. Assert A's update of B's row changes nothing
5. Assert no column of the result set contains either user's email address

The file **self-skips** when the local stack is unreachable, so `npm run test` stays green
on a machine without Docker. Connection details come from `SUPABASE_LOCAL_URL`,
`SUPABASE_LOCAL_ANON_KEY` and `SUPABASE_LOCAL_SERVICE_ROLE_KEY`, defaulting to the
well-known local development values. Those defaults are identical on every local Supabase
installation, are published by the CLI, and are never production credentials.

## 4. Feature B — arena-05: Arena design system

### 4.1 Tokens

Added to `globals.css` inside the existing `.dark` block, with an `@theme inline` bridge
so they resolve as Tailwind classes. `<html className="dark">` is unconditional in
`src/app/layout.tsx`, so no light-mode values are needed.

| Token | Value | Measured |
|---|---|---|
| `--arena-cyan` | `oklch(0.86 0.146 195)` | `#0aeeee`, 14.5:1 on black |
| `--arena-lime` | `oklch(0.88 0.236 130)` | `#a2f406`, 15.5:1 on black |
| `--arena-cyan-contrast` | `oklch(0.15 0.02 195)` | 13.5:1 on its own fill |
| `--arena-lime-contrast` | `oklch(0.15 0.02 130)` | 14.5:1 on its own fill |
| `--arena-empty` | `oklch(0.30 0 0)` | faint charcoal, empty days |
| `--arena-ghost` | `oklch(0.45 0 0)` | dim dotted outline, taunt |

All values are inside the sRGB gamut, so the rendered colour matches the declared one
rather than being silently gamut-mapped by the browser.

Both accents clear WCAG AA for normal text, not merely large text, against black and
against their own contrast colour. The two are within 1 point of each other on contrast
(14.5 vs 15.5), so neither player's side of a screen carries more visual weight — which
matters in a scoreboard where a brightness imbalance reads as bias.

Colour-vision separation, measured as ΔE in Oklab after Viénot/Brettel/Mollon simulation:

| | normal | protanopia | deuteranopia | tritanopia |
|---|---|---|---|---|
| cyan / lime | 0.219 | 0.215 | 0.237 | 0.100 |

All four are above the 0.10 comfortable-distinction threshold. The pairing separates
better under both common deficiencies than the balanced cyan/orange alternative did.

One keyframe is added for the ghost pulse, registered through `@theme inline` as
`--animate-arena-ghost-pulse` so it is available as an `animate-*` utility. It is
suppressed under `prefers-reduced-motion: reduce`.

### 4.2 Types

`src/utils/competition/types.ts` — created here, defined **verbatim** as arena-03 will own
them, so 03 moves them rather than redefining them.

```ts
export type WorkoutCategory =
  | 'RUN' | 'GYM' | 'TENNIS' | 'CYCLING' | 'SWIM' | 'SKATING' | 'TREADMILL' | 'OTHER'
export type PlayerSlot = 'p1' | 'p2'
export type PlayerAccent = 'cyan' | 'lime'
export type PlayerSide = 'left' | 'right'
```

`PlayerSide` is owned by 05 — it is a presentation concept arena-03 has no use for.

#### Why `WorkoutCategory` is a closed set

`public.activity_types` is per-user free text, and users do add their own rows. The fixed
category union does not replace that table — arena-03 **annotates** it with
`activity_types.category`, so each user keeps their own activity names and only the
category ever crosses between users.

The shared layer has to be closed rather than per-user for three reasons:

1. **Scoring needs a shared vocabulary.** The safety net is "≥ 3 RUN and ≥ 1 GYM". A rule
   binding both players cannot be evaluated if one logs "Run" and the other "Jog".
2. **It sanitises user-authored strings.** Activity names are free text a user may make
   personal — a rehab or medical label. Normalising to a category means the opponent never
   receives a string the other user wrote. This is a privacy property, not tidiness.
3. **Fixed width.** `OTHER` at 5 characters is what keeps the three-column Daily Showdown
   grid from overflowing at 360 px.

For arena-05 specifically the union is display-only, but it must stay closed so the
fixed-width guarantee holds, and it must stay identical to arena-03's definition.

### 4.3 Components

All under `src/components/arena/`. Every one is presentational: no Supabase import, no
data fetch, no route read.

Following D5, the components are **viewer-relative**. They take `left`/`right`, never
`p1`/`p2`. The screen decides which player occupies which side by asking the data layer
which slot the viewer is, which arena-04's RPC already returns as `me: PlayerSlot`.

```ts
// workout-box.tsx
type WorkoutBoxProps = {
  variant: 'single' | 'double' | 'ghost' | 'empty' | 'locked'
  categories?: WorkoutCategory[]   // up to 2 rendered; required for single/double
  accent: PlayerAccent
  desaturated?: boolean
  pulse?: boolean                  // ghost only: animate (today) vs static (past)
  animate?: boolean                // fill-in for the dopamine hit (feature 10)
}

// tug-of-war-bar.tsx
type TugOfWarBarProps = {
  position: number                 // -1 = LEFT dominant … 0 even … 1 = RIGHT dominant
  leftAccent: PlayerAccent
  rightAccent: PlayerAccent
  frozen?: boolean                 // Last Week: no transition, show centre line
  tieSecured?: boolean             // tie condition secured: freeze at centre
}

// safety-net-pips.tsx  (unchanged — only ever describes one player)
type SafetyNetPipsProps = {
  runCount: number; gymCount: number
  runTarget: number; gymTarget: number
  secured: boolean
  accent: PlayerAccent
  desaturated?: boolean
}

// hero-scoreboard.tsx
type HeroScoreboardProps = {
  leftPoints: number;  rightPoints: number
  leftAccent: PlayerAccent; rightAccent: PlayerAccent
  leftName: string;    rightName: string
  loser?: PlayerSide | null        // Last Week: which side desaturates
}
```

The `position` sign convention is viewer-relative: `-1` means *the left player* — the
viewer — is dominating. arena-03's `tugOfWarPosition()` returns a canonical p1/p2 value,
so the screen negates it when the viewer occupies slot `p2`.

**Accent is not a CVA variant.** Each component sets two CSS custom properties from its
`accent` prop, and the variants reference those:

```tsx
<div
  style={{ '--accent': `var(--arena-${accent})`,
           '--accent-contrast': `var(--arena-${accent}-contrast)` }}
  data-variant={variant}
  data-accent={accent}
/>
```

This collapses the matrix from 5 variants × 2 accents to 5 entries, and adding a third
player later becomes a token rather than a code change.

### 4.4 Variant decision tree

Not implemented by this feature — arena-05 only supplies the variants. Recorded here so
features 07 and 08 apply them consistently.

```
for each day D of player P in week W:
    P has >= 2 workouts on D          -> 'double'  (first two categories, rest dropped)
    P has exactly 1 workout on D      -> 'single'
    P has no workout on D:
        W is a settled (past) week    -> 'locked'                              [D7]
        D is in the future            -> 'empty'
        opponent worked out on D      -> 'ghost', pulse = (D is today)         [D6]
        otherwise                     -> 'empty'
```

Inside the current week a past empty day stays `empty`, because it can still be filled —
which also satisfies the parent spec's §4.A rule that past and future empty days look
identical. `ghost` never appears in a settled week, satisfying §4.B "no ghost boxes or
pulsing animations".

### 4.5 Edge cases

- `categories` longer than 2 → render the first two, drop the rest silently
- `categories` empty on a `single` variant → render as `empty`
- `position` outside −1…1 → clamp
- Both players at 0 → scoreboard reads `0 - 0`, tug bar centred
- Reduced motion → ghost renders a static dotted outline even when `pulse` is set
- Boxes stay fixed-width; `OTHER` is the longest category at 5 characters

### 4.6 Tests

RTL, one file per component, covering every variant and every boolean prop. Assertions
target `data-variant`, `data-accent`, rendered text, and ARIA — never class strings.

Specifically required by the acceptance criteria: `single` renders a solid fill with
contrast-coloured uppercase text; `double` renders transparent with two stacked labels;
`ghost` renders a dotted outline and animates only when `pulse` is set; `empty` renders
identically regardless of whether the day is past or future; `TugOfWarBar` fills outward
from centre, clamps out-of-range input, and shows the centre line when `frozen`;
`SafetyNetPips` fills as counts rise and switches to the locked shield when `secured`;
`HeroScoreboard` renders both numbers and carries an `aria-label` reading the score;
every component honours `desaturated`.

### 4.7 Accessibility

Colour is never the only signal — every filled box carries its category as text, and
`HeroScoreboard` exposes an `aria-label` of the form `"OTTO 4, RIVAL 3"`. The Daily
Showdown grid is three columns (left player | day spine | right player) and must not
overflow horizontally at 360 px. Boxes are display-only in this feature, so the 44×44 px
rule does not bind, but they stay at least 44 px tall for legibility.

## 5. Architecture summary

```
arena-01                                  arena-05
────────                                  ────────
auth.users ──trigger──► public.profiles   globals.css  (tokens + 1 keyframe)
                             │                 │
                     utils/profile/            ├─► utils/competition/types.ts
                     ├─ getMyProfile()         │      (shared with arena-03)
                     ├─ resolveDisplayName()   │
                     └─ displayNameSchema      └─► components/arena/
                             │                        ├─ workout-box
                     app/settings/                    ├─ tug-of-war-bar
                     ├─ page.tsx                      ├─ safety-net-pips
                     ├─ actions.ts                    └─ hero-scoreboard
                     └─ display-name-form.tsx
                             ▲
                     app/log/page.tsx (gear icon)
```

The two halves touch no common file. `types.ts` is the only file either feature shares
with anything downstream.

## 6. Error handling

- Server Actions return structured `{ error }` objects; the form renders them inline
- Every Supabase call checks the `error` field
- `getMyProfile()` returns `null` rather than throwing when no row exists;
  `resolveDisplayName(null)` yields `PLAYER`, so a missing profile degrades to a
  harmless placeholder instead of a crash
- No email address, token, or session value is ever logged

## 7. Local development environment

Added in this branch:

- `supabase` `^2.115.0` as a devDependency
- `supabase/config.toml` from `supabase init`

**Ports are remapped from the default `5432x` block to `5532x`.** Another Supabase
project and an unrelated `food-roulette-db` container already occupy the defaults on this
machine. Anything connecting to the local database must use **55322**, and the local API
lives on **55321**. This is not incidental configuration — it is required for the stack to
start at all here.

```bash
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime
npx supabase db reset     # replays every migration from scratch
npx supabase stop
```

Verified during design: the local stack exposes the real `auth` schema, and `auth.uid()`
resolves correctly from `request.jwt.claims` — the exact mechanism RLS policies evaluate
against. All nine pre-existing migrations replay cleanly into an empty database.

## 8. Deviations from the feature requests

Recorded deliberately. A reviewer should check these were intended, not treat them as drift.

| Deviation | FR text | Reason |
|---|---|---|
| Tokens named `--arena-cyan` / `--arena-lime` | arena-05 specifies `--player-1` / `--player-2` and an acceptance criterion of `text-player-1` | D8. The literal criterion is not met; its intent — accent tokens usable as Tailwind classes — is. |
| Accent is Acid Lime, not Neon Orange | parent spec §2 names "Electric Cyan vs. Neon Orange" | D4, owner's choice from rendered candidates. |
| Components take `left`/`right`, not `p1`/`p2` | arena-05 specifies `p1Points`, `p2Accent`, etc. | D5. Mirrored per-viewer layout makes absolute slots the wrong prop shape for presentation. |
| `WorkoutBox` gains a `pulse` prop | not in the FR | D6. |
| `TugOfWarBar`'s `locked` prop renamed `tieSecured` | arena-05 specifies `locked?: boolean` | The FR uses `locked` for two unrelated ideas — a settled week on `WorkoutBox` (D7) and a secured tie condition on the bar. One word, two meanings, in the same kit. `tieSecured` also matches `SafetyNetPips.secured`. |
| `/settings` linked from `/log`, not `/goals` | arena-01 says "link from `/goals` header is enough" | D1. The FR's suggestion is unreachable for the tier that needs it. |
| Supabase CLI added as a devDependency | AGENTS.md requires justifying new dependencies | D10, explicitly authorised by the owner. It is a development tool; nothing ships to the client bundle. |

## 9. Cross-feature consequences

1. **arena-03's feature request must be patched.** It declares
   `PlayerAccent = 'cyan' | 'orange'`. D4 makes that `'cyan' | 'lime'`. The one-line edit
   is part of this branch, so the two documents cannot contradict each other before 03 is
   built.
2. **arena-06 should add a settings affordance to the Arena header.** D1 puts the only
   entry point on `/log`, which is sufficient for every tier, but the Arena is the
   competitor's home screen and is the natural second place for it.
3. **arena-03 inherits `types.ts`.** It extends the existing file; it must not redefine
   the four types already there.
4. **Sign-out has no home anywhere in the app.** Out of scope per D3, and worth its own
   feature request before a second person has an account.
5. **Defect found during design: a sick day would score a competition point.** The owner
   has a `Sick` activity type, special-cased by name in `goals/page.tsx:55`,
   `history-list.tsx:74` and `stats/page.tsx:45`, where logging one *excuses* the user from
   their weekly goals. Under "one `sessions` row = one point" it falls through to
   `category = 'OTHER'` and scores. arena-03's edge-case list records "unmapped → OTHER:
   scores a point" without noticing it lands on `Sick`.

   Fix confirmed by the owner (D11), owned by **arena-03**, not this branch: add
   `activity_types.scores_points BOOLEAN NOT NULL DEFAULT true` and exclude non-scoring
   rows when building `DayEntry`. A boolean is preferred over a `SICK` member of
   `WorkoutCategory`: sickness is not a kind of workout, putting it in the union forces
   every consumer to remember to filter it, and a flag generalises to future rest, injury
   or physio types without touching the enum or arena-05.

   Note also that the three existing call sites match on the literal string `'sick'`.
   `scores_points` would be a better home for that logic, but changing them is outside
   Wave 0's scope and is not proposed here.

## 10. Out of scope

- Avatars, punishments (parent spec §5)
- `profiles.tier` — arena-02
- Any competition table — arena-03
- Assembling components into screens — arena-06 through 09
- Dopamine-hit choreography — arena-10; this feature only exposes the `animate` prop
- Any change to existing pages' styling beyond the `/log` header gear icon

## 11. Verification checklist

- [ ] `npm run lint` passes
- [ ] `npm run build` passes
- [ ] `npm run test` passes, and stays green with the local stack stopped
- [ ] `npx supabase db reset` applies all ten migrations from scratch without error
- [ ] The RLS integration test runs — not skips — with the stack up, and passes
- [ ] `/settings` verified at 360 px width
- [ ] Daily Showdown grid does not overflow horizontally at 360 px
- [ ] Ghost box animates on today only, and is static under reduced motion
- [ ] Both accents verified against black at their stated contrast ratios
