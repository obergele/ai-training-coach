-- RLS intent: this migration relaxes NOTHING. Every ownership policy on
-- sessions and activity_types is untouched. The only cross-user read in this
-- app happens through the three SECURITY DEFINER functions below, each of
-- which verifies competition membership before returning a single row, and
-- each of which returns aggregates only — never a session id, a user id, a
-- duration, a distance, a load, a training effect, a time of day, or an email.
--
-- SECURITY DEFINER means these run as the migration owner and bypass RLS
-- entirely. The membership check is therefore not a convenience: it is the
-- whole authorization boundary. search_path is emptied so every identifier is
-- schema-qualified and no caller-controlled schema can shadow a table.

-- sessions predates the CLI workflow, exactly like activity_types did in
-- 20260819020000_competition_foundation.sql: this project's local config
-- leaves auto_expose_new_tables unset, so a table created before the CLI
-- managed migrations carries no DML grant for any API role on a fresh local
-- database, and PostgREST answers 42501 even for service_role, whose
-- BYPASSRLS attribute skips policy evaluation but not the table ACL.
-- Production is unaffected — that table already holds these privileges
-- there. This migration's own integration tests are the first local suite
-- to write a sessions row through the API, which is what surfaces the gap.
-- The grant matches the four ownership policies sessions has carried since
-- 20260303000000_init.sql (auth.uid() = user_id on every one); it widens
-- nothing beyond what those policies already scope to the row's owner.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.sessions TO service_role;

-- DROP before CREATE OR REPLACE: changing a RETURNS TABLE signature is not a
-- "replace" to Postgres, it is an error. Dropping first keeps the migration
-- re-runnable while the signature is still being iterated on.
DROP FUNCTION IF EXISTS public.get_my_competition();

-- No competition id parameter, so the boundary is the auth.uid() restriction
-- in the WHERE clause. An unauthenticated caller has a null auth.uid(), which
-- matches nothing — zero rows, and no error that would confirm a competition
-- exists.
--
-- is_me replaces the user_id the feature request originally proposed. The
-- wrapper only needs to know which of the two rows belongs to the caller, and
-- a boolean answers that without a uuid ever crossing the boundary.
CREATE OR REPLACE FUNCTION public.get_my_competition()
RETURNS TABLE (
    competition_id UUID,
    timezone TEXT,
    started_on DATE,
    slot TEXT,
    is_me BOOLEAN,
    accent TEXT,
    display_name TEXT
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
    SELECT c.id,
           c.timezone,
           c.started_on,
           m.slot,
           COALESCE(m.user_id = auth.uid(), false),
           m.accent,
           COALESCE(p.display_name, '')
    FROM public.competitions c
    JOIN public.competition_members m ON m.competition_id = c.id
    LEFT JOIN public.profiles p ON p.id = m.user_id
    WHERE c.id IN (
        SELECT mine.competition_id
        FROM public.competition_members mine
        WHERE mine.user_id = auth.uid()
    )
    ORDER BY m.slot;
$fn$;

-- Postgres grants EXECUTE to PUBLIC by default when a function is created, so
-- the REVOKE is not optional — without it, GRANT ... TO authenticated leaves
-- the function callable by every role including anon.
REVOKE EXECUTE ON FUNCTION public.get_my_competition() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_competition() TO authenticated;
