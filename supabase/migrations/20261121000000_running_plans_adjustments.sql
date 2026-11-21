-- running_plans.adjustments: the review's regeneration parameters
-- (docs/superpowers/plans/2026-11-21-running-plan-wave-3.md, R2).
--
-- hold_progression and cutback_next_week (running plan spec §7.6) change how
-- every later regeneration sizes the weeks from next Monday on: a hold keeps
-- the volume and the long run at one week's level for one or two weeks, and a
-- cutback restarts the four-week rhythm. Every regeneration reads them here,
-- so a later one (a re-anchor, an HR change, a save) keeps them:
--   { "hold": { "from_week", "until_week", "km", "long_km" }, "rhythm_from": "yyyy-MM-dd" }
-- An empty object means nothing is adjusted.
--
-- RLS intent: unchanged. running_plans keeps its four ownership policies
-- (auth.uid() = user_id); this adds a column only.

ALTER TABLE public.running_plans
    ADD COLUMN IF NOT EXISTS adjustments JSONB NOT NULL DEFAULT '{}'::jsonb;
