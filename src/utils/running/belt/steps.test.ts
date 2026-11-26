import { describe, it, expect } from 'vitest'
import type { Structure } from '@/utils/running/plan/types'
import { expandSteps, prefillKey } from './steps'

const TREADMILL_3X10: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152, incline_pct: 1 }] },
        {
            label: 'Main', repeat: 3, steps: [
                { kind: 'work', seconds: 600, hr_range: [158, 166], speed_kmh: 12.8, incline_pct: 1 },
                { kind: 'recover', seconds: 120, speed_kmh: 8, incline_pct: 1 },
            ],
        },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152, incline_pct: 1 }] },
    ],
}

describe('expandSteps (spec §4)', () => {
    it('writes out every step of every repeat, the last recovery included, with its prescribed speed', () => {
        expect(expandSteps(TREADMILL_3X10).map(t => [t.label, t.amount, t.prescribed_kmh])).toEqual([
            ['Warm-up', '2 km', null],
            ['Rep 1', '10 min', 12.8], ['Recovery 1', '2 min', 8],
            ['Rep 2', '10 min', 12.8], ['Recovery 2', '2 min', 8],
            ['Rep 3', '10 min', 12.8], ['Recovery 3', '2 min', 8],
            ['Cool-down', '1.5 km', null],
        ])
    })

    it('labels an easy run with strides, and a long finish, by step kind', () => {
        const easy: Structure = {
            segments: [
                { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152 }] },
                { label: 'Strides', repeat: 2, steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
            ],
        }
        expect(expandSteps(easy).map(t => [t.label, t.amount, t.segment, t.kind])).toEqual([
            ['Run', '6 km', 'Main', 'steady'],
            ['Stride 1', '20 s', 'Strides', 'work'], ['Stride recovery 1', '40 s', 'Strides', 'recover'],
            ['Stride 2', '20 s', 'Strides', 'work'], ['Stride recovery 2', '40 s', 'Strides', 'recover'],
        ])
        const finish: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 9000 }, { kind: 'work', distance_m: 3000, speed_kmh: 12 }] }] }
        expect(expandSteps(finish).map(t => t.label)).toEqual(['Run', 'Work'])
    })

    it('labels a single stride as a stride, not as work (roborev 430)', () => {
        const one: Structure = {
            segments: [
                { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000 }] },
                { label: 'Strides', steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
            ],
        }
        expect(expandSteps(one).map(t => t.label)).toEqual(['Run', 'Stride 1', 'Stride recovery 1'])
    })

    it('keys a step for prefilling by its segment and kind', () => {
        expect(prefillKey('Strides', 'work')).toBe('Strides/work')
    })
})
