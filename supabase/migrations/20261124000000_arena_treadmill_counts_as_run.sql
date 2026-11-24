-- A treadmill run counts as a run in the Arena.
--
-- RLS intent: unchanged. No table, column, policy or grant is added or relaxed.
-- The two functions below are redefined with CREATE OR REPLACE, which keeps
-- their signatures, their SECURITY DEFINER and empty search_path, and the
-- trigger that calls emit_competition_event(). The REVOKE and GRANT lines are
-- restated anyway, so the privileges hold even if a later edit turns either
-- definition into a DROP and CREATE.
--
-- The rule: the safety net is at least 3 runs and at least 1 GYM a week, and a
-- run is a session whose activity type is in the RUN or TREADMILL category.
-- Before this migration only RUN counted, so an owner who wanted treadmill runs
-- to count had to file their Treadmill type under RUN, and the running coach,
-- which places treadmill runs on a TREADMILL type, then had nowhere to put
-- them. The category now says where the run happened; the Arena decides what
-- counts.
--
-- Three predicates change, nothing else:
--   get_competition_year     run_count
--   emit_competition_event   v_run_count, and the RUN branch of tie_secured
-- get_competition_week and get_competition_week_detail return each session's
-- category and leave counting to the app, whose rule is
-- SAFETY_NET_RUN_CATEGORIES in src/utils/competition/score.ts. Change one side,
-- change both.
--
-- Applies to past weeks too. get_competition_year counts against each
-- activity type's category as it is now, so a past week with treadmill
-- sessions in it can gain a secured safety net, for either player.
-- competition_events rows already written are history and stay as they are.
--
-- Both bodies are copied verbatim from 20260819040000_competition_rpcs.sql and
-- 20260820000000_competition_events.sql apart from those three lines. Their
-- comments cite line numbers in those files, which still hold.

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
           COUNT(*) FILTER (WHERE COALESCE(atype.category, 'OTHER') IN ('RUN', 'TREADMILL'))::INT,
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

-- Event type precedence. Exactly one type per workout, evaluated in this order,
-- because two rules genuinely can fire for one session and a reviewer will
-- otherwise flag the ambiguity:
--
--   1. tie_secured  — this workout is the one that secures the actor's floor
--   2. lead_change  — actor was not strictly ahead before, is strictly ahead now
--   3. double_day   — actor already had a workout on this date
--   4. standard     — anything else
--
-- A session dated outside the CURRENT week always emits 'standard'. The row
-- still scores in its own week and the opponent's screen should reflect it,
-- but lead_change and double_day are judged against today's state and would
-- simply be untrue for another week.
--
-- sessions.date is a bare DATE — the wall-clock day the user picked. It needs
-- no timezone conversion. The competition's timezone decides only which week
-- is CURRENT, which is the one place it is read below.
CREATE OR REPLACE FUNCTION public.emit_competition_event()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
    v_competition_id UUID;
    v_timezone TEXT;
    v_started_on DATE;
    v_slot TEXT;
    v_other_slot TEXT;
    v_category TEXT;
    v_scores BOOLEAN;
    v_iso_year INT;
    v_iso_week INT;
    v_current_year INT;
    v_current_week INT;
    v_my_points INT;
    v_their_points INT;
    v_my_points_before INT;
    v_run_count INT;
    v_gym_count INT;
    v_same_day INT;
    v_type TEXT;
