import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import splitsTreadmill from '@/utils/garmin/__fixtures__/splits-treadmill.json'
import { matchSteps } from './match'

const laps = (payload: unknown) => mapLaps('u', 1, payload, '2026-11-26T08:00:00Z')
const THREE_BY_TEN = [
    { kind: 'warmup' as const, speed_kmh: 9.5 },
    { kind: 'work' as const, speed_kmh: 12.8 }, { kind: 'recover' as const, speed_kmh: 8 },
    { kind: 'work' as const, speed_kmh: 13 }, { kind: 'recover' as const, speed_kmh: 8 },
    { kind: 'work' as const, speed_kmh: 13.2 }, { kind: 'recover' as const, speed_kmh: 8 },
    { kind: 'cooldown' as const, speed_kmh: 9 },
]

/** The speeds in lap order, as [intensity, km/h]. */
function byLap(payloadLaps: ReturnType<typeof laps>, speeds: Map<number, number | null>) {
    return [...payloadLaps].sort((a, b) => a.lap_index - b.lap_index).map(l => [l.intensity_type, speeds.get(l.lap_index)])
}

describe('matchSteps (spec §6.2)', () => {
    it('folds the 1 km auto-lap splits into their step, keeps reps apart by the recoveries, and drops the stop lap', () => {
        const run = laps(splits3x10)
        const result = matchSteps(THREE_BY_TEN, run)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(byLap(run, result.speeds)).toEqual([
            ['WARMUP', 9.5], ['WARMUP', 9.5],
            ['ACTIVE', 12.8], ['ACTIVE', 12.8], ['RECOVERY', 8],
            ['ACTIVE', 13], ['ACTIVE', 13], ['RECOVERY', 8],
            ['ACTIVE', 13.2], ['ACTIVE', 13.2], ['RECOVERY', 8],
            ['COOLDOWN', 9], ['COOLDOWN', 9],
            ['ACTIVE', null],
        ])
    })

    it('matches a steady run step to ACTIVE laps (the real treadmill recording)', () => {
        const run = laps(splitsTreadmill)
        const result = matchSteps([{ kind: 'warmup', speed_kmh: 9 }, { kind: 'steady', speed_kmh: 11 }, { kind: 'cooldown', speed_kmh: 8.5 }], run)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        const sorted = [...run].sort((a, b) => a.lap_index - b.lap_index)
        for (const lap of sorted) {
            const expected = lap.wkt_step_index === null ? null : { WARMUP: 9, ACTIVE: 11, COOLDOWN: 8.5 }[lap.intensity_type as 'WARMUP' | 'ACTIVE' | 'COOLDOWN']
            expect(result.speeds.get(lap.lap_index)).toBe(expected)
        }
    })

    it('accepts a workout ended early: the steps not run get no speed', () => {
        const run = laps(splits3x10).filter(l => l.lap_index <= 7)
        const result = matchSteps(THREE_BY_TEN, run)
        expect(result.ok).toBe(true)
        if (!result.ok) return
        expect(byLap(run, result.speeds)).toEqual([
            ['WARMUP', 9.5], ['WARMUP', 9.5], ['ACTIVE', 12.8], ['ACTIVE', 12.8], ['RECOVERY', 8], ['ACTIVE', 13], ['ACTIVE', 13],
        ])
    })

    it('refuses laps with no workout steps, more steps than the workout, and a lap type that does not agree', () => {
        expect(matchSteps(THREE_BY_TEN, laps(splitsOutdoor))).toEqual({ ok: false, error: "the run's laps carry no workout steps" })
        expect(matchSteps(THREE_BY_TEN.slice(0, 2), laps(splits3x10))).toEqual({ ok: false, error: 'the run has more steps than the workout' })
        const swapped = [THREE_BY_TEN[0], THREE_BY_TEN[2], ...THREE_BY_TEN.slice(2)]
        expect(matchSteps(swapped, laps(splits3x10))).toEqual({ ok: false, error: "step 2 does not match the run's laps" })
    })
})
