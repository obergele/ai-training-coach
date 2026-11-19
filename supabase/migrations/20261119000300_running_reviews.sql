-- running_reviews: one row per run of the Running Coach stage of the morning
-- job (docs/superpowers/specs/2026-11-19-running-plan-design.md §5.1, §11).
-- Wave 1 writes only 'no_plan' rows (laps synced, no plan yet); the full
-- status vocabulary is fixed here so later waves add no constraint change.
--
-- RLS intent: ownership-based; written by the stage under the user's own
-- session (bearer route or cookie session), read by the Running tab under the
-- same. The brief, signals and output are health data and live here under RLS
-- and nowhere else.

CREATE TABLE IF NOT EXISTS public.running_reviews (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    planner_run_id UUID REFERENCES public.planner_runs(id) ON DELETE SET NULL,
    run_date DATE NOT NULL,
    status TEXT NOT NULL CHECK (status IN (
        'no_plan', 'nothing_to_review', 'skipped_budget', 'done', 'failed_retryable', 'failed_final'
    )),
    activities JSONB NOT NULL DEFAULT '[]'::jsonb,
    signals JSONB,
    brief JSONB,
    output JSONB,
    violations JSONB,
    applied JSONB NOT NULL DEFAULT '[]'::jsonb,
    summary TEXT,
    warnings JSONB NOT NULL DEFAULT '[]'::jsonb,
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    error TEXT,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE
);

CREATE INDEX IF NOT EXISTS running_reviews_user_date_idx
    ON public.running_reviews (user_id, run_date DESC, started_at DESC);

ALTER TABLE public.running_reviews ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_reviews TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.running_reviews TO service_role;
REVOKE ALL ON public.running_reviews FROM anon;

DROP POLICY IF EXISTS "Users can view their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can view their own running reviews"
    ON public.running_reviews FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can insert their own running reviews"
    ON public.running_reviews FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can update their own running reviews"
    ON public.running_reviews FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own running reviews" ON public.running_reviews;
CREATE POLICY "Users can delete their own running reviews"
    ON public.running_reviews FOR DELETE
    USING (auth.uid() = user_id);
