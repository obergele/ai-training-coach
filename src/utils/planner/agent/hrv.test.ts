import { describe, it, expect } from 'vitest'
import { addDays, format, parseISO } from 'date-fns'
import { HRV_BASELINE_NIGHTS, HRV_MIN_NIGHTS, HRV_MIN_SD_FRACTION, hrvCheck } from './hrv'

const TODAY = '2026-10-06'
/** The date `offset` days before TODAY. */
const before = (offset: number) => format(addDays(parseISO(TODAY), -offset), 'yyyy-MM-dd')
/** values[i] is the night that ended i + 1 days before today. */
const nights = (values: (number | null)[]) => values.map((v, i) => ({ date: before(i + 1), hrv_last_night: v }))
const lastNight = (v: number | null) => ({ date: TODAY, hrv_last_night: v })
const repeat = (count: number, value: number) => Array<number>(count).fill(value)
/** 8 × 61, 8 × 49 and one 55: mean 55, sample SD exactly 6 (above the 5.5 floor), threshold exactly 49. */
const SEVENTEEN = [...repeat(8, 61), ...repeat(8, 49), 55]

describe('hrvCheck (HRV-guided run moves spec §4)', () => {
    it('is low when last night is under mean − 1 SD, and gives the numbers', () => {
        expect(hrvCheck(TODAY, [lastNight(48), ...nights(SEVENTEEN)])).toEqual({
            state: 'low', last_night: 48, mean: 55, sd: 6, threshold: 49, nights: 17,
        })
    })

    it('is normal exactly on the threshold, and above it', () => {
        expect(hrvCheck(TODAY, [lastNight(49), ...nights(SEVENTEEN)]).state).toBe('normal')
        expect(hrvCheck(TODAY, [lastNight(70), ...nights(SEVENTEEN)]).state).toBe('normal')
    })

    it(`never uses an SD under ${HRV_MIN_SD_FRACTION * 100}% of the mean, so a steady baseline needs a real drop (D7)`, () => {
        // 15 × 54 and 15 × 56: mean 55, sample SD 1.017…; the floor (5.5) sets the threshold at 49.5.
        const steady = nights([...repeat(15, 54), ...repeat(15, 56)])
        expect(hrvCheck(TODAY, [lastNight(53), ...steady])).toEqual({
            state: 'normal', last_night: 53, mean: 55, sd: 1, threshold: 49.5, nights: 30,
        })
        expect(hrvCheck(TODAY, [lastNight(49), ...steady]).state).toBe('low')
    })

    it('applies the floor to a flat baseline too, where the SD is 0', () => {
        const flat = nights(repeat(20, 60))
        expect(hrvCheck(TODAY, [lastNight(54), ...flat])).toEqual({
            state: 'normal', last_night: 54, mean: 60, sd: 0, threshold: 54, nights: 20,
        })
        expect(hrvCheck(TODAY, [lastNight(53), ...flat]).state).toBe('low')
    })

    it('skips nights the watch did not record', () => {
        const withGaps = nights([null, ...SEVENTEEN.slice(0, 8), null, ...SEVENTEEN.slice(8)])
        expect(hrvCheck(TODAY, [lastNight(48), ...withGaps])).toMatchObject({ state: 'low', mean: 55, sd: 6, nights: 17 })
    })

    it(`needs ${HRV_MIN_NIGHTS} baseline nights: 13 give unknown with no numbers, 14 decide`, () => {
        const thirteen = [...repeat(6, 60), ...repeat(6, 50), 55]
        expect(hrvCheck(TODAY, [lastNight(40), ...nights(thirteen)])).toEqual({
            state: 'unknown', last_night: 40, mean: null, sd: null, threshold: null, nights: 13,
        })
        const fourteen = [...repeat(7, 60), ...repeat(7, 50)]
        expect(hrvCheck(TODAY, [lastNight(40), ...nights(fourteen)]).state).toBe('low')
    })

    it('is unknown when last night has no HRV, and still reports the baseline', () => {
        expect(hrvCheck(TODAY, nights(SEVENTEEN))).toEqual({
            state: 'unknown', last_night: null, mean: 55, sd: 6, threshold: 49, nights: 17,
        })
        expect(hrvCheck(TODAY, [lastNight(null), ...nights(SEVENTEEN)]).state).toBe('unknown')
    })

    it("never counts today's night in its own baseline", () => {
        expect(hrvCheck(TODAY, [lastNight(20), ...nights(SEVENTEEN)])).toMatchObject({ mean: 55, nights: 17 })
    })

    it(`reads the ${HRV_BASELINE_NIGHTS} nights before today and nothing older`, () => {
        const edge = { date: before(HRV_BASELINE_NIGHTS), hrv_last_night: 55 }
        const older = { date: before(HRV_BASELINE_NIGHTS + 1), hrv_last_night: 10 }
        expect(hrvCheck(TODAY, [lastNight(48), ...nights(SEVENTEEN), edge, older])).toMatchObject({ mean: 55, nights: 18 })
    })

    it('rounds mean, SD and threshold to one decimal, and compares unrounded', () => {
        // 7 × 61 and 7 × 49: mean 55, SD √(504/13) = 6.2265…, threshold 48.7735…, shown as 48.8.
        // 48.78 is not a value Garmin stores (it stores integers); it is here only because it sits
        // between the real threshold (48.7735…) and the rounded one (48.8): unrounded, it is normal.
        const fourteen = nights([...repeat(7, 61), ...repeat(7, 49)])
        expect(hrvCheck(TODAY, [lastNight(48.78), ...fourteen])).toEqual({
            state: 'normal', last_night: 48.78, mean: 55, sd: 6.2, threshold: 48.8, nights: 14,
        })
    })
})
