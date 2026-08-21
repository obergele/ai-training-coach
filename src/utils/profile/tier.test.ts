import { describe, it, expect } from 'vitest'
import { isRouteAllowed } from './tier'

describe('isRouteAllowed - full tier', () => {
    it('allows every route', () => {
        for (const path of ['/log', '/stats', '/plan', '/goals', '/warmup', '/gym', '/workout/home', '/api/import']) {
            expect(isRouteAllowed('full', path)).toBe(true)
        }
    })
})

describe('isRouteAllowed - competitor tier', () => {
    it('allows the logging, history, arena and settings routes', () => {
        for (const path of ['/log', '/history', '/arena', '/settings', '/login', '/signup']) {
            expect(isRouteAllowed('competitor', path)).toBe(true)
        }
    })

    it('allows nested routes under an allowed prefix', () => {
        expect(isRouteAllowed('competitor', '/session/abc-123')).toBe(true)
        expect(isRouteAllowed('competitor', '/arena/last-week')).toBe(true)
    })

    it('does not treat a longer sibling path as nested', () => {
        // A bare startsWith would allow this. It is a different route.
        expect(isRouteAllowed('competitor', '/settings-admin')).toBe(false)
        expect(isRouteAllowed('competitor', '/logbook')).toBe(false)
    })

    it('denies the owner-only pages', () => {
        for (const path of ['/stats', '/plan', '/goals', '/warmup', '/gym', '/workout', '/workout/home']) {
            expect(isRouteAllowed('competitor', path)).toBe(false)
        }
    })

    // Was "denies every API route" until feature 12 (Wave 6). It no longer
    // is: /api/push is on the allow-list, because the competitor tier is
    // half the competition and has to be able to enable notifications.
    it('denies the API routes a competitor has no business calling', () => {
        expect(isRouteAllowed('competitor', '/api/import')).toBe(false)
        expect(isRouteAllowed('competitor', '/api/google/connect')).toBe(false)
    })

    it('lets a competitor reach the push subscribe endpoint', () => {
        expect(isRouteAllowed('competitor', '/api/push/subscribe')).toBe(true)
    })

    // /api/push/send never reaches the middleware at all -- it is excluded
    // from the matcher, because a webhook carries no session cookie -- but
    // the allow-list entry covers the whole prefix, and that is worth
    // pinning rather than leaving to inference.
    it('allows the push prefix as a whole', () => {
        expect(isRouteAllowed('competitor', '/api/push')).toBe(true)
    })

    it('does not allow a neighbour that merely shares the prefix string', () => {
        expect(isRouteAllowed('competitor', '/api/pushover')).toBe(false)
    })
})
