import { describe, it, expect } from 'vitest'
import { stampRunSessions } from './running-stamp'
import { proposed, runWorkout, runningInput } from './__fixtures__/fixtures'

const workouts = runningInput().workouts

describe('stampRunSessions (running plan spec §8, decision 2)', () => {
    it("copies the workout's title, notes and length onto a run placed as prescribed", () => {
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-tempo', date: '2026-10-08', duration_minutes: 55, intensity: 'moderate', title: 'Tempo', notes: '' })], workouts, 172)
        expect(run).toEqual(proposed({
            running_workout_id: 'w-tempo', date: '2026-10-08', duration_minutes: 55, intensity: 'moderate',
            title: '3×10 min', notes: workouts[0].notes,
        }))
    })

    it("renders a softened run as an easy one of the coach's length (plan decision C5)", () => {
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-intervals', date: '2026-10-12', duration_minutes: 40, intensity: 'easy', title: '4×4', notes: '' })], workouts, 172)
        expect(run).toMatchObject({
            title: 'Easy 40 min',
            notes: 'Softened by your coach from 4×4 min. 40 min easy (≤ 150 bpm, Z2).',
            duration_minutes: 40,
            intensity: 'easy',
        })
    })

    it('labels nothing when the plan has no LTHR', () => {
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-intervals', date: '2026-10-12', duration_minutes: 40, intensity: 'easy', title: '4×4', notes: '' })], workouts, null)
        expect(run.notes).toBe('Softened by your coach from 4×4 min. 40 min easy (≤ 150 bpm).')
    })

    it('gives a run shorter than a session may be the session floor (plan decision C7)', () => {
        const race = runWorkout({ id: 'w-race', kind: 'race', intensity: 'hard', est_minutes: 17, title: 'Race: 5K', notes: 'Race day: 5K at 3:24/km.' })
        const [run] = stampRunSessions([proposed({ running_workout_id: 'w-race', duration_minutes: 20, intensity: 'hard' })], [race], 172)
        expect(run).toMatchObject({ title: 'Race: 5K', duration_minutes: 20 })
    })

    it('leaves every other session as the coach wrote it', () => {
        const gym = proposed({ title: 'Full body', notes: 'Squat, press, row.' })
        expect(stampRunSessions([gym], workouts, 172)).toEqual([gym])
    })
})
