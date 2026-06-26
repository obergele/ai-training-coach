-- planned_sessions: per-user weekly training plan.
-- These rows are *intended* sessions (the output of the Weekly Planner), not
-- logged workouts — they are kept separate from `sessions` so they never affect
-- history, stats, or goals.
--
-- RLS intent: ownership-based. Each user may only read/write rows where
-- auth.uid() = user_id (matching the single-user-role policy used app-wide).

CREATE TABLE public.planned_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    activity_type_id UUID NOT NULL REFERENCES public.activity_types(id) ON DELETE CASCADE,
    planned_date DATE NOT NULL,
    planned_time TIME,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable Row Level Security
ALTER TABLE public.planned_sessions ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own planned sessions"
    ON public.planned_sessions FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own planned sessions"
    ON public.planned_sessions FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own planned sessions"
    ON public.planned_sessions FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own planned sessions"
    ON public.planned_sessions FOR DELETE
    USING (auth.uid() = user_id);
