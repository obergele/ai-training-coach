-- RLS intent: this migration relaxes NO policy. It adds one SECURITY DEFINER
-- function and nothing else — no table, no column, no policy, no grant on any
-- table. Every ownership policy on sessions and activity_types is untouched.
--
-- It DOES widen what crosses between the two competitors, deliberately, and it
-- is the first migration in this app to do so. Until now the Arena's cross-user
-- reads were aggregate-only: 20260819040000_competition_rpcs.sql returns counts
-- and its header says it returns "never a session id, a user id, a duration, a
-- distance, a load, a training effect, a time of day, or an email". That is
-- still true OF THOSE THREE FUNCTIONS, and a test now holds them to it.
--
-- This function returns, per scoring session, for BOTH members: the activity
-- type's own name, the date, the time of day, the duration, the distance, both
-- training effects and the load. Design:
-- docs/superpowers/specs/2026-08-31-arena-session-detail-design.md §2.
--
-- What it still never returns: the session id, the user id, the email. Nothing
-- in the UI needs an identifier — (slot, session_date, session_time) orders and
-- keys the list — and competition-rpc.test.ts asserts the exact column list, so
-- adding one fails a test rather than shipping.
--
-- The authorization boundary is unchanged in kind: SECURITY DEFINER bypasses
-- RLS entirely, so the membership check below is the whole of it, the
-- started_on floor is the whole of the lifetime limit, and search_path is
-- emptied so no caller-controlled schema can shadow a table.
--
-- A NEW NAME, not a reshaped get_competition_week. Changing that function's
-- RETURNS TABLE in place would keep its name and argument list identical while
-- changing its columns, so between this migration and the app deploy the live
-- app would read the columns it expects as undefined and render both players
-- as having trained zero times — silently, with no error. A new name makes
-- this migration purely additive and the deploy order irrelevant.
--
-- get_competition_week is left in place and becomes unused. A later contract
-- migration drops it, once nothing has referenced it through a full release.

DROP FUNCTION IF EXISTS public.get_competition_week_detail(UUID, INT, INT);

-- Aliased as atype, never at: AT is a SQL keyword (AT TIME ZONE).
--
-- sessions.date is a bare DATE. It carries no instant, so there is nothing to
-- convert into the competition's timezone — it is already the wall-clock day
-- the user picked. The competition timezone still decides which week is
-- current, but that question is answered in week.ts, not here.
CREATE OR REPLACE FUNCTION public.get_competition_week_detail(
    p_competition_id UUID,
    p_iso_year INT,
    p_iso_week INT
)
RETURNS TABLE (
    slot TEXT,
    day_index INT,
    category TEXT,
    activity_name TEXT,
    session_date DATE,
    session_time TIME,
    duration_minutes INT,
    distance_km NUMERIC,
    aerobic_te NUMERIC,
    anaerobic_te NUMERIC,
    load INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    -- The authorization boundary. Everything past this point reads both
    -- players' rows with RLS bypassed, so it stays the first statement.
    IF NOT EXISTS (
        SELECT 1
        FROM public.competition_members m
        WHERE m.competition_id = p_competition_id
          AND m.user_id = auth.uid()
    ) THEN
        RETURN;
    END IF;

    -- Every column reference is alias-qualified on purpose: RETURNS TABLE
    -- declares output parameters of these names, and in plpgsql an unqualified
    -- reference to one raises "column reference is ambiguous" at call time,
    -- not at creation.
    --
    -- s.date >= c.started_on is the competition's lifetime floor. Without it,
    -- p_iso_year/p_iso_week are caller-supplied and unconstrained: any member
    -- could ask for a year before the competition existed and read the
    -- opponent's full pre-competition training history — in detail, now that
    -- this function returns detail. The membership check above proves who may
    -- ask; this line limits what they may ask about.
    RETURN QUERY
    SELECT m.slot,
           (EXTRACT(ISODOW FROM s.date)::INT - 1),
           COALESCE(atype.category, 'OTHER'),
           atype.name,
           s.date,
           s.time,
           s.duration_minutes,
           s.distance_km,
           s.aerobic_te,
           s.anaerobic_te,
           s.load
    FROM public.competition_members m
    JOIN public.competitions c ON c.id = m.competition_id
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND s.date >= c.started_on
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
      AND EXTRACT(WEEK FROM s.date)::INT = p_iso_week
    ORDER BY m.slot, s.date, s.time;
END;
$fn$;

-- Postgres grants EXECUTE to PUBLIC by default when a function is created, so
-- the REVOKE is not optional — without it, GRANT ... TO authenticated leaves
-- the function callable by every role including anon, which every browser
-- holds through the publishable key.
REVOKE EXECUTE ON FUNCTION public.get_competition_week_detail(UUID, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_week_detail(UUID, INT, INT) TO authenticated;
