-- garmin_daily_metrics gains Garmin's race predictor, in whole seconds
-- (docs/superpowers/specs/2026-11-19-running-plan-design.md §4.3). The sync
-- fetches it for today only; yesterday's row keeps whatever an earlier
-- morning stored.
--
-- RLS intent: unchanged. The table's four ownership policies cover the new
-- columns.

ALTER TABLE public.garmin_daily_metrics ADD COLUMN IF NOT EXISTS race_pred_5k_seconds INTEGER;
ALTER TABLE public.garmin_daily_metrics ADD COLUMN IF NOT EXISTS race_pred_10k_seconds INTEGER;
ALTER TABLE public.garmin_daily_metrics ADD COLUMN IF NOT EXISTS race_pred_half_seconds INTEGER;
