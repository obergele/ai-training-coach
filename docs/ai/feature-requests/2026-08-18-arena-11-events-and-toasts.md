# Feature: Competition events, live score, and in-app toasts

- **Spec source**: `docs/competition_ui_spec.md` §6 (dynamic copy, in-app toasts)
- **Depends on**: Opponent data access (04), Arena shell (06)
- **Parallel with**: Dopamine hit (10), Privacy hardening (13)
- **Blocks**: Web push (12)

## Goal
Create the event substrate the whole notification layer sits on, and use it for the
in-app half: live score updates and neon toast pills while the app is open.

## User problem
If both players have the Arena open, one player's workout should visibly change the other
player's screen. Supabase Realtime on `sessions` cannot do this — realtime respects RLS,
so an opponent's INSERT is invisible to the other player by design. A separate, safe
event channel is required.

## Desired behavior
Every scoring `sessions` INSERT writes one row to `competition_events` — a table holding
only aggregate, non-identifying facts (which slot, what kind of event, the new score).
Both competitors can read it, so both can subscribe to it in realtime. When an event
arrives while the Arena is open, the score updates and a neon toast drops from the top.

## Acceptance criteria
- [ ] `competition_events` table exists with RLS letting only competition members SELECT
- [ ] No client can INSERT, UPDATE, or DELETE `competition_events` through the API
- [ ] Inserting a `sessions` row for a competing user creates exactly one event row
- [ ] Inserting a session for a **non**-competing user creates no event and does not error
- [ ] The event row contains no session id, no user id beyond the slot, and no free text
- [ ] The event's `event_type` is correctly one of `lead_change`, `tie_secured`,
      `double_day`, `standard`
- [ ] `buildNotificationCopy()` produces the four copy variants from spec §6
- [ ] The table is added to the `supabase_realtime` publication
- [ ] With the Arena open, an opponent's workout updates the score without a refresh
- [ ] With the Arena open, an opponent's workout drops a neon-bordered toast pill
- [ ] The user's **own** workout does not toast at them (feature 10 already celebrates it)
- [ ] Toasts auto-dismiss and stack without covering the hero scoreboard
- [ ] The realtime subscription is torn down on unmount — no leaked channels

## Event type precedence
Evaluate in this order and emit exactly one type per workout:

1. `tie_secured` — this workout is the one that secures the actor's safety net
2. `lead_change` — the actor was not strictly ahead before and is strictly ahead after
3. `double_day` — the actor already had a workout on this date
4. `standard` — anything else

Document this precedence in the trigger. Two rules can fire for one workout, and a
reviewer will otherwise flag the ambiguity.

## Interfaces produced

`src/utils/competition/notification-copy.ts`
```ts
export type CompetitionEvent = {
  id: string
  competitionId: string
  actorSlot: PlayerSlot
  eventType: 'lead_change' | 'tie_secured' | 'double_day' | 'standard'
  category: WorkoutCategory | null
  p1Points: number
  p2Points: number
  isoYear: number
  isoWeek: number
  createdAt: string
}

buildNotificationCopy(
  event: CompetitionEvent,
  names: { p1: string; p2: string },
): { title: string; body: string }
```

Copy, matching spec §6 exactly:
- `lead_change` → "Lead Stolen!" / "{actor} just logged a {CATEGORY} session and took the lead ({p1}-{p2})."
- `tie_secured` → "Shield Activated" / "{actor} just finished their 3rd RUN. They have secured the tie."
- `double_day` → "Double Day" / "{actor} logged their second session today."
- `standard` → "Workout Logged" / "The score is now {p1}-{p2}."

Feature 12 reuses `buildNotificationCopy()` verbatim for push payloads — do not
duplicate the copy in a second place.

`src/components/arena/arena-toast.tsx` — the neon pill, and a small provider that
renders the stack. Check whether a toast primitive already exists in
`@/components/ui/` before building one; the repo has `alert` but no toaster.

`src/app/arena/use-competition-events.ts` — the realtime subscription hook.

