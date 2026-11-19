-- garmin_activities gains two stamps for the running plan
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.2):
--   laps_synced_at  NULL = the lap sync has not fetched this activity's laps yet
--   reviewed_at     NULL = the Running Coach has not reviewed this run yet
-- The activity sync's upsert never names either column, and a PostgREST
-- merge-duplicates upsert leaves unnamed columns alone, so re-syncing the
-- activity list never resets them.
--
-- RLS intent: unchanged. The table's four ownership policies cover the new
-- columns; nothing here adds a grant or a policy.

ALTER TABLE public.garmin_activities ADD COLUMN IF NOT EXISTS laps_synced_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE public.garmin_activities ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

-- The lap sync's queue: a user's activities without laps, newest first.
CREATE INDEX IF NOT EXISTS garmin_activities_laps_pending_idx
    ON public.garmin_activities (user_id, started_at DESC)
    WHERE laps_synced_at IS NULL;
