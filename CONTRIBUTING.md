# Contributing

Thanks for taking a look. Before you open anything, it helps to know how this
repository works.

## How this repository works

This is the public copy of a personal app that is in daily use. Day-to-day
development happens in a private repository, and this copy is refreshed from it
from time to time. In practice:

- **Issues are the best way to contribute.** Bug reports, questions about a
  design decision, and ideas are all welcome.
- **Pull requests are welcome for small, focused changes.** For anything larger,
  open an issue first so we can agree on the approach before you spend time on it.
- **An accepted pull request is also applied to the private repository**, so the
  change survives the next refresh. Your authorship is kept.

## Running it locally

You need Node.js 20.9 or later and Docker (for the local Supabase stack).

```bash
npm ci

# Start the local Supabase stack. Its API runs on 55321 and its database on 55322.
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime

# Replay every migration from an empty database and load the seed data
npx supabase db reset

# Run the app against the local stack
npm run dev:local
```

Open <http://localhost:3000> and sign in with one of the seeded accounts:

| Email | Password | What you see |
|---|---|---|
| `ada@arena.test` | `password123!` | Every page (full tier) |
| `linus@arena.test` | `password123!` | The competitor's reduced navigation |

These accounts exist only in your local database. The Garmin, Google Calendar,
Web Push and Claude integrations need their own credentials, which are listed in
the Environment Variables section of [AGENTS.md](AGENTS.md). Everything else works
without them.

## Before you open a pull request

```bash
npm run lint
npm run typecheck
npm run test     # tests that need the local stack skip themselves when it is not running
npm run build
```

All four should pass. Don't run `test` and `build` at the same time: they compete
for the `.next` directory.

## Conventions

[AGENTS.md](AGENTS.md) holds the project rules. These are the ones a change most
often touches:

- **Mobile first.** Design for a 360 px screen, keep touch targets at least
  44 × 44 px, and avoid horizontal overflow.
- **Business logic goes in Server Actions (`actions.ts`) or `src/utils/`**, not
  inside components. Every Server Action that writes calls `auth.getUser()` first.
- **Schema changes go in a new, idempotent migration** in `supabase/migrations/`.
  Every new table needs Row-Level Security with an ownership policy for each
  statement, and a user-owned table must add itself to
  `src/utils/ownership-rls.test.ts`.
- **Tests sit next to the code they test**, as `*.test.ts(x)` files run by Vitest.
- **Commit messages** follow `type(scope): summary`, for example
  `fix(running): number a single stride`.
- **No new dependencies** without saying why an existing one doesn't cover the case.

## Reporting a security issue

Please don't open a public issue for a vulnerability. Use **Report a
vulnerability** on the repository's Security tab instead, which reaches the
maintainer privately.

## License

By contributing, you agree that your contributions are licensed under the
[MIT License](LICENSE).
