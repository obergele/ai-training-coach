# Arena Wave 5 — dopamine hit, event substrate, privacy pass

Features 10, 11 and 13, built 2026-08-20 → 2026-08-21 on branch `arena-wave-5`.

- **Design**: `docs/superpowers/specs/2026-08-20-arena-wave-5-design.md`
- **Plan**: `docs/superpowers/plans/2026-08-20-arena-wave-5.md`
- **Feature requests**: `docs/ai/feature-requests/2026-08-18-arena-10-dopamine-hit.md`,
  `…-11-events-and-toasts.md`, `…-13-privacy-hardening.md`
- **Shape**: serial seed commit, then three parallel worktree tracks, then serial finalisation

## Owner decisions taken before any code

| Question | Decision |
|---|---|
| Feature 11 needs a new table, new RLS and a new trigger on `sessions`, all at once | **Approved, on condition the trigger is defensive** — `EXCEPTION WHEN OTHERS` returns without inserting rather than raising. A missing toast beats a workout that cannot be logged. |
| Do the two Wave 7 hardening items belong to feature 13? | **Yes, both** — `REVOKE EXECUTE` on `is_competition_member()`, and `REVOKE` of `anon`'s legacy DML. |
| roborev load, once it emerged that the daemon spawns an agent per commit | **Leave it as is.** It had already earned it. |

## Result

Zero-conflict three-way merge. 58 test files, **694 tests passing** against a freshly reset
stack with all three Wave 5 migrations applied in sequence (`db reset` replays the whole
directory, so its output lists more than this wave added — that is where an earlier "five" in
this document came from). `next build` clean. Security review clean. Cross-user realtime
**proven in a real browser**.

## What the seed bought

`src/app/arena/arena-tabs.tsx` was wanted by features 10 and 11 at once. It was frozen in a
serial seed commit behind a stub hook whose no-op body returned today's behaviour unchanged, so
the seed altered no rendered output and the three tracks afterwards shared no file. Third wave
running that this produced a conflict-free merge.

The seed also closed a collision that would not have shown up in any test: `arena-tabs`' URL-sync
effect rebuilds the query string 150 ms after load, preserving unknown parameters, while feature
10 needed to *strip* `celebrate`. Two writers racing on that timer would have made "the animation
runs exactly once" depend on which fired first. The seed made `arena-tabs` the single writer.

## The through-line: tests that passed for the wrong reason

Five separate instances, which is the most useful thing this wave produced:

1. **The anon-write test inserted user A's row including its primary key.** If `anon` regained
   INSERT tomorrow it would still fail — on duplicate-key — so the test was blind to the exact
   regression it existed to catch.
2. **`42501` alone is ambiguous.** An RLS `WITH CHECK` failure and an ACL denial both raise it;
   only the message text separates them. The instruction to "assert the error code" was itself
   insufficient, and the implementer went past it correctly.
3. **`.select()` on a forged INSERT masks the bug**, because RLS applies SELECT policies to
   `RETURNING`. A `WITH CHECK (true)` loosening stayed invisible until `.select()` was removed.
4. **A `BEFORE ROW` trigger fires before the RLS `WITH CHECK`**, so a forged row had to be
   internally consistent or the test proved the trigger instead of the policy.
5. **The `competition_events` anon test asserted `error !== null`**, which held only because
   `anon` has no grant locally. Against the production ACL shape this branch hardens against,
   the honest answer is `data: []` with no error — same security outcome, wrong reason.

The fix in every case was to break the invariant on purpose and confirm the intended test — and
only it — failed. Track C mutation-tested every assertion against the live database.

## roborev — the new setup's first real test

The `SessionStart` hook and `auto_close_passing_reviews` were added after Wave 4, in response to
Wave 4 producing 19 reviews, 7 failing, none of which reached the session that wrote the commits.

**It worked, and it earned its place.** Passing reviews auto-closed; failures persisted and
surfaced repository-scoped. The daemon reviewed markdown as readily as code, which was not
anticipated and turned out to be the point — it found two load-bearing defects in the *plan and
spec* before any track branched from them.

**Five findings no task reviewer caught**, across three Opus reviewers:

