import { describe, it, expect } from 'vitest'
import { longStructure, qualityStructure, raceStructure, timeTrialStructure, easyStructure, type StructureContext } from '@/utils/running/plan/structure'
import type { Structure } from '@/utils/running/plan/types'
import { buildZones } from '@/utils/running/plan/zones'
import accepted from './__fixtures__/workout-accepted.json'
import { toGarminWorkout, type PayloadSession, type PayloadWorkout } from './workout-payload'

const RUNNING = { sportTypeId: 1, sportTypeKey: 'running' }
const HR_ZONE = { workoutTargetTypeId: 4, workoutTargetTypeKey: 'heart.rate.zone' }
const PACE_ZONE = { workoutTargetTypeId: 6, workoutTargetTypeKey: 'pace.zone' }
const NO_TARGET = { workoutTargetTypeId: 1, workoutTargetTypeKey: 'no.target' }
const TIME = { conditionTypeId: 2, conditionTypeKey: 'time' }
const DISTANCE = { conditionTypeId: 3, conditionTypeKey: 'distance' }

const FOUR_BY_FOUR: Structure = {
    segments: [
        { label: 'Warm-up', steps: [{ kind: 'warmup', distance_m: 2000, hr_max: 152 }] },
        { label: 'Main', repeat: 4, steps: [{ kind: 'work', seconds: 240, hr_range: [171, 180], pace_s_per_km: [265, 265] }, { kind: 'recover', seconds: 180 }] },
        { label: 'Cool-down', steps: [{ kind: 'cooldown', distance_m: 1500, hr_max: 152 }] },
    ],
}
const workout = (over: Partial<PayloadWorkout> = {}): PayloadWorkout =>
    ({ id: 'w1', kind: 'intervals', environment: 'outdoor', structure: FOUR_BY_FOUR, title: '4×4 min', est_minutes: 45, ...over })
const session = (over: Partial<PayloadSession> = {}): PayloadSession =>
    ({ title: '4×4 min', notes: '2 km easy (≤ 152 bpm). 4 × 4 min at 171–180 bpm, 3 min easy jog. 1.5 km easy.', intensity: 'hard', duration_minutes: 45, ...over })
const stepsOf = (payload: ReturnType<typeof toGarminWorkout>) => payload.workoutSegments[0].workoutSteps

