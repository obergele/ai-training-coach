import { describe, it, expect } from 'vitest'
import { isCorrected, runDistanceKm } from './distance'

describe('runDistanceKm (spec §7.2)', () => {
    it('prefers the belt distance, then Garmin\'s, coercing NUMERIC strings', () => {
        expect(runDistanceKm({ distance_km: '7.30', belt_distance_km: '8.12' })).toBe(8.12)
        expect(runDistanceKm({ distance_km: 7.3, belt_distance_km: null })).toBe(7.3)
        expect(runDistanceKm({ distance_km: null })).toBeNull()
    })

    it('calls a run corrected only when its belt distance is set', () => {
        expect(isCorrected({ belt_distance_km: 8.12 })).toBe(true)
        expect(isCorrected({ belt_distance_km: null })).toBe(false)
        expect(isCorrected({})).toBe(false)
    })
})
