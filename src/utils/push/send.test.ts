import { describe, it, expect, vi, beforeEach } from 'vitest'

const sendNotification = vi.fn()
const setVapidDetails = vi.fn()

vi.mock('web-push', () => ({
    default: {
        sendNotification: (...args: unknown[]) => sendNotification(...args),
        setVapidDetails: (...args: unknown[]) => setVapidDetails(...args),
    },
}))

import { sendToSubscriptions } from './send'
import type { PushPayload } from './types'

const PAYLOAD: PushPayload = {
    title: 'Johtoasema vaihtunut',
    body: 'Linus kävi treenaamassa, kun sä vaan laiskottelet (2-3).',
    url: '/arena?tab=this-week&celebrate=opponent',
    tag: 'arena-competition',
}

const SUBS = [
    { id: 'sub-1', endpoint: 'https://fcm.test/one', p256dh: 'p1', auth: 'a1' },
    { id: 'sub-2', endpoint: 'https://fcm.test/two', p256dh: 'p2', auth: 'a2' },
]

beforeEach(() => {
    vi.clearAllMocks()
    process.env.VAPID_SUBJECT = 'mailto:test@example.test'
    process.env.VAPID_PUBLIC_KEY = 'public-key'
    process.env.VAPID_PRIVATE_KEY = 'private-key'
})

describe('sendToSubscriptions', () => {
    it('sends to every subscription and reports each delivered', async () => {
        sendNotification.mockResolvedValue({ statusCode: 201 })

        const outcomes = await sendToSubscriptions(SUBS, PAYLOAD)

        expect(sendNotification).toHaveBeenCalledTimes(2)
        expect(outcomes).toEqual([
            { subscriptionId: 'sub-1', delivered: true, gone: false },
            { subscriptionId: 'sub-2', delivered: true, gone: false },
        ])
    })

    it('passes the subscription in the shape web-push expects', async () => {
        sendNotification.mockResolvedValue({ statusCode: 201 })

        await sendToSubscriptions([SUBS[0]], PAYLOAD)

        expect(sendNotification).toHaveBeenCalledWith(
            { endpoint: 'https://fcm.test/one', keys: { p256dh: 'p1', auth: 'a1' } },
            JSON.stringify(PAYLOAD),
        )
    })

    it('marks a 410 as gone so the caller can delete the row', async () => {
        sendNotification.mockRejectedValue(Object.assign(new Error('Gone'), { statusCode: 410 }))

        const [outcome] = await sendToSubscriptions([SUBS[0]], PAYLOAD)

        expect(outcome).toEqual({ subscriptionId: 'sub-1', delivered: false, gone: true })
    })

    it('marks a 404 as gone too', async () => {
        sendNotification.mockRejectedValue(Object.assign(new Error('Not Found'), { statusCode: 404 }))

        const [outcome] = await sendToSubscriptions([SUBS[0]], PAYLOAD)

        expect(outcome.gone).toBe(true)
    })

    // A 500 is the push service having a bad minute. Deleting the row would
    // lose a working device to somebody else's outage.
    it('does not mark a 500 as gone', async () => {
        sendNotification.mockRejectedValue(Object.assign(new Error('Server Error'), { statusCode: 500 }))

        const [outcome] = await sendToSubscriptions([SUBS[0]], PAYLOAD)

        expect(outcome).toEqual({ subscriptionId: 'sub-1', delivered: false, gone: false })
    })

    // A network-level throw carries no statusCode at all, and is transient by
    // definition. It must not be mistaken for a dead endpoint.
    it('does not mark a statusless network error as gone', async () => {
        sendNotification.mockRejectedValue(new Error('socket hang up'))

        const [outcome] = await sendToSubscriptions([SUBS[0]], PAYLOAD)

        expect(outcome.gone).toBe(false)
    })

    it('keeps sending after one subscription fails', async () => {
        sendNotification
            .mockRejectedValueOnce(Object.assign(new Error('Gone'), { statusCode: 410 }))
            .mockResolvedValueOnce({ statusCode: 201 })

        const outcomes = await sendToSubscriptions(SUBS, PAYLOAD)

        expect(outcomes[0].gone).toBe(true)
        expect(outcomes[1].delivered).toBe(true)
    })

    it('returns an empty array without calling web-push when there are no subscriptions', async () => {
        const outcomes = await sendToSubscriptions([], PAYLOAD)

        expect(outcomes).toEqual([])
        expect(sendNotification).not.toHaveBeenCalled()
    })

    it('throws when the VAPID keys are not configured', async () => {
        delete process.env.VAPID_PRIVATE_KEY

        await expect(sendToSubscriptions(SUBS, PAYLOAD)).rejects.toThrow(/VAPID/)
    })

    // The message reaches a server log. It may name the variables; it must
    // never carry their values.
    it('names the missing variables without printing any value', async () => {
        process.env.VAPID_PRIVATE_KEY = 'super-secret-signing-key'
        delete process.env.VAPID_SUBJECT

        const error = await sendToSubscriptions(SUBS, PAYLOAD).catch((e: Error) => e)

        expect((error as Error).message).toContain('VAPID_SUBJECT')
        expect((error as Error).message).not.toContain('super-secret-signing-key')
    })
})
