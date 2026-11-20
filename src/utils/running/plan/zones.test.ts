import { describe, it, expect } from 'vitest'
import { beltSpeed, buildZones, effectiveHr, guidePaces, hrZones, medianRestingHr } from './zones'
import { paceZones } from './vdot'

const ALL = { max: 190, rest: 50, lthr: 172 }

describe('hrZones', () => {
    it('reproduces §6.4\'s worked example for each row of the sub-threshold band', () => {
        expect(hrZones(ALL).tempo).toEqual([158, 167])
        expect(hrZones({ max: 190, rest: 50, lthr: null }).tempo).toEqual([159, 168])
        expect(hrZones({ max: 190, rest: null, lthr: null }).tempo).toEqual([160, 167])
    })

    it('takes the easy cap and the tempo band from LTHR first', () => {
        expect(hrZones(ALL)).toMatchObject({ easy_cap: 153, tempo: [158, 167], source: 'lthr' })
    })

    it('falls back to Karvonen, then max HR only, for the easy cap', () => {
        expect(hrZones({ max: 190, rest: 50, lthr: null })).toMatchObject({ easy_cap: 155, source: 'karvonen' })
        expect(hrZones({ max: 190, rest: null, lthr: null })).toMatchObject({ easy_cap: 150, source: 'max' })
    })

    it('takes the 4×4 band from the max-HR rows first, even when LTHR is known', () => {
        expect(hrZones(ALL)).toMatchObject({ intervals: [170, 180], intervals_source: 'karvonen' })
        expect(hrZones({ max: 190, rest: null, lthr: 172 })).toMatchObject({ intervals: [171, 181], intervals_source: 'max' })
        expect(hrZones({ max: null, rest: 50, lthr: 172 })).toMatchObject({ intervals: [172, 181], intervals_source: 'lthr' })
    })

    it('has no HR targets without max HR or LTHR', () => {
        expect(hrZones({ max: null, rest: 50, lthr: null })).toEqual({
            easy_cap: null, tempo: null, intervals: null, source: 'none', intervals_source: 'none',
        })
    })
})

describe('effectiveHr and the resting-HR median', () => {
    it('prefers a stored resting HR and otherwise uses the 7-day median', () => {
        expect(effectiveHr({ rest: { value: 48, source: 'manual' } }, 52)).toEqual({ max: null, rest: 48, lthr: null })
        expect(effectiveHr({ max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } }, 52))
            .toEqual({ max: 190, rest: 52, lthr: 172 })
        expect(effectiveHr({}, null)).toEqual({ max: null, rest: null, lthr: null })
    })

    it('takes the median of the days that have a value', () => {
        expect(medianRestingHr([52, null, 49, 55, 50, 51, null])).toBe(51)
        expect(medianRestingHr([52, 49, 55, 50])).toBe(51)
        expect(medianRestingHr([null, null])).toBeNull()
    })
})

describe('guide paces and belt speed', () => {
    it('uses Daniels\' T pace for 3×10 and I pace for 4×4 until a session exists', () => {
        expect(guidePaces(paceZones(50), {})).toEqual({
            tempo: { outdoor: { pace: 255, source: 'daniels' }, treadmill: { pace: 255, source: 'daniels' } },
            intervals: { outdoor: { pace: 230, source: 'daniels' }, treadmill: { pace: 230, source: 'daniels' } },
        })
    })

    it('uses last time\'s pace at HR per kind and environment once one exists', () => {
        const guides = guidePaces(paceZones(50), { intervals: { outdoor: 265 } })
        expect(guides.intervals.outdoor).toEqual({ pace: 265, source: 'last_time' })
        expect(guides.intervals.treadmill).toEqual({ pace: 230, source: 'daniels' })
    })

    it('converts a pace to km/h rounded to 0.1', () => {
        expect(beltSpeed(265)).toBe(13.6)
        expect(beltSpeed(450)).toBe(8)
        expect(beltSpeed(323)).toBe(11.1)
    })

    it('builds all three together', () => {
        const zones = buildZones(50, ALL)
        expect(zones.paces.T).toEqual([255, 268])
        expect(zones.hr.easy_cap).toBe(153)
        expect(zones.guides.tempo.outdoor.pace).toBe(255)
    })
})
