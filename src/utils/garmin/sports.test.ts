import { describe, it, expect } from 'vitest'
import { RUNNING_SPORTS, TREADMILL_SPORTS, isRunningSport, isTreadmillSport } from './sports'

describe('running sports', () => {
    it('counts every running typeKey, outdoor and indoor', () => {
        for (const sport of ['running', 'treadmill_running', 'indoor_running', 'trail_running', 'track_running', 'virtual_run']) {
            expect(isRunningSport(sport), sport).toBe(true)
        }
    })

    it('does not count other sports or a missing key', () => {
        expect(isRunningSport('strength_training')).toBe(false)
        expect(isRunningSport('cycling')).toBe(false)
        expect(isRunningSport(null)).toBe(false)
    })

    it('treats only indoor running as treadmill', () => {
        expect(isTreadmillSport('treadmill_running')).toBe(true)
        expect(isTreadmillSport('indoor_running')).toBe(true)
        expect(isTreadmillSport('running')).toBe(false)
        expect(isTreadmillSport(null)).toBe(false)
    })

    it('keeps every treadmill sport inside the running list', () => {
        for (const sport of TREADMILL_SPORTS) expect(RUNNING_SPORTS).toContain(sport)
    })
})
