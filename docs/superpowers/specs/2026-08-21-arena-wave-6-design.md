# Arena Wave 6 — web push, deep linking, and the taunt animation

Design for feature 12 (Web push notifications & deep linking), built as one wave
off `main` at `97852ae`.

- **Feature request**: `docs/ai/feature-requests/2026-08-18-arena-12-web-push.md`
- **Spec source**: `docs/competition_ui_spec.md` §6 (push, deep linking)
- **Depends on**: Waves 0–5 (PRs #19, #22, #25, #26) — all landed
- **Branch**: `arena-wave-6`, one PR
- **Platform**: Android Chrome only, per the feature request's confirmed decision

## Owner decisions taken before writing this

Confirmed 2026-08-21, before any code was written. Four of them, and three
overturn or repair something the feature request says.

| Question | Decision |
|---|---|
| The send route has no session, so a `SECURITY DEFINER` RPC has no caller identity. How is it authorised? | **Service role key, confined to `/api/push/send`.** AGENTS.md multi-user rule 7 gets an explicit, named exception written as part of this feature. The definer RPC stays; `service_role` is simply who calls it. |
| How far does Wave 6 go? | **Build + local end-to-end.** Verified against the local stack and a real Android phone. The production deploy — migration push, Vercel env vars, Vault secrets — is prepared and documented, then left for a separate explicit approval. Same shape as Wave 5's feature 13. |
| Dashboard-configured Database Webhook, or migration-owned trigger? | **Migration-owned trigger, URL and secret in Vault.** Closes the index's "Known consequence #3" instead of documenting it again. |
| The deep link target `?celebrate=1` | **Wrong as written; widen the flag instead.** `celebrate` becomes `'self' \| 'opponent' \| null` and the notification links to `?tab=this-week&celebrate=opponent`. |

## Why the feature request's send path does not work as written

The FR ranks a `SECURITY DEFINER` function above the service role key, on the
grounds that it "avoids the argument entirely". It does not, because it never asks
who calls it.

`/api/push/send` is reached by a webhook. A webhook carries no session cookie, so
`auth.uid()` is `NULL` and the only Postgres role available to a publishable-key
client is `anon`. A definer function that returns another user's push endpoints and
is executable by `anon` is a worse disclosure than the one it was meant to avoid —
the publishable key is in every browser, and the function would hand any holder of
it both players' endpoints. The FR's option 1 is not a safer version of option 2;
it is option 2 with the boundary moved somewhere less defensible.

Two alternatives were put to the owner and declined: passing the shared secret
*into* the function as an argument (a homegrown auth check inside SQL, plus a
second copy of the secret in the database), and a dedicated service-account
`auth.users` row (a login round trip per webhook, and a real user row that appears
in every count and every table's RLS surface).

The decision is the service role key, in exactly one file, behind a shared-secret
check, with the rule it breaks amended to name the exception rather than left to be
rediscovered as a violation.

## Why a migration-owned trigger rather than a dashboard webhook

A Supabase Database Webhook is a trigger calling `supabase_functions.http_request`,
with the URL and headers baked in as trigger arguments. Verified against the running
local stack on 2026-08-21: the function exists locally, and its body calls
`net.http_post`, so `pg_net` must be installed for it to work at all.

Configured through the dashboard it has three costs. The configuration lives nowhere
in the repository, so it must be reproduced by hand after every local reset and once
more on production — which is precisely the operational gap the index records as
"Known consequence #3". The shared secret sits in plaintext in a trigger argument,
readable by anyone who can read `pg_trigger`. And the payload is Supabase's fixed
`{record, old_record, type, table, schema}` shape, so the route receives scores and
slots from the network and has to decide whether to trust them.

Writing our own trigger costs about thirty lines of plpgsql and removes all three.
The migration replays on a local reset, the secret is encrypted at rest in Vault,
and **the payload is the event id and nothing else** — every score, slot and display
name is re-read server-side, so a forged or replayed body can inject nothing. It
also makes duplicate delivery (which the FR explicitly accepts) harmless rather than
merely tolerable: a replay re-reads the same row and sends the same true sentence.

Verified locally, 2026-08-21:

| Fact | State |
|---|---|
| `pg_net` | 0.20.4, **available, not installed** — the migration installs it |
| `supabase_functions.http_request` | exists; calls `net.http_post` |
| `supabase_vault` | 0.3.1, **installed** |
| `sharp` | 8.17.3 resolves — manifest icons are generated, not hand-waved |

## Why `?celebrate=1` is a defect, not a preference

The feature request's acceptance criterion says a tapped notification opens
`/arena?tab=this-week&celebrate=1`. That flag does not mean "animate the score".

`this-week-panel.tsx:118` reconstructs the pre-workout tug-of-war position by
subtracting one point **from the viewer's own slot**, and its comment names the
guarantee it relies on: `arenaRedirectFor` in `src/app/log/actions.ts` only appends
`celebrate=1` for a session the viewer just logged. `hero-scoreboard.tsx:192` passes
`animate={side === 'left' && animate}`, and the left player is always the viewer;
its own comment observes that the right side "is never passed `animate`".

A push notification is always about the opponent — the actor never receives one, by
acceptance criterion. So the FR's link would animate the viewer's own score rising
for a point they did not score, and start the bar from a position wrong by two
points of swing. The FR was written 2026-08-18; feature 10 fixed the meaning of
`celebrate` during Wave 5, after it. The link is stale.

The owner chose to widen the flag rather than drop it, and that is the right reading
of §6's intent: the Arena is a taunt machine, and an opponent's score climbing when
you tap their notification is the taunt landing.

## The delivery chain

```
sessions INSERT
  └─ emit_competition_event()            ← feature 11, NOT TOUCHED
       └─ competition_events INSERT
            └─ notify_push_endpoint()    ← NEW trigger, AFTER INSERT
                 └─ net.http_post(vault url, {event_id}, Bearer vault secret)
                      │                    [async: a background worker sends it]
                      └─ POST /api/push/send
                           ├─ timing-safe compare of the shared secret
                           ├─ service-role client
                           ├─ rpc get_push_targets(p_event_id)
                           │    → { event, names, subscriptions }  opponent only
                           ├─ buildNotificationCopy(event, names)  ← feature 11
                           └─ web-push → each endpoint
                                └─ 404 / 410 → delete that subscription row
```

`emit_competition_event()` is not reopened. It is deployed, it was security-reviewed
in Wave 5, and its `EXCEPTION WHEN OTHERS` handler is load-bearing — the comment in
`20260820000000_competition_events.sql` is explicit that the handler is the
outermost block and must never contain DML. The new trigger hangs off the table that
function writes to, not off the function, so the sessions insert path gains nothing
it can fail on.

**pg_net is asynchronous.** It enqueues the request and returns a `request_id`
immediately; a background worker performs the call. The feature request's
non-functional requirement — "a slow push service must not block the webhook past
its timeout" — is therefore satisfied by the transport, not by anything this wave
writes. Worth stating so a reviewer does not go looking for the timeout handling.

## Data

### `public.push_subscriptions`

Columns exactly as the feature request specifies. The house requirements AGENTS.md
multi-user rule 1 imposes are not optional: RLS enabled, four ownership policies
keyed on `auth.uid() = user_id`, `GRANT SELECT, INSERT, UPDATE, DELETE` to
`authenticated` only, no `anon` DML, and the table adds itself to `OWNED_TABLES` in
`src/utils/ownership-rls.test.ts`.

`endpoint text NOT NULL UNIQUE` carries more weight than it looks. A push endpoint
identifies a **browser**, not a user. So:

```sql
INSERT INTO public.push_subscriptions (user_id, endpoint, p256dh, auth)
VALUES (...)
ON CONFLICT (endpoint) DO UPDATE
  SET user_id = excluded.user_id,
      p256dh  = excluded.p256dh,
      auth    = excluded.auth;
```

satisfies the FR criterion that a second device adds a second subscription rather
than replacing the first: two devices are two endpoints, and only a matching
endpoint conflicts. Re-enabling on the same browser refreshes that row's keys
rather than growing a duplicate.

**Correction, made during implementation (Task 7).** An earlier draft of this
section claimed the upsert also makes a shared phone correct, with the row
following whoever most recently enabled notifications. **It does not.** The
UPDATE policy is `USING (auth.uid() = user_id)`, so when the conflicting row
belongs to a different user the update is refused and the statement fails with
`42501`. The row does not transfer.

Making it transfer would need `USING (true)`, which would let any authenticated
user who learns an endpoint reassign that subscription to themselves, and would
break AGENTS.md multi-user rule 1. That is a worse trade than the problem it
solves. The real behaviour, which the route implements:

- **Same user, same browser, re-enabling** — the common case — upserts cleanly
  and refreshes the keys.
- **Two devices, one user** — two endpoints, no conflict, two rows.
- **A different user on the same browser** — refused with a 409 and an honest
  message. There is no logout in this app, so reaching that state takes
  deliberate effort, and a clear refusal beats a silent hijack.

**There is no delete-on-logout, and the reason is that there is no logout.**
`signOut` appears nowhere in `src/`. The FR's shared-device edge case has no hook to
attach to, so deletion happens on explicit disable, on a 404/410 from the push
service, and through `ON DELETE CASCADE` when the auth user is removed. This goes in
the migration header, not only here, so the next person to add a logout screen finds
the reasoning where they will be standing.

### `public.get_push_targets(p_event_id uuid)` returning `jsonb`

One round trip returning `{ event, names: { p1, p2 }, subscriptions: [...] }`.
Display names live in `profiles` and are not readable across users except through a
definer function, so resolving them here rather than in three separate queries is
what keeps the route simple.

Be honest about what this boundary is. Called with `service_role`, which has
`BYPASSRLS`, the function is an **encapsulation** boundary, not a security one — the
key could query the tables directly. What it genuinely buys is that *"an event
delivers a push to the opponent only, never to the actor"* becomes one SQL predicate
that a database test can pin, instead of a hand-written cross-user query living in a
route handler. Stating this plainly is deliberate: a reviewer who assumes the definer
context is doing security work here would be wrong, and would trust the wrong line.

`REVOKE EXECUTE ... FROM PUBLIC, anon` per multi-user rule 5, `GRANT EXECUTE ... TO
service_role` and nothing else. `authenticated` gets no grant either — no browser has
any business calling this.

### Vault, and the environment-agnostic migration

Two secrets, created per environment and never by the migration:

```sql
select vault.create_secret('http://host.docker.internal:3000/api/push/send', 'push_send_url');
select vault.create_secret('<random>', 'push_webhook_secret');
```

`notify_push_endpoint()` reads both, and **returns without sending when
`push_send_url` is absent**. That is what lets a local database reset replay cleanly
on a machine that has never configured push, and what keeps the migration identical
between local and production. Its `EXCEPTION WHEN OTHERS` handler follows the house
pattern from `emit_competition_event()` — warn and return, never raise, because a
missing notification must never fail an INSERT.

## Server surface

| File | Responsibility |
|---|---|
| `src/app/api/push/subscribe/route.ts` | `POST` upserts the caller's subscription; `DELETE` removes it. `auth.getUser()` first (rule 2), Zod on the body, delete filtered by `user_id` as well as endpoint (rule 3). |
| `src/app/api/push/send/route.ts` | Secret-guarded webhook receiver. `export const runtime = 'nodejs'` — `web-push` needs Node crypto and will not run on the edge. |
| `src/utils/push/send.ts` | The `web-push` wrapper: VAPID configuration, per-endpoint send, 404/410 classification. |
| `src/utils/push/types.ts` | The wire shapes and their Zod schemas, shared by both routes and the client. |

### Two middleware changes the feature request does not mention

Without either of these the feature is dead on arrival, and neither is visible from
the FR's file list.

1. **`updateSession()` redirects every unauthenticated request** that is not
   `/login`, `/signup` or `/` to `/login`. A webhook has no cookie, so
   `POST /api/push/send` receives a 307 and no push is ever sent. `api/push/send`,
   `sw.js` and `manifest.json` join the matcher's exclusion list — the last two
   because a service worker script and a manifest must be fetchable for the app to
   install.
2. **`/api/push` joins `COMPETITOR_ROUTES`.** `isRouteAllowed` is an allow-list;
   `isRouteAllowed('competitor', '/api/push/subscribe')` is `false` today, so Linus —
   the competitor-tier player, i.e. half the competition — would get a 403 the moment
   he tapped Enable. `tier.ts`'s own comment says a new route "stays closed to the
   competitor until someone adds it here on purpose". This is that purpose.

## Client surface

| File | Responsibility |
|---|---|
| `public/manifest.json` | Name, `start_url` of `/arena?tab=this-week`, `display: standalone`, theme colours, icon references. |
| `public/icon-192.png`, `public/icon-512.png` | Generated from an SVG with `sharp`, maskable-safe padding. |
| `public/sw.js` | `push` and `notificationclick`. Plain JS, not bundled. |
| `src/app/settings/push-toggle.tsx` | The single toggle, 44×44 px minimum, labelled, keyboard-operable. |
| `src/app/layout.tsx` | One `manifest` entry in the exported `metadata`. Nothing else in this file moves. |

The service worker **carries no copy**. Title and body arrive in the payload, which
is what keeps `buildNotificationCopy()` the single source the acceptance criteria
require. It uses one notification `tag` with `renotify`, so the lock screen shows the
current state of the competition rather than a stack of five sentences — the score in
the newest is the only one that is still true.

`notificationclick` calls `clients.matchAll({ type: 'window', includeUncontrolled:
true })` and prefers `focus()` plus `navigate()` on an existing client over
`openWindow()`, which is the acceptance criterion about not opening a second tab.

Served from `public/`, `sw.js` sits at the origin root and therefore takes scope `/`
without a `Service-Worker-Allowed` header. Registration is called on every mount of the
toggle rather than once at install: `register()` is idempotent for an unchanged script,
and it is what makes an updated worker reach a device that never reinstalls the app. The
FR's edge case is honoured either way — a service worker update does not invalidate a
push subscription, so nothing re-subscribes.

The **VAPID public key reaches the browser as a prop** from the server-rendered
settings page, not as a `NEXT_PUBLIC_` variable. It is public by design, and this
keeps every VAPID variable server-only, exactly as the feature request intended —
nothing this wave adds is `NEXT_PUBLIC_`.

Two traps the toggle is designed against:

- `Notification.requestPermission()` must be called **before the first `await`** in
  the tap handler, or the user gesture is spent and the prompt never appears.
- The component cannot touch `navigator` during SSR. It renders a stable placeholder
  and resolves its state in an effect. `use-celebration.ts` already carries a long
  comment about the neighbouring class of bug — a server render that answered a
  browser-only question and painted the wrong thing.

State machine, and what each state shows:

| State | Shown |
|---|---|
| `unsupported` | A sentence, no control. No `serviceWorker` or no `PushManager`. |
| `denied` | Instructions for Chrome's site settings. **No button** — the browser will not re-prompt, and a button that silently does nothing is worse than none. |
| `off` | "Enable notifications" |
| `on` | "Notifications are on for this device", plus Disable |

## The taunt animation

`celebrate` widens from `boolean` to `'self' | 'opponent' | null`.

| File | Change |
|---|---|
| `src/app/arena/page.tsx` | `parseCelebrate` maps `'1'` to `'self'`, `'opponent'` to `'opponent'`, anything else to `null`. `'1'` is preserved so `src/app/log/actions.ts` is not touched. |
| `src/app/arena/arena-tabs.tsx` | Prop type only. The unconditional `params.delete('celebrate')` already handles both values. |
| `src/app/arena/use-celebration.ts` | Takes the mode, returns the mode or `null`. The StrictMode ref discipline documented there is preserved exactly. |
| `src/app/arena/this-week-panel.tsx` | `animateFrom` subtracts the point from the scorer's slot, where the scorer is the viewer for `'self'` and the other slot for `'opponent'`. |
| `src/components/arena/hero-scoreboard.tsx` | `animate?: boolean` becomes a side. Line 192 hardcodes `side === 'left' && animate`; the right side must become animatable. |

This is the one part of the wave that reopens Wave 5 and Wave 4 files, and it is the
part most likely to break something already working. Its tests come first.

## Error handling, and what is never logged

Endpoints, `p256dh` and `auth` keys, payloads, and both shared secrets. A failed send
is logged as a status code and a subscription **id** — never the endpoint that
failed. This follows AGENTS.md's sensitive-data rule and the FR's own note that push
keys need no encryption at rest but must never be logged.

The trigger warns and returns. The send route returns 200 with a count even when the
opponent has no subscriptions, and 200 when the competition has one member — both are
normal states, and a webhook that sees a non-2xx will retry something that was never
broken.

## Testing

**Provable by Vitest**: the copy mapping into a payload, both Zod schemas, the
toggle's four-state machine, `parseCelebrate` over `'1'`, `'opponent'`, garbage,
arrays and `undefined`, the widened `animateFrom` arithmetic for both scorers, and
the 404/410 classification in the `web-push` wrapper.

**Provable against the local database**: the four RLS policies, `anon` holding no DML
(via `ownership-rls.test.ts`), `anon` and `authenticated` holding no EXECUTE on
`get_push_targets`, and the one that matters most — that `get_push_targets` returns
the opponent's subscriptions and never the actor's.

**Provable only on a phone**: a real subscription against FCM, a lock-screen
notification, and a tap that focuses the existing tab rather than opening a new one.
This is the Android device pass. Arena Wave 3 shipped four browser checks unperformed
and AGENTS.md records it; for a feature whose entire value is reaching a phone that is
not open, skipping it would not be a shortcut but a decision not to know whether the
feature works.

The RSC boundary is not covered by Vitest — a real `npm run build` is the only thing
that catches a Server-to-Client serialization break, and the VAPID key now crosses
that boundary as a prop. One is run before the PR.

## Execution shape

Serial, one track, one branch, one PR.

The wave writes `docs/ai/runs/2026-08-21_feature_arena-wave-6.md`, following Waves 3
through 5. Three things belong in it that live nowhere else: the exact `vault.create_secret`
calls used locally, the two-step secret rotation ordering, and the result of the Android
device pass — including anything that could not be verified and why.

The index scoped Wave 6 as one worker. AGENTS.md Rule 3 records Wave 5's measured
result — 2.1x compression against a ~2.5x per-agent slowdown, roughly cancelling,
while adding four coordination failures that serial execution cannot have. And this
chain is a single causal path: a defect in the migration invalidates the route tests
that sit downstream of it, so a second track would spend its time waiting or redoing.

Rule 2 applies in full and is a hard stop. This spec and the implementation plan are
committed, roborev reviews **those commits**, the findings are reported to the owner,
and the owner runs `/roborev-fix`. Implementation starts only once those reviews are
closed. Rule 1 was satisfied before this document existed: shell spawn measured at
~560 ms against a 2 s threshold, local stack healthy, one unrelated container and a
crash-looping `supabase_vector` noted as noise.

## New dependency

`web-push`. AGENTS.md requires justification: no existing dependency can sign VAPID
payloads or speak the Web Push protocol, and hand-rolling ECDH key agreement plus
AES-128-GCM payload encryption to RFC 8291 would be substantially worse than taking
the reference implementation. It is server-only and never reaches a browser bundle.

## New environment variables

| Variable | Purpose |
|---|---|
| `VAPID_PUBLIC_KEY` | Public VAPID key. Server-only as a variable; reaches the browser as a prop from the settings page. |
| `VAPID_PRIVATE_KEY` | Signing key. Server-only, never `NEXT_PUBLIC_`. |
| `VAPID_SUBJECT` | `mailto:` contact required by the Web Push spec. |
| `PUSH_WEBHOOK_SECRET` | What `/api/push/send` compares the incoming header against. |
| `SUPABASE_SECRET_KEY` | Service role key, read **only** by `/api/push/send`. The named exception to multi-user rule 7. |

Five, not the feature request's four. `SUPABASE_SECRET_KEY` follows from the send-path
decision.

One thing the plan must not get wrong: the shared secret exists in **two** places by
necessity. The trigger sends it and lives in the database, where `process.env` does not
exist, so its copy is in Vault. The route verifies it and lives in Next.js, so its copy
is `PUSH_WEBHOOK_SECRET`. **Vault is authoritative** — the environment variable is set
from it, never the reverse — and rotation is therefore two ordered steps, not one. Write
that ordering into the run log; a half-rotated secret silently stops every notification
while every test still passes.

All five go into the AGENTS.md environment table as part of this feature, alongside the
amendment to multi-user rule 7.

## Out of scope

Everything the feature request excludes — scheduling, digests, quiet hours,
per-event-type preferences, notifying about anything other than competition events,
native packaging — plus the production deploy, which is prepared and documented here
and executed only under a separate explicit approval.

## Known consequences

Accepted trade-offs, recorded so a reviewer does not re-litigate them.

1. **The service role key now exists in application code.** One file, one route,
   unreachable without the shared secret. AGENTS.md rule 7 is amended to name it
   rather than left to read as violated. Any future route wanting the same exception
   should be made to argue for it separately.
2. **Editing or deleting a session still emits no event**, so it sends no push. The
   FR inherits this from feature 11's INSERT-only trigger; the Arena re-renders
   correctly on next load.
3. **Gym and Home workouts still do not score**, so they push nothing.
4. **Duplicate webhook delivery sends a duplicate notification.** Accepted by the FR.
   The id-only payload makes the duplicate correct rather than merely tolerated.
5. **`notify_push_endpoint` has the same blind spot as `emit_competition_event`** — a
   failed send raises a warning that reaches the Postgres log and nothing else. The
   index already carries an open item for a log-based alert on the latter; this adds a
   second stable prefix, `notify_push_endpoint failed for event %`, to the same future
   alert.
6. **The taunt animation reopens Wave 4 and Wave 5 files.** `hero-scoreboard.tsx` and
   `this-week-panel.tsx` are working, tested code that this wave changes for a reason
   unrelated to why they were written. That is the wave's highest regression risk and
   the reason its tests are written first.
