# Project Rules

Last updated: 2026-11-19

## Mobile UI First

All UI work must be designed and implemented **mobile-first**. This means:

- Design for small screens first, then scale up to larger screens using Tailwind responsive prefixes (`sm:`, `md:`, `lg:`).
- Test all UI changes on a mobile viewport before desktop.
- The app uses `<BottomNav>` for navigation — keep it accessible on small screens.
- Touch targets must be at least 44×44 px.
- Avoid horizontal overflow on mobile.

---

## Stack

- **Build**: Next.js 16, TypeScript (strict)
- **Frontend**: React 19, Next.js App Router (`src/app/`)
- **UI**: Tailwind CSS 4, shadcn-ui (default style, CSS variables, `@/components/ui/`)
- **Backend**: Supabase (auth, Postgres + RLS, `@supabase/ssr`)
- **Hosting**: Vercel
- **Forms**: React Hook Form + Zod
- **Other key deps**: date-fns, recharts, lucide-react, radix-ui

Do not add new dependencies without explaining why they are needed and confirming no existing dependency covers the use case.

---

## Project Structure

```
src/
├── app/
│   ├── (auth)/                # Auth route group (login, signup)
│   │   ├── layout.tsx
│   │   ├── login/page.tsx
│   │   └── signup/page.tsx
│   ├── goals/                 # Goals tracking
│   ├── gym/                   # Gym workout logging
│   ├── history/               # Workout history
│   ├── log/                   # Activity logging (default landing page)
│   ├── session/[id]/          # Individual session detail
│   ├── stats/                 # Statistics and charts
│   ├── warmup/                # Warmup routines
│   ├── api/                   # Next.js API routes
│   ├── layout.tsx             # Root layout (fonts, BottomNav, global styles)
│   └── page.tsx               # Root → redirects to /log
├── components/
│   ├── ui/                    # shadcn-ui primitives (do not edit directly)
│   ├── activity-form.tsx      # Form for logging activities
│   ├── bottom-nav.tsx         # Mobile bottom navigation
│   ├── submit-button.tsx      # Form submit button with pending state
│   └── weight-form.tsx        # Weight tracking form
├── lib/
│   └── utils.ts               # cn() helper via tailwind-merge/clsx
├── middleware.ts               # Supabase session refresh middleware
└── utils/
    ├── garmin/                # Garmin Connect sync: token store, client helpers, mappers, lap sync, HR inputs, token persistence, the watch (workout payload, reconcile, row stamps, Garmin deletes and lookups, the morning check against Garmin's calendar, refresh after a manual plan change)
    ├── planner/agent/          # Morning Coach: brief, prompt, Claude call, validator, diff, run
    ├── running/coach/          # Running Coach stage of the morning job: laps, HR inputs, reconcile, the review (signals, brief, Claude call, operations)
    ├── running/plan/           # Running plan model: VDOT, zones, phases, volume, generator, invariants, saves
    ├── running/tab/            # Running tab view model: status, this week, week list, chart series, loader
    ├── running/belt/           # Treadmill belt speeds: form steps, lap matching, apply, the morning step, saves, the tab's form view
    └── supabase/
        ├── client.ts           # Browser Supabase client (createBrowserClient)
        ├── middleware.ts       # Session update helper for Next.js middleware
        └── server.ts           # Server-side Supabase client (createServerClient)
supabase/
├── migrations/                # SQL migration files (timestamped)
scripts/garmin-login.py        # one-time local Garmin login (owner's machine only)
.github/workflows/             # morning-planner.yml, the Morning Coach's clock
docs/ai/                       # AI agent prompts, templates, run logs
```

### Naming Conventions

| What | Convention | Example |
|---|---|---|
| Pages | `page.tsx` in route directory | `app/log/page.tsx`, `app/history/page.tsx` |
| Feature components | kebab-case `.tsx` | `activity-form.tsx`, `bottom-nav.tsx` |
| Server Actions | grouped in `actions.ts` | `app/log/actions.ts`, `app/gym/actions.ts` |
| Utils / business logic | camelCase `.ts` | `utils/supabase/client.ts` |
| Migrations | `YYYYMMDDHHMMSS_description.sql` | `20260303000000_init.sql` |
| API routes | `route.ts` in `app/api/` | `app/api/push/subscribe/route.ts` |