BEGIN
    SELECT atype.category, atype.scores_points INTO v_category, v_scores
    FROM public.activity_types atype
    WHERE atype.id = NEW.activity_type_id;

    -- A Sick session excuses a weekly goal; it must not also emit an event.
    IF v_scores IS DISTINCT FROM true THEN
        RETURN NEW;
    END IF;

    SELECT m.competition_id, m.slot, c.timezone, c.started_on
    INTO v_competition_id, v_slot, v_timezone, v_started_on
    FROM public.competition_members m
    JOIN public.competitions c ON c.id = m.competition_id
    WHERE m.user_id = NEW.user_id
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 1;

    -- Not competing. The overwhelmingly common case today, and not an error.
    IF v_competition_id IS NULL THEN
        RETURN NEW;
    END IF;

    -- The competition's lifetime floor. A workout dated before the Arena
    -- existed is not part of it: it scores nothing, and it must not put a row
    -- on the one table the OPPONENT reads. The row on its own would disclose
    -- the slot, the category and the ISO week of training that predates the
    -- competition — aggregate, but real, and precisely what the floor exists to
    -- keep private.
    IF NEW.date < v_started_on THEN
        RETURN NEW;
    END IF;

    v_other_slot := CASE v_slot WHEN 'p1' THEN 'p2' ELSE 'p1' END;
    v_iso_year := EXTRACT(ISOYEAR FROM NEW.date)::INT;
    v_iso_week := EXTRACT(WEEK FROM NEW.date)::INT;

    SELECT EXTRACT(ISOYEAR FROM d)::INT, EXTRACT(WEEK FROM d)::INT
    INTO v_current_year, v_current_week
    FROM (SELECT (timezone(v_timezone, now()))::DATE AS d) AS today;

    -- Two players logging in the same second are two concurrent transactions,
    -- and the FR requires both to get a correct event. Without this lock each
    -- can read a snapshot the other's row is not in yet: two tie_secured events
    -- for one floor, or a lead_change judged from `v_my_points - 1` when two
    -- rows actually arrived. Transaction-scoped, taken AFTER this row is
    -- written, released at commit. READ COMMITTED gives the aggregate below a
    -- fresh snapshot once the lock is granted, so the transaction that waits
    -- counts the row of the one that went first.
    PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext(v_competition_id::TEXT));

    SELECT
        count(*) FILTER (WHERE m.slot = v_slot),
        count(*) FILTER (WHERE m.slot = v_other_slot),
        count(*) FILTER (WHERE m.slot = v_slot AND atype.category IN ('RUN', 'TREADMILL')),
        count(*) FILTER (WHERE m.slot = v_slot AND atype.category = 'GYM'),
        count(*) FILTER (WHERE m.slot = v_slot AND s.date = NEW.date AND s.id <> NEW.id)
    INTO v_my_points, v_their_points, v_run_count, v_gym_count, v_same_day
    FROM public.sessions s
    JOIN public.competition_members m ON m.user_id = s.user_id AND m.competition_id = v_competition_id
    JOIN public.activity_types atype ON atype.id = s.activity_type_id
    WHERE atype.scores_points = true
      -- The same lifetime floor as competition_rpcs.sql:155, and it has to be
      -- here as well as in the early return above: started_on can fall
      -- mid-week, so a session that IS in the competition can share its ISO
      -- week with sessions that are not. Without this line the broadcast score
      -- counts the opponent's pre-competition days, states a number the app's
      -- own RPC refuses to produce, and silently corrects itself on the next
      -- navigation. v_started_on came from the same public.competitions row the
      -- lookup above read, so this is that join, already resolved.
      AND s.date >= v_started_on
      AND EXTRACT(ISOYEAR FROM s.date)::INT = v_iso_year
      AND EXTRACT(WEEK FROM s.date)::INT = v_iso_week;

    v_my_points_before := v_my_points - 1;

    -- tie_secured is evaluated FIRST and is NOT gated on the current week.
    -- Every count above was computed within the session's OWN week, so "this
    -- workout is the one that secured the floor" is a true statement about
    -- that week no matter when it was logged. Only lead_change and double_day
    -- are judged against today's state, and only those two are gated below.
    --
    -- Do not "simplify" this by hoisting the week gate to the top of the
    -- chain: that short-circuits tie_secured for every back-dated session and
    -- silently downgrades it to standard.
    --
    -- A treadmill run is a run (20261124000000): it counts toward the three
    -- above, and when it is the third it is the workout that secures the tie.
    IF v_run_count = 3 AND v_gym_count >= 1 AND v_category IN ('RUN', 'TREADMILL') THEN
        v_type := 'tie_secured';
    ELSIF v_run_count >= 3 AND v_gym_count = 1 AND v_category = 'GYM' THEN
        v_type := 'tie_secured';
    ELSIF v_iso_year <> v_current_year OR v_iso_week <> v_current_week THEN
        v_type := 'standard';
    ELSIF v_my_points > v_their_points AND v_my_points_before <= v_their_points THEN
        v_type := 'lead_change';
    ELSIF v_same_day > 0 THEN
        v_type := 'double_day';
    ELSE
        v_type := 'standard';
    END IF;

    INSERT INTO public.competition_events (
        competition_id, actor_slot, event_type, category,
        p1_points, p2_points, iso_year, iso_week
    ) VALUES (
        v_competition_id, v_slot, v_type, v_category,
        CASE v_slot WHEN 'p1' THEN v_my_points ELSE v_their_points END,
        CASE v_slot WHEN 'p1' THEN v_their_points ELSE v_my_points END,
        v_iso_year, v_iso_week
    );

    RETURN NEW;
EXCEPTION
    -- The approved trade, and the reason this trigger was allowed onto the
    -- sessions insert path at all: a missing toast is a far better failure
    -- than a workout that cannot be logged. AFTER INSERT, so NEW is already
    -- committed by the time anything here runs.
    --
    -- This handler is the OUTERMOST block of the function. Anything that raises
    -- inside it propagates to the INSERT on public.sessions and fails the
    -- workout log — the single outcome this trigger was approved to prevent. So
    -- it must never contain DML, and in particular must never write to a
    -- failure-log table: that is the tempting fix for the blind spot below and
    -- it is the one thing that cannot go here.
    --
    -- The blind spot is real and accepted: RAISE WARNING is the only trace, and
    -- PostgREST does not forward notices, so a totally dead trigger looks like
    -- a healthy insert to the client. Detection belongs in a log-based alert on
    -- the stable 'emit_competition_event failed for session %' prefix —
    -- dashboard configuration, not migration content.
    WHEN OTHERS THEN
        RAISE WARNING 'emit_competition_event failed for session %: %', NEW.id, SQLERRM;
        RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.emit_competition_event() FROM PUBLIC, anon;