describe('toGarminWorkout (§10.3, W5)', () => {
    it('builds a 4×4 the way the spike payload was accepted: warm-up, a repeat group, cool-down, numbered in order', () => {
        expect(toGarminWorkout(workout(), session())).toEqual({
            workoutName: 'ST · 4×4 min',
            description: '2 km easy (≤ 152 bpm). 4 × 4 min at 171–180 bpm, 3 min easy jog. 1.5 km easy.',
            sportType: RUNNING,
            workoutSegments: [{
                segmentOrder: 1,
                sportType: RUNNING,
                workoutSteps: [
                    { type: 'ExecutableStepDTO', stepOrder: 1, stepType: { stepTypeId: 1, stepTypeKey: 'warmup' }, endCondition: DISTANCE, endConditionValue: 2000, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 },
                    {
                        type: 'RepeatGroupDTO', stepOrder: 2, stepType: { stepTypeId: 6, stepTypeKey: 'repeat' }, numberOfIterations: 4, smartRepeat: false,
                        workoutSteps: [
                            { type: 'ExecutableStepDTO', stepOrder: 3, stepType: { stepTypeId: 3, stepTypeKey: 'interval' }, endCondition: TIME, endConditionValue: 240, targetType: HR_ZONE, targetValueOne: 171, targetValueTwo: 180, description: 'Guide pace 4:25/km' },
                            { type: 'ExecutableStepDTO', stepOrder: 4, stepType: { stepTypeId: 4, stepTypeKey: 'recovery' }, endCondition: TIME, endConditionValue: 180, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 },
                        ],
                    },
                    { type: 'ExecutableStepDTO', stepOrder: 5, stepType: { stepTypeId: 2, stepTypeKey: 'cooldown' }, endCondition: DISTANCE, endConditionValue: 1500, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 },
                ],
            }],
        })
    })

    it('uses only the shapes and codes the spike saw Garmin accept', () => {
        const fixture = accepted as { sportType: unknown; workoutSegments: { workoutSteps: { stepType: unknown }[] }[] }
        const payload = toGarminWorkout(workout(), session())
        expect(payload.sportType).toEqual(fixture.sportType)
        const fixtureTypes = JSON.stringify(fixture.workoutSegments[0].workoutSteps.map(s => s.stepType))
        for (const type of [{ stepTypeId: 1, stepTypeKey: 'warmup' }, { stepTypeId: 6, stepTypeKey: 'repeat' }, { stepTypeId: 3, stepTypeKey: 'interval' }, { stepTypeId: 2, stepTypeKey: 'cooldown' }]) {
            expect(fixtureTypes).toContain(JSON.stringify(type))
        }
    })

    it('keeps a 3×10 recovery untargeted, unlike a 4×4 recovery', () => {
        const tempo: Structure = { segments: [{ label: 'Main', repeat: 3, steps: [{ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }] }] }
        const group = stepsOf(toGarminWorkout(workout({ kind: 'tempo', structure: tempo }), session()))[0]
        expect(group).toMatchObject({ type: 'RepeatGroupDTO', numberOfIterations: 3 })
        expect((group as { workoutSteps: unknown[] }).workoutSteps[1]).toMatchObject({ stepType: { stepTypeKey: 'recovery' }, targetType: NO_TARGET })
    })

    it('steers a treadmill 3×10 by HR, with the starting belt speed in the step note', () => {
        const tempo: Structure = { segments: [{ label: 'Main', repeat: 3, steps: [
            { kind: 'work', seconds: 600, hr_range: [158, 166], speed_kmh: 13, incline_pct: 1 },
            { kind: 'recover', seconds: 120, speed_kmh: 9.4, incline_pct: 1 },
        ] }] }
        const [work, recover] = (stepsOf(toGarminWorkout(workout({ kind: 'tempo', environment: 'treadmill', structure: tempo }), session()))[0] as { workoutSteps: unknown[] }).workoutSteps
        expect(work).toMatchObject({ targetType: HR_ZONE, targetValueOne: 158, targetValueTwo: 166, description: 'Start at 13.0 km/h, adjust to HR' })
        expect(recover).toMatchObject({ targetType: NO_TARGET, description: 'Belt 9.4 km/h' })
    })

    it('steers a long finish by HR, then by a pace target 5 s/km either side of goal pace', () => {
        const long: Structure = { segments: [{ label: 'Main', steps: [
            { kind: 'steady', distance_m: 11000, hr_max: 152, pace_s_per_km: [330, 372] },
            { kind: 'work', distance_m: 3000, pace_s_per_km: [284, 284] },
        ] }] }
        const [steady, finish] = stepsOf(toGarminWorkout(workout({ kind: 'long_finish', structure: long }), session()))
        expect(steady).toMatchObject({ stepType: { stepTypeKey: 'interval' }, endCondition: DISTANCE, endConditionValue: 11000, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 })
        // 279 s/km is 3.584 m/s, 289 s/km is 3.460 m/s: the faster bound first, as the spike sent it.
        expect(finish).toMatchObject({ endConditionValue: 3000, targetType: PACE_ZONE, targetValueOne: 3.584, targetValueTwo: 3.46 })
        expect(finish).not.toHaveProperty('description')
    })

    it('turns a treadmill belt speed into a pace target, and names the belt speed', () => {
        const trial: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'work', distance_m: 5000, speed_kmh: 13.6, incline_pct: 1 }] }] }
        // 13.6 km/h is 264.7 s/km: 259.7 and 269.7 s/km are 3.851 and 3.708 m/s.
        expect(stepsOf(toGarminWorkout(workout({ kind: 'time_trial', environment: 'treadmill', structure: trial }), session()))[0])
            .toMatchObject({ targetType: PACE_ZONE, targetValueOne: 3.851, targetValueTwo: 3.708, description: 'Belt 13.6 km/h' })
    })

    it('sends strides untargeted, after an HR-steered easy run', () => {
        const easy: Structure = { segments: [
            { label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152, pace_s_per_km: [330, 372] }] },
            { label: 'Strides', repeat: 6, steps: [{ kind: 'work', seconds: 20 }, { kind: 'recover', seconds: 40 }] },
        ] }
        const [run, strides] = stepsOf(toGarminWorkout(workout({ kind: 'easy_strides', structure: easy }), session()))
        expect(run).toMatchObject({ stepOrder: 1, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152 })
        expect(strides).toMatchObject({ type: 'RepeatGroupDTO', stepOrder: 2, numberOfIterations: 6 })
        expect((strides as { workoutSteps: unknown[] }).workoutSteps).toEqual([
            expect.objectContaining({ stepOrder: 3, endConditionValue: 20, targetType: NO_TARGET }),
            expect.objectContaining({ stepOrder: 4, endConditionValue: 40, targetType: NO_TARGET }),
        ])
    })

    it('falls back to the E range outdoors and to the belt speed on the treadmill when no HR is known', () => {
        const outdoor: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, pace_s_per_km: [330, 372] }] }] }
        expect(stepsOf(toGarminWorkout(workout({ kind: 'easy', structure: outdoor }), session()))[0])
            .toMatchObject({ targetType: PACE_ZONE, targetValueOne: 3.03, targetValueTwo: 2.688 })
        const treadmill: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', seconds: 2400, speed_kmh: 10.2, incline_pct: 1 }] }] }
        expect(stepsOf(toGarminWorkout(workout({ kind: 'easy', environment: 'treadmill', structure: treadmill }), session()))[0])
            .toMatchObject({ endCondition: TIME, endConditionValue: 2400, targetType: NO_TARGET, description: 'Belt 10.2 km/h' })
    })

    it('sends a softened session as its easy variant: one step of its minutes at the easy cap (W6)', () => {
        const softened = session({ title: 'Easy 30 min', notes: 'Softened by your coach from 4×4 min. 30 min easy (≤ 152 bpm).', intensity: 'easy', duration_minutes: 30 })
        const payload = toGarminWorkout(workout(), softened)
        expect(payload.workoutName).toBe('ST · Easy 30 min')
        expect(stepsOf(payload)).toEqual([{
            type: 'ExecutableStepDTO', stepOrder: 1, stepType: { stepTypeId: 3, stepTypeKey: 'interval' },
            endCondition: TIME, endConditionValue: 1800, targetType: HR_ZONE, targetValueOne: 132, targetValueTwo: 152,
        }])
    })

    it("falls back to the workout's title and leaves the description out without notes", () => {
        const payload = toGarminWorkout(workout(), session({ title: null, notes: null }))
        expect(payload.workoutName).toBe('ST · 4×4 min')
        expect(payload).not.toHaveProperty('description')
    })

    it('drops a step with no length, and refuses a workout with nothing left to run (W7)', () => {
        // A long finish written before W12, whose steady part is 0 m.
        const legacy: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0, hr_max: 152 }, { kind: 'work', distance_m: 5000, pace_s_per_km: [284, 284] }] }] }
        expect(stepsOf(toGarminWorkout(workout({ kind: 'long_finish', structure: legacy }), session()))).toEqual([
            expect.objectContaining({ stepOrder: 1, endConditionValue: 5000, targetType: PACE_ZONE }),
        ])
        const empty: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 0 }] }] }
        expect(() => toGarminWorkout(workout({ id: 'w0', structure: empty }), session())).toThrow('workout w0: no step to run')
    })
})

