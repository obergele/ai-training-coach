import { describe, it, expect } from 'vitest'
import type { Step, Structure } from '@/utils/running/plan/types'
import { keyTarget } from './target'

const main = (...steps: Step[]): Structure => ({
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 3, steps },
    ],
})

describe('keyTarget (§9.2)', () => {
    it('shows an HR band with its guide pace outdoors, or its starting belt speed on the treadmill', () => {
        expect(keyTarget(main({ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }), 172))
            .toBe('158–166 bpm (Z3–Z4, ~4:41/km)')
        expect(keyTarget(main({ kind: 'work', seconds: 240, hr_range: [170, 179], speed_kmh: 13.6, incline_pct: 1 }), 172))
            .toBe('170–179 bpm (Z4–Z5, start 13.6 km/h)')
    })

    it('shows a pace for race-pace work outdoors, a belt speed on the treadmill', () => {
        expect(keyTarget(main({ kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }), 172)).toBe('4:59/km')
        expect(keyTarget(main({ kind: 'work', distance_m: 3000, speed_kmh: 12, incline_pct: 1 }), 172)).toBe('12.0 km/h')
    })

    it("shows a long finish's goal pace, not its easy part", () => {
        expect(keyTarget(main({ kind: 'steady', distance_m: 12000, hr_max: 152 }, { kind: 'work', distance_m: 3000, pace_s_per_km: [299, 299] }), 172)).toBe('4:59/km')
    })

    it('shows the HR cap of an easy run, else its E range, else its belt speed', () => {
        expect(keyTarget(main({ kind: 'steady', distance_m: 6000, hr_max: 152, pace_s_per_km: [330, 372] }), 172)).toBe('≤ 152 bpm (Z2)')
        expect(keyTarget(main({ kind: 'steady', distance_m: 6000, pace_s_per_km: [330, 372] }), 172)).toBe('5:30–6:12/km')
        expect(keyTarget(main({ kind: 'steady', seconds: 1800, speed_kmh: 10.2, incline_pct: 1 }), 172)).toBe('10.2 km/h')
    })

    it('shows no Garmin zone without LTHR', () => {
        expect(keyTarget(main({ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }), null)).toBe('158–166 bpm (~4:41/km)')
        expect(keyTarget(main({ kind: 'work', seconds: 600, hr_range: [158, 166] }), null)).toBe('158–166 bpm')
        expect(keyTarget(main({ kind: 'steady', distance_m: 6000, hr_max: 152 }), null)).toBe('≤ 152 bpm')
    })

    it('has nothing to show without a Main segment', () => {
        expect(keyTarget({ segments: [] }, 172)).toBeNull()
    })
})
