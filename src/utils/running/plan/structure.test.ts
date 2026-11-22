import { describe, it, expect } from 'vitest'
import {
    easyStructure, estimate, goalPaceOf, longFinishKm, longStructure, qualityStructure, raceStructure, timeTrialStructure,
    type StructureContext,
} from './structure'
import { buildZones } from './zones'

const zones = buildZones(50, { max: 190, rest: 50, lthr: 172 })
const outdoor: StructureContext = { zones, environment: 'outdoor', vdot: 50, goalPace: 270 }
const treadmill: StructureContext = { ...outdoor, environment: 'treadmill' }
const noHr: StructureContext = { ...outdoor, zones: buildZones(50, { max: null, rest: null, lthr: null }) }

describe('qualityStructure', () => {
    it('steers 4×4 outdoors by its HR band with Daniels\' I pace as the guide', () => {
        expect(qualityStructure('intervals_4x4', outdoor)).toEqual({
            segments: [
                { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 153 }] },
                {
                    label: 'Main', repeat: 4, steps: [
                        { kind: 'work', seconds: 240, hr_range: [170, 180], pace_s_per_km: [230, 230] },
                        { kind: 'recover', seconds: 180 },
                    ],
                },
                { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 153 }] },
            ],
        })
    })

    it('gives the treadmill a 1% incline, a starting belt speed and a jog speed', () => {
        expect(qualityStructure('intervals_4x4', treadmill).segments[1]).toEqual({
            label: 'Main', repeat: 4, steps: [
                { kind: 'work', seconds: 240, incline_pct: 1, hr_range: [170, 180], speed_kmh: 15.7 },
                { kind: 'recover', seconds: 180, speed_kmh: 10.2, incline_pct: 1 },
            ],
        })
    })

    it('steers the 3×10 family by the sub-threshold band with a 2 min jog', () => {
        expect(qualityStructure('tempo_3x10', outdoor).segments[1]).toEqual({
            label: 'Main', repeat: 3, steps: [
                { kind: 'work', seconds: 600, hr_range: [158, 167], pace_s_per_km: [255, 255] },
                { kind: 'recover', seconds: 120 },
            ],
        })
    })

    it('falls back to the T and I pace ranges without HR', () => {
        expect(qualityStructure('tempo_3x10', noHr).segments[1].steps[0]).toEqual({ kind: 'work', seconds: 600, pace_s_per_km: [255, 268] })
        expect(qualityStructure('intervals_4x4', noHr).segments[1].steps[0]).toEqual({ kind: 'work', seconds: 240, pace_s_per_km: [230, 236] })
        expect(qualityStructure('tempo_3x10', noHr).segments[0].steps[0]).toEqual({ kind: 'warmup', distance_m: 2000, pace_s_per_km: [294, 352] })
    })

    it('steers race pace by the goal pace, as a belt speed on the treadmill', () => {
        expect(qualityStructure('rp_half_2x3k', outdoor).segments[1]).toEqual({
            label: 'Main', repeat: 2, steps: [
                { kind: 'work', distance_m: 3000, pace_s_per_km: [270, 270] },
                { kind: 'recover', seconds: 180 },
            ],
        })
        expect(qualityStructure('rp_half_2x3k', treadmill).segments[1].steps[0])
            .toEqual({ kind: 'work', distance_m: 3000, speed_kmh: 13.3, incline_pct: 1 })
    })

    it('refuses race pace without a goal pace', () => {
        expect(() => qualityStructure('rp_5k_5x1k', { ...outdoor, goalPace: null })).toThrow('needs a goal pace')
    })
})

