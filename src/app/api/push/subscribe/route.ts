import { NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { pushSubscriptionSchema, unsubscribeBodySchema } from '@/utils/push/types'

/**
 * A device registering or removing itself, for the signed-in user only.
 *
 * The session is the only source of identity: `user_id` comes from
 * auth.getUser() and never from the body, per AGENTS.md multi-user rule 2.
 *
 * NOTHING in this file is logged that contains an endpoint or a key. An
 * endpoint is a capability -- anyone holding it can push to that device -- so
 * it belongs in the database and in a web-push call, and nowhere else. Error
 * responses carry a message and a status, never the value that failed.
 */

/**
 * Postgres insufficient_privilege. On this table it means exactly one thing:
 * the conflicting row belongs to somebody else and the UPDATE policy refused.
 */
const PG_PERMISSION_DENIED = '42501'

async function parseBody(request: Request): Promise<unknown> {
    try {
        return await request.json()
    } catch {
        // A body that is not JSON is a client bug, handled as a 400 by the
        // schema below rather than as an unhandled throw.
        return null
    }
}

export async function POST(request: Request) {
    const supabase = await createClient()
    const {
        data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
        return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
    }

    const parsed = pushSubscriptionSchema.safeParse(await parseBody(request))

    if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid subscription' }, { status: 400 })
    }

    /**
     * ON CONFLICT (endpoint). An endpoint identifies a BROWSER, so re-enabling
     * on the same device refreshes that row's keys rather than growing a second
     * one. Two DEVICES are two endpoints and do not conflict, which is what
     * makes "a second device adds a subscription, it does not replace the
     * first" true.
     *
     * When the conflicting row belongs to another user the UPDATE policy's
     * USING clause refuses it and Postgres answers 42501. That is reported
     * honestly below rather than papered over: transferring the row would need
     * USING (true), which would let anyone who learns an endpoint reassign it.
     */
    const { error } = await supabase.from('push_subscriptions').upsert(
        {
            user_id: user.id,
            endpoint: parsed.data.endpoint,
            p256dh: parsed.data.keys.p256dh,
            auth: parsed.data.keys.auth,
        },
        { onConflict: 'endpoint' },
    )

    if (error) {
        if (error.code === PG_PERMISSION_DENIED) {
            return NextResponse.json(
                { error: 'This browser is already registered to another account' },
                { status: 409 },
            )
        }

        // The code, not the message: a Postgres message can quote the offending
        // row, and that row contains an endpoint and two keys.
        console.error('Failed to store push subscription, code:', error.code)

        return NextResponse.json({ error: 'Could not save the subscription' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request) {
    const supabase = await createClient()
    const {
        data: { user },
    } = await supabase.auth.getUser()

    if (!user) {
        return NextResponse.json({ error: 'Not signed in' }, { status: 401 })
    }

    const parsed = unsubscribeBodySchema.safeParse(await parseBody(request))

    if (!parsed.success) {
        return NextResponse.json({ error: 'Invalid endpoint' }, { status: 400 })
    }

    // Filtered by user_id as well as endpoint. RLS would catch a cross-user
    // delete regardless; the filter is what makes the intent readable here --
    // AGENTS.md multi-user rule 3.
    const { error } = await supabase
        .from('push_subscriptions')
        .delete()
        .eq('endpoint', parsed.data.endpoint)
        .eq('user_id', user.id)

    if (error) {
        console.error('Failed to remove push subscription, code:', error.code)

        return NextResponse.json({ error: 'Could not remove the subscription' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
}
