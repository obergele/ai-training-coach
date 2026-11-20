import { describe, it, expect } from 'vitest'
import { buildRunningBrief, runActivityTypeId, sessionMinutes, withoutRunTargets } from './running-brief'
import { CLOCK, GYM, RUN, TREADMILL, baseInputs, runWorkout, runningInput } from './__fixtures__/fixtures'
import type { ActivityTypeInput, RunningInput } from './types'

const TYPES: ActivityTypeInput[] = [...baseInputs().activityTypes, { id: TREADMILL, name: 'Treadmill', category: 'TREADMILL' }]
const brief = (overrides: Partial<RunningInput> = {}, held: string[] = [], types: ActivityTypeInput[] = TYPES) =>
    buildRunningBrief({ running: runningInput(overrides), today: CLOCK.today, activityTypes: types, heldByStarted: new Set(held) })

describe('sessionMinutes (plan decision C7)', () => {
    it('keeps an estimate inside the session bounds and clamps one outside them', () => {
        expect(sessionMinutes(55)).toBe(55)
        expect(sessionMinutes(17)).toBe(20)
        expect(sessionMinutes(300)).toBe(240)
    })
})

describe('runActivityTypeId (§8, plan decision C8)', () => {
    it("takes the owner's first RUN type by name outdoors, and the first TREADMILL type on the treadmill", () => {
        const types: ActivityTypeInput[] = [
            { id: 'trail', name: 'Trail', category: 'RUN' },
            { id: 'run', name: 'Run', category: 'RUN' },
            { id: 'tm', name: 'Treadmill', category: 'TREADMILL' },
        ]
        expect(runActivityTypeId({ environment: 'outdoor', kind: 'long' }, types)).toBe('run')
        expect(runActivityTypeId({ environment: 'treadmill', kind: 'intervals' }, types)).toBe('tm')
    })

    it('always puts the race on a RUN type', () => {
        expect(runActivityTypeId({ environment: 'treadmill', kind: 'race' }, TYPES)).toBe(RUN)
    })

    it('answers null when the owner has no type of that category', () => {
        expect(runActivityTypeId({ environment: 'treadmill', kind: 'easy' }, baseInputs().activityTypes)).toBeNull()
    })
})

describe('withoutRunTargets (§8)', () => {
    it('drops the RUN and TREADMILL weekly targets and keeps the rest', () => {
        const targets = [{ activity_type_id: RUN, per_week: 3 }, { activity_type_id: TREADMILL, per_week: 2 }, { activity_type_id: GYM, per_week: 1 }]
        expect(withoutRunTargets(targets, TYPES)).toEqual([{ activity_type_id: GYM, per_week: 1 }])
    })
})

describe('buildRunningBrief (§8)', () => {
    it("prescribes the planned runs of every week the window touches, in week and slot order, with this week's phase", () => {
        expect(brief()).toEqual({
            phase: 'base',
            environment: 'outdoor',
            race_date: null,
            last_review: 'The long run held its HR cap; nothing to change.',
            prescribed: [
                { workout_id: 'w-tempo', week_start: '2026-10-05', week_end: '2026-10-11', slot: 1, kind: 'tempo', intensity: 'moderate', est_minutes: 55, title: '3×10 min', activity_type_id: RUN, fixed_date: null },
                { workout_id: 'w-long', week_start: '2026-10-05', week_end: '2026-10-11', slot: 2, kind: 'long', intensity: 'easy', est_minutes: 75, title: 'Long run 12 km', activity_type_id: RUN, fixed_date: null },
                { workout_id: 'w-intervals', week_start: '2026-10-12', week_end: '2026-10-18', slot: 1, kind: 'intervals', intensity: 'hard', est_minutes: 50, title: '4×4 min', activity_type_id: RUN, fixed_date: null },
            ],
        })
    })

    it('leaves out a week the window does not touch', () => {
        const outside = [runWorkout({ id: 'later', week_start: '2026-10-19' }), runWorkout({ id: 'earlier', week_start: '2026-09-28' })]
        expect(brief({ workouts: outside }).prescribed).toEqual([])
    })

    it('leaves out a run a started session holds (plan decision C4)', () => {
        expect(brief({}, ['w-tempo']).prescribed.map(p => p.workout_id)).toEqual(['w-long', 'w-intervals'])
    })

    it('leaves out a treadmill run when the owner has no TREADMILL type', () => {
        const running = { workouts: [runWorkout({ id: 'tm', environment: 'treadmill' })] }
        expect(brief(running, [], baseInputs().activityTypes).prescribed).toEqual([])
        expect(brief(running).prescribed[0]).toMatchObject({ workout_id: 'tm', activity_type_id: TREADMILL })
    })

    it('fixes the race to its day, once its day is inside the window (plan decision C6)', () => {
        const race = runWorkout({ id: 'w-race', week_start: '2026-10-05', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 105, title: 'Race: half marathon' })
        expect(brief({ race_date: '2026-10-11', workouts: [race] }).prescribed[0]).toMatchObject({ workout_id: 'w-race', fixed_date: '2026-10-11', est_minutes: 105 })
        const later = runWorkout({ ...race, week_start: '2026-10-12' })
        expect(brief({ race_date: '2026-10-18', workouts: [later] }).prescribed).toEqual([])
    })

    it("clamps a fast 5K race's length to the session floor (plan decision C7)", () => {
        const race = runWorkout({ id: 'w-race', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 17, title: 'Race: 5K' })
        expect(brief({ race_date: '2026-10-10', workouts: [race] }).prescribed[0].est_minutes).toBe(20)
    })

    it('has no phase or environment while the plan has no workout this week (plan decision C13)', () => {
        const next = runningInput().workouts.filter(w => w.week_start === '2026-10-12')
        expect(brief({ workouts: next })).toMatchObject({ phase: null, environment: null })
    })
})