### Import Alias

Use `@/` for all imports from `src/`. Configured in `tsconfig.json`.

```ts
import { createClient } from "@/utils/supabase/client";
import { cn } from "@/lib/utils";
```

---

## General Rules

- Use TypeScript strictly. No `any` unless suppressing a third-party type issue, with a comment explaining why.
- Prefer small, focused components. A component file over ~300 lines should be split.
- Keep business logic in Server Actions (`actions.ts`) or `src/utils/`, not inline in components.
- Use existing components and patterns before adding new ones.
- Do not refactor unrelated code during feature work or bug fixes.
- All user-facing text is in **English**.

---

## State Management

- **Auth state**: Managed by Supabase middleware (`src/middleware.ts`) and server-side clients. Use `createServerClient` from `@supabase/ssr` in Server Components and Server Actions to verify auth.
- **Server state / mutations**: Use Next.js **Server Actions** (files named `actions.ts` with `"use server"` directive). Prefer Server Actions over API routes for form submissions and mutations.
- **Form state**: React Hook Form + Zod validation.
- **Local component state**: `useState` / `useReducer` for UI-only state.
- Do not add global state libraries (Zustand, Redux, TanStack React Query). Next.js Server Components + Server Actions handle most data-fetching needs.

---

## Routing

Next.js App Router (`src/app/`). File-system based routing.

- **Auth-protected routes**: Auth is checked server-side via middleware (`src/middleware.ts`) and/or inside Server Components using `createServerClient`. Unauthenticated users are redirected to `/login`.
- **Public routes**: `(auth)` route group for login/signup.
- **Dynamic routes**: Use `[param]` directory naming (e.g., `session/[id]/`).
- **Route groups**: Use `(groupName)` for layout isolation without affecting the URL.

### Routes

| Path | Purpose |
|---|---|
| `/log` | Log a workout session (default landing page) |
| `/gym` | Gym workout logging |
| `/warmup` | Warmup routines |
| `/history` | Workout history list |
| `/session/[id]` | Individual session detail and management |
| `/goals` | Goals dashboard |
| `/stats` | Statistics and charts |
| `/login` | Login |
| `/signup` | Sign up |
| `/api/garmin/tokens` | `POST`, bearer token, full tier: the local login script hands over Garmin DI tokens (Planner 2.0) |
| `/api/planner/run` | `POST`, bearer token, full tier: runs the Morning Coach (`runMorningPlanner`) — called by the GitHub Actions clock; `maxDuration` 300 (Planner 2.0) |

---

## Supabase Rules

### Client

- **Browser client**: `src/utils/supabase/client.ts` using `createBrowserClient` from `@supabase/ssr` — for Client Components.
- **Server client**: `src/utils/supabase/server.ts` using `createServerClient` from `@supabase/ssr` — for Server Components, Server Actions, and API routes.
- **Middleware client**: `src/utils/supabase/middleware.ts` — for session refresh in Next.js middleware.
- **Never use or expose the service role key in frontend or Server Action code.**
- Environment variables use `NEXT_PUBLIC_` prefix (not `VITE_`).

### Row-Level Security (RLS)

All tables have RLS enabled. There is no admin/user role split — every policy is ownership-based (the app has had more than one account since 2026-08; see "Multi-user rules" below):

- **Ownership-based access**: Users can only read/write their own rows.
- Policies follow the pattern: `USING (auth.uid() = user_id)` / `WITH CHECK (auth.uid() = user_id)`. `public.profiles` is the one table keyed on `id` instead, because its primary key *is* the `auth.users` id.

When modifying the schema:

1. **Always create a new migration file** in `supabase/migrations/` with a descriptive name.
2. **Add RLS policies** to any new table. Never create a table without RLS.
3. **Document the RLS policy intent** in a SQL comment at the top of the migration.
4. **Test the migration** locally before committing (see below — locally means the CLI, not the dashboard).

