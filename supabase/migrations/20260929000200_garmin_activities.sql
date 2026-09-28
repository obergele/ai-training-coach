-- garmin_activities: one row per Garmin activity, planner-only. Deliberately
-- NOT the app's `sessions` table (spec §2, decision 3): nothing here scores
-- Arena points, fires the competition trigger or replaces hand logging.
--
-- RLS intent: ownership-based; written by the sync under the user's own
-- session, read by the coach under the same.

CREATE TABLE IF NOT EXISTS public.garmin_activities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    garmin_activity_id BIGINT NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    sport TEXT,
    name TEXT,
    duration_minutes INTEGER,
    distance_km NUMERIC(6, 2),
    avg_hr INTEGER,
    max_hr INTEGER,
    aerobic_te NUMERIC(2, 1),
    anaerobic_te NUMERIC(2, 1),
    training_load INTEGER,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    fetched_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (user_id, garmin_activity_id)
);

CREATE INDEX IF NOT EXISTS garmin_activities_user_started_idx
    ON public.garmin_activities (user_id, started_at DESC);

ALTER TABLE public.garmin_activities ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activities TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_activities TO service_role;
REVOKE ALL ON public.garmin_activities FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can view their own Garmin activities"
    ON public.garmin_activities FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can insert their own Garmin activities"
    ON public.garmin_activities FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can update their own Garmin activities"
    ON public.garmin_activities FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin activities" ON public.garmin_activities;
CREATE POLICY "Users can delete their own Garmin activities"
    ON public.garmin_activities FOR DELETE
    USING (auth.uid() = user_id);
