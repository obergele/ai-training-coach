-- RLS intent: this migration relaxes NOTHING. Every ownership policy on
-- sessions and activity_types is untouched. The three SECURITY DEFINER
-- functions below each verify competition membership before returning a row,
-- and each returns aggregates only — never a session id, a user id, a
-- duration, a distance, a load, a training effect, a time of day, or an email.
-- That is still true of these three, and competition-rpc.test.ts holds them
-- to it.
--
-- It is no longer true of the Arena as a whole. 20260831000000_competition_
-- week_detail.sql (Wave 8) adds a fourth function that returns per-session
-- duration, distance, both training effects, load, time of day and the
-- activity type's own name, to both competitors. It still returns no session
-- id, user id or email. See docs/superpowers/specs/2026-08-31-arena-session-
-- detail-design.md §2.
--
-- SECURITY DEFINER means these run as the migration owner and bypass RLS
-- entirely. The membership check is therefore not a convenience: it is the
-- whole authorization boundary. search_path is emptied so every identifier is
-- schema-qualified and no caller-controlled schema can shadow a table.

-- The DML grant sessions needs for this migration's fixtures to write a row
-- at all lives in 20260819035000_sessions_dml_grant.sql, one migration
-- earlier, so that privilege-widening statement is auditable on its own.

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
--
-- The WHERE clause below selects one competition id first and only then
-- joins its member rows — it does NOT limit the row-producing query itself.
-- That is deliberate, not stylistic. `competitions.created_at` defaults to
-- `timezone('utc', now())`, and `now()` is transaction-stable: every
-- statement in one transaction sees the same value. Two competitions created
-- in the same transaction (a plausible seed/admin/future-feature path, not
-- just a contrived test) therefore tie on created_at. An `ORDER BY
-- c.created_at DESC, m.slot LIMIT 2` over the *member* rows breaks that tie
-- on `slot` instead — and since both competitions each contribute one 'p1'
-- row and one 'p2' row, `slot` sorts the two 'p1' rows adjacent and ahead of
-- both 'p2' rows, so LIMIT 2 can return two 'p1' rows from two different
-- competitions. toContext() then finds a p1, finds no p2, and returns null:
-- the Arena silently reports "no competition" for a caller who has one.
--
-- Selecting the competition id first (breaking the created_at tie on `cc.id`
-- instead, which is never duplicated) makes a mixed pair unrepresentable:
-- every row returned belongs to the one chosen competition, so the result is
-- always 0 rows or a clean pair. This also drops the undocumented assumption
-- that every competition has exactly 2 members — the outer query no longer
-- caps the row count itself, it constrains which competition's rows appear.
--
-- Do not "simplify" this back to `ORDER BY c.created_at DESC, m.slot LIMIT
-- 2` on the member rows — that is the bug this comment describes.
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
    WHERE c.id = (
        SELECT cc.id
        FROM public.competition_members mine
        JOIN public.competitions cc ON cc.id = mine.competition_id
        WHERE mine.user_id = auth.uid()
        ORDER BY cc.created_at DESC, cc.id DESC
        LIMIT 1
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
    --
    -- s.date >= c.started_on is the competition's lifetime floor. Without
    -- it, p_iso_year/p_iso_week are caller-supplied and unconstrained: any
    -- member could call this with a year before the competition existed and
    -- read the opponent's full pre-competition training history, aggregate
    -- but real. The membership check above proves who may ask; this line
    -- limits what they may ask about.
    RETURN QUERY
    SELECT m.slot,
           (EXTRACT(ISODOW FROM s.date)::INT - 1),
           COALESCE(atype.category, 'OTHER'),
           COUNT(*)::INT
    FROM public.competition_members m
    JOIN public.competitions c ON c.id = m.competition_id
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND s.date >= c.started_on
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

    -- s.date >= c.started_on: same lifetime floor as get_competition_week,
    -- for the same reason — p_iso_year alone does not stop a caller reading
    -- pre-competition history from earlier in the same calendar year.
    RETURN QUERY
    SELECT EXTRACT(WEEK FROM s.date)::INT,
           m.slot,
           COUNT(*)::INT,
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') = 'RUN')::INT,
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') = 'GYM')::INT
    FROM public.competition_members m
    JOIN public.competitions c ON c.id = m.competition_id
    JOIN public.sessions s ON s.user_id = m.user_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE m.competition_id = p_competition_id
      AND atype.scores_points
      AND s.date >= c.started_on
      AND EXTRACT(ISOYEAR FROM s.date)::INT = p_iso_year
    GROUP BY 1, 2;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_competition_year(UUID, INT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_competition_year(UUID, INT) TO authenticated;

-- Additive and cheap. The EXTRACT predicates above cannot use it for the date
-- range, but every one of these functions joins sessions on user_id.
CREATE INDEX IF NOT EXISTS sessions_user_id_date_idx ON public.sessions (user_id, date);
