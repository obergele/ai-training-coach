-- RLS intent: competition_events is aggregate-only BY CONSTRUCTION. It holds a
-- slot, an event type, a category, a score snapshot and an ISO week — no
-- session id, no user id, no duration, distance, load or free text. That is
-- what makes it safe to hand to the opponent over a realtime broadcast, which
-- is a channel RLS filters but does not redact. Rows are written ONLY by the
-- trigger below; there is no INSERT, UPDATE or DELETE policy at all, and no
-- DML grant for authenticated. No existing policy on sessions is relaxed.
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

    SELECT m.competition_id, m.slot, c.timezone
    INTO v_competition_id, v_slot, v_timezone
    FROM public.competition_members m
    JOIN public.competitions c ON c.id = m.competition_id
    WHERE m.user_id = NEW.user_id
    ORDER BY c.created_at DESC, c.id DESC
    LIMIT 1;

    -- Not competing. The overwhelmingly common case today, and not an error.
    IF v_competition_id IS NULL THEN
        RETURN NEW;
    END IF;

    v_other_slot := CASE v_slot WHEN 'p1' THEN 'p2' ELSE 'p1' END;
    v_iso_year := EXTRACT(ISOYEAR FROM NEW.date)::INT;
    v_iso_week := EXTRACT(WEEK FROM NEW.date)::INT;

    SELECT EXTRACT(ISOYEAR FROM d)::INT, EXTRACT(WEEK FROM d)::INT
    INTO v_current_year, v_current_week
    FROM (SELECT (timezone(v_timezone, now()))::DATE AS d) AS today;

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
