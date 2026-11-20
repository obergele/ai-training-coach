-- running_workouts: a completed or missed workout is never set back to
-- planned (docs/superpowers/plans/2026-11-20-running-plan-wave-2b.md, B10).
--
-- regeneratePlan upserts every slot it generates with status 'planned', from
-- a read taken moments earlier. If the morning stage completes a workout in
-- between (a goal saved on the Running tab while the stage runs), the upsert
-- would reset it: its run is then stamped reviewed and never matches again,
-- and the workout is later marked missed. This trigger skips exactly that
-- transition, row by row. Any other update goes through, including one that
-- keeps a completed row completed (Wave 3 writes signal flags into `actual`).
--
-- RLS intent: unchanged. running_workouts keeps its four ownership policies.
-- The function runs as the invoker (not SECURITY DEFINER) with an empty
-- search_path; a trigger function cannot be called directly, so the default
-- EXECUTE grant exposes nothing.

CREATE OR REPLACE FUNCTION public.running_workouts_keep_outcome()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $$
BEGIN
    IF OLD.status IN ('completed', 'missed') AND NEW.status = 'planned' THEN
        RETURN NULL;
    END IF;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS running_workouts_keep_outcome ON public.running_workouts;
CREATE TRIGGER running_workouts_keep_outcome
    BEFORE UPDATE ON public.running_workouts
    FOR EACH ROW EXECUTE FUNCTION public.running_workouts_keep_outcome();