describe('toGarminWorkout golden payloads (§13: a changed payload is a visible diff in review)', () => {
    const zones = buildZones(45, { max: 190, rest: 50, lthr: 172 })
    const outdoor: StructureContext = { zones, environment: 'outdoor', vdot: 45, goalPace: 284 }
    const treadmill: StructureContext = { ...outdoor, environment: 'treadmill' }
    const cases: [string, PayloadWorkout][] = [
        ['4x4 outdoor', workout({ structure: qualityStructure('intervals_4x4', outdoor) })],
        ['3x10 treadmill', workout({ kind: 'tempo', environment: 'treadmill', title: '3×10 min', structure: qualityStructure('tempo_3x10', treadmill) })],
        ['3x3 km at goal pace', workout({ kind: 'race_pace', title: '3×3 km at goal pace', structure: qualityStructure('rp_half_3x3k', outdoor) })],
        ['long finish', workout({ kind: 'long_finish', title: 'Long run 16 km, last 5 km at goal pace', structure: longStructure(16, 5, outdoor) })],
        ['time trial treadmill', workout({ kind: 'time_trial', environment: 'treadmill', title: '5K time trial', structure: timeTrialStructure(treadmill) })],
        ['easy with strides', workout({ kind: 'easy_strides', title: 'Easy 6 km + strides', structure: easyStructure({ km: 6 }, 6, outdoor) })],
        ['race', workout({ kind: 'race', title: 'Race: half marathon', structure: raceStructure('half', 284) })],
    ]

    it('matches the golden file', async () => {
        const payloads = Object.fromEntries(cases.map(([name, w]) => [name, toGarminWorkout(w, session({ title: w.title, notes: `${w.title} notes` }))]))
        await expect(JSON.stringify(payloads, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/watch-payloads.golden.json')
    })
})
