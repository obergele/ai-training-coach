import { describe, it, expect } from 'vitest'
import { isCompletedToday } from './daily'

const now = new Date('2026-07-17T12:00:00.000Z')

describe('isCompletedToday', () => {
    it('returns false for null', () => {
        expect(isCompletedToday(null, now)).toBe(false)
    })

    it('returns true for a timestamp on the same UTC date', () => {
        expect(isCompletedToday('2026-07-17T08:30:00.000Z', now)).toBe(true)
    })

    it('returns false for a timestamp on the previous UTC date', () => {
        expect(isCompletedToday('2026-07-16T23:59:59.999Z', now)).toBe(false)
    })

    it('treats UTC midnight as the start of the new day', () => {
        expect(isCompletedToday('2026-07-17T00:00:00.000Z', now)).toBe(true)
    })

    it('compares UTC dates even when now is near the end of the day', () => {
        const lateNow = new Date('2026-07-17T23:59:59.000Z')
        expect(isCompletedToday('2026-07-17T00:00:01.000Z', lateNow)).toBe(true)
        expect(isCompletedToday('2026-07-18T00:00:00.000Z', lateNow)).toBe(false)
    })
})
