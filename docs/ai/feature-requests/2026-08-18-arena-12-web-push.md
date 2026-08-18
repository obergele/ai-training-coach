# Feature: Web push notifications & deep linking

- **Spec source**: `docs/competition_ui_spec.md` §6 (push, deep linking)
- **Depends on**: Competition events & toasts (11), Dopamine hit (10) for the deep-link target
- **Parallel with**: Privacy hardening (13)

## Goal
Deliver the competition's events to the lock screen, and make tapping one open straight
to the Arena with the celebration playing.

## User problem
The taunt only works if it reaches you when the app is closed. In-app toasts (feature 11)
are invisible to a player who is not looking at their phone.

## Desired behavior
A player can enable notifications once. From then on, when their opponent logs a workout,
the phone shows a notification with the dynamic copy from feature 11. Tapping it opens
the app on `/arena?tab=this-week&celebrate=1`.

## Scope warning
This is the largest and most infrastructure-heavy item in the whole project: a PWA
manifest, a service worker, VAPID keys, a new dependency, a subscription table, a
Supabase Database Webhook, and a protected send endpoint. It is deliberately last.

## Platform: Android only (confirmed)
**Both players are on Android and will install the app.** This resolves the platform
risk that would otherwise have cancelled this feature, and it simplifies the build:

- Chrome on Android supports the Push API in a normal browser tab — home-screen
  installation is **not** required for delivery. Installing improves the launch
  experience and notification presentation, so still ship the manifest, but do not gate
  the permission prompt behind an install check.
- No iOS-specific handling, no `standalone` display-mode detection, and no "add to home
  screen first" instructional flow is needed.
- Test on Android Chrome. Do not spend time verifying Safari/iOS behavior.

Still required regardless of platform: the permission request must originate from a real
user gesture, and a denied permission cannot be re-prompted programmatically.

## Acceptance criteria
- [ ] The app has a valid web app manifest and is installable to the home screen
- [ ] A service worker is registered and receives `push` events
- [ ] A user can enable notifications from `/settings`, triggered by a real tap
- [ ] Declining or later revoking permission is handled without errors
- [ ] The push subscription is stored per user and per device
- [ ] A second device for the same user adds a second subscription, it does not replace the first
- [ ] An event insert delivers a push to the **opponent** only, never to the actor
- [ ] Notification title and body come from `buildNotificationCopy()` (feature 11) —
      the copy exists in exactly one place
- [ ] Tapping a notification opens or focuses `/arena?tab=this-week&celebrate=1`
- [ ] Tapping when the app is already open focuses the existing tab rather than opening a new one
- [ ] A subscription that returns 404/410 from the push service is deleted automatically
- [ ] The send endpoint rejects any request without the shared secret
- [ ] VAPID private key and the webhook secret are server-only, never `NEXT_PUBLIC_`

## Main user flow
1. Player adds the app to their home screen and opens `/settings`
2. Taps "Enable notifications" and accepts the browser prompt
3. Later, with the app closed, their opponent logs a TENNIS session
4. Their lock screen shows "Lead Stolen! …"
5. They tap it and land on the Arena with the score animating

## Delivery path
```
sessions INSERT
  → trigger (feature 11) inserts competition_events row
    → Supabase Database Webhook on competition_events INSERT
      → POST /api/push/send  (Authorization: shared secret header)
        → look up the opponent's subscriptions
          → web-push sends to each endpoint
```

The webhook is chosen over a Supabase Edge Function so the copy generator and types stay
in the Next.js codebase and are covered by the existing Vitest suite.

## Files
- `public/manifest.json`, and a `manifest` entry in `src/app/layout.tsx` metadata
- `public/sw.js` — `push` and `notificationclick` handlers
- `src/app/settings/push-toggle.tsx` — permission request and subscribe/unsubscribe
- `src/app/api/push/subscribe/route.ts` — stores a subscription for the current user
- `src/app/api/push/send/route.ts` — webhook receiver, secret-guarded
- `src/utils/push/send.ts` — `web-push` wrapper
- New migration for `push_subscriptions`
- Icons in `public/` for the manifest

