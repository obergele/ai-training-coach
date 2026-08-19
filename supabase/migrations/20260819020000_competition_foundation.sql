-- RLS intent: a competition and its membership rows are visible only to the two
-- people in it, and writable by nobody holding an API role — competitions are
-- created by migration, not by the app. Membership rows carry no name and no
-- email: they are user ids, a slot and a colour. Display names reach the client
-- only through feature 04's SECURITY DEFINER aggregate RPC, never through a
-- join here, and NO existing policy on sessions or activity_types is relaxed by
-- this migration.

CREATE TABLE IF NOT EXISTS public.competitions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL DEFAULT 'Arena',
    -- IANA zone name. Both players' weeks are computed here, so the score does
    -- not depend on where either of them happens to be standing.
    timezone TEXT NOT NULL DEFAULT 'Europe/Helsinki',
    started_on DATE NOT NULL DEFAULT CURRENT_DATE,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE TABLE IF NOT EXISTS public.competition_members (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    competition_id UUID NOT NULL REFERENCES public.competitions(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    slot TEXT NOT NULL CHECK (slot IN ('p1', 'p2')),
    accent TEXT NOT NULL CHECK (accent IN ('cyan', 'lime')),
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    UNIQUE (competition_id, slot),
    UNIQUE (competition_id, user_id),
    UNIQUE (competition_id, accent)
);

-- Defence in depth. UNIQUE (competition_id, slot) with a two-value CHECK already
-- makes a third row impossible; this fails it with a message that says why.
CREATE OR REPLACE FUNCTION public.reject_third_competition_member()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = ''
AS $fn$
BEGIN
    IF (SELECT count(*) FROM public.competition_members m
        WHERE m.competition_id = NEW.competition_id) >= 2 THEN
        RAISE EXCEPTION 'a competition has exactly two members';
    END IF;
    RETURN NEW;
END;
$fn$;

DROP TRIGGER IF EXISTS competition_members_two_player_cap ON public.competition_members;
CREATE TRIGGER competition_members_two_player_cap
    BEFORE INSERT ON public.competition_members
    FOR EACH ROW EXECUTE FUNCTION public.reject_third_competition_member();

-- SECURITY DEFINER is load-bearing, not a convenience: a policy ON
-- competition_members whose USING clause SELECTs competition_members re-enters
-- row security and fails with infinite recursion. The definer context breaks
-- the cycle. search_path is emptied, so every identifier is schema-qualified.
CREATE OR REPLACE FUNCTION public.is_competition_member(target UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
    SELECT EXISTS (
        SELECT 1 FROM public.competition_members m
        WHERE m.competition_id = target AND m.user_id = auth.uid()
    );
$fn$;

ALTER TABLE public.competitions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.competition_members ENABLE ROW LEVEL SECURITY;

-- Grants, not just policies: this project's config leaves auto_expose_new_tables
-- unset, so a new table has no privileges for the API roles until granted, and
-- Postgres checks the ACL before row security. authenticated gets SELECT only —
-- the absent INSERT/UPDATE/DELETE grant is what stops the app writing here.
-- service_role gets DML because migrations, integration tests and future admin
-- work need it; that key is server-only and never reaches a browser.
GRANT SELECT ON public.competitions TO authenticated;
GRANT SELECT ON public.competition_members TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.competitions TO service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.competition_members TO service_role;

-- activity_types predates the CLI workflow, so on a fresh local database it
-- carries no DML grant for any API role and PostgREST answers 42501 — even
-- for service_role, whose BYPASSRLS skips policy evaluation but not the table
-- ACL. Production is unaffected: that table was created before this project
-- used migrations and already holds these privileges there. This wave adds two
-- columns to it, so without this the new columns cannot be exercised locally
-- at all. The grant matches the four ownership policies the table has carried
-- since 20260303000000_init.sql; it widens nothing.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.activity_types TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.activity_types TO service_role;

DROP POLICY IF EXISTS "Members can view their competition" ON public.competitions;
CREATE POLICY "Members can view their competition"
    ON public.competitions FOR SELECT
    USING (public.is_competition_member(id));

DROP POLICY IF EXISTS "Members can view co-members" ON public.competition_members;
CREATE POLICY "Members can view co-members"
    ON public.competition_members FOR SELECT
    USING (public.is_competition_member(competition_id));

-- Category normalises per-user free-text activity names so "3 RUN + 1 GYM" can
-- be evaluated across two people. scores_points excludes types that record a
-- non-workout: a Sick session already excuses a weekly goal (see goals/page.tsx)
-- and must not also win an Arena week.
ALTER TABLE public.activity_types
    ADD COLUMN IF NOT EXISTS category TEXT NOT NULL DEFAULT 'OTHER',
    ADD COLUMN IF NOT EXISTS scores_points BOOLEAN NOT NULL DEFAULT true;

ALTER TABLE public.activity_types DROP CONSTRAINT IF EXISTS activity_types_category_check;
ALTER TABLE public.activity_types
    ADD CONSTRAINT activity_types_category_check
    CHECK (category IN ('RUN', 'GYM', 'TENNIS', 'CYCLING', 'SWIM', 'SKATING', 'TREADMILL', 'SKIING', 'OTHER'));

-- Backfill the seeded names only. The WHERE clause keeps a re-run from
-- clobbering a category someone set by hand.
UPDATE public.activity_types SET category = CASE lower(name)
        WHEN 'run' THEN 'RUN'
        WHEN 'gym' THEN 'GYM'
        WHEN 'tennis' THEN 'TENNIS'
        WHEN 'cycling' THEN 'CYCLING'
        WHEN 'swim' THEN 'SWIM'
        WHEN 'ice skating' THEN 'SKATING'
        WHEN 'treadmill' THEN 'TREADMILL'
        WHEN 'cross-country skiing' THEN 'SKIING'
        ELSE 'OTHER'
    END
WHERE category = 'OTHER';

UPDATE public.activity_types SET scores_points = false WHERE lower(name) = 'sick';

-- Seed the single real competition and its two members. Both statements are
-- no-ops until two accounts exist, which keeps a fresh local `db reset` clean:
-- the integration tests build their own fixtures. Slots follow signup order —
-- the earliest account is p1/cyan, and is also the account the tier migration
-- promotes to 'full'. Verify both resolved ids before this runs in production.
INSERT INTO public.competitions (id, name)
SELECT '3f1c8e2a-9b47-4d55-8e13-6a2c7d904f11', 'Arena'
WHERE (SELECT count(*) FROM auth.users) >= 2
ON CONFLICT (id) DO NOTHING;

WITH ordered AS (
    SELECT id, row_number() OVER (ORDER BY created_at) AS rn FROM auth.users
)
INSERT INTO public.competition_members (competition_id, user_id, slot, accent)
SELECT '3f1c8e2a-9b47-4d55-8e13-6a2c7d904f11',
       ordered.id,
       CASE ordered.rn WHEN 1 THEN 'p1' ELSE 'p2' END,
       CASE ordered.rn WHEN 1 THEN 'cyan' ELSE 'lime' END
FROM ordered
WHERE ordered.rn <= 2
  AND EXISTS (SELECT 1 FROM public.competitions c
              WHERE c.id = '3f1c8e2a-9b47-4d55-8e13-6a2c7d904f11')
ON CONFLICT DO NOTHING;
