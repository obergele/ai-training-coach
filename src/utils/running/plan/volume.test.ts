import { describe, it, expect } from 'vitest'
import {
    clampEasy, fillEasy, floorHalf, longRunCap, rampFactor, sizeCutbackWeek, sizeProgressingWeek, sizeRaceWeek,
    sizeTaperWeek, treadmillCapKm, volumeInputs,
} from './volume'
import { paceZones } from './vdot'

describe('long run', () => {
    it('grows by min(+1 km, ×1.10), in half kilometres rounded down', () => {
        expect(longRunCap({ reference: 5, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(5.5)
        expect(longRunCap({ reference: 10, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(11)
        expect(longRunCap({ reference: 12, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(13)
        expect(longRunCap({ reference: 7.5, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(8)
    })

    it('stops at the peak long run', () => {
        expect(longRunCap({ reference: 17.5, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(18)
        expect(longRunCap({ reference: 18, peak: 18, environment: 'outdoor', treadmillCapKm: 99 })).toBe(18)
        expect(longRunCap({ reference: 11, peak: 11, environment: 'outdoor', treadmillCapKm: 99 })).toBe(11)
    })

    it('stops at 90 minutes at the slow end of E on the treadmill', () => {
        // VDOT 50: E slow is 352 s/km, so 90 min covers 15.34 km.
        const cap = treadmillCapKm(paceZones(50))
        expect(cap).toBeCloseTo(15.34, 2)
        expect(longRunCap({ reference: 15, peak: 18, environment: 'treadmill', treadmillCapKm: cap })).toBe(15)
        expect(longRunCap({ reference: 15, peak: 18, environment: 'outdoor', treadmillCapKm: cap })).toBe(16)
    })
})

describe('easy run and the weekly ramp', () => {
    it('keeps the easy run between 4 and 10 km', () => {
        expect(clampEasy(2.3)).toBe(4)
        expect(clampEasy(6.74)).toBe(6.5)
        expect(clampEasy(13)).toBe(10)
        expect(fillEasy(25, 9.9, 8)).toBe(7)
    })

    it('allows 1.10, or 1.20 in the week slot 3 is added back', () => {
        expect(rampFactor('2027-03-08')).toBe(1.1)
        expect(rampFactor('2027-03-01')).toBe(1.2)
        expect(rampFactor('2026-12-07')).toBe(1.1)
    })

    it('trims the easy run first, then the long run\'s growth', () => {
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: 24 })).toEqual({ long_km: 9, easy_km: 5 })
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: 22 })).toEqual({ long_km: 8, easy_km: 4 })
    })

    it('stops trimming at the minimum sizes', () => {
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: 18 })).toEqual({ long_km: 8, easy_km: 4 })
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: null, cap: 15 })).toEqual({ long_km: 8, easy_km: null })
    })

    it('does not trim the first generated week', () => {
        expect(sizeProgressingWeek({ qualityKm: 10, long: 9, referenceLong: 8, easy: 7, cap: null })).toEqual({ long_km: 9, easy_km: 7 })
    })
})

describe('cutback, taper and race week', () => {
    it('drops a cutback week to 75% of the previous week', () => {
        expect(sizeCutbackWeek({ previousKm: 30, previousLong: 12, qualityKm: 8.3, summer: true })).toEqual({ long_km: 9, easy_km: 5 })
        expect(sizeCutbackWeek({ previousKm: 20, previousLong: 6, qualityKm: 8.3, summer: false })).toEqual({ long_km: 5, easy_km: null })
    })

    it('holds the half\'s week −1 to 70% of the peak week', () => {
        expect(sizeTaperWeek({ peakKm: 40, peakLong: 17, qualityKm: 7.61, summer: true })).toEqual({ long_km: 11.5, easy_km: 8.5 })
        expect(sizeTaperWeek({ peakKm: 26, peakLong: 13, qualityKm: 7.61, summer: true })).toEqual({ long_km: 6.5, easy_km: 4 })
    })

    it('fits race week\'s other runs into 50% of the peak week, a minute at a time', () => {
        const kmOf = (minutes: number) => Math.round(((minutes * 60) / 323) * 100) / 100
        expect(sizeRaceWeek({ peakKm: 40, summer: true, kmOf })).toEqual({ slot2_min: 30, slot3_min: 30 })
        expect(sizeRaceWeek({ peakKm: 20, summer: true, kmOf })).toEqual({ slot2_min: 29, slot3_min: 24 })
        expect(sizeRaceWeek({ peakKm: 10, summer: true, kmOf })).toEqual({ slot2_min: 25, slot3_min: 20 })
        expect(sizeRaceWeek({ peakKm: 10, summer: false, kmOf })).toEqual({ slot2_min: 26, slot3_min: null })
    })
})

describe('volumeInputs', () => {
    it('averages the last four complete weeks and finds the longest run in 30 days', () => {
        const runs = [
            { date: '2026-10-18', km: 8 },  // the Sunday before the four weeks
            { date: '2026-10-26', km: 10 },
            { date: '2026-11-02', km: 6 },
            { date: '2026-11-08', km: 12.4 },
            { date: '2026-11-15', km: 5.2 },
            { date: '2026-11-17', km: 7 },  // this week: not complete
        ]
        expect(volumeInputs(runs, '2026-11-19')).toEqual({ recent_weekly_km: 8.4, longest_30d_km: 12.4 })
    })

    it('floors the longest run at 5 km', () => {
        expect(volumeInputs([], '2026-11-19')).toEqual({ recent_weekly_km: 0, longest_30d_km: 5 })
        expect(volumeInputs([{ date: '2026-11-10', km: 3.2 }], '2026-11-19')).toEqual({ recent_weekly_km: 0.8, longest_30d_km: 5 })
    })

    it('rounds down to half kilometres', () => {
        expect(floorHalf(7.49)).toBe(7)
        expect(floorHalf(7.5)).toBe(7.5)
        expect(floorHalf(7.4999999999)).toBe(7.5)
    })
})
