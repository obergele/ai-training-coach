import { describe, it, expect } from 'vitest'
import { NAV_LINKS, isRouteAllowed, navLinksFor } from './tier'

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

    it('denies every API route', () => {
        expect(isRouteAllowed('competitor', '/api/import')).toBe(false)
        expect(isRouteAllowed('competitor', '/api/google/connect')).toBe(false)
    })
})

describe('navLinksFor', () => {
    it('gives a full user every entry', () => {
        expect(navLinksFor('full')).toHaveLength(NAV_LINKS.length)
    })

    it('gives a competitor only Log and History', () => {
        expect(navLinksFor('competitor').map((link) => link.href)).toEqual(['/history', '/log'])
    })
})
