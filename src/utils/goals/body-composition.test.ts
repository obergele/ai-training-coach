import { describe, it, expect } from 'vitest'
import { compositionSeries, compositionAxisDomain, pctChangeDomain } from './body-composition'

describe('compositionSeries', () => {
    it('drops days without a reading', () => {
        const series = compositionSeries([
            { date: '2026-10-01', value: 44 },
            { date: '2026-10-08', value: null },
            { date: '2026-10-15', value: 45 },
        ])

        expect(series.map((p) => p.value)).toEqual([44, 45])
    })

    it('gives each reading after the first its change from the previous one, in percent', () => {
        const series = compositionSeries([
            { date: '2026-10-01', value: 40 },
            { date: '2026-10-08', value: 41 },
            { date: '2026-10-15', value: 40.59 },
        ])

        expect(series.map((p) => p.pctChange)).toEqual([undefined, 2.5, -1])
    })

    it('stamps each point with its date as a timestamp', () => {
        const [point] = compositionSeries([{ date: '2026-10-01', value: 40 }])

        expect(new Date(point.ts).getDate()).toBe(1)
    })
})

describe('compositionAxisDomain', () => {
    it('spans at least 2 kg, padded by half a kilo, on whole kilos', () => {
        expect(compositionAxisDomain([{ value: 44.6 }, { value: 45 }])).toEqual([43, 47])
    })

    it('falls back to 0–10 with no data', () => {
        expect(compositionAxisDomain([])).toEqual([0, 10])
    })
})

describe('pctChangeDomain', () => {
    it('is symmetric around zero, on whole percent', () => {
        expect(pctChangeDomain([{}, { pctChange: 2.5 }, { pctChange: -1.2 }])).toEqual([-3, 3])
    })

    it('is ±1 with no changes', () => {
        expect(pctChangeDomain([{}])).toEqual([-1, 1])
    })
})
