import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import splits4x4 from '@/utils/garmin/__fixtures__/splits-4x4.json'
import splitsOutdoor from '@/utils/garmin/__fixtures__/splits-outdoor.json'
import type { Structure } from '@/utils/running/plan/types'
import { paceZones } from '@/utils/running/plan/vdot'
import { hrZones } from '@/utils/running/plan/zones'
import type { SignalLap } from './shape'
import { runSignals, type SignalInput } from './signals'

const laps = (payload: unknown): SignalLap[] => mapLaps('u', 1, payload, '2026-11-19T08:00:00Z')
const PACES = paceZones(45)
const main = (repeat: number, work: Structure['segments'][number]['steps'][number]): Structure => ({
    segments: [{ label: 'Main', repeat, steps: [work, { kind: 'recover', seconds: 120 }] }],
})
const TEMPO = main(3, { kind: 'work', seconds: 600, hr_range: [158, 167] })
const INTERVALS = main(4, { kind: 'work', seconds: 240, hr_range: [170, 180] })
const STEADY: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 14380 }] }] }

function input(over: Partial<SignalInput>): SignalInput {
    return {
        laps: [], sport: 'running', distance_km: null, workout: null, softened: null,
        hr: hrZones({ max: null, rest: null, lthr: 171 }), paces: PACES, reference: null, ...over,
    }
}

/** Steady laps, [seconds, metres, HR], structured as one work step when `step` is set. */
function steady(spec: readonly (readonly [number, number, number])[]): SignalLap[] {
    return spec.map(([seconds, metres, hr], i) => ({
        lap_index: i + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
        avg_hr: hr, max_hr: hr, avg_cadence: 170, elevation_gain_m: 0, intensity_type: null, wkt_step_index: null,
    }))
}

describe('runSignals: every run', () => {
    it('reports completion against the prescribed distance, and cut_short below 0.8', () => {
        const long = { kind: 'long' as const, distance_km: 20, structure: STEADY }
        const out = runSignals(input({ laps: laps(splitsOutdoor), distance_km: 14.38, workout: long }))
        expect(out.completion_ratio).toBe(0.72)
        expect(out.flags).toContain('cut_short')
    })
})

describe('runSignals: easy, long and recovery runs', () => {
    it('weighs HR against the cap by moving time and measures decoupling on a run of 40 minutes or more', () => {
        const long = { kind: 'long' as const, distance_km: 14.38, structure: STEADY }
        const out = runSignals(input({ laps: laps(splitsOutdoor), distance_km: 14.38, workout: long }))
        expect(out).toMatchObject({ completion_ratio: 1, easy_cap: 152, hr_share_above_cap: 0.64, avg_hr: 152.6, decoupling: 0.129, pace_reliable: true })
        expect(out.flags).toEqual(['hr_above_cap', 'decoupling_high'])
    })

    it('reports decoupling on the treadmill but never flags it: the belt, not the watch, sets the pace (§7.3)', () => {
        const drift = steady([...Array.from({ length: 6 }, () => [500, 1500, 140] as const), ...Array.from({ length: 6 }, () => [500, 1500, 160] as const)])
        const long = { kind: 'long' as const, distance_km: 18, structure: STEADY }
        const treadmill = runSignals(input({ laps: drift, sport: 'treadmill_running', distance_km: 18, workout: long, hr: hrZones({ max: null, rest: null, lthr: 190 }) }))
        expect(treadmill).toMatchObject({ decoupling: 0.143, pace_reliable: false })
        expect(treadmill.flags).toEqual([])
        const outdoor = runSignals(input({ laps: drift, distance_km: 18, workout: long, hr: hrZones({ max: null, rest: null, lthr: 190 }) }))
        expect(outdoor.flags).toEqual(['decoupling_high'])
    })

    it('judges an unplanned run by HR and decoupling only', () => {
        const out = runSignals(input({ laps: laps(splitsOutdoor), distance_km: 14.38 }))
        expect(out).toMatchObject({ completion_ratio: null, hr_share_above_cap: 0.64, work_source: null })
    })

    it('judges a softened session as an easy run, its completion by time against the session (R11)', () => {
        const fourByFour = { kind: 'intervals' as const, distance_km: 8.5, structure: INTERVALS }
        // 3,225 s moving against a 54-minute session.
        const out = runSignals(input({ laps: laps(splits4x4), distance_km: 5.5, workout: fourByFour, softened: { duration_minutes: 54 } }))
        expect(out).toMatchObject({ softened: true, work_source: null, pace_at_hr: null, completion_ratio: 1 })
        expect(out.flags).not.toContain('under_band')
    })
})

