import { describe, it, expect } from 'vitest'
import { SIGNAL_LAP_COLUMNS, toSignalLap } from './review-load'

const ROW = {
    lap_index: 2, duration_seconds: 600, moving_seconds: 600, distance_m: '1500.0', avg_speed_mps: '2.500',
    avg_hr: 158, max_hr: 163, avg_cadence: 172, elevation_gain_m: null, intensity_type: 'ACTIVE', wkt_step_index: 1,
}

describe('toSignalLap (treadmill belt speeds §7.1)', () => {
    it('reads the belt distance and speed when the lap carries them', () => {
        expect(toSignalLap({ ...ROW, belt_speed_mps: '3.556', belt_distance_m: '2133.6' })).toMatchObject({ distance_m: 2133.6, avg_speed_mps: 3.556 })
    })

    it("reads Garmin's distance and speed otherwise", () => {
        expect(toSignalLap({ ...ROW, belt_speed_mps: null, belt_distance_m: null })).toMatchObject({ distance_m: 1500, avg_speed_mps: 2.5 })
        expect(toSignalLap(ROW)).toMatchObject({ distance_m: 1500, avg_speed_mps: 2.5 })
    })

    it('selects the belt columns', () => {
        expect(SIGNAL_LAP_COLUMNS).toContain('belt_speed_mps')
        expect(SIGNAL_LAP_COLUMNS).toContain('belt_distance_m')
    })
})
