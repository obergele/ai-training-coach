import { timingSafeEqual } from 'node:crypto'
import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { buildNotificationCopy } from '@/utils/competition/notification-copy'
import { displayNameOrFallback } from '@/utils/profile/profile'
import { sendToSubscriptions } from '@/utils/push/send'
import {
    ARENA_PUSH_TAG,
    ARENA_PUSH_URL,
    pushTargetsSchema,
    pushWebhookBodySchema,
    toCompetitionEvent,
} from '@/utils/push/types'

/**
 * The delivery webhook, called by public.notify_push_endpoint() over HTTP when
 * a competition_events row is inserted.
 *
 * THE ONE PLACE IN THIS APP THAT HOLDS THE SERVICE ROLE KEY. AGENTS.md
 * multi-user rule 7 names this file explicitly. The reason is that this is the
 * only code path with no user session to act as -- it is invoked by Postgres,
 * not by a browser -- and it must read the OPPONENT's subscriptions. A
 * SECURITY DEFINER RPC cannot substitute: with no session auth.uid() is NULL
 * and the only role available is anon, which every browser holds through the
 * publishable key.
 *
 * The guard that replaces the session is the shared secret, compared in
 * constant time. This route is also excluded from the middleware matcher, so
 * updateSession() cannot redirect a cookie-less webhook to /login.
 *
 * The body is an event id and nothing else. Everything the notification says is
 * re-read from the database under that id, so a replayed or forged request can
 * restate an event but never invent one.
 *
 * Nothing here is logged that contains an endpoint, a key, a payload or the
 * secret.
 */

// web-push needs Node crypto. On the edge runtime this route does not run.
export const runtime = 'nodejs'

/**
 * Constant-time, and safe for mismatched lengths -- timingSafeEqual throws on
 * those, which would turn a wrong guess into a 500 and leak the expected length
 * through the status code.
 */
function secretMatches(provided: string, expected: string): boolean {
    const a = Buffer.from(provided)
    const b = Buffer.from(expected)

    if (a.length !== b.length) return false

    return timingSafeEqual(a, b)
}

export async function POST(request: Request) {
    const expected = process.env.PUSH_WEBHOOK_SECRET
    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
    const secretKey = process.env.SUPABASE_SECRET_KEY

    if (!expected || !supabaseUrl || !secretKey) {
        // Names only, never values. A misconfigured deploy is worth one loud
        // line; it is not worth printing what is missing from a secret.
        console.error(
            'Push send route is not configured: check PUSH_WEBHOOK_SECRET, NEXT_PUBLIC_SUPABASE_URL, SUPABASE_SECRET_KEY',
        )

        return NextResponse.json({ error: 'Not configured' }, { status: 500 })
    }

    const header = request.headers.get('authorization') ?? ''
    const provided = header.startsWith('Bearer ') ? header.slice('Bearer '.length) : ''

    if (!secretMatches(provided, expected)) {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
    }

    let body: unknown = null
    try {
        body = await request.json()
    } catch {
        body = null
    }

    const parsed = pushWebhookBodySchema.safeParse(body)

    if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid webhook body' }, { status: 400 })
    }

    const admin = createClient(supabaseUrl, secretKey, { auth: { persistSession: false } })

    const { data, error } = await admin.rpc('get_push_targets', {
        p_event_id: parsed.data.event_id,
    })

    if (error) {
        console.error('get_push_targets failed, code:', error.code)

        return NextResponse.json({ error: 'Lookup failed' }, { status: 500 })
    }

    /**
     * A 200, not a 404. The event was deleted between the trigger firing and
     * this request arriving, or the competition has one member so there is no
     * opponent to resolve. Neither is broken, and a non-2xx would make the
     * webhook retry something that will never succeed.
     */
    const targets = pushTargetsSchema.safeParse(data)

    if (!targets.success) {
        return NextResponse.json({ sent: 0 })
    }

    const { title, body: copy } = buildNotificationCopy(toCompetitionEvent(targets.data.event), {
        p1: displayNameOrFallback(targets.data.names.p1),
        p2: displayNameOrFallback(targets.data.names.p2),
    })

    const outcomes = await sendToSubscriptions(targets.data.subscriptions, {
        title,
        body: copy,
        url: ARENA_PUSH_URL,
        tag: ARENA_PUSH_TAG,
    })

    /**
     * 404 and 410 mean the endpoint is permanently dead -- the user cleared
     * site data, or the browser rotated it. Deleted by id, which is what the
     * RPC returns for exactly this purpose: matching on the endpoint would mean
     * carrying it back out of the wrapper, and it has no business travelling
     * any further than it already has.
     */
    const gone = outcomes.filter((outcome) => outcome.gone).map((outcome) => outcome.subscriptionId)

    if (gone.length > 0) {
        const { error: deleteError } = await admin
            .from('push_subscriptions')
            .delete()
            .in('id', gone)

        if (deleteError) {
            console.error('Failed to prune dead push subscriptions, code:', deleteError.code)
        }
    }

    return NextResponse.json({ sent: outcomes.filter((outcome) => outcome.delivered).length })
}
