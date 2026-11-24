import { describe, it, expect } from 'vitest'
import { addDays, format, parseISO } from 'date-fns'
import { HRV_BASELINE_NIGHTS, HRV_MIN_NIGHTS, hrvCheck } from './hrv'

const TODAY = '2026-10-06'
/** The date `offset` days before TODAY. */
const before = (offset: number) => format(addDays(parseISO(TODAY), -offset), 'yyyy-MM-dd')
/** values[i] is the night that ended i + 1 days before today. */
const nights = (values: (number | null)[]) => values.map((v, i) => ({ date: before(i + 1), hrv_last_night: v }))
const lastNight = (v: number | null) => ({ date: TODAY, hrv_last_night: v })
/** 8 × 60, 8 × 50 and one 55: mean 55, sample SD exactly 5, threshold exactly 50. */
const SEVENTEEN = [...Array<number>(8).fill(60), ...Array<number>(8).fill(50), 55]

describe('hrvCheck (HRV-guided run moves spec §4)', () => {
    it('is low when last night is under mean − 1 SD, and gives the numbers', () => {
        expect(hrvCheck(TODAY, [lastNight(49), ...nights(SEVENTEEN)])).toEqual({
            state: 'low', last_night: 49, mean: 55, sd: 5, threshold: 50, nights: 17,
        })
    })

    it('is normal exactly on the threshold, and above it', () => {
        expect(hrvCheck(TODAY, [lastNight(50), ...nights(SEVENTEEN)]).state).toBe('normal')
        expect(hrvCheck(TODAY, [lastNight(70), ...nights(SEVENTEEN)]).state).toBe('normal')
    })

    it('skips nights the watch did not record', () => {
        const withGaps = nights([null, ...SEVENTEEN.slice(0, 8), null, ...SEVENTEEN.slice(8)])
        expect(hrvCheck(TODAY, [lastNight(49), ...withGaps])).toMatchObject({ state: 'low', mean: 55, sd: 5, nights: 17 })
    })

    it(`needs ${HRV_MIN_NIGHTS} baseline nights: 13 give unknown with no numbers, 14 decide`, () => {
        const thirteen = [...Array<number>(6).fill(60), ...Array<number>(6).fill(50), 55]
        expect(hrvCheck(TODAY, [lastNight(40), ...nights(thirteen)])).toEqual({
            state: 'unknown', last_night: 40, mean: null, sd: null, threshold: null, nights: 13,
        })
        const fourteen = [...Array<number>(7).fill(60), ...Array<number>(7).fill(50)]
        expect(hrvCheck(TODAY, [lastNight(40), ...nights(fourteen)]).state).toBe('low')
    })

    it('is unknown when last night has no HRV, and still reports the baseline', () => {
        expect(hrvCheck(TODAY, nights(SEVENTEEN))).toEqual({
            state: 'unknown', last_night: null, mean: 55, sd: 5, threshold: 50, nights: 17,
        })
        expect(hrvCheck(TODAY, [lastNight(null), ...nights(SEVENTEEN)]).state).toBe('unknown')
    })

    it("never counts today's night in its own baseline", () => {
        expect(hrvCheck(TODAY, [lastNight(20), ...nights(SEVENTEEN)])).toMatchObject({ mean: 55, nights: 17 })
    })

    it(`reads the ${HRV_BASELINE_NIGHTS} nights before today and nothing older`, () => {
        const edge = { date: before(HRV_BASELINE_NIGHTS), hrv_last_night: 55 }
        const older = { date: before(HRV_BASELINE_NIGHTS + 1), hrv_last_night: 10 }
        expect(hrvCheck(TODAY, [lastNight(49), ...nights(SEVENTEEN), edge, older])).toMatchObject({ mean: 55, nights: 18 })
    })

    it('rounds mean, SD and threshold to one decimal, and compares unrounded', () => {
        // 7 × 60 and 7 × 50: mean 55, SD √(350/13) = 5.1887…, threshold 49.8113…
        // 49.8 is not a value Garmin stores (it stores integers); it is here only because it sits
        // between the rounded threshold (49.8) and the real one (49.8113…).
        const fourteen = nights([...Array<number>(7).fill(60), ...Array<number>(7).fill(50)])
        expect(hrvCheck(TODAY, [lastNight(49.8), ...fourteen])).toEqual({
            state: 'low', last_night: 49.8, mean: 55, sd: 5.2, threshold: 49.8, nights: 14,
        })
    })
})
