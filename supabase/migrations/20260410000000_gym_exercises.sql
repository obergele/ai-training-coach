-- ─── gym_exercises: static lookup table ──────────────────────────────────────
CREATE TABLE public.gym_exercises (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    exercise_type TEXT NOT NULL CHECK (exercise_type IN ('sets_reps_kg', 'sets_time')),
    default_sets INTEGER NOT NULL DEFAULT 3,
    default_reps INTEGER,             -- sets_reps_kg only
    default_weight_kg NUMERIC(6, 2),  -- sets_reps_kg only
    default_duration_seconds INTEGER, -- sets_time only
    sort_order INTEGER NOT NULL DEFAULT 0
);

-- Enable RLS; allow all authenticated users to read
ALTER TABLE public.gym_exercises ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can view gym exercises"
    ON public.gym_exercises FOR SELECT
    USING (auth.role() = 'authenticated');

-- ─── gym_logs: per-user completion log ───────────────────────────────────────
CREATE TABLE public.gym_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    exercise_id UUID NOT NULL REFERENCES public.gym_exercises(id),
    completed_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now()) NOT NULL,
    -- for sets_reps_kg exercises
    sets INTEGER,
    reps INTEGER,
    weight_kg NUMERIC(6, 2),
    -- for sets_time exercises
    duration_seconds INTEGER,
    notes TEXT
);

ALTER TABLE public.gym_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own gym logs"
    ON public.gym_logs FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own gym logs"
    ON public.gym_logs FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own gym logs"
    ON public.gym_logs FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own gym logs"
    ON public.gym_logs FOR DELETE
    USING (auth.uid() = user_id);

-- ─── Seed exercises ───────────────────────────────────────────────────────────
INSERT INTO public.gym_exercises
    (name, exercise_type, default_sets, default_reps, default_weight_kg, default_duration_seconds, sort_order)
VALUES
    -- Core / Abs
    ('Russian Twist',              'sets_reps_kg', 3, 20, 9,   NULL,  1),
    ('Med Ball Sit-Ups',           'sets_reps_kg', 3, 10, 3,   NULL,  2),
    ('Mountain Climbers',          'sets_reps_kg', 2, 20, 0,   NULL,  3),
    ('Neck Raise and Hold',        'sets_time',    2, NULL, NULL, 40,  4),
    ('Plank',                      'sets_time',    2, NULL, NULL, 20,  5),
    ('Backwards Walking',          'sets_time',    1, NULL, NULL, 300, 6),
    -- Footwork / Balance / Plyometrics
    ('Patrick Step',               'sets_reps_kg', 2, 10, 0,   NULL,  7),
    ('Poliquin Step',              'sets_reps_kg', 2, 10, 0,   NULL,  8),
    ('Peterson Step',              'sets_reps_kg', 2, 10, 0,   NULL,  9),
    ('Half-Kneel to SL Hop',       'sets_reps_kg', 2, 10, 0,   NULL, 10),
    ('Drop Squats',                'sets_reps_kg', 2, 10, 0,   NULL, 11),
    ('Forward Jump to High Jump',  'sets_reps_kg', 2, 10, 0,   NULL, 12),
    ('Lateral Jump to SL Hop',     'sets_reps_kg', 2, 10, 0,   NULL, 13),
    ('180-Degree Jumps',           'sets_reps_kg', 2, 10, 0,   NULL, 14),
    ('Tuck Jumps',                 'sets_reps_kg', 2, 10, 0,   NULL, 15),
    ('Back Leg Elevated SL Jumps', 'sets_reps_kg', 2, 10, 0,   NULL, 16),
    -- Legs / Strength
    ('SL Leg Press',               'sets_reps_kg', 3, 10, 60,  NULL, 17),
    ('Squats',                     'sets_reps_kg', 3, 6,  80,  NULL, 18),
    ('Leg Curls',                  'sets_reps_kg', 3, 10, 50,  NULL, 19),
    ('Bulgarian Split Squat',      'sets_reps_kg', 3, 10, 0,   NULL, 20),
    ('Lunges',                     'sets_reps_kg', 3, 10, 0,   NULL, 21),
    ('Lateral Lunges',             'sets_reps_kg', 3, 10, 0,   NULL, 22),
    ('SL Sit to Stand',            'sets_reps_kg', 3, 10, 0,   NULL, 23),
    ('Leg Press',                  'sets_reps_kg', 3, 10, 130, NULL, 24),
    ('Calf Raises',                'sets_reps_kg', 3, 10, 160, NULL, 25);
