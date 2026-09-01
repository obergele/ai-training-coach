# Feature: Opponent session detail access

- **Design source**: `docs/superpowers/specs/2026-08-31-arena-session-detail-design.md`
- **Depends on**: Opponent data access (04)
- **Parallel with**: nothing — this is the seed for 15 and 16
- **Blocks**: Box face numbers (15), Session detail sheet (16)

## Goal
Add a `SECURITY DEFINER` RPC that returns one row per scoring session for both players in
a competition week, and the typed composition layer above it, so the two screens built by
features 15 and 16 have something to render.

## User problem
Both players want to see what the other actually did — not just that they trained, but for
how long, how far, and how hard. Today the Arena's only cross-user read returns counts.

## Desired behavior
`loadArenaScreen` returns, for each day of This Week and Last Week and for both players, a
chronological list of that day's sessions with their full stats, plus the day's total
duration and total distance. No screen changes in this feature.

## Acceptance criteria
- [ ] `public.get_competition_week_detail(uuid, int, int)` exists and returns exactly the
      eleven columns in the design's §4.1, in that order
- [ ] It never returns a session id, a user id, or an email
- [ ] Its first body statement is the competition membership check, returning early
- [ ] It is `SECURITY DEFINER` with `SET search_path = ''`
- [ ] `anon` cannot execute it; `authenticated` can
- [ ] Sessions before the competition's `started_on` are excluded
- [ ] Sessions whose activity type has `scores_points = false` are excluded
- [ ] Rows arrive ordered by slot, then date, then time
- [ ] `DayEntry` gains `sessions`, `totalDurationMinutes` and `totalDistanceKm`, and
      **keeps `categories`**, now derived from `sessions`
- [ ] Every numeric detail field is nullable in the TypeScript types, duration and load
      included
- [ ] A day's total duration is the sum of its non-null durations, or null if it has none;
      distance likewise
- [ ] `time` is exposed as `'HH:mm'`, not PostgREST's `'HH:mm:ss'`
- [ ] `src/utils/competition/format.ts` exports `formatDuration`, `formatDistance`,
      `formatTe` and `formatSessionDate`, each rendering an em dash for null
- [ ] `supabase/seed.sql` sets `distance_km`, `aerobic_te` and `anaerobic_te` on enough
      sessions that a browser can see all three, including at least one session that
      legitimately has no distance
- [ ] `src/test/competition-fixtures.ts` does the same for the integration suite, and
      `src/test/arena-fixtures.ts` for the component suites
- [ ] Scoring, safety net and outcome behaviour are byte-for-byte unchanged — the existing
      `score.ts` and `compose.ts` tests pass untouched
- [ ] The three documents listed in the design's §9 are corrected in this change

## Main user flow
None. No UI in this feature.

## Interfaces produced
- `get_competition_week_detail()` — design §4.1
- `SessionDetail`, extended `DayEntry` — design §4.2
- `daysFromSessions()` in `compose.ts`
- `src/utils/competition/format.ts` — design §4.4

## Files
- Adds `supabase/migrations/20260831000000_competition_week_detail.sql`
- Adds `src/utils/competition/format.ts` and `format.test.ts`
- Edits `src/utils/competition/types.ts`, `compose.ts`, `queries.ts` and their tests
- Edits `src/utils/competition/competition-rpc.test.ts`
- Edits `supabase/seed.sql`, `src/test/competition-fixtures.ts`, `src/test/arena-fixtures.ts`
- Edits `AGENTS.md`, `docs/ai/feature-requests/2026-08-18-arena-00-index.md`, and the
  header of `supabase/migrations/20260819040000_competition_rpcs.sql`

## Edge cases
- A day with no sessions → empty `sessions`, both totals null, `categories` empty
- A day whose every session has a null duration → total duration null, not `0`
- A gym-only day → total distance null, so nothing renders a `0.00 km`
- Two sessions at the same time on the same day → both returned; ordering between them is
  unspecified and must not crash a caller
- A competition week with no rows at all → zero rows, and `buildWeekScore` still returns a
  complete seven-day structure for both players
- A non-member calling the RPC → zero rows, and no error that would confirm the
  competition exists

## Data requirements
One new function. **No new table, no new column, no policy change.** The migration is
purely additive, so it may be pushed before or after the app deploy.

## Security
This feature widens the app's only cross-user read. Design §2 is the authoritative
statement of the new boundary and must be read before implementing. The
"returns exactly the documented columns" integration assertion is not optional — it is
what keeps §2.2 true after this feature ships.
