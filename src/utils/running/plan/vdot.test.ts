import { describe, it, expect } from 'vitest'
import {
    detrainingFactor, easyMidPace, isDetrainingGap, paceAt, paceZones, predictSeconds, roundVdot, vdotFromResult,
} from './vdot'

/** Daniels' published race times (Running Formula, VDOT table) for VDOT 40, 50 and 60. */
const DANIELS_RACES = [
    { vdot: 40, d5k: 1448, d10k: 3003, half: 6659 },
    { vdot: 50, d5k: 1197, d10k: 2481, half: 5495 },
    { vdot: 60, d5k: 1023, d10k: 2122, half: 4689 },
]

/** Daniels' published T and I paces, seconds per km. */
const DANIELS_PACES = [
    { vdot: 40, T: 306, I: 275 },
    { vdot: 50, T: 255, I: 230 },
    { vdot: 60, T: 220, I: 200 },
]

describe('vdotFromResult', () => {
    it.each(DANIELS_RACES)('gives VDOT $vdot for Daniels\' race times at that VDOT', ({ vdot, d5k, d10k, half }) => {
        expect(roundVdot(vdotFromResult(5000, d5k))).toBeCloseTo(vdot, 0)
        expect(roundVdot(vdotFromResult(10000, d10k))).toBeCloseTo(vdot, 0)
        expect(roundVdot(vdotFromResult(21097.5, half))).toBeCloseTo(vdot, 0)
    })

    it('rounds to one decimal', () => {
        expect(roundVdot(vdotFromResult(5000, 1350))).toBe(43.4)
        expect(roundVdot(vdotFromResult(5000, 1197))).toBe(50)
    })
})

describe('paces', () => {
    it.each(DANIELS_PACES)('matches Daniels\' T and I paces for VDOT $vdot within 3 s/km', ({ vdot, T, I }) => {
        const zones = paceZones(vdot)
        expect(Math.abs(zones.T[0] - T)).toBeLessThanOrEqual(3)
        expect(Math.abs(zones.I[0] - I)).toBeLessThanOrEqual(3)
    })

    it('gives each zone as [fast, slow] from its fractions of VDOT', () => {
        expect(paceZones(50)).toEqual({ E: [294, 352], T: [255, 268], I: [230, 236] })
        expect(paceZones(40)).toEqual({ E: [351, 419], T: [306, 320], I: [276, 283] })
    })

    it('is faster at a higher fraction', () => {
        expect(paceAt(50, 0.88)).toBeLessThan(paceAt(50, 0.83))
    })

    it('takes the middle of E as the easy pace for estimates', () => {
        expect(easyMidPace(paceZones(50))).toBe(323)
        expect(easyMidPace(paceZones(40))).toBe(385)
    })
})

describe('predictSeconds', () => {
    it.each(DANIELS_RACES)('predicts Daniels\' times at VDOT $vdot within 5 s', ({ vdot, d5k, d10k, half }) => {
        expect(Math.abs(predictSeconds(vdot, 5000) - d5k)).toBeLessThanOrEqual(5)
        expect(Math.abs(predictSeconds(vdot, 10000) - d10k)).toBeLessThanOrEqual(5)
        expect(Math.abs(predictSeconds(vdot, 21097.5) - half)).toBeLessThanOrEqual(5)
    })

    it('solves to within 1 s of the VDOT it was asked for', () => {
        const t = predictSeconds(45, 10000)
        expect(t).toBe(2713)
        expect(vdotFromResult(10000, t + 1)).toBeLessThan(45)
        expect(vdotFromResult(10000, t - 1)).toBeGreaterThan(45)
    })
})

describe('detraining', () => {
    it('uses Daniels\' factors at the table\'s points', () => {
        expect(detrainingFactor(5)).toBe(1)
        expect(detrainingFactor(14)).toBe(0.973)
        expect(detrainingFactor(28)).toBe(0.931)
        expect(detrainingFactor(72)).toBe(0.8)
    })

    it('interpolates linearly between points and is flat outside them', () => {
        expect(detrainingFactor(3)).toBe(1)
        expect(detrainingFactor(10)).toBeCloseTo(0.985, 10)
        expect(detrainingFactor(20)).toBeCloseTo(0.955, 10)
        expect(detrainingFactor(50)).toBeCloseTo(0.8655, 10)
        expect(detrainingFactor(100)).toBe(0.8)
    })

    it('starts at a gap of 10 days', () => {
        expect(isDetrainingGap(9)).toBe(false)
        expect(isDetrainingGap(10)).toBe(true)
    })
})