| Severity | Finding |
|---|---|
| High | `tie_secured` copy hardcoded "just finished their 3rd RUN", but the trigger also fires it from a GYM branch — telling a user about a run they did not do. The pre-flight scan had explicitly dismissed this as "spec verbatim, not a defect". That dismissal was wrong. |
| Medium | React StrictMode double-invokes render and discards the first return. `useCelebration` mutated a ref during render, so the celebration **never fired in `next dev`** — the exact environment the browser pass would use to verify it. |
| Medium | A "Sick" session celebrated a point that was never scored — `celebrate=1` gated on date, not `scores_points`. |
| Medium | The trigger took no lock, so two concurrent logs could double-fire `tie_secured`. |
| Low | No cross-user INSERT spoofing test — the one vector an "every table" matrix left unverified. |

The StrictMode finding also **refuted a precedent a task reviewer had verified as sound**: the
cited `warmup/page.tsx` ref write is idempotent, whereas a single-fire gate is not.

**Cost, measured:** 56 daemon jobs, ~26 in this session, each a full `claude-code` agent, 4-way
worker concurrency, average job 346 s — roughly 2.5 h of concurrent agent compute, about +24% on
top of the tracks' own load, and self-amplifying because every commit enqueues another review.
A TDD plan that commits after every green test maximises exactly that. Kept anyway, deliberately:
the defect yield justified it.

**Structural limitation unchanged:** roborev cannot deliver a verdict into a running session, so
it must be *polled*. Poll per commit, not per merge — this run's plan put the checkpoint after
the merge, which was too late, and the findings sat unread while three fix rounds ran.
`node .claude/hooks/roborev-open-findings.mjs` is repository-scoped; `roborev fix --list` filters
to the current branch and is structurally blind to worktree commits.

## Browser pass — the delivery path, finally proven

Everything else in this wave was proven by tests. The websocket was not: the channel filter was
asserted as a string against a mock.

| Item | Result |
|---|---|
| **Cross-user realtime delivery** | **PASS** — Linus's untouched page updated its score and dropped exactly one toast, no reload, **5–6 ms** after Ada's insert. Trigger → table → publication → channel filter → client, end to end. |
| Viewer does not toast at themselves | PASS — score moved, zero toasts, rechecked at 3 s |
| Celebration, `celebrate` stripped, no replay on refresh | PASS |
| 0-0 → 1-0 sweeps, not pops | PASS — 30 distinct interpolated scale values, settling on the exact expected figure |
| 2-2 → 3-2 sweeps, not pops | PASS — 26 distinct values, exact settle |
| Reduced motion, own celebration | PASS — identical scale on every sampled frame, and mathematically correct, not merely static |
| Reduced motion, passive viewer receiving a live update | PASS — the precise shape of the "bar permanently static" bug; the bar moved to the exact expected value |
| Toast layout at 360 px | PASS — `elementFromPoint` over the score resolves to the hero, over the tab strip to the tab button; a real tap switched panels |
| **Sick session opens the Arena without celebrating** | **FAIL — pre-existing defect, see below** |

The sweep cases were verified with a per-frame `requestAnimationFrame` sampler reading the
computed transform matrix, not before/after snapshots — so "it interpolated" is measured, not
inferred.

## Local/production schema drift, found via a wrong conclusion about Sick sessions

**Corrected 2026-08-21 after the owner pointed out that 8 Sick sessions had been logged through
the UI.** The original text here claimed Sick logging "has never worked" and that "nobody using
the real UI has ever logged one." **Both claims were false**, and the correction is more
interesting than the bug was.

What is true: the browser pass hit a real, reproducible failure —
`null value in column "time" of relation "sessions" violates not-null constraint` — when logging
a Sick session. `activity-form.tsx`'s `isSick` branch sets `time`, `duration_minutes` and `load`
to `undefined`; Supabase drops undefined fields from the payload; and `20260303000000_init.sql`
declares all three `NOT NULL` with no default.

What was wrong: that reasoning was verified against the LOCAL database and generalised to
production without checking. Queried directly on 2026-08-21, **production has all four of those
columns nullable** — `time`, `duration_minutes`, `load` and `distance_km`. So Sick logging works
in production and fails only locally.

**The real finding is the drift.** Production's first ten migrations were applied by hand and the
CLI's history was repaired on 2026-08-19 to match; production never acquired the `NOT NULL`
constraints `init.sql` declares. Local and production therefore disagree about the shape of the
app's most-written table. Consequences worth carrying:

