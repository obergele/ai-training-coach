# Arena Wave 6 — web push, deep linking, and the taunt animation

Feature 12, the last item in the Arena breakdown. Built 2026-08-21 on branch
`arena-wave-6` off `main` at `97852ae`.

- **Spec**: `docs/superpowers/specs/2026-08-21-arena-wave-6-design.md`
- **Plan**: `docs/superpowers/plans/2026-08-21-arena-wave-6.md`
- **Feature request**: `docs/ai/feature-requests/2026-08-18-arena-12-web-push.md`
- **Shape**: serial, one track, eleven tasks, 93 TDD steps
- **Status**: **SHIPPED.** Built, verified locally, Android device pass done (it found one
  real defect, fixed below), merged as PR #27, and **deployed to production 2026-08-21**.

## What the feature request got wrong

Four things, all found before any code was written, three of which would have shipped
green through unit tests.

1. **`?celebrate=1` as the deep-link target.** That flag means *"the viewer just
   scored"* — `this-week-panel` reconstructs the pre-workout tug-of-war position by
   removing a point from the **viewer's** slot, and the hero counted up the viewer's own
   digit. A push is only ever about the opponent, so the FR's link would have animated a
   point the reader did not score, from a bar position wrong by two points of swing. The
   FR was written 2026-08-18; feature 10 fixed the meaning of `celebrate` during Wave 5,
   after it. Resolved by widening the flag to `'self' | 'opponent'`.
2. **"Prefer a `SECURITY DEFINER` RPC over the service role key."** The ranking never
   asks who calls the function. A webhook carries no session, so `auth.uid()` is NULL and
   the only role available is `anon` — the role every browser holds through the
   publishable key — and the function returns another user's push endpoints. Option 1 is
   not a safer option 2; it is option 2 with the boundary moved somewhere less
   defensible.
3. **`updateSession()` 307s the webhook to `/login`.** Not mentioned anywhere in the FR,
   and fatal: no notification would ever have been sent, with no error to explain it.
4. **`COMPETITOR_ROUTES` 403s `/api/push/subscribe`.** Linus is the competitor-tier
   player — half the competition — so the toggle would have failed for exactly one of the
   two people the Arena exists for.

A fifth was found in the **spec itself**, during Task 7: the `ON CONFLICT (endpoint)`
upsert does not transfer a subscription between users, because the UPDATE policy is
`USING (auth.uid() = user_id)`. The spec has been corrected in place.

## The five things that live nowhere else

### 1. The exact local Vault configuration

Two secrets, per environment, **never created by a migration**. That separation is the
whole reason Vault was chosen over a dashboard-baked trigger argument.

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -d postgres \
  -c "select vault.create_secret('http://host.docker.internal:3000/api/push/send', 'push_send_url');"

openssl rand -hex 32      # keep this: it also goes in .env.local

docker exec supabase_db_Sport-tracker psql -U postgres -d postgres \
  -c "select vault.create_secret('<the hex string>', 'push_webhook_secret');"
```

`host.docker.internal`, not `localhost`: the **database** makes this call, from inside its
own container, so `localhost` would resolve to Postgres itself.

`vault.create_secret` fails on a duplicate name. To change one, look the id up in
`vault.secrets` and call `vault.update_secret(id, new_secret)`.

**A local database reset drops both.** They are environment configuration, not migration
content — that is the design, and it is the cost of it. Re-create them after every reset
or the trigger silently no-ops (correctly, but silently).

### 2. Secret rotation is two ordered steps

The shared secret exists in two places by necessity: **Vault**, read by
`notify_push_endpoint()` which lives in the database and cannot read `process.env`; and
**`PUSH_WEBHOOK_SECRET`**, read by the route.

**Vault is authoritative.** Rotate it first, then the environment variable — never the
reverse. A half-rotation stops every notification while every test still passes, because
nothing in the test suite crosses that boundary.

### 3. How the phone must be connected

**A LAN address will not work.** Service workers and the Push API require a secure
context. `http://192.168.x.x:3000` is not one, so `navigator.serviceWorker` is undefined
and the toggle renders its "this browser does not support notifications" state — which
looks like the feature being broken rather than the transport being wrong. `localhost` is
trustworthy by definition, which is why forwarding beats a LAN IP.

USB port forwarding, step by step:

1. On the phone: Settings > About phone > tap **Build number** seven times, then
   Settings > System > Developer options > enable **USB debugging**.
2. Connect by USB and set the connection mode to **File transfer / MTP**. Charging-only
   mode blocks ADB on many devices.
3. Accept the **Allow USB debugging?** prompt on the phone.
4. Open **Chrome on the phone** — the device only appears below once Chrome is running.
5. On the desktop, open `chrome://inspect/#devices` and tick **Discover USB devices**.
   The phone should be listed by model.
6. Click **Port forwarding...**, add `3000` -> `localhost:3000`, tick **Enable port
   forwarding**, Done. Optionally add `55321` -> `localhost:55321` as well; that is only
   needed for feature 11's in-app realtime toasts, not for push.
7. On the phone, browse to `http://localhost:3000`.

