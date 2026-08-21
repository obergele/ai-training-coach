import webpush from 'web-push'
import type { PushPayload, PushTargets } from './types'

/**
 * The only file in this repository that imports `web-push`.
 *
 * Keeping the import behind one function is what lets the send route be tested
 * without a real push service and without mocking a dependency it does not
 * name. It is also the seam where a switch away from web-push would happen,
 * though nothing suggests one.
 *
 * NOTHING here is logged. An endpoint is a capability -- anyone holding it can
 * push to that device -- and the payload carries the opponent's display name
 * and the score. A failure reports a subscription id and a status code, which
 * is enough to find the row and nothing more.
 */

export type PushSubscriptionRow = PushTargets['subscriptions'][number]

export type SendOutcome = {
    subscriptionId: string
    delivered: boolean
    /**
     * The push service says this endpoint is permanently dead -- 404 Not Found
     * or 410 Gone. The caller deletes the row.
     *
     * Deliberately narrow. A 500, a timeout or a socket error is the push
     * service having a bad minute, and deleting a row for it would lose a
     * working device to somebody else's outage.
     */
    gone: boolean
}

/** The two statuses that mean "this endpoint will never work again". */
const GONE_STATUSES = new Set([404, 410])

/**
 * Read from the environment on every call rather than cached at module scope.
 * The cost is three property reads; the benefit is that the function has no
 * hidden state, so tests need no vi.resetModules() dance and a key rotated
 * between requests takes effect on the next one.
 */
function configureVapid(): void {
    const subject = process.env.VAPID_SUBJECT
    const publicKey = process.env.VAPID_PUBLIC_KEY
    const privateKey = process.env.VAPID_PRIVATE_KEY

    const missing = [
        subject ? null : 'VAPID_SUBJECT',
        publicKey ? null : 'VAPID_PUBLIC_KEY',
        privateKey ? null : 'VAPID_PRIVATE_KEY',
    ].filter(Boolean)

    if (missing.length > 0) {
        // Names only. Never the values, and never a partial value: this message
        // reaches a server log.
        throw new Error(`VAPID configuration is incomplete, missing: ${missing.join(', ')}`)
    }

    webpush.setVapidDetails(subject!, publicKey!, privateKey!)
}

/**
 * web-push attaches `statusCode` to its WebPushError. Anything else is a
 * network-level throw with no status, which is transient by definition.
 */
function statusCodeOf(error: unknown): number | null {
    if (typeof error === 'object' && error !== null && 'statusCode' in error) {
        const status = (error as { statusCode: unknown }).statusCode

        return typeof status === 'number' ? status : null
    }

    return null
}

export async function sendToSubscriptions(
    subscriptions: PushSubscriptionRow[],
    payload: PushPayload,
): Promise<SendOutcome[]> {
    if (subscriptions.length === 0) return []

    configureVapid()

    const body = JSON.stringify(payload)

    /**
     * All at once, not one after another. Two devices are the realistic maximum
     * today and the push service is a network hop away; serialising them would
     * add a round trip to the webhook's budget for no benefit.
     *
     * Every branch RESOLVES -- none rejects -- so one dead device cannot cost
     * the other its notification, and the caller always gets one outcome per
     * subscription, in the order it passed them.
     */
    return Promise.all(
        subscriptions.map(async (subscription): Promise<SendOutcome> => {
            try {
                await webpush.sendNotification(
                    {
                        endpoint: subscription.endpoint,
                        keys: { p256dh: subscription.p256dh, auth: subscription.auth },
                    },
                    body,
                )

                return { subscriptionId: subscription.id, delivered: true, gone: false }
            } catch (error) {
                const status = statusCodeOf(error)

                return {
                    subscriptionId: subscription.id,
                    delivered: false,
                    gone: status !== null && GONE_STATUSES.has(status),
                }
            }
        }),
    )
}
