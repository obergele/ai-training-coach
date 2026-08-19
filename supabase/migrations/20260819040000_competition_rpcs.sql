-- RLS intent: this migration relaxes NOTHING. Every ownership policy on
-- sessions and activity_types is untouched. The only cross-user read in this
-- app happens through the three SECURITY DEFINER functions below, each of
-- which verifies competition membership before returning a single row, and
-- each of which returns aggregates only — never a session id, a user id, a
-- duration, a distance, a load, a training effect, a time of day, or an email.
--
-- SECURITY DEFINER means these run as the migration owner and bypass RLS
-- entirely. The membership check is therefore not a convenience: it is the
-- whole authorization boundary. search_path is emptied so every identifier is
-- schema-qualified and no caller-controlled schema can shadow a table.

-- sessions predates the CLI workflow, exactly like activity_types did in
-- 20260819020000_competition_foundation.sql: this project's local config
-- leaves auto_expose_new_tables unset, so a table created before the CLI
-- managed migrations carries no DML grant for any API role on a fresh local
-- database, and PostgREST answers 42501 even for service_role, whose
-- BYPASSRLS attribute skips policy evaluation but not the table ACL.
-- Production is unaffected — that table already holds these privileges
-- there. This migration's own integration tests are the first local suite
-- to write a sessions row through the API, which is what surfaces the gap.
-- The grant matches the four ownership policies sessions has carried since
-- 20260303000000_init.sql (auth.uid() = user_id on every one); it widens
-- nothing beyond what those policies already scope to the row's owner.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions TO service_role;

-- DROP before CREATE OR REPLACE: changing a RETURNS TABLE signature is not a
-- "replace" to Postgres, it is an error. Dropping first keeps the migration
-- re-runnable while the signature is still being iterated on.
DROP FUNCTION IF EXISTS public.get_my_competition();

-- No competition id parameter, so the boundary is the auth.uid() restriction
-- in the WHERE clause. An unauthenticated caller has a null auth.uid(), which
-- matches nothing — zero rows, and no error that would confirm a competition
-- exists.
--
-- is_me replaces the user_id the feature request originally proposed. The
-- wrapper only needs to know which of the two rows belongs to the caller, and
-- a boolean answers that without a uuid ever crossing the boundary.
CREATE OR REPLACE FUNCTION public.get_my_competition()
RETURNS TABLE (
    competition_id UUID,
    timezone TEXT,
    started_on DATE,
    slot TEXT,
    is_me BOOLEAN,
    accent TEXT,
    display_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
    SELECT c.id,
           c.timezone,
           c.started_on,
           m.slot,
           COALESCE(m.user_id = auth.uid(), false),
           m.accent,
           COALESCE(p.display_name, '')
    FROM public.competitions c
    JOIN public.competition_members m ON m.competition_id = c.id
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE c.id IN (
        SELECT mine.competition_id
        FROM public.competition_members mine
        WHERE mine.user_id = auth.uid()
    )
    ORDER BY m.slot;
$fn$;

-- Postgres grants EXECUTE to PUBLIC by default when a function is created, so
-- the REVOKE is not optional — without it, GRANT ... TO authenticated leaves
-- the function callable by every role including anon.
REVOKE EXECUTE ON FUNCTION public.get_my_competition() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_competition() TO authenticated;

DROP FUNCTION IF EXISTS public.get_competition_week(UUID, INT, INT);

-- Aliased as atype, never at: AT is a SQL keyword (AT TIME ZONE).
--
-- sessions.date is a bare DATE. It carries no instant, so there is nothing to
-- convert into the competition's timezone — it is already the wall-clock day
-- the user picked when logging. Both players' dates are compared like for
-- like. The competition timezone still decides which week is *current*, but
-- that question is answered in week.ts, not here.
CREATE OR REPLACE FUNCTION public.get_competition_week(
    p_competition_id UUID,
    p_iso_year INT,
    p_iso_week INT
)
RETURNS TABLE (
    slot TEXT,
    day_index INT,
    category TEXT,
    workout_count INT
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
    -- declares output parameters named slot, day_index, category and
    -- workout_count, and in plpgsql an unqualified reference to one of those
    -- raises "column reference is ambiguous" at call time, not at creation.
    -- GROUP BY uses ordinals for the same reason.
    RETURN QUERY
    SELECT m.slot,
           (EXTRACT(ISODOW FROM s.date)::INT - 1),
           COALESCE(atype.category, 'OTHER'),
           COUNT(*)::INT
    FROM public.competition_members m
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
      AND EXTRACT(WEEK FROM s.date)::INT = p_iso_week
    GROUP BY 1, 2, 3;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_competition_week(UUID, INT, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_week(UUID, INT, INT) TO authenticated;

DROP FUNCTION IF EXISTS public.get_competition_year(UUID, INT);

-- points is the total of scoring sessions in the week: one sessions row is one
-- point. run_count and gym_count are returned so the wrapper can evaluate the
-- 3-runs-and-1-gym safety net without a full day-by-day breakdown, which the
-- year grid never renders.
CREATE OR REPLACE FUNCTION public.get_competition_year(
    p_competition_id UUID,
    p_iso_year INT
)
RETURNS TABLE (
    iso_week INT,
    slot TEXT,
    points INT,
    run_count INT,
    gym_count INT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    IF NOT EXISTS (
        SELECT 1
        FROM public.competition_members m
        WHERE m.competition_id = p_competition_id
          AND m.user_id = auth.uid()
    ) THEN
        RETURN;
    END IF;

    RETURN QUERY
    SELECT EXTRACT(WEEK FROM s.date)::INT,
           m.slot,
           COUNT(*)::INT,
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') = 'RUN')::INT,
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') = 'GYM')::INT
    FROM public.competition_members m
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
    GROUP BY 1, 2;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_competition_year(UUID, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_year(UUID, INT) TO authenticated;

-- Additive and cheap. The EXTRACT predicates above cannot use it for the date
-- range, but every one of these functions joins sessions on user_id.
CREATE INDEX IF NOT EXISTS sessions_user_id_date_idx ON public.sessions (user_id, date);