describe('runSignals: the 3×10, steered by HR', () => {
    const tempo = { kind: 'tempo' as const, distance_km: 9.5, structure: TEMPO }
    const threeByTen = (lthr: number, reference: number | null) =>
        runSignals(input({ laps: laps(splits3x10), distance_km: 9.5, workout: tempo, hr: hrZones({ max: null, rest: null, lthr }), reference }))

    it('reads each rep\'s second-half HR and the pace held, and flags a session run over the ceiling', () => {
        // LTHR 172: the sub-threshold band is 158–167, and two reps' second halves sit above it.
        const out = threeByTen(172, 370)
        expect(out).toMatchObject({ work_source: 'structure', reps: 3, reps_prescribed: 3, rep_hr: [169.5, 169.2, 164.4], pace_at_hr: 358 })
        expect(out.flags).toEqual(['over_ceiling'])
    })

    it('flags strong at least 2% faster than the reference, short more than 3% slower, inside the band', () => {
        // LTHR 176: the band is 162–171 and the reps' mean, 167.7, is inside it.
        expect(threeByTen(176, 370).flags).toEqual(['quality_strong'])
        expect(threeByTen(176, 370).pace_delta_pct).toBe(-3.2)
        expect(threeByTen(176, 345).flags).toEqual(['quality_short'])
        expect(threeByTen(176, 355).flags).toEqual([])
        expect(threeByTen(176, null)).toMatchObject({ reference: null, pace_delta_pct: null, flags: [] })
    })

    it('flags short for fewer reps than prescribed, on the treadmill too, where pace is never flagged', () => {
        const fourReps = { ...tempo, structure: main(4, { kind: 'work', seconds: 600 }) }
        const out = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: fourReps, hr: hrZones({ max: null, rest: null, lthr: 176 }), reference: 400 }))
        expect(out).toMatchObject({ reps: 3, reps_prescribed: 4, pace_reliable: false })
        expect(out.flags).toEqual(['quality_short'])
        const strongIndoors = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: tempo, hr: hrZones({ max: null, rest: null, lthr: 176 }), reference: 400 }))
        expect(strongIndoors.flags).toEqual([])
    })

    it('falls back to laps in the band on an auto-lapped run, and never flags its pace (R7)', () => {
        const out = runSignals(input({ laps: laps(splitsOutdoor), workout: tempo, hr: hrZones({ max: null, rest: null, lthr: 170 }), reference: 500 }))
        expect(out).toMatchObject({ work_source: 'fallback', reference: null })
        expect(out.flags).not.toContain('quality_strong')
    })
})

