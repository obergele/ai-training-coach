-- Adds google_event_id to planned_sessions so pushing an approved plan to
-- Google Calendar is idempotent: a row that already recorded an event id is
-- skipped on retry instead of being inserted into the calendar a second time
-- (guards against duplicate events when a partial push is retried).
--
-- No RLS change needed: the column is covered by planned_sessions' existing
-- ownership-based policies (auth.uid() = user_id).

ALTER TABLE public.planned_sessions
    ADD COLUMN google_event_id TEXT;
