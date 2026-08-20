import { describe, it, expect } from 'vitest'
import { resolveSwipe, SWIPE_THRESHOLD_PX } from './use-swipe'

const COUNT = 3

describe('resolveSwipe', () => {
    it('ignores a drag shorter than the threshold', () => {
        expect(resolveSwipe({ dx: -(SWIPE_THRESHOLD_PX - 1), dy: 0, index: 1, count: COUNT })).toBe(1)
    })

    it('moves forward on a left swipe', () => {
        expect(resolveSwipe({ dx: -80, dy: 0, index: 1, count: COUNT })).toBe(2)
    })

    it('moves back on a right swipe', () => {
        expect(resolveSwipe({ dx: 80, dy: 0, index: 1, count: COUNT })).toBe(0)
    })

    // No wrap-around: a swipe past either end does nothing at all.
    it('does not wrap at the last tab', () => {
        expect(resolveSwipe({ dx: -80, dy: 0, index: 2, count: COUNT })).toBe(2)
    })

    it('does not wrap at the first tab', () => {
        expect(resolveSwipe({ dx: 80, dy: 0, index: 0, count: COUNT })).toBe(0)
    })

    // The dominance check is what stops a vertical page scroll being read as
    // a tab change on a long panel.
    it('ignores a gesture that is mostly vertical', () => {
        expect(resolveSwipe({ dx: -80, dy: 120, index: 1, count: COUNT })).toBe(1)
    })

    it('ignores a perfectly diagonal gesture', () => {
        expect(resolveSwipe({ dx: -80, dy: -80, index: 1, count: COUNT })).toBe(1)
    })
})