## New dependency
`web-push`. AGENTS.md requires justification: no existing dependency can sign VAPID
payloads or speak the Web Push protocol, and hand-rolling ECDH + AES-GCM payload
encryption would be substantially worse. Note this explicitly in the plan.

## Edge cases
- Permission previously denied → the browser will not prompt again; show instructions
  rather than a button that silently does nothing
- Browser does not support the Push API → hide the toggle, show a short explanation
- The service worker updates → subscriptions survive; do not force re-subscription
- The user logs out → the subscription stays valid for that device. Delete it on
  explicit disable, not on logout, or a shared device leaks notifications — decide and
  document. Deleting on logout is the safer default
- Push service returns 410 Gone → delete that subscription row
- The opponent has no subscriptions → the send endpoint returns 200 with zero sent
- The webhook fires for an event whose competition has one member → send nothing
- Duplicate webhook delivery (Supabase may retry) → sending the same push twice is
  acceptable; do not build an idempotency table for it
- `TOKEN_ENCRYPTION_KEY` precedent: push subscription keys are not credentials for
  another service and do not need encryption at rest, but they must never be logged

## Data requirements
New table `public.push_subscriptions`:

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | |
| `user_id` | `uuid NOT NULL` | references `auth.users ON DELETE CASCADE` |
| `endpoint` | `text NOT NULL UNIQUE` | |
| `p256dh` | `text NOT NULL` | |
| `auth` | `text NOT NULL` | |
| `created_at` | `timestamptz NOT NULL` | |

RLS: ownership-based, matching every other table — a user manages only their own
subscriptions.

**The send path cannot use the caller's session** — it must read the *opponent's*
subscriptions. Options, in order of preference:

1. A `SECURITY DEFINER` function `get_opponent_push_subscriptions(p_event_id uuid)` that
   takes an event id, resolves the opponent, and returns their endpoints — callable only
   by the send route
2. The service role key in the send route only

AGENTS.md forbids the service role key in frontend and Server Action code. A route
handler that is not reachable without the shared secret is arguably a different case, but
option 1 avoids the argument entirely and should be preferred. **This choice needs human
sign-off before building.**

## New environment variables
| Variable | Purpose |
|---|---|
| `VAPID_PUBLIC_KEY` | Public VAPID key; also needed client-side for `subscribe()` |
| `VAPID_PRIVATE_KEY` | Server-only signing key. Never `NEXT_PUBLIC_` |
| `VAPID_SUBJECT` | `mailto:` contact required by the Web Push spec |
| `PUSH_WEBHOOK_SECRET` | Shared secret the Supabase webhook sends to `/api/push/send` |

Add all four to the AGENTS.md environment table as part of this feature.

## UI requirements
- A single toggle on `/settings`, mobile-first, 44×44 px minimum
- Clear current state: enabled on this device / not enabled / blocked by the browser
- No new UI anywhere else

## Non-functional requirements
- Performance: the send endpoint responds promptly; a slow push service must not block
  the webhook past its timeout
- Accessibility: the toggle is a labelled control operable by keyboard
- Responsive: mobile-first

## Security/permissions
- Auth: `/api/push/subscribe` requires an authenticated session.
  `/api/push/send` requires the shared secret and is never called by a browser
- Data visibility: a push payload carries the same aggregate copy as an in-app toast —
  display names and scores. Never a session detail, never an email
- Input validation: validate the subscription shape with Zod before insert; validate the
  webhook body shape before trusting any id in it
- Never log endpoints, keys, or payloads
- **Pipeline escalation rule #3 and #6 both apply**: new table with RLS, plus a possible
  service-role decision. Human sign-off required

## Migration plan
`supabase/migrations/20260818050000_push_subscriptions.sql`, plus the webhook configured
in the Supabase dashboard (document the exact configuration in the run log — it is not
captured by a migration file, which is a real operational gap worth writing down).

## Out of scope
- Notification scheduling, digests, or quiet hours
- Per-event-type notification preferences
- Notifying about anything other than competition events
- Native app packaging
