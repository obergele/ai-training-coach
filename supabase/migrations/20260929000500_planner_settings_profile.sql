-- planner_settings gains the owner's training profile (spec §5.2): the
-- coach reads these, the Settings screen writes them. Kept on the existing
-- per-user singleton rather than in new tables — one row per user, already
-- under ownership RLS, already in the RLS suite.
--
--   timezone        IANA name; the run route derives "today" from it, since a
--                   cron call carries no browser cookie
--   coach_notes     free text the coach reads verbatim
--   weekly_targets  [{ activity_type_id, per_week }]
--   commitments     [{ activity_type_id, weekday, start_time, duration_minutes, label }]
--
-- Both JSON shapes are validated by Zod in the Server Action before they are
-- written and again when read. No RLS change.

ALTER TABLE public.planner_settings
    ADD COLUMN IF NOT EXISTS timezone TEXT NOT NULL DEFAULT 'UTC',
    ADD COLUMN IF NOT EXISTS coach_notes TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS weekly_targets JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS commitments JSONB NOT NULL DEFAULT '[]'::jsonb;

ALTER TABLE public.planner_settings DROP CONSTRAINT IF EXISTS planner_settings_weekly_targets_is_array;
ALTER TABLE public.planner_settings
    ADD CONSTRAINT planner_settings_weekly_targets_is_array
    CHECK (jsonb_typeof(weekly_targets) = 'array');

ALTER TABLE public.planner_settings DROP CONSTRAINT IF EXISTS planner_settings_commitments_is_array;
ALTER TABLE public.planner_settings
    ADD CONSTRAINT planner_settings_commitments_is_array
    CHECK (jsonb_typeof(commitments) = 'array');
