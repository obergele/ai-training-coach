import { describe, it, expect } from 'vitest'
import { anchorFromResult, chooseAnchor, fitnessFromAnchor, type PredictorRow, type ResultCandidate } from './anchor'

const PREDICTOR: PredictorRow = {
    date: '2026-11-18', race_pred_5k_seconds: 1500, race_pred_10k_seconds: 3120, race_pred_half_seconds: 6900,
}
const manual: ResultCandidate = { source: 'manual', distance_m: 5000, seconds: 1350, date: '2026-10-01', environment: 'outdoor' }
const treadmillTrial: ResultCandidate = { source: 'time_trial', distance_m: 5000, seconds: 1380, date: '2026-11-02', environment: 'treadmill' }

describe('chooseAnchor', () => {
    it('takes the most recent result within 56 days, at medium confidence on the treadmill', () => {
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [manual, treadmillTrial], predictor: PREDICTOR })).toEqual({
            vdot: 42.3, source: 'time_trial', distance_m: 5000, seconds: 1380, date: '2026-11-02', confidence: 'medium',
        })
    })

    it('gives a manual result and an outdoor result high confidence', () => {
        expect(anchorFromResult(manual)).toMatchObject({ vdot: 43.4, confidence: 'high' })
        expect(anchorFromResult({ ...treadmillTrial, environment: 'outdoor' }).confidence).toBe('high')
    })

    it('lets a manual result win a tie on the same date', () => {
        const sameDay = { ...manual, date: '2026-11-02' }
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [treadmillTrial, sameDay], predictor: null })?.source).toBe('manual')
    })

    it('still uses a result exactly 56 days old: the window is inclusive', () => {
        const edge = { ...manual, date: '2026-09-24' }
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [edge], predictor: PREDICTOR })).toMatchObject({
            source: 'manual', date: '2026-09-24',
        })
    })

    it('ignores results older than 56 days and falls back to the race predictor times 1.02', () => {
        const old = { ...manual, date: '2026-09-23' }
        expect(chooseAnchor({ today: '2026-11-19', distance: '10k', results: [old], predictor: PREDICTOR })).toEqual({
            vdot: 37.3, source: 'race_predictor', distance_m: 10000, seconds: 3182, date: '2026-11-18', confidence: 'low',
        })
    })

    it('uses the half\'s prediction for a maintenance plan', () => {
        expect(chooseAnchor({ today: '2026-11-19', distance: null, results: [], predictor: PREDICTOR })).toMatchObject({
            vdot: 37.5, distance_m: 21097.5, seconds: 7038,
        })
    })

    it('returns null with no recent result and no prediction', () => {
        expect(chooseAnchor({ today: '2026-11-19', distance: 'half', results: [], predictor: null })).toBeNull()
        expect(chooseAnchor({
            today: '2026-11-19', distance: 'half', results: [],
            predictor: { ...PREDICTOR, race_pred_half_seconds: null },
        })).toBeNull()
    })
})

describe('fitnessFromAnchor', () => {
    it('keeps the earlier fitness\'s stamps', () => {
        const prior = {
            vdot: 40, source: 'manual' as const, distance_m: 5000, seconds: 1450, date: '2026-09-01', confidence: 'high' as const,
            last_raise_on: '2026-10-01', last_reanchor_on: '2026-09-01', last_detrain_on: null,
        }
        expect(fitnessFromAnchor(anchorFromResult(manual), prior)).toEqual({
            vdot: 43.4, source: 'manual', distance_m: 5000, seconds: 1350, date: '2026-10-01', confidence: 'high',
            last_raise_on: '2026-10-01', last_reanchor_on: '2026-09-01', last_detrain_on: null,
        })
        expect(fitnessFromAnchor(anchorFromResult(manual), null)).toMatchObject({ last_raise_on: null, last_reanchor_on: null })
    })
})