### Migrations: local development

Migrations are applied through the **Supabase CLI**, never by pasting SQL into the dashboard. The CLI is a devDependency, so use `npx supabase`.

```bash
# start the local stack (Docker required)
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime

npx supabase db reset      # replay every migration from scratch, locally
npx supabase stop
```

**Local ports are remapped**: API on `55321`, database on `55322`. The `5432x` defaults belong to an unrelated Supabase project on the owner's machine. Anything connecting to the local database must use these.

Write every migration to be **idempotent** — `CREATE TABLE IF NOT EXISTS`, `DROP POLICY IF EXISTS` before each `CREATE POLICY`, `CREATE OR REPLACE FUNCTION`, `ON CONFLICT DO NOTHING`. Re-running a migration must be safe.

Verify a migration by running `npx supabase db reset` and confirming every migration replays from an empty database without error. RLS policies should be proven by an integration test against the local stack, not asserted in a comment — see `src/utils/profile/profile-rls.test.ts` for the pattern. Such tests must self-skip when the stack is unreachable so `npm run test` stays green on a machine without Docker.

### Local seed data

`supabase/seed.sql` is loaded automatically after migrations replay on a local reset
(`[db.seed]` in `config.toml`). It exists so UI work can actually be *looked at*: without
it the local stack comes up with no users and no competition, `/arena` has nothing to
render, and browser verification is impossible. Arena Wave 3 shipped with its four browser
checks unperformed for exactly this reason.

It seeds two players and a live competition:

| Sign in as | Password | Tier | Slot |
|---|---|---|---|
| `ada@arena.test` | `password123!` | `full` | p1, cyan |
| `linus@arena.test` | `password123!` | `competitor` | p2, lime |

Sign in as Linus to see the competitor's reduced bottom nav; sign in as Ada to reach every
page. Every date is relative to `CURRENT_DATE`, so the fixture never rots: there is always
a current week in progress (4–3), a finished previous week (5–2), and roughly two months
of completed weeks behind them for the All-Time grid, including one deliberately empty
week.

It also gives Ada one `gym_logs` row per gym exercise, so `/gym` shows every
progression-hint state: weighted, 0 kg climbing reps, 0 kg moving to 1 kg, the
time card's +5% prefill, and a plyometric card. See
`docs/superpowers/specs/2026-10-11-gym-progression-design.md` §4.3.

**This file never runs against production** — it is loaded only by a local reset. The
credentials are local-only by definition, since the local stack uses the published
development JWT secret.

Two things to know if you edit it. Inserting into `auth.users` must set
`confirmation_token`, `recovery_token`, `email_change` and `email_change_token_new` to
`''`: they are nullable with no default, and GoTrue scans them into non-nullable Go
strings, so leaving them `NULL` makes every sign-in fail with a 500 reading "Database
error querying schema", which says nothing about the real cause. A matching
`auth.identities` row is also required — password sign-in needs one, not just OAuth.

### Migrations: deploying to production

**Deploying requires explicit human approval, every time.** An agent may prepare and verify a deploy, but must never carry one out on its own initiative. This is enforced by a `PreToolUse` hook (`.claude/hooks/guard-supabase-deploy.mjs`), not just by this document.

The approval sequence:

1. Verify locally first — `npx supabase db reset` must replay cleanly.
2. Show the human the full SQL of the migration(s) about to be applied.
3. Show them `npx supabase migration list --linked` (what the remote already has) and `npx supabase db push --dry-run` (what would be applied). Both are read-only and are not gated.
4. **Ask, and wait for an explicit yes.** Silence, a merged PR, or a general "go ahead" from earlier in the session is not approval for a production deploy.
5. Only then run it with the approval marker:

```bash
SUPABASE_DEPLOY_APPROVED=1 npx supabase db push
```

6. Confirm afterwards with `npx supabase migration list --linked` that local and remote now match.

