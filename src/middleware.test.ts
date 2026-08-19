// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockUpdateSession, mockMaybeSingle } = vi.hoisted(() => ({
    mockUpdateSession: vi.fn(),
    mockMaybeSingle: vi.fn(),
}))

vi.mock('@/utils/supabase/middleware', () => ({ updateSession: mockUpdateSession }))

import { NextRequest, NextResponse } from 'next/server'
import { middleware } from './middleware'

function stubSession(tier: 'full' | 'competitor' | null, user: { id: string } | null = { id: 'user-1' }) {
    mockMaybeSingle.mockResolvedValue({ data: tier ? { tier } : null, error: null })
    const supabase = {
        from: vi.fn(() => ({
            select: vi.fn(() => ({
                eq: vi.fn(() => ({ maybeSingle: mockMaybeSingle })),
            })),
        })),
    }
    const response = NextResponse.next()
    mockUpdateSession.mockResolvedValue({ response, user, supabase })
    return { response, supabase }
}

beforeEach(() => {
    vi.clearAllMocks()
})

describe('middleware tier gate', () => {
    it('redirects a competitor away from an owner-only page', async () => {
        stubSession('competitor')

        const result = await middleware(new NextRequest('http://localhost/stats'))

        expect(result.status).toBe(307)
        expect(result.headers.get('location')).toBe('http://localhost/log')
    })

    it('answers a blocked API route with JSON 403, not a redirect', async () => {
        stubSession('competitor')

        const result = await middleware(new NextRequest('http://localhost/api/import'))

        expect(result.status).toBe(403)
        expect(result.headers.get('content-type')).toContain('application/json')
        await expect(result.json()).resolves.toEqual({ error: 'Forbidden' })
    })

    it('lets a full user through to an owner-only page', async () => {
        const { response } = stubSession('full')

        const result = await middleware(new NextRequest('http://localhost/stats'))

        expect(result).toBe(response)
    })

    it('treats a missing profile row as a competitor', async () => {
        stubSession(null)

        const result = await middleware(new NextRequest('http://localhost/goals'))

        expect(result.status).toBe(307)
    })

    it('does not read the database for a route every tier may reach', async () => {
        const { response, supabase } = stubSession('competitor')

        const result = await middleware(new NextRequest('http://localhost/log'))

        expect(result).toBe(response)
        expect(supabase.from).not.toHaveBeenCalled()
    })

    it('leaves a logged-out request to the session helper', async () => {
        const { response, supabase } = stubSession('competitor', null)

        const result = await middleware(new NextRequest('http://localhost/stats'))

        expect(result).toBe(response)
        expect(supabase.from).not.toHaveBeenCalled()
    })
})
