import { describe, it, expect } from 'vitest'
import { isFreshReadiness } from './freshness'
import { CLOCK } from './__fixtures__/fixtures'

// The spike only observed the synced branch (spikes/2026-09-29 §4), so the
// stale and absent branches here are constructed, as that note requires.
describe('isFreshReadiness', () => {
    it('is fresh when last night ended this morning, local time', () => {
        expect(isFreshReadiness('2026-10-06T03:15:00Z', CLOCK)).toBe(true) // 06:15 Helsinki
    })

    it('judges the date in the profile timezone, not UTC', () => {
        expect(isFreshReadiness('2026-10-05T21:30:00Z', CLOCK)).toBe(true) // 00:30 on the 6th in Helsinki
    })

    it('is stale when the latest sleep ended yesterday', () => {
        expect(isFreshReadiness('2026-10-05T03:15:00Z', CLOCK)).toBe(false)
    })

    it('is stale when there is no sleep record, or an unreadable one', () => {
        expect(isFreshReadiness(null, CLOCK)).toBe(false)
        expect(isFreshReadiness(undefined, CLOCK)).toBe(false)
        expect(isFreshReadiness('not a date', CLOCK)).toBe(false)
    })
})