describe('the other structures', () => {
    it('adds 6 × 20 s strides after an easy run', () => {
        expect(easyStructure({ km: 6 }, 6, outdoor)).toEqual({
            segments: [
                { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 153, pace_s_per_km: [294, 352] }] },
                { label: 'Strides', repeat: 6, steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
            ],
        })
    })

    it('steers treadmill easy running by the HR cap only', () => {
        expect(easyStructure({ minutes: 30 }, 0, treadmill)).toEqual({
            segments: [{ label: 'Main', steps: [{ kind: 'steady', seconds: 1800, incline_pct: 1, hr_max: 153 }] }],
        })
    })

    it('runs a long finish\'s last kilometres at goal pace', () => {
        expect(longStructure(14, 3, outdoor)).toEqual({
            segments: [{
                label: 'Main', steps: [
                    { kind: 'steady', distance_m: 11000, hr_max: 153, pace_s_per_km: [294, 352] },
                    { kind: 'work', distance_m: 3000, pace_s_per_km: [270, 270] },
                ],
            }],
        })
        expect(longStructure(12, 0, outdoor).segments[0].steps).toHaveLength(1)
    })

    it('targets the 5K pace predicted at today\'s VDOT in a time trial', () => {
        expect(timeTrialStructure(outdoor).segments[1]).toEqual({ label: 'Main', steps: [{ kind: 'work', distance_m: 5000, pace_s_per_km: [239, 239] }] })
        expect(timeTrialStructure(treadmill).segments[1].steps[0]).toEqual({ kind: 'work', distance_m: 5000, speed_kmh: 15.1, incline_pct: 1 })
    })

    it('makes the race its distance at goal pace', () => {
        expect(raceStructure('half', 270)).toEqual({
            segments: [{ label: 'Main', steps: [{ kind: 'work', distance_m: 21097.5, pace_s_per_km: [270, 270] }] }],
        })
        expect(goalPaceOf('half', 5700)).toBe(270)
        expect(goalPaceOf('10k', 2600)).toBe(260)
    })
})

describe('estimate', () => {
    it('sizes quality runs from their steps', () => {
        expect(estimate(qualityStructure('tempo_3x10', outdoor), zones)).toEqual({ distance_km: 11.67, est_minutes: 55 })
        expect(estimate(qualityStructure('intervals_4x4', outdoor), zones)).toEqual({ distance_km: 9.9, est_minutes: 47 })
        expect(estimate(qualityStructure('intervals_4x4', treadmill), zones)).toEqual({ distance_km: 9.73, est_minutes: 47 })
        expect(estimate(timeTrialStructure(outdoor), zones)).toEqual({ distance_km: 8.5, est_minutes: 39 })
    })

    it('counts strides as time but not distance', () => {
        expect(estimate(easyStructure({ km: 6 }, 6, outdoor), zones)).toEqual({ distance_km: 6, est_minutes: 38 })
    })

    it('converts minutes to kilometres at the middle of E', () => {
        expect(estimate(easyStructure({ minutes: 30 }, 4, outdoor), zones)).toEqual({ distance_km: 5.57, est_minutes: 34 })
        expect(estimate(longStructure(14, 3, outdoor), zones)).toEqual({ distance_km: 14, est_minutes: 73 })
    })
})

describe('the treadmill with no HR known', () => {
    const treadmillNoHr: StructureContext = { ...noHr, environment: 'treadmill' }

    it('steers 3×10 and 4×4 work steps by belt speed, with no HR band or pace range', () => {
        const tempo = qualityStructure('tempo_3x10', treadmillNoHr).segments[1].steps[0]
        const intervals = qualityStructure('intervals_4x4', treadmillNoHr).segments[1].steps[0]
        expect(tempo).toEqual({ kind: 'work', seconds: 600, incline_pct: 1, speed_kmh: 14.1 })
        expect(intervals).toEqual({ kind: 'work', seconds: 240, incline_pct: 1, speed_kmh: 15.7 })
    })

    it('sizes a belt-speed work step by its own pace, as when HR is known', () => {
        expect(estimate(qualityStructure('intervals_4x4', treadmillNoHr), noHr.zones))
            .toEqual(estimate(qualityStructure('intervals_4x4', treadmill), zones))
    })
})

describe('longFinishKm (Wave 4 W12)', () => {
    it('gives the finish asked for when it is at most half the run', () => {
        expect(longFinishKm(14, 3)).toBe(3)
        expect(longFinishKm(10, 5)).toBe(5)
    })

    it('steps down to the largest catalogue step that fits half the run', () => {
        expect(longFinishKm(9, 5)).toBe(3)
        expect(longFinishKm(7, 5)).toBe(3)
    })

    it('gives no finish when no step fits, or none was asked for', () => {
        expect(longFinishKm(5, 5)).toBe(0)
        expect(longFinishKm(5.5, 3)).toBe(0)
        expect(longFinishKm(14, 0)).toBe(0)
    })
})

describe('longStructure guards (Wave 4 W12)', () => {
    it('refuses a finish that is not shorter than the run, which would leave a steady step of 0 m or less', () => {
        expect(() => longStructure(5, 5, outdoor)).toThrow('a long finish of 5 km does not fit a 5 km long run')
        expect(() => longStructure(4, 5, outdoor)).toThrow('a long finish of 5 km does not fit a 4 km long run')
    })
})
