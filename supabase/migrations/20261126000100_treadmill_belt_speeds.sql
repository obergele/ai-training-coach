-- Treadmill belt speeds (docs/superpowers/specs/2026-11-26-treadmill-belt-speeds-design.md §5).
--
-- treadmill_belt_entries: one row per treadmill workout the owner enters belt
-- speeds for, one km/h per workout step, as saved. Applying reads `steps`, not
-- the plan, so a later change to the workout cannot shift which speed lands on
-- which lap. garmin_activity_id is the run the speeds were applied to; it has
-- no foreign key because it is a status pointer and the app never deletes an
-- activity.
--
-- garmin_activity_laps.belt_speed_mps / belt_distance_m and
-- garmin_activities.belt_distance_km hold the corrected values beside Garmin's
-- own columns, which are never written: the activity sync re-downloads the
-- last 14 days every morning and its upsert names only its own columns, so it
-- cannot undo a correction (spec D8). A run is corrected when its
-- belt_distance_km is not NULL.
--
-- RLS intent: treadmill_belt_entries is ownership-based like every user-owned
-- table: its owner may SELECT, INSERT, UPDATE and DELETE their own rows
-- (auth.uid() = user_id), and anon gets nothing. The composite foreign key
-- also stops an entry pointing at another user's workout: the pair
-- (user_id, running_workout_id) must exist in running_workouts as one row.
-- The new columns on garmin_activity_laps and garmin_activities sit on rows
-- those tables' existing ownership policies already cover; no policy or grant
-- changes there.

CREATE TABLE IF NOT EXISTS public.treadmill_belt_entries (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    running_workout_id UUID NOT NULL,
    steps JSONB NOT NULL,
    garmin_activity_id BIGINT,
    applied_at TIMESTAMP WITH TIME ZONE,
    apply_error TEXT,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT treadmill_belt_entries_user_workout_key UNIQUE (user_id, running_workout_id),
    CONSTRAINT treadmill_belt_entries_workout_fkey
        FOREIGN KEY (user_id, running_workout_id)
        REFERENCES public.running_workouts (user_id, id)
        ON DELETE CASCADE,
    CONSTRAINT treadmill_belt_entries_steps_array CHECK (jsonb_typeof(steps) = 'array')
);

ALTER TABLE public.treadmill_belt_entries ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.treadmill_belt_entries TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.treadmill_belt_entries TO service_role;
REVOKE ALL ON public.treadmill_belt_entries FROM anon;

DROP POLICY IF EXISTS "Users can view their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can view their own belt entries"
    ON public.treadmill_belt_entries FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can insert their own belt entries"
    ON public.treadmill_belt_entries FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can update their own belt entries"
    ON public.treadmill_belt_entries FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own belt entries" ON public.treadmill_belt_entries;
CREATE POLICY "Users can delete their own belt entries"
    ON public.treadmill_belt_entries FOR DELETE
    USING (auth.uid() = user_id);

-- The form's 3–25 km/h, in m/s rounded to the column's three decimals.
ALTER TABLE public.garmin_activity_laps
    ADD COLUMN IF NOT EXISTS belt_speed_mps NUMERIC(6, 3);

ALTER TABLE public.garmin_activity_laps DROP CONSTRAINT IF EXISTS garmin_activity_laps_belt_speed_range;
ALTER TABLE public.garmin_activity_laps
    ADD CONSTRAINT garmin_activity_laps_belt_speed_range
    CHECK (belt_speed_mps IS NULL OR belt_speed_mps BETWEEN 0.833 AND 6.945);

-- Belt speed × lap duration, the same factor Garmin's averageSpeed uses
-- (20261126000000_garmin_activity_laps_speed_units.sql). NUMERIC(12, 1) holds
-- the product of any NUMERIC(6, 3) and NUMERIC(8, 1), so it can never overflow
-- and fail a lap write.
ALTER TABLE public.garmin_activity_laps
    ADD COLUMN IF NOT EXISTS belt_distance_m NUMERIC(12, 1)
        GENERATED ALWAYS AS (round(belt_speed_mps * duration_seconds, 1)) STORED;

ALTER TABLE public.garmin_activities
    ADD COLUMN IF NOT EXISTS belt_distance_km NUMERIC(6, 2);
