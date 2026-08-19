import { describe, it, expect } from 'vitest'
import { NAV_LINKS, navLinksFor } from './nav-links'

describe('navLinksFor', () => {
    it('gives a full user every entry', () => {
        expect(navLinksFor('full')).toHaveLength(NAV_LINKS.length)
    })

    it('gives a competitor only Log and History', () => {
        expect(navLinksFor('competitor').map((link) => link.href)).toEqual(['/history', '/log'])
    })
})