## Files
- New migration for the table, trigger, and publication
- `src/utils/competition/notification-copy.ts` (+ tests)
- `src/components/arena/arena-toast.tsx` (+ tests)
- `src/app/arena/use-competition-events.ts`
- `src/app/arena/arena-tabs.tsx` — mounts the hook and the toast stack

## Edge cases
- A session is logged for a **past or future** date → still counts for its own week, but
  emit `standard` rather than `double_day`/`lead_change` based on today's state, or skip
  the event entirely for non-current weeks. Pick one and document it
- A session is deleted or edited → **no** event is emitted (the trigger is INSERT-only).
  The score in an already-delivered toast can therefore be stale. Accept this; the Arena
  re-renders correctly on next load
- Both players log within the same second → two events, two toasts, both correct
- The user has the Arena open on the LAST WEEK tab when an event arrives → update the
  This Week data silently, still toast
- Realtime disconnects (backgrounded tab, flaky mobile network) → on reconnect, refresh
  the week data rather than replaying missed toasts
- A user in no competition opens the Arena → no subscription is opened at all

## Data requirements
New table `public.competition_events`:

| column | type | notes |
|---|---|---|
| `id` | `uuid` PK | |
| `competition_id` | `uuid NOT NULL` | references `competitions ON DELETE CASCADE` |
| `actor_slot` | `text NOT NULL` | CHECK in (`p1`, `p2`) |
| `event_type` | `text NOT NULL` | CHECK in the four values above |
| `category` | `text` | the actor's workout category, nullable |
| `p1_points` | `int NOT NULL` | score snapshot after the workout |
| `p2_points` | `int NOT NULL` | |
| `iso_year` | `int NOT NULL` | |
| `iso_week` | `int NOT NULL` | |
| `created_at` | `timestamptz NOT NULL` | |

Deliberately **absent**: session id, user id, duration, distance, load, any free text.
The table is aggregate-only by construction, which is what makes it safe to hand to the
opponent over realtime.

RLS:
- SELECT: caller is a member of `competition_id`
- No INSERT / UPDATE / DELETE policies at all — rows come only from the trigger

Trigger: `AFTER INSERT ON public.sessions`, `SECURITY DEFINER`, pinned `search_path`.
It resolves the actor's competition and slot, computes the week in the **competition's**
timezone, derives the event type by the precedence above, and inserts one row. If the
user is in no competition it returns without inserting.

Realtime: `ALTER PUBLICATION supabase_realtime ADD TABLE public.competition_events;`

## UI requirements
- Toasts drop from the top, are pill-shaped with a neon border in the **actor's** accent
- Mobile-first; toasts must not overlap the header or the hero scoreboard
- Auto-dismiss after roughly 5s, dismissible by tap, max 3 stacked
- No new dependency — build the toast on existing primitives and CSS

## Non-functional requirements
- Performance: one realtime channel per open Arena page, filtered by `competition_id`
- Accessibility: toasts use `role="status"` with `aria-live="polite"` so they are
  announced without stealing focus. Respect `prefers-reduced-motion` for the drop-in
- Responsive: 360 px → tablet

## Security/permissions
- Auth: authenticated members only
- Data visibility: aggregate score snapshots and a category. Verify in review that no
  column can be added later that would leak session detail into a realtime broadcast
- Input validation: N/A (no user input; rows are trigger-generated)
- **Pipeline escalation rule #3 applies**: new table, new RLS, new trigger on an existing
  table. Human approval required
- Adding an `AFTER INSERT` trigger to `sessions` means a bug in the trigger can fail
  every workout log. The trigger must be defensive: any unexpected state returns without
  inserting rather than raising

## Migration plan
`supabase/migrations/20260818040000_competition_events.sql`. Additive. Existing
`sessions` rows generate no backfilled events — the table starts empty and that is
correct, since events are notifications, not history.

## Out of scope
- Web push, service workers, and lock-screen delivery (feature 12)
- Notification preferences or a mute switch
- Emitting events for gym or home workout logs
