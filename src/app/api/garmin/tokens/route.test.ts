import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const authenticateBearer = vi.fn()
const requireFullTier = vi.fn()
const connect = vi.fn()

vi.mock('@/utils/supabase/bearer', () => ({
    authenticateBearer: (...args: unknown[]) => authenticateBearer(...args),
    requireFullTier: (...args: unknown[]) => requireFullTier(...args),
}))
vi.mock('@/utils/garmin/token-store', () => ({
    SupabaseTokenStore: class {
        connect = connect
    },
}))

import { POST } from './route'

const goodBody = { di_token: 'tok-secret-7f3a', di_refresh_token: 'refresh-secret-9c1d', di_client_id: 'client-secret-42' }

function post(body: unknown) {
    return POST(new Request('http://x/api/garmin/tokens', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify(body),
    }))
}

beforeEach(() => {
    authenticateBearer.mockReset()
    requireFullTier.mockReset()
    connect.mockReset()
    authenticateBearer.mockResolvedValue({ supabase: {}, user: { id: 'user-1' } })
    requireFullTier.mockResolvedValue(true)
    connect.mockResolvedValue(undefined)
})

describe('POST /api/garmin/tokens', () => {
    it('returns the 401 the authenticator produced', async () => {
        authenticateBearer.mockResolvedValue(NextResponse.json({ error: 'Not signed in' }, { status: 401 }))
        const res = await post(goodBody)
        expect(res.status).toBe(401)
        expect(connect).not.toHaveBeenCalled()
    })

    it('answers 403 for a competitor', async () => {
        requireFullTier.mockResolvedValue(false)
        const res = await post(goodBody)
        expect(res.status).toBe(403)
        expect(connect).not.toHaveBeenCalled()
    })

    it('answers 400 for a body missing a DI field, without echoing it', async () => {
        const res = await post({ di_token: 'tok-secret-7f3a' })
        expect(res.status).toBe(400)
        expect(JSON.stringify(await res.json())).not.toContain('tok-secret-7f3a')
    })

    it('stores the tokens and answers 200', async () => {
        const res = await post(goodBody)
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ ok: true })
        expect(connect).toHaveBeenCalledWith(goodBody)
    })

    it('answers 500 when the store throws, without the token in the body', async () => {
        connect.mockRejectedValue(new Error('garmin_credentials connect failed: 42501'))
        const res = await post(goodBody)
        expect(res.status).toBe(500)
        const text = JSON.stringify(await res.json())
        expect(text).not.toContain('tok-secret-7f3a')
        expect(text).not.toContain('refresh-secret-9c1d')
    })
})