describe('runSignals: the 4×4, steered by HR', () => {
    const fourByFour = { kind: 'intervals' as const, distance_km: 8.5, structure: INTERVALS }

    it('flags under_band when two or more reps\' second halves sit below the band', () => {
        // Karvonen 190/50: the 4×4 band is 170–180; the reps read 172.5, 167.5, 165 and 167.5.
        const out = runSignals(input({ laps: laps(splits4x4), workout: fourByFour, hr: hrZones({ max: 190, rest: 50, lthr: null }) }))
        expect(out).toMatchObject({ work_source: 'structure', reps: 4, rep_hr: [172.5, 167.5, 165, 167.5], pace_at_hr: 297 })
        expect(out.flags).toEqual(['under_band'])
    })

    it('flags strong inside the band and faster than the reference', () => {
        // Karvonen 186/50: the band is 167–176; one rep below it is not two.
        const out = runSignals(input({ laps: laps(splits4x4), workout: fourByFour, hr: hrZones({ max: 186, rest: 50, lthr: null }), reference: 310 }))
        expect(out.flags).toEqual(['quality_strong'])
    })

    describe('auto-lapped 1 km runs, where only the HR fallback can read the reps (I2)', () => {
        // Warm-up, sixteen 1 km laps whose averages blend work and recovery just under the 170 bpm lower edge, cool-down.
        const blended = steady([[360, 1000, 130], ...Array.from({ length: 16 }, (_, i) => [250, 1000, 159 + (i % 10)] as const), [360, 1000, 125]])
        const band = hrZones({ max: 190, rest: 50, lthr: null })

        it('flags nothing when the laps never reach the band', () => {
            const out = runSignals(input({ laps: blended, distance_km: 18, workout: fourByFour, hr: band }))
            expect(out).toMatchObject({ reps: 0, work_source: null })
            expect(out.flags).not.toContain('quality_short')
        })

        it('flags nothing when there is no band at all', () => {
            const out = runSignals(input({ laps: blended, distance_km: 18, workout: fourByFour, hr: hrZones({ max: null, rest: null, lthr: null }) }))
            expect(out.flags).not.toContain('quality_short')
        })

        it('never raises short from a fallback that finds fewer laps than the prescribed reps', () => {
            const two = steady([[360, 1000, 130], ...Array.from({ length: 12 }, (_, i) => [250, 1000, i === 3 || i === 8 ? 174 : 150] as const), [360, 1000, 125]])
            const out = runSignals(input({ laps: two, distance_km: 14, workout: fourByFour, hr: band }))
            expect(out).toMatchObject({ work_source: 'fallback', reps: 2, reps_prescribed: 4 })
            expect(out.flags).not.toContain('quality_short')
        })
    })

    it('reads a 3×10 run on a 4×4 day by the fallback, so its reps never become a 4×4 reference (R7)', () => {
        const out = runSignals(input({ laps: laps(splits3x10), workout: fourByFour, hr: hrZones({ max: 190, rest: 50, lthr: null }), reference: 300 }))
        expect(out).toMatchObject({ work_source: 'fallback', reference: null })
    })
})

describe('runSignals: race pace and long finish, steered by pace', () => {
    const racePace = { kind: 'race_pace' as const, distance_km: 13.5, structure: main(3, { kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }) }
    /** A structured 3 × 3 km at `pace` s/km with the given rep HRs. */
    function session(pace: number, hrs: readonly number[]): SignalLap[] {
        const out: SignalLap[] = []
        const push = (seconds: number, metres: number, hr: number, type: string, step: number) => out.push({
            lap_index: out.length + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
            avg_hr: hr, max_hr: hr, avg_cadence: 175, elevation_gain_m: 0, intensity_type: type, wkt_step_index: step,
        })
        push(720, 2000, 135, 'WARMUP', 0)
        for (const hr of hrs) {
            push(pace * 3, 3000, hr, 'ACTIVE', 1)
            push(180, 400, 140, 'RECOVERY', 2)
        }
        push(560, 1500, 135, 'COOLDOWN', 3)
        return out
    }

    it('flags strong when every work lap hits its target and HR barely drifts, short when the mean is over 3% slow', () => {
        const strong = runSignals(input({ laps: session(299, [160, 162, 164]), workout: racePace }))
        expect(strong).toMatchObject({ work_source: 'structure', reps: 3, hit_rate: 1 })
        expect(strong.pace_delta_pct).toBeCloseTo(0, 1)
        expect(strong.flags).toEqual(['quality_strong'])
        expect(runSignals(input({ laps: session(299, [160, 163, 166]), workout: racePace })).flags).toEqual([])
        expect(runSignals(input({ laps: session(310, [160, 162, 164]), workout: racePace })).flags).toEqual(['quality_short'])
    })

    const unstructured = (pace: number, hrs: readonly number[]) =>
        session(pace, hrs).map(l => ({ ...l, intensity_type: null, wkt_step_index: null }))

    it('never raises strong from a fallback reading, whose laps are pre-selected as fast (R7)', () => {
        const out = runSignals(input({ laps: unstructured(299, [160, 162, 164]), workout: racePace }))
        expect(out.work_source).toBe('fallback')
        expect(out.flags).not.toContain('quality_strong')
    })

    it('still raises short from a fallback reading', () => {
        // The fallback only sees laps under 305 s/km (midpoint of E-fast 319 and T-slow 291 at VDOT 45), so a
        // 3% miss is only visible against a faster target: 300 s/km against 285 is 5.3% slow.
        const fast = { ...racePace, structure: main(3, { kind: 'work', distance_m: 3000, pace_s_per_km: [285, 285] }) }
        const out = runSignals(input({ laps: unstructured(300, [160, 162, 164]), workout: fast }))
        expect(out.work_source).toBe('fallback')
        expect(out.flags).toEqual(['quality_short'])
    })
})

