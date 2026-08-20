import { describe, it, expect } from 'vitest'
import { ARENA_TABS, DEFAULT_ARENA_TAB, parseArenaTab } from './arena-tab'

describe('parseArenaTab', () => {
    it('accepts each of the three tabs', () => {
        for (const tab of ARENA_TABS) {
            expect(parseArenaTab(tab)).toBe(tab)
        }
    })

    it('defaults to this-week', () => {
        expect(DEFAULT_ARENA_TAB).toBe('this-week')
        expect(parseArenaTab(undefined)).toBe('this-week')
    })

    it('falls back on a value that is not a tab', () => {
        expect(parseArenaTab('next-week')).toBe('this-week')
        expect(parseArenaTab('')).toBe('this-week')
    })

    // Next yields an array when a query key repeats: /arena?tab=a&tab=b.
    // An array is never a valid tab, even if one element would be.
    it('falls back on a repeated query key', () => {
        expect(parseArenaTab(['all-time', 'last-week'])).toBe('this-week')
        expect(parseArenaTab(['all-time'])).toBe('this-week')
    })
})
