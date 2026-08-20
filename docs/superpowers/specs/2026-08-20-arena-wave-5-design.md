# Arena Wave 5 — the payoff, the event substrate, and the privacy pass

Design for features 10 (Dopamine hit), 11 (Events & toasts) and 13 (Privacy
hardening), built as one wave off `main` at `ba20d3b`.

- **Feature requests**: `docs/ai/feature-requests/2026-08-18-arena-10-dopamine-hit.md`,
  `…-11-events-and-toasts.md`, `…-13-privacy-hardening.md`
- **Spec source**: `docs/competition_ui_spec.md` §4.A (intro), §6, §8
- **Depends on**: Waves 0–4 (PRs #19, #22, #25) — all landed
- **Branch**: `arena-wave-5`, one PR

## Owner decisions taken before the split

Confirmed 2026-08-20, before any code was written.

| Question | Decision |
|---|---|
| Feature 11 needs a new table, new RLS, and a new trigger on an existing table, all at once. Approved? | **Approved, defensive trigger.** `SECURITY DEFINER`, pinned `search_path`, and an `EXCEPTION` handler so any unexpected state returns without inserting rather than raising. Logging a workout can never fail because of the event layer. |
| Do the two Wave 7 hardening items belong to feature 13? | **Yes, both.** `REVOKE EXECUTE` on `is_competition_member()`, and `REVOKE` of `anon`'s legacy DML on the pre-CLI application tables. |

## Why this shape

Waves 3 and 4 proved the lever: freeze everything more than one worker touches in
a serial seed commit, then let the workers run in worktrees that share no file.
Both merges were zero-conflict fast cases. Wave 5 uses it again, and it has exactly
one hotspot.

`src/app/arena/arena-tabs.tsx` is wanted by two features at once:

1. **Feature 10** needs the `celebrate` flag to reach `ThisWeekPanel`.
2. **Feature 11** needs to mount the realtime hook, render the toast stack, and
   make the displayed score live rather than a frozen server prop.

There is a second collision in the same file that is easy to miss, and it is the
better argument for the seed. The URL-sync effect rebuilds the query string from
`window.location.search` 150 ms after load, deliberately preserving parameters it
does not know about — Wave 3 wrote it that way so a feature 12 deep link would
survive. Feature 10 must *strip* `celebrate` once the animation starts. Left
alone, those two writes race on a 150 ms timer. Whether the parameter survives a
refresh then depends on which fires first, unit tests would not see it, and the
acceptance criterion "the animation runs exactly once" would be decided by
accident. The seed resolves the ordering once, in one file, with a comment.

`src/app/log/actions.ts` is the wave's other two-feature file — feature 10 changes
its return shape, and feature 13's audit lists it as a target. That one is
resolved by assignment rather than by seeding: see Track C.

## Track ownership

No file appears in two rows. A worker that finds itself opening a file outside its
row has misread the plan and should stop rather than edit it.

### SEED — serial, before any worktree exists

| File | Responsibility |
|---|---|
| `src/app/arena/page.tsx` *(modify)* | Parse `celebrate` out of `searchParams` beside `tab`; pass it to `ArenaTabs`. |
| `src/app/arena/arena-tabs.tsx` *(modify)* | `ArenaTabsProps` gains `celebrate: boolean`. Mount `useCompetitionEvents`, render `<ArenaToastStack>`, feed the hook's live week to `ThisWeekPanel`, pass `celebrate` to it. Resolve the URL-sync ordering. **Frozen after this commit.** |
| `src/app/arena/use-competition-events.ts` *(create, stub)* | The frozen signature below, with a no-op body. Track B replaces the body only. |
| `src/components/arena/arena-toast.tsx` *(create, stub)* | The frozen props below; renders nothing. Track B replaces the body only. |
| `src/app/arena/arena-tabs.test.tsx` *(modify)* | The new prop, and the two stubs being mounted. |
| `src/app/arena/page.test.tsx` *(modify)* | `celebrate` parsing, including the absent and garbage cases. |

The seed is green on its own: the stubs satisfy their own contracts, so `npm run
test`, `lint` and `typecheck` all pass before any track starts.

### The frozen seam

One interface, and both tracks meet only here.

```ts
export type ArenaToast = {
    id: string
    title: string
    body: string
    accent: PlayerAccent
}

export function useCompetitionEvents(args: {
    competition: CompetitionContext
    thisWeek: WeekScore
}): {
    /** Seeded from the prop, advanced by realtime events. */
    week: WeekScore
    toasts: ArenaToast[]
    dismiss: (id: string) => void
}
```

The hook owns the live week rather than `arena-tabs` holding the state itself.
That is the whole reason `arena-tabs` can be frozen in the seed: the stub returns
the prop unchanged, which is exactly today's behaviour, so the seed commit changes
no rendered output. When Track B fills the body, the file it plugs into never
moves.

Passing the whole `WeekScore` in and out — rather than a score delta — also keeps
`ThisWeekPanel` unaware that events exist. It reads a `WeekScore` prop as it does
today, and neither track has to teach it about realtime.

### TRACK A — feature 10, the dopamine hit

| File | Responsibility |
|---|---|
| `src/app/log/actions.ts` *(modify)* | `addSession` returns `{ success: true, redirectTo? }`. |
| `src/app/log/actions.test.ts` *(modify)* | Member vs non-member, and the back-dated case. |
| `src/components/activity-form.tsx` *(modify)* | `router.push(res.redirectTo ?? '/history')`. |
| `src/app/arena/use-celebration.ts` *(create)* | One-shot flag: fire once, strip the parameter, honour `prefers-reduced-motion`. |
| `src/app/arena/use-celebration.test.ts` *(create)* | Once-only, the strip, the reduced-motion skip. |
| `src/app/arena/this-week-panel.tsx` *(modify)* | Consume `celebrate`, drive the choreography. |
| `src/app/arena/this-week-panel.test.tsx` *(modify)* | Celebrating and non-celebrating renders. |
| `src/components/arena/workout-box.tsx` *(modify)* | Fill in the unused `animate?` hook feature 05 left. |
| `src/components/arena/hero-scoreboard.tsx` *(modify)* | Count-up, with the accessible label at its final value from the first frame. |
| `src/components/arena/tug-of-war-bar.tsx` *(modify)* | Animate to the new position instead of jumping. |
| their three `.test.tsx` *(modify)* | Per-component animation behaviour. |

### TRACK B — feature 11, events and toasts

| File | Responsibility |
|---|---|
| `supabase/migrations/20260820000000_competition_events.sql` *(create)* | Table, RLS, the defensive trigger, the realtime publication. |
| `src/utils/competition/notification-copy.ts` *(create)* | `CompetitionEvent`, `buildNotificationCopy()`. Feature 12 reuses it verbatim. |
| `src/utils/competition/notification-copy.test.ts` *(create)* | All four copy variants against spec §6, both name orders. |
| `src/utils/competition/competition-events-rls.test.ts` *(create)* | Live-stack: member reads, non-member sees nothing, no client write path, trigger emits exactly one row, non-competitor insert is a silent no-op, cascade on competition delete. |
| `src/app/arena/use-competition-events.ts` *(replace body)* | Realtime subscription, week advance, toast queue, teardown. |
| `src/app/arena/use-competition-events.test.ts` *(create)* | Own-workout suppression, stacking cap, unmount teardown, reconnect refresh, no-competition no-op. |
| `src/components/arena/arena-toast.tsx` *(replace body)* | The neon pill and the stack. |
| `src/components/arena/arena-toast.test.tsx` *(create)* | `role="status"`, auto-dismiss, tap-dismiss, max three, reduced motion. |

### TRACK C — feature 13, privacy hardening

| File | Responsibility |
|---|---|
| `src/utils/ownership-rls.test.ts` *(create)* | The suite: cross-user SELECT/UPDATE/DELETE denial across the ten pre-existing user-owned tables, positive owner-access tests, and the two shared lookup tables proven read-only. |
| `supabase/migrations/20260820010000_privacy_hardening.sql` *(create)* | `sessions.activity_type_id` ownership enforcement; `REVOKE EXECUTE` on `is_competition_member()`; `REVOKE` of `anon`'s legacy DML on the pre-CLI tables. |
| `src/utils/competition/competition-rls.test.ts` *(modify)* | Wave 2's RPCs adversarially: zero rows for a non-member, and an exact-column-shape assertion so a future careless `SELECT *` fails here. |
| `AGENTS.md` *(modify)* | Add a new "Multi-user rules" section — the file has none today. |
| Server Action + route audit | Read-only sweep of `session/actions.ts`, `(auth)/actions.ts`, `api/import/route.ts`, `api/google/*`, and the three read pages. Fixes land here **except** in `src/app/log/actions.ts`. |

`src/app/log/actions.ts` belongs to Track A for this wave. Track C reports any gap
it finds there to Track D rather than editing it. This is not expected to bite:
the action already resolves `user_id` from the session, and the one real gap the
feature request names — a forged `activity_type_id` belonging to the other user —
is fixed in Track C's migration at the database layer, which is the stronger fix
anyway and touches no application file.

The ten tables are `sessions`, `activity_types`, `weekly_goals`, `weight_logs`,
`gym_logs`, `home_logs`, `planned_sessions`, `google_calendar_credentials`,
`planner_settings` and `profiles`. The feature request lists an eleventh,
`push_subscriptions`, conditional on feature 12 — which has not been built, so it
is out of scope here and feature 12 must add its own row to this suite.

Track C likewise does not test `competition_events`. That table is Track B's, and
so are its RLS and cascade assertions, so neither track waits on the other's
migration to have a green suite.

### TRACK D — serial, after the three merge

| Artifact | Responsibility |
|---|---|
| `next build` | Prove the Server→Client boundary. Vitest cannot see it; Wave 2 broke it. |
| Local stack reset + full suite | `supabase db reset`, then `npm run test` with the live-stack suites actually running rather than skipped. |
| Browser pass | Two players at 360 px: celebration, live score, toast, and the celebration under `prefers-reduced-motion`. |
| **roborev, repository-scoped** | See below. |
| `/security-review` | On the final diff. Feature 13's request asks for it by name. |
| `docs/ai/runs/2026-08-20_feature_arena-wave-5.md` *(create)* | Run log. |
| `docs/ai/feature-requests/2026-08-18-arena-00-index.md` *(modify)* | Mark Wave 5 built; close the two Wave 7 items feature 13 absorbed. |

## roborev — this wave is the new hook's first real test

The `SessionStart` hook and `auto_close_passing_reviews` were added *after* Wave 4,
in response to Wave 4 producing 19 reviews, 7 of them failing, none of which
reached the session that wrote the commits. Wave 5 is the first wave built with
them in place, so their behaviour is a deliverable of this wave, not just
scenery.

The structural limitation has not changed and cannot be worked around from inside
a session: **roborev cannot deliver a verdict into a running session.** The
`SessionStart` hook fires once, at session start. Every commit this wave makes is
therefore reviewed by the daemon into a database nobody is reading.

So roborev is **polled at checkpoints** rather than waited on:

```
node .claude/hooks/roborev-open-findings.mjs   # repository-scoped, ~instant
```

Running the hook script directly is deliberate. `roborev fix --list` filters to the
current branch, and this wave commits on four of them — the seed on
`arena-wave-5` and one per worktree — so a per-branch check is structurally
blind to most of the wave. The hook script reads `~/.roborev/reviews.db` scoped by
repository, which is the only view that sees all four.

Checkpoints:

1. After the seed commit.
2. After each track merges.
3. Before the PR is opened — this is the gate. No PR while a failing review is open.

Two things to record in the run log either way, because this is the hook's first
outing: whether the daemon produced a verdict for every commit, and whether
`auto_close_passing_reviews` actually closed the passing ones. A hook that reports
nothing is indistinguishable from a hook that is broken, so a clean run is only
evidence if the review count is also non-zero.

One review is **already open and failing** on `d74bd4a`, from Wave 4. It is
unrelated to Wave 5 and no Wave 5 file touches it, but `/roborev-fix` is
user-invoked and it must be resolved before this wave's PR.

## Decisions the feature requests delegate

Each of these is a case where the feature request says "pick one and state the
reason".

### The redirect is a return value, not `redirect()`

`ActivityForm` already navigates on success — `router.push('/history')` — and it
is shared with the session **edit** page at `src/app/session/[id]/page.tsx`. So
`addSession` returns `{ success: true, redirectTo?: string }` and the form pushes
`res.redirectTo ?? '/history'`.

Next's `redirect()` throws, which is precisely what the feature request warns
about: it would skip the form's post-submit work and, because the component is
shared, would have to be reasoned about for the edit path too. A nullable field on
an existing return shape changes one call site and leaves the edit page's
behaviour provably identical.

**The feature request is wrong about today's behaviour on one point.** It says a
user in no competition "stays on `/log`". They do not — they go to `/history`, and
have since long before the Arena. That is what stays unchanged.

### No celebration for a session outside the current week

A back-dated log returns `redirectTo` **without** `celebrate=1`. The Arena opens on
the current week, where nothing has changed, and nothing pretends otherwise. The
alternative — suppressing the redirect entirely — would make the destination
depend on the date field in a way nobody could predict from the form.

### A past- or future-dated session emits `standard`

The event still fires, because the session genuinely scores in its own week and the
opponent's screen should reflect that. But `lead_change` and `double_day` are
judged against *today's* state, so for any other week they would be untrue.
`tie_secured` is judged in the session's own week and remains correct there;
`standard` is emitted for everything else. The trigger comments this.

### The live-stack tests stay in `npm run test`

**This consciously supersedes one of feature request 13's non-functional
requirements**, which says "if a local Supabase instance is required, keep those
tests in a separate script." It does not get its own script. The `skipIf` guard
already delivers what that requirement was protecting — a fast green run for a
developer without Docker — and a second script is one more thing to forget to
run in CI.

Feature 13 asks for option 1 — real SQL against a real database — and the repo
already has the pattern: `competition-rls.test.ts` probes the local API and wraps
itself in `describe.skipIf(!stackIsUp)`. New suites follow it exactly. No separate
script, because the guard already gives a developer without Docker a fast green
run, and CI gets the real thing by starting the stack.

## Known consequences

Accepted, recorded so a reviewer does not re-litigate them.

1. **A trigger that swallows its own errors can silently emit no event.** That is
   the approved trade: a missing toast is a far better failure than a workout that
   cannot be logged. The trigger is `AFTER INSERT`, so the session row is already
   committed by the time it runs.
2. **An edited or deleted session emits nothing.** The trigger is INSERT-only, so a
   score in an already-delivered toast can be stale. The Arena re-renders correctly
   on the next load. Already recorded as consequence 2 in the wave index.
3. **`REVOKE` on `anon` is verified locally, applied to production separately.**
   The migration is the record of intent; deploying it is a production change and
   AGENTS.md requires explicit human approval at that point, every time. This wave
   does not deploy.
