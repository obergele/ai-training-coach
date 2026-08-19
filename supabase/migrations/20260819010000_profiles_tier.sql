-- RLS intent: profiles.tier decides which routes a user may reach. A user may
-- READ their own tier and must never be able to WRITE it — that would be a
-- self-service promotion to the owner's toolset. RLS grants or denies whole
-- rows and cannot express "this column is off limits", so the primary guard is
-- a column-level privilege: the API roles simply never hold INSERT or UPDATE
-- on this column. The trigger at the bottom is defence in depth.

ALTER TABLE public.profiles
    ADD COLUMN IF NOT EXISTS tier TEXT NOT NULL DEFAULT 'competitor';

ALTER TABLE public.profiles DROP CONSTRAINT IF EXISTS profiles_tier_check;
ALTER TABLE public.profiles
    ADD CONSTRAINT profiles_tier_check CHECK (tier IN ('full', 'competitor'));

-- The app owner is the earliest-created account. Every other user, present and
-- future, stays 'competitor' by column default. Verify this resolves to the
-- intended id before this migration is ever run against production.
UPDATE public.profiles SET tier = 'full'
WHERE id = (SELECT id FROM auth.users ORDER BY created_at LIMIT 1);

-- Column-level privileges: revoke the table-wide write, then re-grant exactly
-- the columns a user may set. SELECT stays table-wide — reading your own tier
-- is what the app gates on.
REVOKE INSERT, UPDATE ON public.profiles FROM authenticated;
GRANT INSERT (id, display_name) ON public.profiles TO authenticated;
GRANT UPDATE (display_name) ON public.profiles TO authenticated;

-- No-op locally, where anon already holds no DML on profiles. Supabase's
-- production default is GRANT ALL ON TABLES TO anon, authenticated,
-- service_role, so if that applied when Wave 0 created this table, anon
-- would still hold table-wide INSERT/UPDATE there without this line. Every
-- policy on profiles requires auth.uid() = id, which anon can never satisfy,
-- so this closes the column-grant guard rather than plugging a live hole.
REVOKE INSERT, UPDATE ON public.profiles FROM anon;

-- Defence in depth. A later migration that widens the grant would silently
-- re-open the escalation path; this keeps it closed. auth.uid() is NULL for
-- psql and the SQL editor — the only intended way to promote someone — so
-- those keep working.
CREATE OR REPLACE FUNCTION public.reject_tier_change()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    IF auth.uid() IS NOT NULL AND NEW.tier IS DISTINCT FROM OLD.tier THEN
        RAISE EXCEPTION 'profiles.tier is not user-editable';
    END IF;
    RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS profiles_reject_tier_change ON public.profiles;
CREATE TRIGGER profiles_reject_tier_change
    BEFORE UPDATE ON public.profiles
    FOR EACH ROW EXECUTE FUNCTION public.reject_tier_change();
