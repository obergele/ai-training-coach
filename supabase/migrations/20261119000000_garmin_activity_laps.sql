-- garmin_activity_laps: one row per lap of a Garmin activity. Filled by the
-- Running Coach stage's lap sync and by the one-time history backfill
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §4.2, §4.5, §5.1).
--
-- RLS intent: ownership-based; written by the lap sync under the user's own
-- session, read by the Running Coach under the same. The composite foreign key
-- also stops a lap of one user from pointing at another user's activity: the
-- pair (user_id, garmin_activity_id) must exist in garmin_activities as one row.

CREATE TABLE IF NOT EXISTS public.garmin_activity_laps (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    garmin_activity_id BIGINT NOT NULL,
    lap_index INTEGER NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE,
    duration_seconds NUMERIC(8, 1),
    moving_seconds NUMERIC(8, 1),
    distance_m NUMERIC(8, 1),
    avg_speed_mps NUMERIC(6, 3),
    avg_hr INTEGER,
    max_hr INTEGER,
    avg_cadence INTEGER,
    elevation_gain_m NUMERIC(6, 1),
    elevation_loss_m NUMERIC(6, 1),
    avg_power INTEGER,
    intensity_type TEXT,
    wkt_step_index INTEGER,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    fetched_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (user_id, garmin_activity_id, lap_index),
    CONSTRAINT garmin_activity_laps_activity_fkey
        FOREIGN KEY (user_id, garmin_activity_id)
        REFERENCES public.garmin_activities (user_id, garmin_activity_id)
        ON DELETE CASCADE
);

ALTER TABLE public.garmin_activity_laps ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activity_laps TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activity_laps TO service_role;
REVOKE ALL ON public.garmin_activity_laps FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can view their own Garmin laps"
    ON public.garmin_activity_laps FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can insert their own Garmin laps"
    ON public.garmin_activity_laps FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can update their own Garmin laps"
    ON public.garmin_activity_laps FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin laps" ON public.garmin_activity_laps;
CREATE POLICY "Users can delete their own Garmin laps"
    ON public.garmin_activity_laps FOR DELETE
    USING (auth.uid() = user_id);
