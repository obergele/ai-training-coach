-- running_workouts.reviewed_at: when a review covered a missed workout
-- (Wave 3 plan, R3). NULL while none has. Running spec §7.1 reviews a workout
-- "newly marked missed". Keeping that on the row means three cases still see
-- the workout on the next run: a review skipped for time, a review that fails
-- and retries, and a stage that throws after its missed write. Completed runs
-- keep garmin_activities.reviewed_at; only missed rows use this column.
--
-- Every workout already missed is stamped now, so the first review after the
-- deploy has no backlog. Applied once by the CLI: a hand re-run after the
-- deploy would also stamp workouts missed since and still waiting for review.
--
-- RLS intent: unchanged; running_workouts keeps its four ownership policies.
-- The keep-outcome trigger (20261120000000) lets this update through: it
-- skips only a completed or missed row going back to planned.

ALTER TABLE public.running_workouts
    ADD COLUMN IF NOT EXISTS reviewed_at TIMESTAMP WITH TIME ZONE;

UPDATE public.running_workouts
SET reviewed_at = now()
WHERE status = 'missed' AND reviewed_at IS NULL;
