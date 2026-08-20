-- RLS intent: competition_events is aggregate-only BY CONSTRUCTION. It holds a
-- slot, an event type, a category, a score snapshot and an ISO week — no
-- session id, no user id, no duration, distance, load or free text. That is
-- what makes it safe to hand to the opponent over a realtime broadcast, which
-- is a channel RLS filters but does not redact. Rows are written ONLY by the
-- trigger below; there is no INSERT, UPDATE or DELETE policy at all, and no
-- DML grant for authenticated. No existing policy on sessions is relaxed.
--
-- Aggregate is not sufficient on its own. Every number written here is floored
-- on the competition's started_on, the same floor public.get_competition_week
-- and public.get_competition_year apply, so a broadcast row can never carry a
-- count of training that happened before the Arena existed.
--
-- Before adding a column here, ask whether it would be safe on a billboard in
-- front of the opponent. If not, it does not belong in this table.

CREATE TABLE IF NOT EXISTS public.competition_events (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
    actor_slot TEXT NOT NULL CHECK (actor_slot IN ('p1', 'p2')),
    event_type TEXT NOT NULL CHECK (event_type IN ('lead_change', 'tie_secured', 'double_day', 'standard')),
    category TEXT,
    p1_points INT NOT NULL,
    p2_points INT NOT NULL,
    iso_year INT NOT NULL,
    iso_week INT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS competition_events_competition_created_idx
    ON public.competition_events (competition_id, created_at DESC);

ALTER TABLE public.competition_events ENABLE ROW LEVEL SECURITY;

-- SELECT only. The absent INSERT/UPDATE/DELETE grant is the enforcement; the
-- absent policies are belt to that braces.
GRANT SELECT ON public.competition_events TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.competition_events TO service_role;

DROP POLICY IF EXISTS "Members can view their competition events" ON public.competition_events;
CREATE POLICY "Members can view their competition events"
    ON public.competition_events FOR SELECT
    USING (public.is_competition_member(competition_id));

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
        count(*) FILTER (WHERE m.slot = v_slot AND atype.category = 'RUN'),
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
    IF v_run_count = 3 AND v_gym_count >= 1 AND v_category = 'RUN' THEN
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

DROP TRIGGER IF EXISTS sessions_emit_competition_event ON public.sessions;
CREATE TRIGGER sessions_emit_competition_event
    AFTER INSERT ON public.sessions
    FOR EACH ROW EXECUTE FUNCTION public.emit_competition_event();

-- Realtime. Guarded: adding a table already in the publication is an error,
-- which would make the migration non-re-runnable.
DO $do$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM pg_publication_tables
        WHERE pubname = 'supabase_realtime'
          AND schemaname = 'public'
          AND tablename = 'competition_events'
    ) THEN
        ALTER PUBLICATION supabase_realtime ADD TABLE public.competition_events;
    END IF;
END
$do$;
