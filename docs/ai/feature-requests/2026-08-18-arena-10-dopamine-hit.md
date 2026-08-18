# Feature: The Dopamine Hit — log-to-Arena snap and celebration animation

- **Spec source**: `docs/competition_ui_spec.md` §4.A (intro paragraph), §6 (deep link target)
- **Depends on**: This Week (07)
- **Parallel with**: Competition events & toasts (11), Privacy hardening (13)

## Goal
Make logging a workout feel like scoring. After a successful log, snap to the Arena's
This Week tab and play the score-pop, bar-push, and box-fill animation.

## User problem
Right now, logging a session shows nothing — no confirmation of what it did to the
competition. The payoff is the entire point of the gamification.

## Desired behavior
Submitting the log form takes the user straight to `/arena?tab=this-week&celebrate=1`.
On arrival, the hero score counts up to its new value, the tug-of-war bar animates from
its previous position to the new one, and the newly-earned workout box fills in. The
celebration runs once and the flag is cleared so a refresh does not replay it.

## Acceptance criteria
- [ ] A successful `addSession` redirects to `/arena?tab=this-week&celebrate=1`
- [ ] The redirect happens **only** when the user is a member of a competition
- [ ] A user in no competition keeps today's behavior exactly (stays on `/log`)
- [ ] Weight logging (`addWeightLog`) is unaffected and never redirects to the Arena
- [ ] On arrival with `celebrate=1`, the score pops / counts up to its new value
- [ ] The tug-of-war bar animates to its new position rather than jumping
- [ ] The day's newly-filled workout box animates in
- [ ] The animation runs exactly once; refreshing the page does not replay it
- [ ] The `celebrate` parameter is stripped from the URL after the animation starts
- [ ] The animation is skipped entirely under `prefers-reduced-motion: reduce`, with the
      final state rendered immediately
- [ ] Deep-linking to `/arena?tab=this-week&celebrate=1` from outside the app (feature 12)
      plays the same animation

## Main user flow
1. User logs a RUN on `/log`
2. The form submits successfully
3. The app lands on the Arena, THIS WEEK
4. The score ticks 3 → 4, the bar pushes toward them, today's box fills with RUN

## Interfaces consumed
- The `animate` prop on `<WorkoutBox>` and the transition behavior of `<TugOfWarBar>`
  from feature 05
- Feature 07's assembled This Week panel

## Files
- `src/app/log/actions.ts` — `addSession` gains a conditional redirect
- `src/app/arena/this-week-panel.tsx` — reads the celebrate flag and drives the animation
- Possibly `src/app/arena/use-celebration.ts` for the one-shot hook

## Behavior note on the redirect
`addSession` currently returns `{ success: true }` and the client stays put. Changing it
to `redirect()` changes an existing, working flow, so:

- Gate the redirect on competition membership, so nothing changes for a non-competing user
- Check whether `ActivityForm` depends on the `{ success: true }` return value before
  removing it. Next.js `redirect()` throws, so any post-submit client logic in
  `src/components/activity-form.tsx` will not run — verify what that logic does first
- If the form does meaningful work after submit (resetting fields, showing a message),
  prefer returning `{ success: true, redirectTo: '/arena?tab=this-week&celebrate=1' }`
  and letting the client navigate. Pick one and state the reason in the plan

## Edge cases
- User logs a session dated in a **past** week → the Arena would open on the current week
  showing no change, which reads as a bug. Either skip the celebration for
  non-current-week dates, or open the Arena without `celebrate=1`. Skipping is preferred
- User logs a session dated in a future week → same handling as above
- Second workout on the same day → the box animates from single to double
- The log fails → no redirect, the existing error path is unchanged
- User arrives with `celebrate=1` but nothing actually changed (e.g. they bookmarked the
  URL) → the animation plays harmlessly from the current state; do not try to detect this
- Rapid double submit → two sessions, two points; the animation plays once on arrival

## Data requirements
No schema changes.

## UI requirements
- Mobile-first. The animation must not cause layout shift or reflow the daily grid
- CSS transitions and `tw-animate-css` (already a dependency). **No animation library**
- Total celebration under about 1.2s — it must not delay reading the score

## Non-functional requirements
- Performance: animate `transform` and `opacity` only; avoid animating layout properties
- Accessibility: `prefers-reduced-motion` is respected. The score's accessible label
  reflects the final value immediately, not the intermediate count-up numbers
- Responsive: 360 px → tablet

## Security/permissions
- Auth: authenticated users only
- Data visibility: unchanged
- Input validation: the `celebrate` parameter is treated as a boolean flag only and is
  never rendered

## Migration plan
N/A — no schema changes.

## Out of scope
- Notifications of any kind (features 11 and 12)
- Changing what a workout is worth, or the log form's fields
- Celebrating gym or home workout completions — only `sessions` score points