**Leave the `chrome://inspect` tab open.** Port forwarding stops when it closes.

Why port 3000 alone is enough for the push test: login is a Server Action, so the phone
never speaks to Supabase for auth, and the only file importing the browser Supabase
client is `use-competition-events.ts` (the realtime toasts). Everything the push flow
needs — sign-in, /settings, /api/push/subscribe, the Arena render — is same-origin.
The client bundle points at `http://127.0.0.1:55321`, which on an unforwarded phone is
the phone's own loopback, so realtime is the one thing that silently does nothing.

Fallback if USB is unavailable: an HTTPS tunnel (`cloudflared tunnel --url
http://localhost:3000`), and update the Vault `push_send_url` to match the tunnel origin.

**Connection route actually used:** USB port forwarding via `chrome://inspect`
(`3000` -> `localhost:3000`). Port 55321 was not forwarded, so feature 11's in-app
realtime toasts were not exercised on the phone; push does not need it.

One command to watch the whole chain while testing:

```bash
docker exec supabase_db_Sport-tracker psql -U postgres -d postgres -c "
select
  (select count(*) from public.push_subscriptions s
     join auth.users u on u.id=s.user_id
    where u.email='linus@arena.test')                        as linus_devices,
  (select status_code from net._http_response order by created desc limit 1) as last_status,
  (select content     from net._http_response order by created desc limit 1) as last_body,
  (select event_type  from public.competition_events order by created_at desc limit 1) as last_event;"
```

### 4. What was NOT verified automatically

- **The delivery trigger has no automated test.** PostgREST cannot reach `vault.*` or
  `net.*` — they are outside the exposed schemas, and exposing them to make a test
  convenient would be a far worse trade than the missing test. Verified by hand through
  `psql`; see below. This joins the two Wave 2 test gaps the index already records for the
  same reason.
- **A plan inaccuracy worth recording**: the plan's suggested probe query selects a `url`
  column from `net._http_response`. That column does not exist — the response table holds
  `id, status_code, content_type, headers, content, timed_out, error_msg, created`, and
  the URL lives in `net.http_request_queue`, which the background worker drains.
- **`get-tier.ts` still logs `Failed to load tier: Auth session missing!`** on every
  logged-out render. Visible throughout this wave's dev-server output. Pre-existing, and
  already on the index's Wave 7 list; not touched here.

### 5. The production deploy — EXECUTED 2026-08-21

Approved explicitly by the owner after the AGENTS.md sequence: local replay verified,
the full SQL of all three migrations shown, `migration list --linked` and
`db push --dry-run` shown, then an explicit yes to that specific deploy. Applied with
the approval marker; `migration list --linked` afterwards shows 21 migrations with
nothing pending.

What went out:

1. **Migrations** `20260821000000`, `20260821001000`, `20260821002000` — the table and
   its RLS, the RPC, and `CREATE EXTENSION pg_net` plus the trigger. Nothing dropped,
   nothing existing altered.
2. **Five Vercel environment variables.** Four reused from `.env.local`; the fifth,
   `SUPABASE_SECRET_KEY`, had to come from the Supabase dashboard because the value in
   `.env.local` is the LOCAL stack's service role key and would not have worked. That
   is the one most likely to be got wrong on a future environment.
3. **Two production Vault secrets**, created in the dashboard SQL editor in this order:
   `push_webhook_secret` first, then `push_send_url` pointing at
   `https://<your-app>.vercel.app/api/push/send`.

**The ordering was deliberate and is worth repeating on any future environment.** The
trigger is inert while `push_send_url` is absent, so migrations can land long before
anything is armed. `push_send_url` is the switch: push goes live the moment it exists.
Any other order has the trigger firing at a route that is not configured yet, logging
failures for no reason.

Production pre-flight, all passing:

| Check | Result |
|---|---|
| `POST /api/push/send` with no secret | **401 from the route**, not 307 to `/login` |
| `/sw.js` | 200, `application/javascript`, both handlers present |
| `/manifest.json` | 200, parses, `start_url` = `/arena?tab=this-week` |
| `/icon-192.png` | 200, `image/png` |

The sw.js check is not ceremony: a 200 alone would also be returned by an HTML
fallback, and a service worker that is secretly a web page fails silently.

Correction to an earlier note in this log: Wave 5's `20260820005000` and
`20260820010000` were listed here as still undeployed. By the time Wave 6 shipped they
had already been applied to production, so the Wave 6 push carried only its own three
migrations.

One deploy-time note for whoever runs the next one: the pre-flight commands in this log
are bash. On this machine's PowerShell prompt `curl` is an alias for
`Invoke-WebRequest`, which does not take `-H`/`-d` and chokes on a backslash line
continuation. Use `Invoke-WebRequest -Method POST -Headers @{...}` or run them from the
Git Bash shell.

## Local end-to-end verification

Dev server run against the **local** stack, not the hosted project:

```bash
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:55321 \
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=<local publishable key> \
npm run dev
```

