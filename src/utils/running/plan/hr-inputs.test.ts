import { describe, it, expect } from 'vitest'
import { applyManualHr, mergeGarminHr } from './hr-inputs'
import type { HrInputs } from './types'

describe('mergeGarminHr', () => {
    it('stores Garmin\'s values with source garmin', () => {
        expect(mergeGarminHr({}, { max: 190, lthr: 172 })).toEqual({
            hr: { max: { value: 190, source: 'garmin' }, lthr: { value: 172, source: 'garmin' } },
            changed: true,
        })
    })

    it('never overwrites a manual value', () => {
        const stored = { max: { value: 186, source: 'manual' as const }, rest: { value: 48, source: 'manual' as const } }
        expect(mergeGarminHr(stored, { max: 190, lthr: 172 })).toEqual({
            hr: { max: { value: 186, source: 'manual' }, rest: { value: 48, source: 'manual' }, lthr: { value: 172, source: 'garmin' } },
            changed: true,
        })
    })

    it('reports no change when Garmin agrees or returns nothing', () => {
        const stored = { max: { value: 190, source: 'garmin' as const }, lthr: { value: 172, source: 'garmin' as const } }
        expect(mergeGarminHr(stored, { max: 190, lthr: 172 })).toEqual({ hr: stored, changed: false })
        expect(mergeGarminHr(stored, { max: null, lthr: null })).toEqual({ hr: stored, changed: false })
    })

    it('updates a Garmin value that changed', () => {
        const stored = { lthr: { value: 170, source: 'garmin' as const } }
        expect(mergeGarminHr(stored, { max: null, lthr: 172 })).toEqual({ hr: { lthr: { value: 172, source: 'garmin' } }, changed: true })
    })
})

describe('applyManualHr (B9)', () => {
    const stored: HrInputs = { max: { value: 190, source: 'garmin' }, rest: { value: 50, source: 'manual' }, lthr: { value: 170, source: 'manual' } }

    it('stores what was entered as manual, drops a manual value left empty, and keeps a Garmin value', () => {
        expect(applyManualHr(stored, { max: null, rest: null, lthr: 168 })).toEqual({
            max: { value: 190, source: 'garmin' },
            lthr: { value: 168, source: 'manual' },
        })
        expect(applyManualHr(stored, { max: 186, rest: 48, lthr: null })).toEqual({
            max: { value: 186, source: 'manual' },
            rest: { value: 48, source: 'manual' },
        })
    })
})
