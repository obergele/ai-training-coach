-- garmin_credentials: the owner's Garmin Connect DI OAuth tokens, encrypted
-- at rest with the app's TOKEN_ENCRYPTION_KEY (AES-256-GCM, the same helper
-- that protects google_calendar_credentials). One row per user.
--
-- RLS intent: ownership-based, like every other user-owned table. All reads
-- and writes happen under the user's own session — the login route with a
-- bearer token, the sync with the same, Settings with the cookie session.
-- The service role never touches this table.
--
-- `tokens_encrypted` is nullable so a disconnect can clear the credential
-- while keeping the row (and its last_error) for the Settings card to show.
-- The CHECK below keeps the two in step: a 'connected' row always has tokens.

CREATE TABLE IF NOT EXISTS public.garmin_credentials (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL UNIQUE REFERENCES auth.users(id) ON DELETE CASCADE,
    tokens_encrypted TEXT,
    status TEXT NOT NULL DEFAULT 'connected' CHECK (status IN ('connected', 'invalid')),
    connected_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    last_synced_at TIMESTAMP WITH TIME ZONE,
    last_error TEXT,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT timezone('utc'::text, now()) NOT NULL,
    CONSTRAINT garmin_credentials_connected_has_tokens
        CHECK (status <> 'connected' OR tokens_encrypted IS NOT NULL)
);

ALTER TABLE public.garmin_credentials ENABLE ROW LEVEL SECURITY;

-- Grants, then policies: this project leaves auto_expose_new_tables unset, so
-- a new table has no privileges for the API roles until granted. anon is
-- revoked explicitly (AGENTS.md multi-user rule 4).
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_credentials TO authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.garmin_credentials TO service_role;
REVOKE ALL ON public.garmin_credentials FROM anon;

DROP POLICY IF EXISTS "Users can view their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can view their own Garmin credentials"
    ON public.garmin_credentials FOR SELECT
    USING (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can insert their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can insert their own Garmin credentials"
    ON public.garmin_credentials FOR INSERT
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can update their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can update their own Garmin credentials"
    ON public.garmin_credentials FOR UPDATE
    USING (auth.uid() = user_id)
    WITH CHECK (auth.uid() = user_id);

DROP POLICY IF EXISTS "Users can delete their own Garmin credentials" ON public.garmin_credentials;
CREATE POLICY "Users can delete their own Garmin credentials"
    ON public.garmin_credentials FOR DELETE
    USING (auth.uid() = user_id);
