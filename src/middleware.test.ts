// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from 'vitest'

const { mockUpdateSession, mockMaybeSingle } = vi.hoisted(() => ({
    mockUpdateSession: vi.fn(),
    mockMaybeSingle: vi.fn(),
}))

vi.mock('@/utils/supabase/middleware', () => ({ updateSession: mockUpdateSession }))

import { NextRequest, NextResponse } from 'next/server'
import { middleware, config } from './middleware'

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

        const result = await middleware(new NextRequest('http://localhost/api/google/connect'))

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

/**
 * The matcher is an exported value, so its regex is an ordinary thing a test
 * can evaluate. The suite above mocks updateSession and exercises the
 * handler, which never sees an excluded path at all -- so without this the
 * exclusions are unasserted, and a future edit narrowing the pattern would
 * silently kill every push notification.
 */
describe('middleware matcher', () => {
    /**
     * ANCHORED. Next.js applies a matcher to the WHOLE pathname, but
     * `new RegExp(src).test(p)` searches anywhere in the string -- which
     * reports '/api/push/send' as matched, because the search succeeds at
     * offset 4 on '/push/send'. Unanchored, this helper would say the
     * exclusion is broken when it is fine, and mask a real break just as
     * easily.
     */
    const matches = (pathname: string) =>
        new RegExp('^' + config.matcher[0] + '$').test(pathname)

    // The webhook one is load-bearing: a Postgres-originated request has no
    // session cookie, so if the middleware sees it at all, updateSession()
    // redirects it to /login and the push is lost with no error anywhere.
    it('does not run on the push webhook, the service worker or the manifest', () => {
        expect(matches('/api/push/send')).toBe(false)
        expect(matches('/sw.js')).toBe(false)
        expect(matches('/manifest.json')).toBe(false)
    })

    // The subscribe route IS session-authenticated and must still go through
    // the middleware, or an unauthenticated caller reaches the handler.
    it('still runs on the subscribe route', () => {
        expect(matches('/api/push/subscribe')).toBe(true)
    })

    it('still runs on ordinary pages', () => {
        expect(matches('/arena')).toBe(true)
        expect(matches('/settings')).toBe(true)
    })

    /**
     * The dot before the extension group must stay LITERAL, which is why the
     * matcher writes it doubled. A single backslash inside a single-quoted JS
     * string is not a recognised escape, so the parser drops it and the regex
     * gets a bare dot matching ANY character -- '/reportXpng' would then count
     * as a static asset and skip the middleware entirely.
     *
     * Checked both ways against Node before being written down: with the
     * doubled backslash the second line is true, with a single one it is
     * false. That second line is the assertion that discriminates.
     */
    it('excludes real image extensions but not a wildcard match', () => {
        expect(matches('/photo.png')).toBe(false)
        expect(matches('/photoXpng')).toBe(true)
    })
})