describe('runSignals: a corrected treadmill run (treadmill belt speeds §7.3)', () => {
    it('judges pace and decoupling like an outdoor run once the belt speeds are in', () => {
        const drift = steady([...Array.from({ length: 6 }, () => [500, 1500, 140] as const), ...Array.from({ length: 6 }, () => [500, 1500, 160] as const)])
        const long = { kind: 'long' as const, distance_km: 18, structure: STEADY }
        const hr = hrZones({ max: null, rest: null, lthr: 190 })
        const corrected = runSignals(input({ laps: drift, sport: 'treadmill_running', distance_km: 18, workout: long, hr, corrected: true }))
        expect(corrected.pace_reliable).toBe(true)
        expect(corrected.flags).toEqual(['decoupling_high'])
        const uncorrected = runSignals(input({ laps: drift, sport: 'treadmill_running', distance_km: 18, workout: long, hr }))
        expect(uncorrected).toMatchObject({ pace_reliable: false, flags: [] })
    })

    it('flags a corrected treadmill 3×10 strong or short against its reference', () => {
        const tempo = { kind: 'tempo' as const, distance_km: 9.5, structure: TEMPO }
        const hr = hrZones({ max: null, rest: null, lthr: 176 })
        const strong = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: tempo, hr, reference: 400, corrected: true }))
        expect(strong.flags).toEqual(['quality_strong'])
        const short = runSignals(input({ laps: laps(splits3x10), sport: 'treadmill_running', workout: tempo, hr, reference: 300, corrected: true }))
        expect(short.flags).toEqual(['quality_short'])
    })

    it('flags a corrected treadmill race pace run strong or short by pace, and an uncorrected one never (roborev 431)', () => {
        const racePace = { kind: 'race_pace' as const, distance_km: 13.5, structure: main(3, { kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }) }
        const lapsAt = (pace: number): SignalLap[] => {
            const out: SignalLap[] = []
            const push = (seconds: number, metres: number, hr: number, type: string, step: number) => out.push({
                lap_index: out.length + 1, duration_seconds: seconds, moving_seconds: seconds, distance_m: metres, avg_speed_mps: metres / seconds,
                avg_hr: hr, max_hr: hr, avg_cadence: 175, elevation_gain_m: 0, intensity_type: type, wkt_step_index: step,
            })
            push(720, 2000, 135, 'WARMUP', 0)
            for (const hr of [160, 162, 164]) {
                push(pace * 3, 3000, hr, 'ACTIVE', 1)
                push(180, 400, 140, 'RECOVERY', 2)
            }
            push(560, 1500, 135, 'COOLDOWN', 3)
            return out
        }
        const on = (pace: number, corrected: boolean) => runSignals(input({ laps: lapsAt(pace), sport: 'treadmill_running', workout: racePace, ...(corrected ? { corrected: true } : {}) })).flags
        expect(on(299, true)).toEqual(['quality_strong'])
        expect(on(310, true)).toEqual(['quality_short'])
        expect(on(299, false)).toEqual([])
        expect(on(310, false)).toEqual([])
    })
})