Adding the marker without the human having agreed to that specific deploy is a rule violation, not a shortcut.

**Never run `supabase db reset` against the remote.** The `--linked`, `--db-url` and `--project-ref` flags retarget it at production, where it drops everything and replays from scratch — unrecoverable against live user data. The hook denies this outright and the approval marker does not override it. Bare `npx supabase db reset` targets the local database and is safe.

**Never run `supabase link` against a different project.** This machine's Supabase account contains several unrelated projects, including someone else's production system. This app is `<project-ref>` ("Sports Tracker").

Migration history was repaired on 2026-08-19 so the CLI's record matches the ten migrations already applied by hand. Do not run `migration repair` again without a specific reason — it rewrites the remote's record of what has been applied.

**Known papercut.** The hook matches any Bash command whose *text* contains the trigger phrases, so it also fires on commands that merely mention them — a `git commit -m` message, an `echo`, a `grep`. This is deliberate: telling a real invocation apart from a mention inside a shell string is not reliably possible (`eval`, heredocs and wrappers all defeat it), and a guard that fails open is worth little. When you need to write about these commands, pass the text via a file — `git commit -F <file>` — so the phrase never enters the command itself.

### Database Writes

All database writes must:
- Be done in Server Actions when possible (not client-side).
- Include error handling (check for `error` in the Supabase response).
- Use the correct server or browser client depending on context.

---

## Error Handling

- **User-facing errors**: Show specific, actionable messages in English. Use toast notifications where appropriate.
- **Server Action errors**: Return structured error objects from Server Actions. Handle them in the calling component.
- **Database errors**: Always check `{ data, error }` from Supabase. Never ignore the `error` field.
- **Console logging**: Use `console.error()` for unexpected errors. Do not log sensitive data (tokens, passwords, PII).

---

## Security Rules

### Sensitive Data

The following data is sensitive and must never be logged, exposed in error messages, or sent to client-side analytics:

- User email addresses (PII)
- Supabase access tokens and session data
- Service role keys, API keys

### Input Handling

- **User input in database queries**: Always use Supabase's parameterized query builder (`.eq()`, `.insert()`, etc.). Never use string interpolation for query values.
- **Zod validation**: Use Zod schemas for all form inputs before submitting to the database.

### Auth

- Auth is enforced by Next.js middleware (`src/middleware.ts`), which refreshes sessions on every request.
- Server Components and Server Actions must use `createServerClient` to verify the user is authenticated before accessing data.

---

## Multi-user rules

This app was single-user until 2026-08. Every one of these was true by
accident before there was a second account; they are now load-bearing.

1. **Every user-owned table has RLS enabled, and an ownership policy for every
   statement its owner may issue**, keyed on `auth.uid() = user_id`. Nineteen
   of the twenty have all four (SELECT/INSERT/UPDATE/DELETE). `public.profiles` is
   the one documented divergence, twice over: it keys on `id`, not `user_id`
   (its primary key is the `auth.users` id), and it has three policies —
   `20260819000000_profiles.sql` omits DELETE deliberately, because the profile
   row dies with the auth user through `ON DELETE CASCADE`. A new table without
   the full set, and without a reason written down like that one, is a leak.
2. **Every Server Action that writes calls `auth.getUser()` first**, and takes
   `user_id` from that — never from its arguments.
3. **Every update or delete by id also filters by `user_id`.** RLS would catch
   it, but the filter is what makes the intent readable at the call site.
4. **`anon` gets no DML on any application table.** It is the unauthenticated
   role; the publishable key reaches it from a browser.
5. **New `SECURITY DEFINER` functions need an explicit `REVOKE EXECUTE ...
   FROM PUBLIC, anon`.** Postgres grants EXECUTE to PUBLIC on creation.
