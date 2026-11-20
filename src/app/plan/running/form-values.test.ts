import { describe, it, expect } from 'vitest'
import { EMPTY_RESULT, fromResult, fromSeconds, toHr, toResult, toSeconds } from './form-values'

describe('form values', () => {
    it('reads the three time boxes as seconds, an empty box as 0, anything else as NaN', () => {
        expect(toSeconds({ h: '1', m: '45', s: '' })).toBe(6300)
        expect(toSeconds({ h: '', m: '22', s: '20' })).toBe(1340)
        expect(toSeconds({ h: ' 1', m: '4x', s: '' })).toBeNaN()
    })

    it('fills the boxes from seconds', () => {
        expect(fromSeconds(6300)).toEqual({ h: '1', m: '45', s: '00' })
        expect(fromSeconds(1340)).toEqual({ h: '', m: '22', s: '20' })
    })

    it('reads no result from empty fields, a named distance at its official metres, and another in km', () => {
        expect(toResult(EMPTY_RESULT)).toBeNull()
        expect(toResult({ distance: '10k', km: '', time: { h: '', m: '45', s: '00' }, date: '2026-11-08' })).toEqual({ distance_m: 10_000, seconds: 2700, date: '2026-11-08' })
        expect(toResult({ distance: 'half', km: '', time: { h: '1', m: '45', s: '0' }, date: '2026-11-08' })).toEqual({ distance_m: 21_097.5, seconds: 6300, date: '2026-11-08' })
        expect(toResult({ distance: 'other', km: '7,5', time: { h: '', m: '35', s: '0' }, date: '2026-11-08' })).toEqual({ distance_m: 7500, seconds: 2100, date: '2026-11-08' })
    })

    it('leaves a half-filled result for the schema to refuse: no date is an empty one, no km is NaN', () => {
        expect(toResult({ distance: '5k', km: '', time: { h: '', m: '22', s: '20' }, date: null })).toEqual({ distance_m: 5000, seconds: 1340, date: '' })
        expect(toResult({ distance: 'other', km: '', time: { h: '', m: '22', s: '20' }, date: '2026-11-08' })!.distance_m).toBeNaN()
    })

    it('fills the fields from a stored result', () => {
        expect(fromResult({ distance_m: 5000, seconds: 1340, date: '2026-11-08' })).toEqual({ distance: '5k', km: '', time: { h: '', m: '22', s: '20' }, date: '2026-11-08' })
        expect(fromResult({ distance_m: 7500, seconds: 2100, date: '2026-11-08' })).toMatchObject({ distance: 'other', km: '7.5' })
        expect(fromResult(null)).toEqual(EMPTY_RESULT)
    })

    it('reads an HR box as null when empty, a number when digits, NaN otherwise', () => {
        expect(toHr('')).toBeNull()
        expect(toHr(' 188 ')).toBe(188)
        expect(toHr('18o')).toBeNaN()
    })
})
