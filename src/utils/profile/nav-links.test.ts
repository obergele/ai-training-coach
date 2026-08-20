import { describe, it, expect } from 'vitest'
import { NAV_LINKS, navLinksFor } from './nav-links'

describe('navLinksFor', () => {
    it('gives a full user every entry', () => {
        expect(navLinksFor('full')).toHaveLength(NAV_LINKS.length)
    })

    // Owner's call on 2026-08-20: the competitor's nav must read
    // History · Log · Arena, left to right. navLinksFor filters while
    // preserving NAV_LINKS order, so this asserts the position too.
    it('gives a competitor History, Log and Arena in that order', () => {
        expect(navLinksFor('competitor').map((link) => link.href)).toEqual([
            '/history',
            '/log',
            '/arena',
        ])
    })
})