| Check | Result |
|---|---|
| `POST /api/push/send` with no secret | **401 from the route**, not 307 to `/login` — the middleware fix works |
| Same with the shared secret, unknown event id | `200 {"sent":0}` |
| `sessions` INSERT → trigger → `competition_events` → pg_net → route | `net._http_response` shows **200 `{"sent":0}`** |
| `get_push_targets` on that event | returns the event, both display names, and **only Linus's** subscription |
| Real send to a bogus FCM endpoint | FCM answered **410 Gone**; the wrapper classified it `gone` and the route **deleted the row** |
| Trigger with `push_send_url` removed | no request queued, and the INSERT still succeeded |

The 410 result is the strongest of these. It exercised the whole path against the **real**
push service: VAPID keys signed correctly (FCM accepted the JWT and answered semantically
rather than with a 401), `web-push` transmitted, the wrapper classified, and the automatic
cleanup criterion — *"a subscription that returns 404/410 is deleted automatically"* —
happened for real rather than against a mock.

## The Android device pass — DONE (2026-08-21)

Real Android phone, Chrome, signed in as `linus@arena.test` — deliberately the
competitor tier, the user the allow-list would have 403'd.

- [x] Installed to the home screen; manifest icon and name correct.
- [x] `/settings` showed the Notifications card and the Chrome permission prompt
      appeared on tap, so the user-gesture rule holds on real hardware.
- [x] Accepting stored a row in `push_subscriptions`.
- [x] With the app closed, Ada logging a session put the notification on the lock
      screen with feature 11's copy.
- [x] Tapping it opened This Week with the OPPONENT's score counting up — **after the
      hydration fix below. It did not animate at all on the first attempt.**
- [x] With the app already open, a second notification focused the existing tab
      rather than opening a new one.
- [x] A Sick session produced no notification and scored no point — `scores_points`
      is false, so the feature 11 trigger writes no event at all.
- [x] Turning notifications off deleted the row and silenced the next event.
- [x] With BOTH players subscribed, logging as Ada notified only Linus. One 200 per
      event, never two. This is the wave's central acceptance criterion and it is the
      one that could only be proven with two real devices.

### The defect the device pass found

**The taunt animation never played.** Everything else worked, which is what made it
worth chasing rather than shrugging at: delivery, copy, focus-don't-duplicate and
opponent-only targeting were all correct, and only the animation was missing.

`usePrefersReducedMotion` answers "reduced" from its SERVER snapshot on purpose, so
SSR never paints an animation's start state to someone who opted out. Its own comment
states the cost and then says it is acceptable "because the only way to reach the
Arena's celebrate flag through SSR is to type or bookmark the URL by hand". A service
worker's openWindow/navigate is ALWAYS a full document load, so feature 12 created a
second way — and it is the only way that matters. The dev server log showed two
`GET /arena?tab=this-week&celebrate=opponent` renders, one per tap.

Three latches took their value on the hydrating render, while the gate was still
shut: `this-week-panel`'s `celebrating`, and `hero-scoreboard`'s `counting` and
`live`. Each now takes the first KNOWN value rather than the first render's.

**Why 800 tests missed it.** Testing Library's `render()` uses `createRoot`, so the
suite had never once exercised `useSyncExternalStore`'s server snapshot — every
celebration test took the client-only path that already worked.
`src/app/arena/celebration-hydration.test.tsx` now does `renderToString()` then
`hydrateRoot()` for real, and asserts the Wave 5 reduced-motion guarantee alongside
the fix so the accessibility behaviour cannot quietly regress while repairing this.

This is the clearest argument in three waves for AGENTS.md's rule that a browser pass
is not optional. No amount of unit testing would have found it, because the bug lives
exactly in the transition the unit tests do not perform.

## Wave 7 follow-ups raised by this wave

- **The celebration is too short to catch.** Reported from the phone on 2026-08-21,
  after the animation was working. The count-up is `COUNT_UP_DELAY_MS` 80 ms plus
  `COUNT_UP_DURATION_MS` 500 ms in `hero-scoreboard.tsx`, inside a choreography
  budgeted at ~1.2 s. On a deep-link open it is worse than those numbers suggest,
  because the animation now begins just AFTER hydration rather than during it, so
  part of it competes with the page still settling. Deliberately not tuned in Wave 6:
  the owner called it a separate piece of work, and changing durations to chase a
  feeling is exactly the kind of thing that wants its own look rather than a
  drive-by. Note `COUNT_UP_DURATION_MS` is duplicated as a Tailwind `duration-500`
  class literal, and `LIVE_REGION_MS` floors at 1.2 s to stay longer than the
  count-up — all three move together.
- **The opponent celebration pops no day box.** `daily-showdown.tsx` hardcodes
  `animate={false}` for the right column, so only the viewer's own workout animates a box.
  Deliberate here — the box means "your workout landed here" — but if the taunt should be
  complete, that component needs a side the way the hero got one.
- **`notify_push_endpoint` has no failure alert**, exactly like `emit_competition_event`.
  Same fix, second stable prefix: `notify_push_endpoint failed for event %`.
- **The delivery trigger has no automated test**, for the PostgREST reason above. Would
  need a direct `pg` connection in the test stack — the same thing the Wave 2
  `search_path` gap needs.
