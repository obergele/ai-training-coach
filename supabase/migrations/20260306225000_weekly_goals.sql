-- Create the weekly_goals table
CREATE TABLE IF NOT EXISTS public.weekly_goals (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    year INTEGER NOT NULL,
    week INTEGER NOT NULL,
    duration_target_minutes INTEGER NOT NULL,
    load_target INTEGER NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT weekly_goals_user_year_week_key UNIQUE (user_id, year, week)
);

-- Enable RLS
ALTER TABLE public.weekly_goals ENABLE ROW LEVEL SECURITY;

-- Create Policies
CREATE POLICY "Users can view their own weekly goals"
    ON public.weekly_goals FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own weekly goals"
    ON public.weekly_goals FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own weekly goals"
    ON public.weekly_goals FOR UPDATE
    USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own weekly goals"
    ON public.weekly_goals FOR DELETE
    USING (auth.uid() = user_id);
