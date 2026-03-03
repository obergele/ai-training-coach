-- Enable pgcrypto for UUID generation if not already enabled
CREATE EXTENSION IF NOT EXISTS pgcrypto;

-- Create activity_types table
CREATE TABLE public.activity_types (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    name TEXT NOT NULL,
    has_distance BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE(user_id, name) -- Ensure no duplicate activity types per user
);

-- Create sessions table
CREATE TABLE public.sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    activity_type_id UUID NOT NULL REFERENCES public.activity_types(id) ON DELETE RESTRICT,
    date DATE NOT NULL,
    time TIME NOT NULL,
    duration_minutes INTEGER NOT NULL CHECK (duration_minutes > 0),
    distance_km NUMERIC CHECK (distance_km IS NULL OR (distance_km >= 0 AND distance_km = ROUND(distance_km, 2))),
    aerobic_te NUMERIC CHECK (aerobic_te IS NULL OR (aerobic_te >= 0.0 AND aerobic_te <= 5.0 AND aerobic_te = ROUND(aerobic_te, 1))),
    anaerobic_te NUMERIC CHECK (anaerobic_te IS NULL OR (anaerobic_te >= 0.0 AND anaerobic_te <= 5.0 AND anaerobic_te = ROUND(anaerobic_te, 1))),
    load INTEGER NOT NULL CHECK (load >= 0),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable Row Level Security
ALTER TABLE public.activity_types ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;

-- Create RLS Policies for activity_types
CREATE POLICY "Users can view their own activity types" 
    ON public.activity_types FOR SELECT 
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own activity types" 
    ON public.activity_types FOR INSERT 
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own activity types" 
    ON public.activity_types FOR UPDATE 
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own activity types" 
    ON public.activity_types FOR DELETE 
    USING (auth.uid() = user_id);

-- Create RLS Policies for sessions
CREATE POLICY "Users can view their own sessions" 
    ON public.sessions FOR SELECT 
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own sessions" 
    ON public.sessions FOR INSERT 
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own sessions" 
    ON public.sessions FOR UPDATE 
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own sessions" 
    ON public.sessions FOR DELETE 
    USING (auth.uid() = user_id);
