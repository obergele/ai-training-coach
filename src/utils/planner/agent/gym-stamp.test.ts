import { describe, it, expect } from 'vitest'
import { stampGymSessions } from './gym-stamp'
import { GYM, proposed } from './__fixtures__/fixtures'
import type { ActivityTypeInput } from './types'

const TYPES: ActivityTypeInput[] = [
    { id: GYM, name: 'Gym', category: 'GYM' },
    { id: 'crossfit', name: 'CrossFit', category: 'GYM' },
]

describe('stampGymSessions', () => {
    it("names a gym session after its activity type and clears the coach's notes", () => {
        const [session] = stampGymSessions([proposed({ activity_type_id: GYM, duration_minutes: 60, title: 'Lower body', notes: 'Squat 4×6 @ 80 kg, RDL 3×8.' })], TYPES)
        expect(session).toEqual(proposed({ activity_type_id: GYM, duration_minutes: 60, title: 'Gym', notes: '' }))
    })

    it('uses the name of whichever GYM-category type the session is on', () => {
        const [session] = stampGymSessions([proposed({ activity_type_id: 'crossfit', title: 'WOD', notes: '5 rounds.' })], TYPES)
        expect(session).toMatchObject({ title: 'CrossFit', notes: '' })
    })

    it("keeps the coach's length, time and intensity", () => {
        const [session] = stampGymSessions([proposed({ activity_type_id: GYM, start_time: '17:30', duration_minutes: 30, intensity: 'easy' })], TYPES)
        expect(session).toMatchObject({ start_time: '17:30', duration_minutes: 30, intensity: 'easy' })
    })

    it('leaves every other session as the coach wrote it', () => {
        const run = proposed()
        expect(stampGymSessions([run], TYPES)).toEqual([run])
    })
})
