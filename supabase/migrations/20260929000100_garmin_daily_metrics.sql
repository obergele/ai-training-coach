-- garmin_daily_metrics: one readiness row per user and calendar date, synced
-- from Garmin Connect each morning. Every metric is nullable: a day the watch
-- was off has a row with nulls, and the coach's brief says so instead of
-- guessing. `raw` keeps the endpoint payloads so the brief can gain a field
-- later without re-fetching.
--
-- RLS intent: ownership-based; written by the sync under the user's own
-- session, read by the coach under the same.

CREATE TABLE IF NOT EXISTS public.garmin_daily_metrics (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    date DATE NOT NULL,
    resting_hr INTEGER,
    hrv_last_night INTEGER,
    hrv_weekly_avg INTEGER,
    hrv_status TEXT,
    sleep_score INTEGER,
    sleep_minutes INTEGER,
    sleep_start TIMESTAMP WITH TIME ZONE,
    sleep_end TIMESTAMP WITH TIME ZONE,
    body_battery_wake INTEGER,
    body_battery_low INTEGER,
    body_battery_high INTEGER,
    stress_avg INTEGER,
    steps INTEGER,
    vo2max NUMERIC(4, 1),
    training_status TEXT,
    acute_load INTEGER,
    load_ratio NUMERIC(4, 2),
    training_readiness INTEGER,
    raw JSONB NOT NULL DEFAULT '{}'::jsonb,
    fetched_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (user_id, date)
);

ALTER TABLE public.garmin_daily_metrics ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_daily_metrics TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_daily_metrics TO service_role;
REVOKE ALL ON public.garmin_daily_metrics FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can view their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can insert their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can update their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin daily metrics" ON public.garmin_daily_metrics;
CREATE POLICY "Users can delete their own Garmin daily metrics"
    ON public.garmin_daily_metrics FOR DELETE
    USING (auth.uid() = user_id);
