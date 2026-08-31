// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockRpc, mockDelete, mockIn, mockSend, mockCreateClient } = vi.hoisted(() => ({
    mockRpc: vi.fn(),
    mockDelete: vi.fn(),
    mockIn: vi.fn(),
    mockSend: vi.fn(),
    mockCreateClient: vi.fn(),
}))

vi.mock('@supabase/supabase-js', () => ({ createClient: mockCreateClient }))
vi.mock('@/utils/push/send', () => ({ sendToSubscriptions: mockSend }))

import { POST } from './route'

const SECRET = 'test-secret-0123456789abcdef'
const EVENT_ID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301'

const TARGETS = {
    event: {
        id: EVENT_ID,
        competition_id: '3f2504e0-4f89-11d3-9a0c-0305e82c3302',
        actor_slot: 'p2',
        event_type: 'lead_change',
        category: 'TENNIS',
        p1_points: 2,
        p2_points: 3,
        iso_year: 2026,
        iso_week: 34,
        created_at: '2026-08-21T06:00:00Z',
    },
    names: { p1: 'Ada', p2: 'Linus' },
    subscriptions: [{ id: '3f2504e0-4f89-11d3-9a0c-0305e82c3303', endpoint: 'https://fcm.test/one', p256dh: 'p', auth: 'a' }],
}

function send(body: unknown, secret: string | null = SECRET) {
    const headers: Record<string, string> = { 'content-type': 'application/json' }
    if (secret !== null) headers.authorization = `Bearer ${secret}`

    return POST(
        new Request('http://localhost/api/push/send', {
            method: 'POST',
            body: JSON.stringify(body),
            headers,
        }),
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    process.env.PUSH_WEBHOOK_SECRET = SECRET
    process.env.NEXT_PUBLIC_SUPABASE_URL = 'http://localhost:55321'
    process.env.SUPABASE_SECRET_KEY = 'service-role-key'
    mockRpc.mockResolvedValue({ data: TARGETS, error: null })
    mockSend.mockResolvedValue([
        { subscriptionId: TARGETS.subscriptions[0].id, delivered: true, gone: false },
    ])
    mockIn.mockResolvedValue({ error: null })
    mockDelete.mockReturnValue({ in: mockIn })
    mockCreateClient.mockReturnValue({ rpc: mockRpc, from: vi.fn(() => ({ delete: mockDelete })) })
})

describe('POST /api/push/send', () => {
    it('rejects a request with no Authorization header', async () => {
        const response = await send({ event_id: EVENT_ID }, null)

        expect(response.status).toBe(401)
        expect(mockRpc).not.toHaveBeenCalled()
        expect(mockSend).not.toHaveBeenCalled()
    })

    it('rejects a wrong secret of the same length', async () => {
        // Same length as SECRET, differing only in the last byte -- this is
        // the fixture that actually forces secretMatches past the length
        // check and into the real timingSafeEqual comparison.
        expect((await send({ event_id: EVENT_ID }, 'test-secret-0123456789abcdeg')).status).toBe(401)
        expect(mockSend).not.toHaveBeenCalled()
    })

    // A guess of a different length must be indistinguishable from a wrong one
    // and must not throw: timingSafeEqual raises on a length mismatch, which
    // would turn a 401 into a 500 and leak the expected length.
    it('rejects a secret of a different length without throwing', async () => {
        expect((await send({ event_id: EVENT_ID }, 'x')).status).toBe(401)
    })

    it('refuses to run at all when the secret is not configured', async () => {
        delete process.env.PUSH_WEBHOOK_SECRET

        expect((await send({ event_id: EVENT_ID })).status).toBe(500)
        expect(mockSend).not.toHaveBeenCalled()
    })

    it('rejects a body that is not an event id', async () => {
        expect((await send({ nope: true })).status).toBe(400)
        expect(mockRpc).not.toHaveBeenCalled()
    })

    it('looks the event up by id and sends the notification copy', async () => {
        await send({ event_id: EVENT_ID })

        expect(mockRpc).toHaveBeenCalledWith('get_push_targets', { p_event_id: EVENT_ID })
        expect(mockSend).toHaveBeenCalledWith(TARGETS.subscriptions, {
            title: 'Johtoasema vaihtunut',
            body: 'Linus kävi treenaamassa, kun sä vaan laiskottelet (2-3).',
            url: '/arena?tab=this-week&celebrate=opponent',
            tag: 'arena-competition',
        })
    })

    // A forged body cannot state a score: the schema has nowhere to put one,
    // and everything rendered is re-read under the id.
    it('ignores any score smuggled into the webhook body', async () => {
        await send({ event_id: EVENT_ID, p1_points: 99, p2_points: 0 })

        expect(mockSend.mock.calls[0][1].body).toContain('(2-3)')
    })

    it('falls back to PLAYER for an unnamed player, never to an email', async () => {
        mockRpc.mockResolvedValue({ data: { ...TARGETS, names: { p1: 'Ada', p2: '' } }, error: null })

        await send({ event_id: EVENT_ID })

        expect(mockSend.mock.calls[0][1].body).toContain('PLAYER')
    })

    // Every one of these is a normal state. A webhook that sees a non-2xx
    // retries something that was never broken.
    it('answers 200 with zero sent when the opponent has no devices', async () => {
        mockRpc.mockResolvedValue({ data: { ...TARGETS, subscriptions: [] }, error: null })
        mockSend.mockResolvedValue([])

        const response = await send({ event_id: EVENT_ID })

        expect(response.status).toBe(200)
        await expect(response.json()).resolves.toEqual({ sent: 0 })
    })

    it('answers 200 when the event no longer exists', async () => {
        mockRpc.mockResolvedValue({ data: null, error: null })

        expect((await send({ event_id: EVENT_ID })).status).toBe(200)
        expect(mockSend).not.toHaveBeenCalled()
    })

    it('deletes a subscription the push service reported gone', async () => {
        mockSend.mockResolvedValue([
            { subscriptionId: TARGETS.subscriptions[0].id, delivered: false, gone: true },
        ])

        await send({ event_id: EVENT_ID })

        expect(mockIn).toHaveBeenCalledWith('id', [TARGETS.subscriptions[0].id])
    })

    it('does not delete a subscription that merely failed transiently', async () => {
        mockSend.mockResolvedValue([
            { subscriptionId: TARGETS.subscriptions[0].id, delivered: false, gone: false },
        ])

        await send({ event_id: EVENT_ID })

        expect(mockDelete).not.toHaveBeenCalled()
    })

    it('never puts an endpoint or a subscription id in the response', async () => {
        const text = await (await send({ event_id: EVENT_ID })).text()

        expect(text).not.toContain('fcm.test')
        expect(text).not.toContain(TARGETS.subscriptions[0].id)
    })
})