6. **The Arena's cross-user reads are the one sanctioned exception.** They go
   through four `SECURITY DEFINER` RPCs — and through `competition_events`,
   which holds no identifying column. `get_my_competition` filters on
   `auth.uid()` in its own WHERE clause and reads no `sessions` row at all.
   The other three — `get_competition_week`, `get_competition_year` and
   `get_competition_week_detail` — each read `sessions`, so each runs an
   explicit competition-membership check, floors at the competition's
   `started_on`, and is limited to sessions whose activity type scores points.
   Three of the four are aggregate-only (`20260819040000`). The fourth,
   `get_competition_week_detail` (`20260831000000`, Wave 8), returns
   per-session duration, distance, both training effects, load, time of day
   and the activity type's free-text name to both competitors: an intentional
   widening, specified in
   `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md` §2. **No
   RPC returns a session id, a user id, or an email**, and
   `competition-rpc.test.ts` asserts each one's exact column list, so adding a
   column fails a test rather than shipping. Raw `sessions` rows still never
   cross — every cross-user read is a projection chosen here.
7. **The service role key never appears in a route or an action — with one
   named exception.** `src/app/api/push/send/route.ts` (feature 12, Wave 6)
   holds it, because it is the only code path in the app with no user
   session to act as: it is invoked by a Postgres trigger over HTTP and
   must read the OPPONENT's push subscriptions. A `SECURITY DEFINER` RPC
   cannot substitute — with no session `auth.uid()` is NULL, so the
   function would have to be executable by `anon`, the role every browser
   holds through the publishable key, and it returns another user's push
   endpoints. The route is excluded from the middleware matcher and
   rejects any request without the shared secret. **A second route wanting
   this exception must argue for it separately; this one is not a
   precedent.** Planner 2.0's scheduler-called routes (`/api/garmin/tokens`,
   `/api/planner/run`) are **not** a second exception: they carry the
   owner's own access token and run under RLS as that user — see
   `src/utils/supabase/bearer.ts`.
8. **Nothing is logged that contains an email, a token, or a session payload.**

`src/utils/ownership-rls.test.ts` enforces 1 and 4 against a real database.
A new user-owned table must add itself to that suite.

---

## Testing Rules

- **No test runner is currently configured.** If adding tests, use Vitest with jsdom and `@testing-library/react`.
- **Business logic should have unit tests** once a test runner is in place.
- **Test location**: Place test files next to the source file. Use `*.test.ts(x)` extension.
- Run tests with: `npm run test` (not yet configured in `package.json`).

---

## Environment Variables

Required variables (set in `.env.local`, never commit this file):

**This repo's `.env.local` points `NEXT_PUBLIC_SUPABASE_URL` at the linked *production*
Supabase project, not the local stack** — a plain `npm run dev` therefore talks to
production, reads and writes included. Since Arena Wave 8 that also means `/arena` renders
the opponent's full session detail and its tap targets sit one mis-click from a production
write. Use `npm run dev:local` to run against the local stack (`127.0.0.1:55321`) instead,
or override both Supabase variables at the shell yourself — see "Local ports are remapped"
above.

| Variable | Purpose |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Supabase anon/public key |
| `GOOGLE_CLIENT_ID` | OAuth client ID for the Weekly Planner's Google Calendar integration (server-only) |
| `GOOGLE_CLIENT_SECRET` | OAuth client secret for the same integration (server-only, never expose to the client) |
| `TOKEN_ENCRYPTION_KEY` | 32-byte AES-256-GCM key (base64), used to encrypt Google refresh/access tokens at rest. Generate with `openssl rand -base64 32`. Rotating it invalidates all stored Google Calendar connections **and the Garmin connection** — affected users must reconnect, and the owner re-runs `scripts/garmin-login.py`. |
| `VAPID_PUBLIC_KEY` | Public VAPID key for Web Push (feature 12). Server-only as a variable; it reaches the browser as a prop from `/settings`, never as `NEXT_PUBLIC_`. Generate the pair with `npx web-push generate-vapid-keys`. |
| `VAPID_PRIVATE_KEY` | VAPID signing key. Server-only, never `NEXT_PUBLIC_`. Rotating it invalidates every stored push subscription — both players must re-enable notifications. |
| `VAPID_SUBJECT` | `mailto:` contact required by the Web Push spec. |
| `PUSH_WEBHOOK_SECRET` | Shared secret `/api/push/send` compares the incoming `Authorization` header against. **Vault holds the authoritative copy** (`push_webhook_secret`, read by `notify_push_endpoint()`, which lives in the database and cannot read `process.env`); this variable is set from it, never the reverse. Rotation is two ordered steps — Vault first, then this — and a half-rotation silently stops every notification while every test still passes. |
| `SUPABASE_SECRET_KEY` | Supabase service role key. Read by `src/app/api/push/send/route.ts` and nowhere else — see multi-user rule 7. Never `NEXT_PUBLIC_`, never in a component or a Server Action. |
| `ANTHROPIC_API_KEY` | The Morning Coach's and the running review's Claude calls (`src/utils/planner/agent/call.ts`, the only SDK caller among source files). Server-only; read by `@anthropic-ai/sdk` from the environment. Never `NEXT_PUBLIC_`. Unset, every run records `failed_retryable` and the route answers 502. |

