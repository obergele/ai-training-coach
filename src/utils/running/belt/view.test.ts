import { describe, it, expect } from 'vitest'
import type { Structure } from '@/utils/running/plan/types'
import type { BeltEntryRow } from './types'
import { beltStatusText, beltView, lastSpeeds, TIME_TRIAL_NOTE } from './view'

const TODAY = '2026-12-08'
const TEMPO: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 2, steps: [{ kind: 'work', seconds: 600, speed_kmh: 12.8 }, { kind: 'recover', seconds: 120, speed_kmh: 8 }] },
    ],
}
const workout = (over: Partial<{ environment: 'treadmill' | 'outdoor'; status: 'planned' | 'completed' | 'missed'; kind: 'tempo' | 'time_trial' }> = {}) =>
    ({ environment: 'treadmill' as const, status: 'planned' as const, kind: 'tempo' as const, structure: TEMPO, ...over })
const entry = (over: Partial<BeltEntryRow> = {}): BeltEntryRow => ({
    id: 'e', running_workout_id: 'w', garmin_activity_id: null, applied_at: null, apply_error: null, updated_at: '2026-12-07T20:00:00Z',
    steps: [
        { label: 'Warm-up', segment: 'Warm-up', kind: 'warmup', speed_kmh: 9.5 },
        { label: 'Rep 1', segment: 'Main', kind: 'work', speed_kmh: 13 }, { label: 'Recovery 1', segment: 'Main', kind: 'recover', speed_kmh: 8 },
        { label: 'Rep 2', segment: 'Main', kind: 'work', speed_kmh: 13.2 }, { label: 'Recovery 2', segment: 'Main', kind: 'recover', speed_kmh: 8 },
    ],
    ...over,
})

describe('beltView (treadmill belt speeds §4)', () => {
    it('shows only on a treadmill run that is completed, or planned for today or earlier, and never on a missed one', () => {
        const none = new Map<string, number>()
        expect(beltView(workout(), TODAY, TODAY, undefined, none)).not.toBeNull()
        expect(beltView(workout(), '2026-12-07', TODAY, undefined, none)).not.toBeNull()
        expect(beltView(workout(), '2026-12-09', TODAY, undefined, none)).toBeNull()
        expect(beltView(workout(), null, TODAY, undefined, none)).toBeNull()
        expect(beltView(workout({ status: 'completed' }), null, TODAY, undefined, none)).not.toBeNull()
        expect(beltView(workout({ status: 'missed' }), TODAY, TODAY, undefined, none)).toBeNull()
        expect(beltView(workout({ environment: 'outdoor' }), TODAY, TODAY, undefined, none)).toBeNull()
    })

    it('pre-fills the saved speeds first, then the prescribed ones, then the last saved for that kind of step, else nothing', () => {
        const prescribed = beltView(workout(), TODAY, TODAY, undefined, new Map())!
        expect(prescribed.rows).toEqual([
            { label: 'Warm-up', amount: '2 km', speed: '' },
            { label: 'Rep 1', amount: '10 min', speed: '12.8' }, { label: 'Recovery 1', amount: '2 min', speed: '8.0' },
            { label: 'Rep 2', amount: '10 min', speed: '12.8' }, { label: 'Recovery 2', amount: '2 min', speed: '8.0' },
        ])
        expect(beltView(workout(), TODAY, TODAY, undefined, new Map([['Warm-up/warmup', 9]]))!.rows[0].speed).toBe('9.0')
        expect(beltView(workout(), TODAY, TODAY, entry(), new Map())!.rows.map(r => r.speed)).toEqual(['9.5', '13.0', '8.0', '13.2', '8.0'])
        // A saved entry from before the workout changed shape is not used row by row.
        expect(beltView(workout(), TODAY, TODAY, entry({ steps: entry().steps.slice(0, 3) }), new Map())!.rows[1].speed).toBe('12.8')
    })

    it('reports the status of the saved entry, and notes a time trial already scored', () => {
        const none = new Map<string, number>()
        expect(beltView(workout(), TODAY, TODAY, undefined, none)).toMatchObject({ status: 'none', statusText: null, note: null })
        expect(beltView(workout(), TODAY, TODAY, entry(), none)).toMatchObject({ status: 'saved', statusText: 'Saved. It is applied when the run syncs.' })
        expect(beltView(workout(), TODAY, TODAY, entry({ applied_at: '2026-12-08T06:00:00Z' }), none)).toMatchObject({ status: 'applied', statusText: 'Applied to the run.' })
        expect(beltView(workout(), TODAY, TODAY, entry({ apply_error: 'two treadmill runs on that day' }), none))
            .toMatchObject({ status: 'error', statusText: "Couldn't match: two treadmill runs on that day." })
        expect(beltView(workout({ kind: 'time_trial', status: 'completed' }), null, TODAY, undefined, none)!.note).toBe(TIME_TRIAL_NOTE)
    })
})

describe('lastSpeeds', () => {
    it('keeps, per segment and kind, the speed from the most recently saved entry', () => {
        const older = entry({ updated_at: '2026-12-01T20:00:00Z' })
        const newer = entry({ updated_at: '2026-12-05T20:00:00Z', steps: [{ label: 'Warm-up', segment: 'Warm-up', kind: 'warmup', speed_kmh: 10 }] })
        const last = lastSpeeds([older, newer])
        expect(last.get('Warm-up/warmup')).toBe(10)
        expect(last.get('Main/work')).toBe(13)
    })
})

describe('beltStatusText', () => {
    it('says nothing without an entry', () => {
        expect(beltStatusText('none', null)).toBeNull()
    })
})
