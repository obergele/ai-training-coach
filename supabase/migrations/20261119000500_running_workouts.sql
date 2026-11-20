-- running_workouts: the plan's prescription, one row per week and slot
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.1, §6.8).
-- The generator upserts on (user_id, week_start, slot), which keeps ids
-- stable so planned_sessions links survive a regeneration; it never alters a
-- completed or missed row.
--
-- RLS intent: ownership-based; written by the generator and the Running
-- Coach stage under the user's own session. Both foreign keys are composite
-- on user_id, so a workout can only belong to its owner's plan and only point
-- at its owner's activity (Wave 2a plan decision D3). Deleting the activity
-- clears garmin_activity_id and nothing else (Postgres 15+ column list).

CREATE TABLE IF NOT EXISTS public.running_workouts (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    plan_id UUID NOT NULL,
    week_start DATE NOT NULL CHECK (extract(isodow FROM week_start) = 1),
    slot SMALLINT NOT NULL CHECK (slot BETWEEN 1 AND 3),
    phase TEXT NOT NULL CHECK (phase IN (
        'base', 'build', 'peak', 'taper', 'recovery', 'maintenance_distance', 'maintenance_pace'
    )),
    environment TEXT NOT NULL CHECK (environment IN ('outdoor', 'treadmill')),
    kind TEXT NOT NULL CHECK (kind IN (
        'easy', 'easy_strides', 'long', 'long_finish', 'tempo', 'intervals',
        'race_pace', 'time_trial', 'race', 'recovery'
    )),
    intensity TEXT NOT NULL CHECK (intensity IN ('easy', 'moderate', 'hard')),
    distance_km NUMERIC(5, 2) NOT NULL,
    est_minutes INTEGER NOT NULL,
    structure JSONB NOT NULL,
    title TEXT NOT NULL,
    notes TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'completed', 'missed')),
    garmin_activity_id BIGINT,
    actual JSONB,
    source TEXT NOT NULL DEFAULT 'generator' CHECK (source IN ('generator', 'review')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT running_workouts_week_slot_key UNIQUE (user_id, week_start, slot),
    CONSTRAINT running_workouts_user_id_id_key UNIQUE (user_id, id),
    CONSTRAINT running_workouts_plan_fkey
        FOREIGN KEY (user_id, plan_id)
        REFERENCES public.running_plans (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT running_workouts_activity_fkey
        FOREIGN KEY (user_id, garmin_activity_id)
        REFERENCES public.garmin_activities (user_id, garmin_activity_id)
        ON DELETE SET NULL (garmin_activity_id)
);

-- The plan's rows in week order, and the reconcile's lookup by activity.
CREATE INDEX IF NOT EXISTS running_workouts_plan_week_idx
    ON public.running_workouts (plan_id, week_start);
CREATE INDEX IF NOT EXISTS running_workouts_activity_idx
    ON public.running_workouts (user_id, garmin_activity_id)
    WHERE garmin_activity_id IS NOT NULL;

ALTER TABLE public.running_workouts ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_workouts TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_workouts TO service_role;
REVOKE ALL ON public.running_workouts FROM anon;

DROP POLICY IF EXISTS "Users can view their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can view their own running workouts"
    ON public.running_workouts FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can insert their own running workouts"
    ON public.running_workouts FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can update their own running workouts"
    ON public.running_workouts FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own running workouts" ON public.running_workouts;
CREATE POLICY "Users can delete their own running workouts"
    ON public.running_workouts FOR DELETE
    USING (auth.uid() = user_id);
