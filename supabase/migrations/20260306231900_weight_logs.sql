-- Create the weight_logs table
CREATE TABLE IF NOT EXISTS public.weight_logs (
    id UUID DEFAULT gen_random_uuid() PRIMARY KEY,
    user_id UUID REFERENCES auth.users(id) ON DELETE CASCADE NOT NULL,
    date DATE NOT NULL,
    weight_kg NUMERIC(5, 1) NOT NULL,
    muscle_mass_kg NUMERIC(5, 1),
    body_fat_mass_kg NUMERIC(5, 1),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

-- Enable RLS
ALTER TABLE public.weight_logs ENABLE ROW LEVEL SECURITY;

-- Create Policies
CREATE POLICY "Users can view their own weight logs"
    ON public.weight_logs FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own weight logs"
    ON public.weight_logs FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own weight logs"
    ON public.weight_logs FOR UPDATE
    USING (auth.uid() = user_id);

CREATE POLICY "Users can delete their own weight logs"
    ON public.weight_logs FOR DELETE
    USING (auth.uid() = user_id);
