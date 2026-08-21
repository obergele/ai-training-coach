// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockCreateClient, mockGetUser, mockUpsert, mockFrom } = vi.hoisted(() => ({
    mockCreateClient: vi.fn(),
    mockGetUser: vi.fn(),
    mockUpsert: vi.fn(),
    mockFrom: vi.fn(),
}))

vi.mock('@/utils/supabase/server', () => ({ createClient: mockCreateClient }))

import { POST, DELETE } from './route'

const VALID = {
    endpoint: 'https://fcm.googleapis.com/fcm/send/abc123',
    keys: { p256dh: 'BNcRdreALRFXTkOOUHK1', auth: 'tBHItJI5svbpez7KI4CCXg' },
}

/**
 * A minimal query-builder fake. delete().eq().eq() has to resolve, and the
 * test needs to see BOTH eq calls -- the endpoint one and the user_id one --
 * because filtering by owner as well as by id is AGENTS.md multi-user rule 3.
 */
function stubUser(user: { id: string } | null) {
    const eq = vi.fn()
    const deleteResult = { error: null as { code: string } | null }
    eq.mockImplementation(() => ({ eq, then: undefined, ...deleteResult }))

    const chain = {
        eq: vi.fn((col: string, val: unknown) => {
            eq(col, val)
            return {
                eq: vi.fn((c2: string, v2: unknown) => {
                    eq(c2, v2)
                    return Promise.resolve(deleteResult)
                }),
            }
        }),
    }

    mockGetUser.mockResolvedValue({ data: { user }, error: null })
    mockFrom.mockReturnValue({ upsert: mockUpsert, delete: vi.fn(() => chain) })
    mockCreateClient.mockResolvedValue({ auth: { getUser: mockGetUser }, from: mockFrom })

    return { eq, deleteResult }
}

function post(body: unknown) {
    return POST(
        new Request('http://localhost/api/push/subscribe', {
            method: 'POST',
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
        }),
    )
}

function del(body: unknown) {
    return DELETE(
        new Request('http://localhost/api/push/subscribe', {
            method: 'DELETE',
            body: JSON.stringify(body),
            headers: { 'content-type': 'application/json' },
        }),
    )
}

beforeEach(() => {
    vi.clearAllMocks()
    mockUpsert.mockResolvedValue({ error: null })
})

describe('POST /api/push/subscribe', () => {
    it('rejects an unauthenticated caller with 401', async () => {
        stubUser(null)
        expect((await post(VALID)).status).toBe(401)
        expect(mockUpsert).not.toHaveBeenCalled()
    })

    it('rejects a malformed subscription with 400', async () => {
        stubUser({ id: 'user-1' })
        expect((await post({ endpoint: 'not-a-url' })).status).toBe(400)
        expect(mockUpsert).not.toHaveBeenCalled()
    })

    it('rejects a body that is not JSON at all with 400', async () => {
        stubUser({ id: 'user-1' })
        const response = await POST(
            new Request('http://localhost/api/push/subscribe', { method: 'POST', body: 'not json' }),
        )
        expect(response.status).toBe(400)
    })

    /**
     * The user id comes from the session, never from the body. AGENTS.md
     * multi-user rule 2. A caller who puts someone else's id in the payload
     * gets their own row.
     */
    it('takes user_id from the session and never from the body', async () => {
        stubUser({ id: 'user-1' })
        await post({ ...VALID, user_id: 'someone-else' })

        expect(mockUpsert).toHaveBeenCalledWith(
            {
                user_id: 'user-1',
                endpoint: VALID.endpoint,
                p256dh: VALID.keys.p256dh,
                auth: VALID.keys.auth,
            },
            { onConflict: 'endpoint' },
        )
    })

    it('answers 200 on a successful upsert', async () => {
        stubUser({ id: 'user-1' })
        expect((await post(VALID)).status).toBe(200)
    })

    /**
     * The conflicting row belongs to somebody else, so the UPDATE policy's
     * USING clause refuses it and Postgres answers 42501. A 409 with an honest
     * message, not a 500: nothing is broken, the browser simply already belongs
     * to another account.
     */
    it('answers 409 when the endpoint already belongs to another user', async () => {
        stubUser({ id: 'user-1' })
        mockUpsert.mockResolvedValue({ error: { code: '42501', message: 'row-level security' } })
        expect((await post(VALID)).status).toBe(409)
    })

    it('answers 500 on any other database error', async () => {
        stubUser({ id: 'user-1' })
        mockUpsert.mockResolvedValue({ error: { code: '08006', message: 'connection failure' } })
        expect((await post(VALID)).status).toBe(500)
    })

    // An endpoint is a capability: anyone holding it can push to that device.
    it('never puts the endpoint or a key in a response body', async () => {
        stubUser({ id: 'user-1' })
        mockUpsert.mockResolvedValue({ error: { code: '08006', message: 'connection failure' } })

        const text = await (await post(VALID)).text()

        expect(text).not.toContain(VALID.endpoint)
        expect(text).not.toContain(VALID.keys.auth)
    })
})

describe('DELETE /api/push/subscribe', () => {
    it('rejects an unauthenticated caller with 401', async () => {
        stubUser(null)
        expect((await del({ endpoint: VALID.endpoint })).status).toBe(401)
    })

    it('rejects a missing endpoint with 400', async () => {
        stubUser({ id: 'user-1' })
        expect((await del({})).status).toBe(400)
    })

    /**
     * Filtered by user_id as well as endpoint. RLS would catch a cross-user
     * delete anyway; the filter is what makes the intent readable at the call
     * site, which is AGENTS.md multi-user rule 3.
     */
    it('filters by user_id as well as endpoint', async () => {
        const { eq } = stubUser({ id: 'user-1' })

        expect((await del({ endpoint: VALID.endpoint })).status).toBe(200)
        expect(eq).toHaveBeenCalledWith('endpoint', VALID.endpoint)
        expect(eq).toHaveBeenCalledWith('user_id', 'user-1')
    })
})
