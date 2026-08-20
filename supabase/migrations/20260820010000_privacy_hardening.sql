-- RLS intent: this migration only ever REMOVES reach. It adds no policy that
-- grants access, and every statement is additive-safe for a user's access to
-- their own data — verified by the positive tests in ownership-rls.test.ts,
-- which must still pass after this runs.

-- 1. A session may only reference an activity type its own owner owns.
--
-- RLS on sessions checks user_id, but the activity_type_id foreign key does
-- not check ownership, so user B could point a row of their own at user A's
-- activity type. Low impact — it leaks nothing, since B still cannot read the
-- type — but it is a real cross-user reference and it corrupts the category
-- the Arena scores on. A trigger, not a CHECK: a CHECK constraint cannot
-- contain a subquery.
CREATE OR REPLACE FUNCTION public.reject_foreign_activity_type()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM public.activity_types atype
        WHERE atype.id = NEW.activity_type_id AND atype.user_id = NEW.user_id
    ) THEN
        RAISE EXCEPTION 'activity_type_id % does not belong to user %',
            NEW.activity_type_id, NEW.user_id;
    END IF;

    RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.reject_foreign_activity_type() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS sessions_own_activity_type ON public.sessions;
CREATE TRIGGER sessions_own_activity_type
    BEFORE INSERT OR UPDATE ON public.sessions
    FOR EACH ROW EXECUTE FUNCTION public.reject_foreign_activity_type();

-- 2. is_competition_member() was created in 20260819020000 without a REVOKE,
-- so Postgres' default EXECUTE-to-PUBLIC left it callable by anon. Zero
-- disclosure today: it only ever answers about auth.uid(), which is NULL for
-- anon, so it returns false for every input — and anon has no SELECT on
-- competitions or competition_members, so the policies that call it are never
-- reached by an unauthenticated request either. Plain hardening.
REVOKE EXECUTE ON FUNCTION public.is_competition_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_competition_member(UUID) TO authenticated;

-- 3. The pre-2026 Supabase default (GRANT ALL ON TABLES TO anon, authenticated,
-- service_role) is still in place in production on the ten tables that predate
-- the CLI workflow. Not exploitable — RLS is enabled and every policy keys on
-- auth.uid() = user_id, so every row is filtered and every insert rejected —
-- but it leaves RLS as the ONLY control on tables the browser-facing
-- publishable key can address. Defence in depth: anon is the unauthenticated
-- role and has no business writing anywhere in this schema.
--
-- authenticated is deliberately untouched. Revoking there would break the app.
REVOKE INSERT, UPDATE, DELETE ON public.sessions FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.activity_types FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.weekly_goals FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.weight_logs FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.gym_logs FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.home_logs FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.planned_sessions FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.google_calendar_credentials FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.planner_settings FROM anon;
REVOKE INSERT, UPDATE, DELETE ON public.profiles FROM anon;
REVOKE SELECT ON public.google_calendar_credentials FROM anon;
