-- Adds duration_minutes to planned_sessions so a planned session carries its
-- own intended length. The Weekly Planner now derives a per-exercise duration
-- from history (rounded to 30-minute intervals) instead of one global value,
-- and the Google Calendar push uses this length when creating the event and
-- when re-checking for conflicts. Nullable: plans built before this column
-- existed (or without a duration) fall back to the planner's default length.
--
-- No RLS change needed: the column is covered by planned_sessions' existing
-- ownership-based policies (auth.uid() = user_id).

ALTER TABLE public.planned_sessions
    ADD COLUMN duration_minutes INTEGER CHECK (duration_minutes IS NULL OR duration_minutes > 0);
