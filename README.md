# AI Training Coach

A mobile-first training app that rewrites my week every morning. It reads last night's
sleep, HRV and readiness from my Garmin watch, asks Claude for a plan, checks that plan
against rules written in code, and sends the result to my calendar, my watch and my phone.

I built it for myself and use it every day. Since August 2026 it has had a second user,
which is why it also contains a head-to-head training competition and a full multi-user
security model.

<table>
  <tr>
    <td align="center"><img src="docs/screenshots/coach.png" width="200" alt="Weekly Planner: the Morning Coach's summary and the next seven days"><br><sub>Morning Coach</sub></td>
    <td align="center"><img src="docs/screenshots/running-plan.png" width="200" alt="Half marathon plan: goal check, VDOT and the latest run review"><br><sub>Running plan and review</sub></td>
    <td align="center"><img src="docs/screenshots/running-week.png" width="200" alt="This week's runs and a weekly distance chart up to race day"><br><sub>Weekly volume to race day</sub></td>
    <td align="center"><img src="docs/screenshots/arena.png" width="200" alt="Arena: a 4–3 weekly score between two players"><br><sub>Arena (two players)</sub></td>
    <td align="center"><img src="docs/screenshots/gym.png" width="200" alt="Gym workout with a warmup timer and exercise cards"><br><sub>Gym workout</sub></td>
  </tr>
</table>

<sub>Screenshots use the local seed data: two fictional users, Ada and Linus.</sub>

## What it does

- **Morning Coach.** Each morning, once the watch has synced, Claude rewrites the next
  seven days from Garmin readiness. It works around fixed commitments, places the running
  plan's runs on days, and can turn a run into an easy one after a poor night. A summary
  explains every change.
- **Running plan engine.** It builds a 5K, 10K or half-marathon plan from a goal time, a
  race day and current fitness: VDOT, heart-rate and pace zones, base, build, peak and
  taper phases, weekly volume with cutback weeks, and a treadmill season for the winter.
- **Run review.** Each morning a second Claude stage reads the runs that synced: their
  laps, heart rate and pace against my own recent sessions. It can ease a run, hold
  progression or schedule a cutback week, but only within limits the code enforces.
- **Watch sync.** The next seven days of runs go to Garmin Connect as structured workouts,
  with an HR or pace target on every step. They stay in sync each morning and are removed
  two weeks after their day.
- **Arena.** A weekly two-player competition, scored from logged sessions, with live
  scores, an all-time grid and push notifications.
- **Logging and history.** Sessions, gym and home workouts with progression hints, weight,
  goals, and stats charts.

## How the morning works

```mermaid
flowchart LR
    clock["GitHub Actions schedule<br/>+ external timer"] -->|"owner's bearer token"| route["POST /api/planner/run"]
    garmin[("Garmin Connect")] -->|"sleep, HRV, readiness,<br/>synced runs and laps"| route
    route --> brief["Brief + prompt"]
    brief --> claude["Claude<br/>JSON-schema output"]
    claude --> validate{"Validator<br/>hard rules in code"}
    validate -->|"violations, one retry"| claude
    validate -->|"valid plan"| db[("Supabase<br/>planned sessions")]
    db --> cal["Google Calendar"]
    db --> watch["Garmin watch<br/>structured workouts"]
    db --> push["Web Push"]
```

The job is safe to call repeatedly. Two clocks call it every 30 minutes across the
morning, because GitHub's scheduler alone drops runs. A run lock answers "busy" to an
overlapping call, and once the day is planned every later call answers
`already_planned`.

## Engineering highlights

- **Hard rules live in code, not in the prompt.** Claude returns JSON that must match a
  schema. A validator then checks the plan against hard rules: sessions stay inside the
  allowed hours, never overlap a calendar commitment, and respect caps on sessions and
  hard sessions per day. Each violation goes back as a sentence the model can act on in
  one corrected attempt. Code rules can be tested; prompt rules can't.
  ([`src/utils/planner/agent/`](src/utils/planner/agent))
- **The running plan is pure functions with invariants.** VDOT, zones, phases, volume and
  week sizing are separate, unit-tested modules, and a plan that breaks an invariant is
  never saved. ([`src/utils/running/plan/`](src/utils/running/plan))
