-- running_plans: one running plan per user, race or maintenance
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.1, §6).
-- Changing the goal updates this row, so the manual inputs survive.
--
--   start_week  the Monday the plan's phases and cutback rhythm count from
--               (Wave 2a plan decision D2; not in the spec's column list)
--   fitness     { vdot, source, distance_m, seconds, date, confidence,
--                 last_raise_on, last_reanchor_on, last_detrain_on }
--   hr          { max, rest, lthr }, each { value, source: garmin | manual }
--
-- RLS intent: ownership-based; written by the Running tab's actions and the
-- Running Coach stage under the user's own session, read by both under the
-- same. Fitness and HR are health data and live here under RLS only.
-- UNIQUE (user_id, id) exists for running_workouts' composite foreign key.

CREATE TABLE IF NOT EXISTS public.running_plans (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    kind TEXT NOT NULL CHECK (kind IN ('race', 'maintenance')),
    distance TEXT CHECK (distance IN ('5k', '10k', 'half')),
    goal_seconds INTEGER CHECK (goal_seconds > 0),
    race_date DATE,
    start_week DATE NOT NULL CHECK (extract(isodow FROM start_week) = 1),
    fitness JSONB NOT NULL,
    manual_result JSONB,
    hr JSONB NOT NULL DEFAULT '{}'::jsonb,
    send_to_watch BOOLEAN NOT NULL DEFAULT false,
    generated_at TIMESTAMP WITH TIME ZONE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT running_plans_user_id_id_key UNIQUE (user_id, id),
    CONSTRAINT running_plans_kind_fields CHECK (
        (kind = 'race' AND distance IS NOT NULL AND goal_seconds IS NOT NULL AND race_date IS NOT NULL)
        OR (kind = 'maintenance' AND distance IS NULL AND goal_seconds IS NULL AND race_date IS NULL)
    )
);

ALTER TABLE public.running_plans ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_plans TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_plans TO service_role;
REVOKE ALL ON public.running_plans FROM anon;

DROP POLICY IF EXISTS "Users can view their own running plan" ON public.running_plans;
CREATE POLICY "Users can view their own running plan"
    ON public.running_plans FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own running plan" ON public.running_plans;
CREATE POLICY "Users can insert their own running plan"
    ON public.running_plans FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own running plan" ON public.running_plans;
CREATE POLICY "Users can update their own running plan"
    ON public.running_plans FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own running plan" ON public.running_plans;
CREATE POLICY "Users can delete their own running plan"
    ON public.running_plans FOR DELETE
    USING (auth.uid() = user_id);
