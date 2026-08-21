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

-- Pre-flight. A trigger enforces the invariant from here forward; it says
-- nothing about the rows already in the table. Assert the invariant already
-- holds before installing anything, so a database that violates it is seen
-- here — at deploy time, by whoever is deploying — rather than discovered
-- later as a user reporting that one session refuses to save.
--
-- If this raises: do not weaken it. Find the rows with the same query and
-- decide, per row, whether to repoint activity_type_id at a type the session's
-- own owner holds or to hand the type back to its original owner. The gate in
-- the trigger below means such a row would not actually be frozen — its owner
-- could still edit every other field — but a cross-user reference in this table
-- is a data bug in its own right and should not be installed over silently.
DO $preflight$
DECLARE
    violating BIGINT;
BEGIN
    SELECT count(*) INTO violating
    FROM public.sessions s
    WHERE NOT EXISTS (
        SELECT 1 FROM public.activity_types atype
        WHERE atype.id = s.activity_type_id AND atype.user_id = s.user_id
    );

    IF violating > 0 THEN
        RAISE EXCEPTION '% sessions row(s) already reference another user''s activity type; fix the data before installing sessions_own_activity_type', violating;
    END IF;

    RAISE NOTICE 'pre-flight: 0 of % sessions rows violate the activity-type ownership invariant',
        (SELECT count(*) FROM public.sessions);
END;
$preflight$;

CREATE OR REPLACE FUNCTION public.reject_foreign_activity_type()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
BEGIN
    -- Only validate when the reference, or the row's owner, actually moves.
    --
    -- Same precedent as reject_tier_change() in 20260819010000_profiles_tier
    -- .sql, and for a stronger reason here: this trigger is BEFORE INSERT OR
    -- UPDATE, so without this gate every UPDATE re-validates the whole row.
    -- One pre-existing violating row would then be frozen for its owner — no
    -- field on it could ever be edited again, on any statement — while DELETE
    -- kept working, since the trigger does not cover DELETE. The pre-flight
    -- above says no such row exists today; this makes sure that if one ever
    -- appears, it costs its owner the ability to repoint that session and
    -- nothing else.
    --
    -- The gate lives in the function body, not in a WHEN clause: a combined
    -- INSERT OR UPDATE trigger cannot reference OLD in WHEN.
    IF TG_OP = 'UPDATE'
        AND NEW.activity_type_id IS NOT DISTINCT FROM OLD.activity_type_id
        AND NEW.user_id IS NOT DISTINCT FROM OLD.user_id
    THEN
        RETURN NEW;
    END IF;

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

-- 4. competition_events (20260820000000_competition_events.sql, earlier in
-- this same branch) is a new table, not one of the ten predating the CLI
-- workflow that item 3 sweeps — so it was missed by that sweep even though
-- it is the one new table here that gets broadcast across the user boundary
-- over Realtime, a channel RLS filters but does not redact. Not exploitable
-- today: RLS is enabled, its only policy is a membership-scoped SELECT, and
-- there is no INSERT, UPDATE or DELETE policy at all, so anon reads zero
-- rows and writes nothing regardless of any grant it holds. But CREATE TABLE
-- does not start from an empty ACL — if the pre-2026 Supabase default
-- (ALTER DEFAULT PRIVILEGES ... GRANT ALL ON TABLES TO anon, authenticated,
-- service_role) is still active on production, as item 3 already establishes
-- it may be, then anon could hold a table-wide ACL on this table too,
-- granted automatically the moment it was created. This branch's invariant
-- is that anon holds no DML anywhere in this schema; leaving the one new
-- table out of that sweep would be the inconsistency. Defence in depth, not
-- a live hole.
REVOKE ALL ON public.competition_events FROM anon;
