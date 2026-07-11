-- google_calendar_credentials: per-user Google OAuth refresh token for the
-- Weekly Planner's "Add to Google Calendar" integration. One row per user.
--
-- RLS intent: ownership-based, same as the rest of the app. Each user may
-- only read/write the row where auth.uid() = user_id. All access happens
-- server-side (Server Actions / route handlers) using the user's own
-- session — the service role key is never used for this table.

CREATE TABLE public.google_calendar_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    refresh_token TEXT NOT NULL,
    access_token TEXT,
    access_token_expires_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.google_calendar_credentials ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own Google Calendar credentials"
    ON public.google_calendar_credentials FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own Google Calendar credentials"
    ON public.google_calendar_credentials FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own Google Calendar credentials"
    ON public.google_calendar_credentials FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own Google Calendar credentials"
    ON public.google_calendar_credentials FOR DELETE
    USING (auth.uid() = user_id);

-- planner_settings: per-user Weekly Planner preferences (currently just the
-- daily scheduling timeframe used for Google Calendar-aware placement).
--
-- RLS intent: ownership-based, identical pattern to the table above.

CREATE TABLE public.planner_settings (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    timeframe_start TIME NOT NULL DEFAULT '09:00',
    timeframe_end TIME NOT NULL DEFAULT '22:00',
    session_duration_minutes INTEGER NOT NULL DEFAULT 60,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.planner_settings ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own planner settings"
    ON public.planner_settings FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own planner settings"
    ON public.planner_settings FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own planner settings"
    ON public.planner_settings FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own planner settings"
    ON public.planner_settings FOR DELETE
    USING (auth.uid() = user_id);