Variables prefixed with `NEXT_PUBLIC_` are exposed to the browser. Never put secret keys in `NEXT_PUBLIC_`-prefixed variables.

---

## Definition of Done

A task is complete only when:

- Lint passes (`npm run lint`).
- Build passes (`npm run build`).
- Tests pass (`npm run test`) if a test runner is configured.
- The implementation matches the feature spec or bug report.
- UI is verified on a mobile viewport first.
- Reviewer (human or AI reviewer agent) has checked the final diff.
- **No roborev review is left failing and open** (see below). Check before any
  merge, push, or PR — not only at the end of a task.

---

## Automated review (roborev)

`roborev` reviews **every commit** in this repo. A git `post-commit` hook enqueues
the commit and a background daemon runs the review, writing its verdict to
`~/.roborev/reviews.db`. Config lives in `.roborev.toml`, which is tracked.

**It cannot talk to a running agent session.** roborev is a separate daemon, and
Claude Code snapshots its hook configuration at session start — so a session that
began before roborev's agent hook was registered never hears from it for its whole
life. Arena Wave 4 produced 19 reviews, 7 of them failing, and not one reached the
session that made the commits. A PR was opened describing the branch as fully
reviewed while all seven sat unresolved.

Two things guard against a repeat:

- A **`SessionStart` hook** (`.claude/hooks/roborev-open-findings.mjs`) reports any
  open failing review for this repo at the start of every session. It reads the
  database directly — `roborev fix --list` takes ~15s, far too slow to sit in front
  of a session — and it scopes by **repository, not branch**. That matters:
  `roborev fix --list` filters to the current branch, so reviews of commits made on
  other branches are invisible. Four of Wave 4's seven failures were hidden exactly
  that way, and an unrelated fifth on an old branch went unnoticed for a week.
- `auto_close_passing_reviews = true` in `.roborev.toml`, so a passing review closes
  itself. Otherwise passing reviews stay open forever, `roborev list --open` stops
  meaning anything, and a real failure hides in the noise.

### Working with findings

| Command | Purpose |
|---|---|
| `roborev fix --list` | Open failing reviews **on the current branch** |
| `roborev show --job <id> --json` | One review's full findings |
| `roborev review --wait` | Review a commit and block until the verdict lands |
| `roborev refine` | Review → fix → re-review loop until everything passes, in an isolated worktree |
| `roborev close <id>` / `--reopen` | Resolve or re-open a review |

`/roborev-fix` is the skill that fixes open findings, comments on each review and
closes it. It is **user-invoked** — an agent must not trigger it on its own.

For a wave built across parallel worktrees, per-branch checks are not enough:
worktree commits land on their own branches and `fix --list` will not show them.
Run a repository-scoped check, or `roborev refine`, after the merge and **before**
opening the PR.

---

## Multi-agent wave workflow

Rules for building a feature wave with parallel agents. All three were written after
Arena Wave 5 (2026-08-20/21), which took 11h55m of wall clock for three features and
would have taken materially less had they existed. Each rule names the specific failure
it prevents, so nobody is tempted to skip it as ceremony.

