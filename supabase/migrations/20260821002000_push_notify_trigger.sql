-- Feature 12's delivery trigger, and the reason this wave has no dashboard step.
--
-- A Supabase Database Webhook is exactly this: a trigger calling an HTTP helper
-- with the URL and headers baked in as arguments. Configured through the
-- dashboard it lives nowhere in the repository, has to be recreated by hand on
-- every environment and after every local reset, and carries the shared secret
-- in plaintext where anyone who can read pg_trigger can read it.
--
-- Written here instead, the delivery chain is reviewable in a diff, replays
-- from empty locally, and takes its secret from Vault, encrypted at rest. The
-- migration is environment-agnostic: with no push_send_url configured it
-- returns without sending, so a fresh database is silent rather than broken.
--
-- The payload is the event id and NOTHING else. Every score, slot and display
-- name is re-read server-side under that id by public.get_push_targets, so a
-- forged or replayed request cannot state a score. It also makes the duplicate
-- delivery the feature request accepts harmless rather than merely tolerated:
-- a replay re-reads the same row and sends the same true sentence.
--
-- pg_net is ASYNCHRONOUS. It enqueues the request and a background worker
-- performs it, so nothing here blocks the INSERT on competition_events, and
-- therefore nothing blocks the INSERT on sessions that caused it. The feature
-- request's "a slow push service must not block the webhook" requirement is met
-- by the transport, not by anything written here.

CREATE EXTENSION IF NOT EXISTS pg_net;

CREATE OR REPLACE FUNCTION public.notify_push_endpoint()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
    v_url TEXT;
    v_secret TEXT;
BEGIN
    SELECT s.decrypted_secret INTO v_url
    FROM vault.decrypted_secrets s WHERE s.name = 'push_send_url';

    -- Unconfigured environment. Not an error: a developer who has never set up
    -- push still gets a database that replays and an app that logs workouts.
    IF v_url IS NULL OR v_url = '' THEN
        RETURN NEW;
    END IF;

    SELECT s.decrypted_secret INTO v_secret
    FROM vault.decrypted_secrets s WHERE s.name = 'push_webhook_secret';

    -- A URL with no secret would send a request the route is obliged to reject.
    -- Warn loudly and stay silent on the wire; a half-configured environment is
    -- the one case worth a log line nobody has to correlate.
    IF v_secret IS NULL OR v_secret = '' THEN
        RAISE WARNING 'notify_push_endpoint failed for event %: push_send_url is set but push_webhook_secret is not', NEW.id;
        RETURN NEW;
    END IF;

    PERFORM net.http_post(
        url := v_url,
        body := jsonb_build_object('event_id', NEW.id),
        params := '{}'::jsonb,
        headers := jsonb_build_object(
            'Content-Type', 'application/json',
            'Authorization', 'Bearer ' || v_secret
        ),
        timeout_milliseconds := 5000
    );

    RETURN NEW;
EXCEPTION
    -- The same trade emit_competition_event makes one table upstream, for the
    -- same reason: a missing notification is a far better failure than a
    -- workout that cannot be logged. This handler is the OUTERMOST block, so it
    -- must never contain DML -- anything that raises in here propagates to the
    -- INSERT and fails the very thing the trigger exists to celebrate.
    --
    -- The blind spot is real and accepted, and it is the one the index already
    -- records against emit_competition_event: RAISE WARNING reaches the
    -- Postgres log and nothing else, so a dead trigger is indistinguishable
    -- from an opponent who did not train. Detection belongs in a log-based
    -- alert on this stable prefix -- dashboard configuration, not migration
    -- content.
    WHEN OTHERS THEN
        RAISE WARNING 'notify_push_endpoint failed for event %: %', NEW.id, SQLERRM;
        RETURN NEW;
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.notify_push_endpoint() FROM PUBLIC, anon;

DROP TRIGGER IF EXISTS competition_events_notify_push ON public.competition_events;
CREATE TRIGGER competition_events_notify_push
    AFTER INSERT ON public.competition_events
    FOR EACH ROW EXECUTE FUNCTION public.notify_push_endpoint();
