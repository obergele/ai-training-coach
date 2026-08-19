-- RLS intent: profiles holds per-user identity. Ownership-based policies, matching
-- every other table in this schema: a user reads and writes only their own row.
-- display_name is the ONLY user-identifying field another user may ever see, and
-- only through the SECURITY DEFINER aggregate RPC added by feature 04 — never
-- directly. Email addresses stay in auth.users and are never copied here.

CREATE TABLE IF NOT EXISTS public.profiles (
    id UUID PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
    display_name TEXT NOT NULL DEFAULT '' CHECK (char_length(display_name) <= 40),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- This project's local CLI config leaves `auto_expose_new_tables` unset (the
-- current cloud default), so a new table gets NO base privileges for the API
-- roles until granted explicitly — RLS policies alone are not enough, since
-- Postgres checks table-level ACLs before row-security policies, and that
-- check applies even to service_role (its BYPASSRLS attribute skips policy
-- evaluation, not the ACL check). Grants are scoped to exactly the operations
-- each role's policies above allow; anon gets nothing because every policy
-- requires auth.uid() = id, which anon can never satisfy.
GRANT SELECT, INSERT, UPDATE ON public.profiles TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.profiles TO service_role;

DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile"
    ON public.profiles FOR SELECT
    USING (auth.uid() = id);

DROP POLICY IF EXISTS "Users can insert their own profile" ON public.profiles;
CREATE POLICY "Users can insert their own profile"
    ON public.profiles FOR INSERT
    WITH CHECK (auth.uid() = id);

DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile"
    ON public.profiles FOR UPDATE
    USING (auth.uid() = id)
    WITH CHECK (auth.uid() = id);

-- No DELETE policy: the profile dies with the auth user via ON DELETE CASCADE.

-- Create a profile row for every new signup. SECURITY DEFINER because the
-- inserting role is the auth system, not the user. search_path is emptied so a
-- shadowed table name cannot hijack the elevated function — which is why every
-- identifier below is schema-qualified.
CREATE OR REPLACE FUNCTION public.handle_new_user()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
    INSERT INTO public.profiles (id) VALUES (NEW.id) ON CONFLICT (id) DO NOTHING;
    RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
    AFTER INSERT ON auth.users
    FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Backfill users created before this migration. Modifies no existing data.
INSERT INTO public.profiles (id) SELECT id FROM auth.users ON CONFLICT DO NOTHING;
