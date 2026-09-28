-- planner_runs: one row per Morning Coach attempt — the audit trail (brief,
-- output, changes, tokens) and the lock. Created in Wave 1 so the schema
-- ships in one deploy; written by Wave 2.
--
-- The brief is health data. It lives here under RLS and is never logged.
--
-- RLS intent: ownership-based. `busy` is never stored: it is the answer a run
-- gets when the partial unique index below refuses its INSERT.

CREATE TABLE IF NOT EXISTS public.planner_runs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    run_date DATE NOT NULL,
    trigger TEXT NOT NULL CHECK (trigger IN ('schedule', 'manual')),
    status TEXT NOT NULL CHECK (status IN (
        'running', 'outside_window', 'already_planned', 'calendar_retry',
        'waiting_sync', 'no_data', 'garmin_disconnected',
        'failed_retryable', 'failed_final', 'done'
    )),
    local_time TIME,
    sync_error TEXT,
    brief JSONB,
    output JSONB,
    violations JSONB,
    changes JSONB,
    message_title TEXT,
    message_body TEXT,
    calendar_synced BOOLEAN,
    push_sent INTEGER,
    model TEXT,
    input_tokens INTEGER,
    output_tokens INTEGER,
    error TEXT,
    started_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    finished_at TIMESTAMP WITH TIME ZONE
);

-- The lock: at most one running attempt per user and day.
CREATE UNIQUE INDEX IF NOT EXISTS planner_runs_one_running_per_day
    ON public.planner_runs (user_id, run_date)
    WHERE status = 'running';

CREATE INDEX IF NOT EXISTS planner_runs_user_date_idx
    ON public.planner_runs (user_id, run_date DESC);

ALTER TABLE public.planner_runs ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.planner_runs TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.planner_runs TO service_role;
REVOKE ALL ON public.planner_runs FROM anon;

DROP POLICY IF EXISTS "Users can view their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can view their own planner runs"
    ON public.planner_runs FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can insert their own planner runs"
    ON public.planner_runs FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can update their own planner runs"
    ON public.planner_runs FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own planner runs" ON public.planner_runs;
CREATE POLICY "Users can delete their own planner runs"
    ON public.planner_runs FOR DELETE
    USING (auth.uid() = user_id);
