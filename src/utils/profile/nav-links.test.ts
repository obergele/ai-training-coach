import { describe, it, expect } from 'vitest'
import { NAV_LINKS, navLinksFor } from './nav-links'

describe('navLinksFor', () => {
    it('gives a full user every entry', () => {
        expect(navLinksFor('full')).toHaveLength(NAV_LINKS.length)
    })

    // Owner's call on 2026-10-31: Warmup moves under Workout and the nav
    // reads History · Goals · Arena · Log · Plan · Workout · Stats.
    it('gives a full user the tabs in the owner-chosen order', () => {
        expect(navLinksFor('full').map((link) => link.href)).toEqual([
            '/history',
            '/goals',
            '/arena',
            '/log',
            '/plan',
            '/workout',
            '/stats',
        ])
    })

    // navLinksFor filters while preserving NAV_LINKS order, so the competitor
    // reads History · Arena · Log. The owner accepted that change from the
    // earlier History · Log · Arena on 2026-10-31.
    it('gives a competitor History, Arena and Log in that order', () => {
        expect(navLinksFor('competitor').map((link) => link.href)).toEqual([
            '/history',
            '/arena',
            '/log',
        ])
    })
})
