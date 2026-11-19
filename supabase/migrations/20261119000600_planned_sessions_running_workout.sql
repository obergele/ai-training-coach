-- planned_sessions gains running_workout_id: the running workout a session
-- places on a day (docs/superpowers/specs/2026-11-19-running-plan-design.md
-- §5.2, §8). Wave 2a adds the column; the Morning Coach starts writing it in
-- Wave 2c, so until then every row keeps NULL.
--
-- The foreign key is composite on user_id (Wave 2a plan decision D3): with a
-- plain key, one user could point a session at another user's workout id and
-- so occupy the partial unique index below for it. A deleted workout clears
-- running_workout_id and nothing else (Postgres 15+ column list); that UPDATE
-- bumps updated_at through the existing trigger, which is what makes the
-- calendar reconcile notice it.
--
-- RLS intent: unchanged. planned_sessions' four ownership policies and its
-- table-wide grants cover the new column; nothing here adds a grant or a policy.

ALTER TABLE public.planned_sessions ADD COLUMN IF NOT EXISTS running_workout_id UUID;

ALTER TABLE public.planned_sessions DROP CONSTRAINT IF EXISTS planned_sessions_running_workout_fkey;
ALTER TABLE public.planned_sessions
    ADD CONSTRAINT planned_sessions_running_workout_fkey
    FOREIGN KEY (user_id, running_workout_id)
    REFERENCES public.running_workouts (user_id, id)
    ON DELETE SET NULL (running_workout_id);

-- A workout has at most one live session.
CREATE UNIQUE INDEX IF NOT EXISTS planned_sessions_one_live_per_workout
    ON public.planned_sessions (running_workout_id)
    WHERE status = 'planned' AND running_workout_id IS NOT NULL;
