-- The send path's single read. Given a competition_events id it answers three
-- questions at once: what happened, what both players are called, and which
-- devices should hear about it.
--
-- SECURITY DEFINER here is an ENCAPSULATION boundary, not a security one, and
-- saying so plainly matters. Its only caller is /api/push/send holding the
-- service role key, which has BYPASSRLS and could read these tables directly.
-- What the function buys is that "a push goes to the OPPONENT, never the
-- actor" lives in one SQL predicate that src/utils/push/push-rls.test.ts pins
-- against a real database, instead of in a hand-written cross-user query
-- inside a route handler where a later edit could quietly widen it.
--
-- It is still written to definer discipline -- pinned empty search_path, every
-- identifier schema-qualified, EXECUTE revoked from PUBLIC and anon -- because
-- a function that is safe only because of who happens to call it today is one
-- refactor away from not being safe.
--
-- authenticated gets no EXECUTE either. No browser has any business asking for
-- another person's push endpoints.

CREATE OR REPLACE FUNCTION public.get_push_targets(p_event_id UUID)
RETURNS JSONB
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $fn$
DECLARE
    v_event public.competition_events;
    v_opponent_user_id UUID;
    v_p1_name TEXT;
    v_p2_name TEXT;
    v_subscriptions JSONB;
BEGIN
    SELECT * INTO v_event
    FROM public.competition_events e
    WHERE e.id = p_event_id;

    -- A webhook for a row that no longer exists, or an id someone invented.
    -- NULL rather than an exception: the route turns this into a 200 with zero
    -- sent, and a retrying webhook must not be handed a 500 to retry against.
    IF v_event.id IS NULL THEN
        RETURN NULL;
    END IF;

    -- The opponent is the member whose slot is NOT the actor's. A competition
    -- with one member yields NULL here, the subscription query below then
    -- matches nothing, and the route sends nothing -- which is exactly the
    -- feature request's one-member edge case, handled by falling through
    -- rather than by a special branch.
    SELECT m.user_id INTO v_opponent_user_id
    FROM public.competition_members m
    WHERE m.competition_id = v_event.competition_id
      AND m.slot <> v_event.actor_slot;

    -- Both names, not just the opponent's: buildNotificationCopy takes
    -- { p1, p2 } and picks the actor itself, so the copy generator stays the
    -- one place that knows which slot scored.
    SELECT p.display_name INTO v_p1_name
    FROM public.competition_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.competition_id = v_event.competition_id AND m.slot = 'p1';

    SELECT p.display_name INTO v_p2_name
    FROM public.competition_members m
    JOIN public.profiles p ON p.id = m.user_id
    WHERE m.competition_id = v_event.competition_id AND m.slot = 'p2';

    SELECT COALESCE(
        jsonb_agg(jsonb_build_object(
            'id', s.id,
            'endpoint', s.endpoint,
            'p256dh', s.p256dh,
            'auth', s.auth
        ) ORDER BY s.created_at),
        '[]'::jsonb
    )
    INTO v_subscriptions
    FROM public.push_subscriptions s
    WHERE s.user_id = v_opponent_user_id;

    -- The empty-string fallback matches 20260819040000's COALESCE, and the
    -- route then applies displayNameOrFallback() so a push and an in-app toast
    -- name an unnamed player identically. Never fall back to an email here.
    RETURN jsonb_build_object(
        'event', to_jsonb(v_event),
        'names', jsonb_build_object(
            'p1', COALESCE(v_p1_name, ''),
            'p2', COALESCE(v_p2_name, '')
        ),
        'subscriptions', v_subscriptions
    );
END;
$fn$;

REVOKE EXECUTE ON FUNCTION public.get_push_targets(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.get_push_targets(UUID) TO service_role;
