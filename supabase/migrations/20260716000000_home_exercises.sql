-- Home (bodyweight) workout tables, mirroring the gym pair.
--
-- RLS intent:
--   home_exercises is a shared lookup table: readable by any authenticated
--   user, writable by nobody through the API (managed via migrations).
--   home_logs is per-user data: ownership-based policies so users can only
--   read/write their own rows (auth.uid() = user_id).

-- ─── home_exercises: static lookup table ─────────────────────────────────────
CREATE TABLE public.home_exercises (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    exercise_type TEXT NOT NULL CHECK (exercise_type IN ('sets_reps', 'sets_time')),
    default_sets INTEGER NOT NULL DEFAULT 2,
    default_reps INTEGER,             -- sets_reps only
    default_duration_seconds INTEGER, -- sets_time only
    per_side BOOLEAN NOT NULL DEFAULT false,
    instructions TEXT NOT NULL DEFAULT '',
    active BOOLEAN NOT NULL DEFAULT true,
    sort_order INTEGER NOT NULL DEFAULT 0
);

ALTER TABLE public.home_exercises ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Authenticated users can view home exercises"
    ON public.home_exercises FOR SELECT
    USING (auth.role() = 'authenticated');

-- ─── home_logs: per-user completion log ──────────────────────────────────────
CREATE TABLE public.home_logs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    exercise_id UUID NOT NULL REFERENCES public.home_exercises(id),
    completed_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc', now()) NOT NULL,
    sets INTEGER,
    -- for sets_reps exercises
    reps INTEGER,
    -- for sets_time exercises
    duration_seconds INTEGER
);

ALTER TABLE public.home_logs ENABLE ROW LEVEL SECURITY;

CREATE POLICY "Users can view their own home logs"
    ON public.home_logs FOR SELECT
    USING (auth.uid() = user_id);

CREATE POLICY "Users can insert their own home logs"
    ON public.home_logs FOR INSERT
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can update their own home logs"
    ON public.home_logs FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

CREATE POLICY "Users can delete their own home logs"
    ON public.home_logs FOR DELETE
    USING (auth.uid() = user_id);

-- ─── Seed exercises ───────────────────────────────────────────────────────────
-- Rep/second ranges from the physio programme use the lower bound as the
-- default; the full range is kept in the instructions text.
INSERT INTO public.home_exercises
    (name, exercise_type, default_sets, default_reps, default_duration_seconds, per_side, instructions, sort_order)
VALUES
    ('Slant Board Deep Squat Hold', 'sets_time', 2, NULL, 60, false,
     'Keep chest tall. If your heels lift off the board, you are too deep.', 1),
    ('90/90 Rotations + Liftoff', 'sets_reps', 2, 8, NULL, true,
     'Rotate into the 90/90. Pause. Try to lift the back heel off the floor for 2 seconds. This builds active internal rotation capacity.', 2),
    ('Wall Slides (Strict)', 'sets_reps', 2, 10, NULL, false,
     'Crucial: Keep your lower back completely flat against the wall. Do not arch to get your arms higher.', 3),
    ('Band Pull-Aparts', 'sets_reps', 2, 15, NULL, false,
     'Squeeze shoulder blades down and back, not up toward your ears.', 4),
    ('Hip Airplanes', 'sets_reps', 2, 6, NULL, true,
     'Use a chair for balance. The goal is pelvic rotation around a stable femur, not just waving your leg around.', 5),
    ('Spanish Squat Hold', 'sets_time', 3, NULL, 45, false,
     'Sit your weight fully back into the band. Your shins must stay perfectly vertical.', 6),
    ('Slant Board Step-Down', 'sets_reps', 3, 10, NULL, true,
     'Stand sideways on the slant board (working heel elevated). Lower your opposite heel to the floor slowly. Aim for 10-12 reps per leg.', 7),
    ('Tibialis Raises', 'sets_reps', 3, 15, NULL, false,
     'Lock your knees straight. If they bend, you are using your quads, not your tibialis. Aim for 15-20 reps.', 8),
    ('Single-Leg Calf Raise', 'sets_reps', 3, 12, NULL, true,
     'Do these off the edge of a stair or use your slant board for a deep deficit stretch at the bottom. Aim for 12-15 reps per leg.', 9),
    ('90/90 Banded External Rotation', 'sets_reps', 3, 12, NULL, false,
     'Elevate elbows to shoulder height. Rotate fists backward. Keep your core tight so you don''t arch your back.', 10),
    ('Copenhagen Plank (Short)', 'sets_time', 2, NULL, 20, false,
     'Knee on a bench/chair. Keep your hips pushed entirely forward so your body is in a straight line. Hold 20-30 seconds.', 11),
    ('Side Plank with Reach', 'sets_reps', 2, 8, NULL, true,
     'Reach deep under your torso to challenge rotational control.', 12);