- **Multi-user security that tests enforce.** Every table has Row-Level Security with
  ownership policies, and an integration suite run against a real local Postgres proves
  each one. Cross-user reads for the competition go through four `SECURITY DEFINER`
  functions that return chosen columns, never raw rows, and a test asserts each
  function's exact column list. The service-role key appears in exactly one route, with
  the reason written down in [AGENTS.md](AGENTS.md).
- **A Garmin integration with no official API.** Garmin blocks logins from cloud IP
  ranges, so a one-time local script ([`scripts/garmin-login.py`](scripts/garmin-login.py))
  signs in and hands the tokens to the app. The app stores them encrypted with
  AES-256-GCM and keeps them refreshed.
- **Migrations are replayable and deploys are gated.** There are 44 idempotent SQL
  migrations, applied through the Supabase CLI and replayed from an empty database on
  every local reset. A Claude Code `PreToolUse` hook blocks any production deploy that
  lacks explicit human approval.
- **Tests sit next to the code.** There are 205 Vitest test files. Tests that need the
  database run against the local Supabase stack and skip themselves when Docker isn't
  running, so `npm run test` stays green on any machine.

## How it was built

I built this with Claude Code as a pair programmer: 635 commits and 54 merged pull
requests between March and November 2026. I make the product and design decisions; the
repository records how each feature was developed:

1. **Spec**: a design document for each feature ([`docs/superpowers/specs/`](docs/superpowers/specs)).
2. **Plan**: a task-by-task implementation plan ([`docs/superpowers/plans/`](docs/superpowers/plans)),
   reviewed before any code is written.
3. **Build**: test-first, in small commits. An automated reviewer (roborev) checks every
   commit, and its findings are fixed before merge.
4. **Run log**: what happened, what broke, and what to carry into the next wave
   ([`docs/ai/runs/`](docs/ai/runs)).

[AGENTS.md](AGENTS.md) is the project's rulebook. Several of its rules were added after a
specific failure, and each one names that failure. Guardrail hooks are in
[`.claude/hooks/`](.claude/hooks).

## Tech stack

| Area | Choice |
|---|---|
| App | Next.js 16 (App Router, Server Actions), React 19, TypeScript (strict) |
| UI | Tailwind CSS 4, shadcn/ui, Recharts, installable as a PWA |
| Data | Supabase: Postgres, Auth, Row-Level Security |
| AI | Anthropic SDK, structured JSON output |
| Integrations | Garmin Connect, Google Calendar, Web Push |
| Validation | Zod, React Hook Form |
| Tests | Vitest, Testing Library, integration tests against local Supabase |
| Hosting | Vercel, with a GitHub Actions schedule |

## Project layout

```
src/
├── app/                 # routes: log, plan, arena, workout, gym, history, goals, stats, settings, api/
├── components/          # feature components; ui/ holds the shadcn primitives
└── utils/
    ├── planner/agent/   # Morning Coach: inputs, brief, prompt, Claude call, validator, diff, apply
    ├── running/plan/    # running plan engine: VDOT, zones, phases, volume, invariants
    ├── running/coach/   # morning run review: history, signals, operations
    ├── garmin/          # Garmin client, sync, laps, structured workouts for the watch
    └── google/          # Calendar OAuth and sync, token encryption
supabase/
├── migrations/          # 44 timestamped, idempotent migrations
└── seed.sql             # two fictional users and a live competition, local only
```

## Running it locally

You need Node.js 20.9 or later and Docker.

```bash
npm ci
npx supabase start -x studio,imgproxy,storage-api,edge-runtime,logflare,vector,supavisor,mailpit,realtime
npx supabase db reset      # replays every migration and loads the seed data
npm run dev:local          # runs the app against the local stack
```

Sign in at <http://localhost:3000> as `ada@arena.test` with the password `password123!`.
[CONTRIBUTING.md](CONTRIBUTING.md) has the details. The integrations each need their own
credentials, listed in [AGENTS.md](AGENTS.md#environment-variables).

## About this repository

This is a public copy of a privately developed app. Personal data and deployment details
have been removed, and some identifiers are replaced with placeholders such as
`<project-ref>`. Pull request numbers in commit messages refer to the private repository.

## License

[MIT](LICENSE)