- A local test can pass or fail on a constraint production does not enforce, and vice versa.
- Any code assuming `sessions.time` is non-null is safe locally and unsafe in production, where
  those 8 rows already have nulls.
- Local development cannot exercise the Sick path at all.

Filed as an investigation rather than fixed here: the right resolution — reconcile `init.sql` to
reality, or add the constraints to production, or make the form send explicit values — is a
schema decision with live data on one side of it.

**Not caused by this wave.** Nothing in Wave 5 touched those columns, and the drift predates it.
Track A's `scores_points` gate remains correct by code review and unexercised end to end
locally; in production it works.

## Deferred, recorded so they are not rediscovered

- **`api/import/route.ts` is a state-changing GET with no CSRF protection.** Real; out of scope
  (feature 13 excludes unrelated refactoring, and GET→POST is a design change with callers).
- **`stack: error.stack` still returned** from that route's outer catch. Not user data under the
  AGENTS.md rule, but a generic stack-trace disclosure an unscoped review would flag.
- **`planned_sessions.activity_type_id` has the identical cross-user hole** this wave closed for
  `sessions`, defended today only in application code — the layer feature 13 exists to stop
  trusting.
- **`activity-form.tsx` defaults the date from a UTC `toISOString()`**, so a Helsinki user
  logging at 01:00 Monday gets Sunday and no celebration.
- **The trigger's week predicate is not sargable**, so every workout log filters both players'
  lifetime history. Milliseconds at current scale; the RPCs share the shape.
- **The `anon` UPDATE/DELETE tests are one privilege-grant away from non-independence** — they
  pass partly because `anon` also lacks SELECT. Self-reported by the implementer, not hidden.

## Machine and workflow findings

The wave ran slowly enough to be worth diagnosing. It was **not** API latency — `api.anthropic.com`
measured 121–348 ms, and the decisive evidence was that `roborev status`, a pure loopback call,
took 55–80 s.

- **A failing MSYS2 post-install script re-ran on every Bash invocation**, because `/etc` under
  `C:\Program Files\Git` was not user-writable, so the copy failed, the target was never created,
  and the guard was true again next shell. Measured **~94,949 ms vs ~2,597 ms** with the profile
  skipped. Fixed by granting write access once, elevated; the scripts then self-deleted.
- **Concurrency was the larger factor** — three parallel agents plus roborev's own, each running
  a full suite with Vitest uncapped at ~7.3 workers on 16 threads.
- **`src/lint-gate.test.ts` had a 60 s timeout and a ~71 s runtime**, so it failed by construction
  and reliably under load. Raised to 300 s; it duplicates `npm run lint`, which the Definition of
  Done already requires.
- **The verification cadence was tiered** as a result: covering test files during a task, the full
  three commands once before reporting DONE, exhaustive pass at finalisation.
- **ESLint walked into `.claude/worktrees/`** and linted other checkouts' generated Supabase output
  — 182 errors on the merged branch where every track reported zero. The existing ignore was
  anchored to the config's directory. Caused by this wave's own instruction to reset the database
  from each worktree.

## Consequences carried forward

1. Gym and Home workouts still do not score; a gym session must also be logged on `/log`.
2. Editing or deleting a session emits no event — the trigger is INSERT-only, so a delivered
   toast's score can be stale. The Arena re-renders correctly on next load.
3. An event row carries a points snapshot and nothing else, so the live layer cannot settle
   `outcome`, `runCount`/`gymCount`/`safetyNetSecured` or `days`. `tie_secured` and `double_day`
   make claims about all four — the shield, the frozen bar, the tied countdown, today's box — so
   they now cost the receiving client a `router.refresh()` instead of a local write, and the panel
   resettles from the server as a whole. `standard` and `lead_change` claim only the score, which
   IS in the row, and keep the instant no-round-trip path. Anything that later widens the row (a
   run/gym count, a day breakdown) could move those two back onto the fast path.
4. **Nothing is deployed.** All three migrations are the record of intent; applying them to
   production needs explicit human approval, every time.
5. Feature 12 will need a Supabase Database Webhook that no migration captures.
   `competition_events` is now in the `supabase_realtime` publication, which is the piece it
   builds on.
