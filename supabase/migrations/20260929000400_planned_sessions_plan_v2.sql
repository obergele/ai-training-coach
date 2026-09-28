-- planned_sessions, plan v2: a row can now carry a workout, not only a slot.
--   title / notes / intensity  — what the coach wrote
--   source                     — manual | agent | commitment
--   status                     — planned | cancelled; cancelled rows are
--                                invisible to the UI and the brief, and the
--                                calendar reconcile removes their events and
--                                then the rows
--   updated_at                 — bumped by the trigger below on every UPDATE
--                                EXCEPT one that changes only google_event_id
--                                and/or google_synced_at, otherwise the
--                                reconcile's own bookkeeping would mark every
--                                row as changed again
--   google_synced_at           — when the calendar event last matched the row
--
-- No RLS change: the columns are covered by planned_sessions' existing
-- ownership policies (auth.uid() = user_id) and its table-wide grants.

ALTER TABLE public.planned_sessions
    ADD COLUMN IF NOT EXISTS title TEXT,
    ADD COLUMN IF NOT EXISTS notes TEXT,
    ADD COLUMN IF NOT EXISTS intensity TEXT,
    ADD COLUMN IF NOT EXISTS source TEXT NOT NULL DEFAULT 'manual',
    ADD COLUMN IF NOT EXISTS status TEXT NOT NULL DEFAULT 'planned',
    ADD COLUMN IF NOT EXISTS updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    ADD COLUMN IF NOT EXISTS google_synced_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_intensity_check;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_intensity_check
    CHECK (intensity IS NULL OR intensity IN ('easy', 'moderate', 'hard'));

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_source_check;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_source_check
    CHECK (source IN ('manual', 'agent', 'commitment'));

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_status_check;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_status_check
    CHECK (status IN ('planned', 'cancelled'));

CREATE INDEX IF NOT EXISTS planned_sessions_user_status_date_idx
    ON public.planned_sessions (user_id, status, planned_date);

CREATE OR REPLACE FUNCTION public.planned_sessions_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    -- Compare everything except the three bookkeeping columns. If only those
    -- changed, this UPDATE is the calendar reconcile recording its own work,
    -- and must not look like a content change to the next reconcile.
    IF (to_jsonb(NEW) - 'updated_at' - 'google_event_id' - 'google_synced_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'updated_at' - 'google_event_id' - 'google_synced_at') THEN
        NEW.updated_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS planned_sessions_touch_updated_at ON public.planned_sessions;
CREATE TRIGGER planned_sessions_touch_updated_at
    BEFORE UPDATE ON public.planned_sessions
    FOR EACH ROW EXECUTE FUNCTION public.planned_sessions_touch_updated_at();
