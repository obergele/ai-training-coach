import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splitsTreadmill from '@/utils/garmin/__fixtures__/splits-treadmill.json'
import { detectSessionShape, paceAtHr, secondHalf, structuredReps, type SignalLap } from './shape'

const laps = (payload: unknown): SignalLap[] => mapLaps('u', 1, payload, '2026-11-19T08:00:00Z')
const indexes = (reps: readonly (readonly SignalLap[])[]) => reps.map(r => r.map(l => l.lap_index))

/** Manual laps, [seconds, metres, HR] each, numbered from 1. */
function manual(spec: readonly (readonly [number, number, number])[]): SignalLap[] {
    return spec.map(([seconds, metres, hr], i) => ({
        lap_index: i + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
        avg_hr: hr, max_hr: hr, avg_cadence: 170, elevation_gain_m: 0, intensity_type: null, wkt_step_index: null,
    }))
}

describe('structuredReps', () => {
    it('reads each rep as its run of work laps, a 3×10 rep split in two by the 1 km auto-lap (spike §8)', () => {
        expect(indexes(structuredReps(laps(splits3x10)))).toEqual([[3, 4], [6, 7], [9, 10]])
        expect(indexes(structuredReps(laps(splits4x4)))).toEqual([[3], [5], [7], [9]])
        expect(indexes(structuredReps(laps(splitsTreadmill)))).toEqual([[2, 3, 4, 5]])
        expect(structuredReps(laps(splitsOutdoor))).toEqual([])
    })
})

describe('secondHalf', () => {
    it('reads a two-lap rep from its half-point: the straddling lap at the midpoint of its average and max HR (R6)', () => {
        const rep = structuredReps(laps(splits3x10))[0]
        const half = secondHalf(rep)
        expect(half.seconds).toBe(300)
        // 19 s of lap 3 (1000 m in 319 s) and all of lap 4 (830 m).
        expect(half.metres).toBeCloseTo(889.561, 3)
        // (19 × (160 + 165) / 2 + 281 × 170) / 300
        expect(half.hr).toBeCloseTo(169.525, 3)
    })

    it('reads a one-lap 4×4 rep at the midpoint of its average and max HR (R6)', () => {
        const rep = structuredReps(laps(splits4x4))[0]
        expect(secondHalf(rep)).toEqual({ seconds: 120, metres: 440, hr: 172.5 })
    })
})

describe('paceAtHr', () => {
    it('is the second halves\' total time over their total distance, in whole s/km', () => {
        expect(paceAtHr(structuredReps(laps(splits3x10)))).toBe(358)
        expect(paceAtHr(structuredReps(laps(splits4x4)))).toBe(297)
        expect(paceAtHr([])).toBeNull()
    })
})

describe('detectSessionShape', () => {
    it('finds the owner\'s structured 4×4 and 3×10 (§7.3)', () => {
        expect(detectSessionShape(laps(splits4x4))).toMatchObject({ kind: 'intervals' })
        expect(indexes(detectSessionShape(laps(splits4x4))!.reps)).toEqual([[3], [5], [7], [9]])
        expect(detectSessionShape(laps(splits3x10))).toMatchObject({ kind: 'tempo' })
        expect(indexes(detectSessionShape(laps(splits3x10))!.reps)).toEqual([[3, 4], [6, 7], [9, 10]])
    })

    it('finds a 4×4 run with manual laps', () => {
        const run = manual([
            [600, 2000, 140],
            [240, 980, 172], [180, 420, 140], [245, 970, 174], [175, 400, 142],
            [238, 960, 175], [182, 410, 141], [242, 950, 176], [179, 390, 143],
            [520, 1500, 135],
        ])
        expect(detectSessionShape(run)).toMatchObject({ kind: 'intervals' })
        expect(indexes(detectSessionShape(run)!.reps)).toEqual([[2], [4], [6], [8]])
    })

    it('finds nothing in an auto-lapped run, a structured easy run, or near-misses', () => {
        expect(detectSessionShape(laps(splitsOutdoor))).toBeNull()
        expect(detectSessionShape(laps(splitsTreadmill))).toBeNull()
        // Steady running in 4-minute laps: the "recoveries" are as fast as the reps (R8).
        expect(detectSessionShape(manual(Array.from({ length: 9 }, () => [240, 990, 160] as const)))).toBeNull()
        // Three reps, not four.
        expect(detectSessionShape(manual([[240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140]]))).toBeNull()
        // A five-minute rep.
        expect(detectSessionShape(manual([[300, 1200, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140], [240, 980, 172], [180, 420, 140]]))).toBeNull()
    })
})
