-- RLS intent: ownership-based, matching every other user-owned table in this
-- app. A user manages only their own device subscriptions, and no cross-user
-- read exists here at all -- the send path reads the OPPONENT's rows through
-- public.get_push_targets (20260821001000), which is SECURITY DEFINER and
-- callable only by service_role. Nothing in a browser ever sees another
-- player's endpoint.
--
-- A push endpoint is a CAPABILITY, not an identifier: anyone holding it can
-- send a notification to that device, subject only to VAPID. That is why anon
-- gets nothing here, why endpoints are never logged, and why the four policies
-- below are the whole access story for the authenticated role.
--
-- `endpoint` is UNIQUE across ALL users, deliberately. An endpoint identifies a
-- BROWSER, not a person, so the subscribe route upserts on it. Two DEVICES are
-- two endpoints and do not conflict, which is what makes "a second device adds
-- a subscription, it does not replace the first" true.
--
-- What that upsert does NOT do is move a row between users. The UPDATE policy
-- is USING (auth.uid() = user_id), so a conflict with somebody else's row is
-- refused with 42501 and the route answers 409. Transferring it would need
-- USING (true), which would let any authenticated user who learns an endpoint
-- reassign that subscription to themselves -- a worse trade than the problem it
-- solves, and a break in AGENTS.md multi-user rule 1.
--
-- There is deliberately no delete-on-logout, because there is no logout: as of
-- 2026-08-21 `signOut` appears nowhere in src/. Rows die on explicit disable,
-- on a 404/410 from the push service, and with the auth user through the
-- cascade below. If a logout screen is ever added, revisit this decision here
-- rather than rediscovering it.

CREATE TABLE IF NOT EXISTS public.push_subscriptions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
    endpoint TEXT NOT NULL UNIQUE,
    p256dh TEXT NOT NULL,
    auth TEXT NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL
);

CREATE INDEX IF NOT EXISTS push_subscriptions_user_id_idx
    ON public.push_subscriptions (user_id);

ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;

-- Grants, then policies. This project leaves auto_expose_new_tables unset, so a
-- new table has no privileges for the API roles until granted, and Postgres
-- checks the ACL before row security. anon is revoked explicitly rather than
-- merely not granted: AGENTS.md multi-user rule 4, and the pre-2026 Supabase
-- default that 20260820010000 spent a whole migration undoing.
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO service_role;
REVOKE ALL ON public.push_subscriptions FROM anon;

DROP POLICY IF EXISTS "Users can view their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can view their own push subscriptions"
    ON public.push_subscriptions FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can create their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can create their own push subscriptions"
    ON public.push_subscriptions FOR INSERT
    WITH CHECK (auth.uid() = user_id);

-- Both USING and WITH CHECK. USING alone would let a user move their own row to
-- another user_id, which is the forged-ownership vector the suite's cross-user
-- INSERT test covers for the other ten tables.
DROP POLICY IF EXISTS "Users can update their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can update their own push subscriptions"
    ON public.push_subscriptions FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own push subscriptions" ON public.push_subscriptions;
CREATE POLICY "Users can delete their own push subscriptions"
    ON public.push_subscriptions FOR DELETE
    USING (auth.uid() = user_id);