### Rule 1 — Measure the machine before dispatching anything

Before the first agent goes out, spend two minutes on:

```bash
# per-Bash-call floor: run a few times, take the average
s=$(date +%s%N); bash -lc true; e=$(date +%s%N); echo $(( (e-s)/1000000 ))ms
```

A login-shell spawn should be **well under 2 s**. If it is not, stop and find out why
before dispatching — every agent pays that cost on every call, independently, and it
compounds with concurrency.

Also check what is already competing for the box: `docker ps` (stray stacks from other
projects, crash-looping containers), `roborev status` (worker load), and any orphaned
`next dev` processes.

**Why.** Wave 5 paid **~95 s per Bash call** for roughly eight hours. A failing MSYS2
post-install script was re-running on every shell because `/etc` under `C:\Program
Files\Git` was not user-writable, so its copy failed, the target was never created, and
the guard was true again next shell. Fixing it took one elevated `icacls` and dropped the
call floor to ~2.6 s on an idle machine — a 36× tax that ran for most of the wave. The
banner was visible on the very first command of the session and was dismissed as
cosmetic. **Machine noise that repeats on every single call is never cosmetic.**

### Rule 2 — The plan is reviewed before it is executed, and that is a hard stop

Sequence, in order, no steps merged:

1. Write and commit the spec and the plan.
2. **Wait for roborev to review those commits.** It reviews markdown as readily as code,
   and a plan is exactly the kind of document where a defect is cheap now and expensive
   later. Poll with `node .claude/hooks/roborev-open-findings.mjs`.
3. **STOP. Report the findings to the human and wait.** They run `/roborev-fix` — it is
   user-invoked and an agent must never trigger it.
4. Only once the plan's and spec's reviews are closed, dispatch the implementation
   agents.

Do not dispatch "while the review runs". A plan defect discovered after dispatch has
already been copied into every track that consumed it, and costs one fix round per
affected track instead of one edit.

**Why.** roborev found two load-bearing defects in Wave 5's plan before any track
branched: a tug-of-war change that would have animated nothing (it targeted a CSS
property the component never sets, and had no previous value to animate from), and a
trigger whose `IF` chain silently downgraded every back-dated `tie_secured` to
`standard`, contradicting the plan's own prose two paragraphs above. Both would have
shipped green through unit tests. That review cost minutes; each would have cost a fix
round. Wave 5 caught them by luck — the checkpoint that found them was scheduled for
after the merge, and only ran early because the human asked.

The same review also caught a citation to an "AGENTS.md escalation rule #3" that does not
exist. Plans assert things about the codebase; those assertions deserve review too.

### Rule 3 — Cap concurrency at two implementation agents, and count roborev in the budget

At most **two** implementation agents at once. Reviews and one-off tasks are cheaper but
still count toward what the machine is doing.

Critically: **roborev spawns its own agent per commit, up to 4 concurrent, and none of
them appear in your own agent tally.** A TDD-shaped plan that commits after every green
test maximises exactly that. Budget for it, or `roborev pause` during heavy commit
stretches and run a single `roborev review --branch` when the branch is ready.

**Why.** Wave 5 ran three implementation agents plus roborev's four workers. Measured
result: ~25 h of agent wall-clock compressed into 11.9 h elapsed — **2.1× compression** —
against a **~2.5× per-agent slowdown** from contention on the cleanest like-for-like
comparison available. Those roughly cancel. Parallelism was close to break-even on speed
while adding four coordination failures that serial execution simply cannot have:
worktrees branching from the wrong commit, two tracks resetting a shared database under
each other, a "released the database" protocol with a tail that let one track drop
another's migration mid-run, and report files stranded inside worktrees.

**What to keep.** The serial *seed commit* is the part that earned its place — freeze
every file more than one track touches, behind stub contracts, before any worktree
exists. Three waves, three zero-conflict merges. Parallelism is worth having; uncapped
parallelism on an unmeasured machine is not.
