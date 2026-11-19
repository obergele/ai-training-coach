import { describe, it, expect } from 'vitest'
import { goalCheck } from './goal-check'
import { raceWeeks } from './phases'

describe('goalCheck', () => {
    // 20 weeks to Sunday 11 April 2027: 15 training weeks once 3 cutbacks and 2 taper weeks are out,
    // 5 of them outdoor (23 Nov and the four March peak weeks) and 10 on the treadmill.
    const half = raceWeeks('half', '2026-11-23', '2027-04-11')

    it('adds 0.25 per outdoor and 0.125 per treadmill training week', () => {
        expect(goalCheck({ vdot: 45, distance: 'half', goal_seconds: 5700, weeks: half, fromWeek: '2026-11-23' })).toEqual({
            status: 'stretch',
            expected_vdot: 47.5,
            predicted_seconds: 5740,
            predicted_now_seconds: 6014,
            outdoor_weeks: 5,
            treadmill_weeks: 10,
        })
    })

    it('is on track at or above the prediction, a stretch within 3%, unrealistic beyond', () => {
        const status = (goal: number) => goalCheck({ vdot: 45, distance: 'half', goal_seconds: goal, weeks: half, fromWeek: '2026-11-23' }).status
        expect(status(5740)).toBe('on_track')
        expect(status(5739)).toBe('stretch')
        expect(status(5568)).toBe('stretch')
        expect(status(5567)).toBe('unrealistic')
    })

    it('counts only the weeks from fromWeek on', () => {
        const later = goalCheck({ vdot: 45, distance: 'half', goal_seconds: 5700, weeks: half, fromWeek: '2027-03-01' })
        expect(later).toMatchObject({ outdoor_weeks: 4, treadmill_weeks: 0, expected_vdot: 46 })
    })

    it('caps the expected gain at 4', () => {
        const long5k = raceWeeks('5k', '2027-01-04', '2027-10-03')
        expect(goalCheck({ vdot: 40, distance: '5k', goal_seconds: 1300, weeks: long5k, fromWeek: '2027-01-04' }))
            .toMatchObject({ expected_vdot: 44, outdoor_weeks: 24, treadmill_weeks: 6, predicted_seconds: 1334 })
    })
})
