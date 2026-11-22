-- The watch's bookkeeping (docs/superpowers/specs/2026-11-19-running-plan-design.md §10.6;
-- Wave 4 plan decision W2). On planned_sessions:
--   garmin_workout_id  - the Garmin workout this run session was sent as
--   garmin_schedule_id - the schedule entry that puts it on its day. Deleting a workout leaves
--                        its schedule entry behind, so the reconcile deletes the entry first and
--                        needs its id
--   garmin_synced_at   - the row's own updated_at that the workout matches
-- On planner_runs:
--   watch_synced       - NULL when there was nothing to send, false when the watch reconcile
--                        failed (spec §10.4)
--
-- The updated_at trigger ignores the three planned_sessions columns, as it already ignores
-- google_event_id and google_synced_at. Without that, each bookkeeping write would mark its
-- row changed, and every reconcile would recreate every workout.
--
-- RLS intent: unchanged. planned_sessions' and planner_runs' ownership policies
-- (auth.uid() = user_id) and their table-wide grants cover the new columns. Nothing here adds a
-- grant, a policy or a SECURITY DEFINER function.

ALTER TABLE public.planned_sessions
    ADD COLUMN IF NOT EXISTS garmin_workout_id BIGINT,
    ADD COLUMN IF NOT EXISTS garmin_schedule_id BIGINT,
    ADD COLUMN IF NOT EXISTS garmin_synced_at TIMESTAMP WITH TIME ZONE;

ALTER TABLE public.planner_runs ADD COLUMN IF NOT EXISTS watch_synced BOOLEAN;

CREATE OR REPLACE FUNCTION public.planned_sessions_touch_updated_at()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    -- Compare everything except the bookkeeping columns: the calendar's (google_event_id,
    -- google_synced_at) and the watch's (garmin_workout_id, garmin_schedule_id,
    -- garmin_synced_at). If only those changed, this UPDATE is a reconcile recording its own
    -- work, and must not look like a content change to the next reconcile.
    IF (to_jsonb(NEW) - 'updated_at' - 'google_event_id' - 'google_synced_at'
                      - 'garmin_workout_id' - 'garmin_schedule_id' - 'garmin_synced_at')
       IS DISTINCT FROM
       (to_jsonb(OLD) - 'updated_at' - 'google_event_id' - 'google_synced_at'
                      - 'garmin_workout_id' - 'garmin_schedule_id' - 'garmin_synced_at') THEN
        NEW.updated_at := timezone('utc'::text, now());
    END IF;
    RETURN NEW;
END;
$fn$;
