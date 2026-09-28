import { describe, it, expect } from 'vitest'
import { DEFAULT_TRAINING_PROFILE, parseTrainingProfile, trainingProfileSchema } from './profile'

const RUN = '11111111-1111-4111-8111-111111111111'

describe('trainingProfileSchema', () => {
    it('accepts a complete profile', () => {
        const parsed = trainingProfileSchema.safeParse({
            timezone: 'Europe/Helsinki',
            coach_notes: '3 runs: one short easy, one interval, one long easy.',
            weekly_targets: [{ activity_type_id: RUN, per_week: 3 }],
            commitments: [{ activity_type_id: RUN, weekday: 2, start_time: '18:00', duration_minutes: 90, label: 'Tennis practice' }],
        })
        expect(parsed.success).toBe(true)
    })

    it('rejects an unknown timezone, a bad time, and out-of-range numbers', () => {
        expect(trainingProfileSchema.safeParse({ ...DEFAULT_TRAINING_PROFILE, timezone: 'Mars/Olympus' }).success).toBe(false)
        expect(trainingProfileSchema.safeParse({
            ...DEFAULT_TRAINING_PROFILE,
            commitments: [{ activity_type_id: RUN, weekday: 2, start_time: '6pm', duration_minutes: 90, label: 'x' }],
        }).success).toBe(false)
        expect(trainingProfileSchema.safeParse({
            ...DEFAULT_TRAINING_PROFILE,
            weekly_targets: [{ activity_type_id: RUN, per_week: 8 }],
        }).success).toBe(false)
        expect(trainingProfileSchema.safeParse({
            ...DEFAULT_TRAINING_PROFILE,
            commitments: [{ activity_type_id: RUN, weekday: 7, start_time: '18:00', duration_minutes: 90, label: 'x' }],
        }).success).toBe(false)
    })
})

describe('parseTrainingProfile', () => {
    it('reads a database row', () => {
        const { profile, warning } = parseTrainingProfile({
            timezone: 'Europe/Helsinki', coach_notes: 'notes',
            weekly_targets: [{ activity_type_id: RUN, per_week: 3 }], commitments: [],
        })
        expect(warning).toBeNull()
        expect(profile.timezone).toBe('Europe/Helsinki')
        expect(profile.weekly_targets).toHaveLength(1)
    })

    it('falls back to the defaults with a warning when the row does not parse', () => {
        const { profile, warning } = parseTrainingProfile({ timezone: 'UTC', weekly_targets: 'nope' })
        expect(profile).toEqual(DEFAULT_TRAINING_PROFILE)
        expect(warning).not.toBeNull()
    })

    it('returns the defaults for a missing row', () => {
        expect(parseTrainingProfile(null).profile).toEqual(DEFAULT_TRAINING_PROFILE)
    })
})
