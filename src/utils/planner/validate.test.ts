import { describe, it, expect } from 'vitest'
import { validateRequests, MAX_WEEKLY_EFFORTS } from '@/utils/planner/schedule'
import type { EffortRequest } from '@/utils/planner/schedule'

describe('validateRequests', () => {
    it('MAX_WEEKLY_EFFORTS is 7', () => {
        expect(MAX_WEEKLY_EFFORTS).toBe(7)
    })

    it('rejects an empty list (0 efforts)', () => {
        const result = validateRequests([])
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toMatch(/at least one/i)
        }
    })

    it('rejects a list whose counts sum to 0', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 0 },
            { activityTypeId: 'tennis', count: 0 },
        ]
        const result = validateRequests(requests)
        expect(result.ok).toBe(false)
    })

    it('rejects when total requested sessions exceed 7', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 5 },
            { activityTypeId: 'tennis', count: 3 },
        ]
        const result = validateRequests(requests)
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toMatch(/at most 7|more than 7|7 sessions/i)
        }
    })

    it('accepts exactly 7 total sessions', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 4 },
            { activityTypeId: 'gym', count: 3 },
        ]
        expect(validateRequests(requests).ok).toBe(true)
    })

    it('accepts a valid list between 1 and 7 sessions', () => {
        const requests: EffortRequest[] = [
            { activityTypeId: 'run', count: 2 },
            { activityTypeId: 'tennis', count: 1 },
        ]
        expect(validateRequests(requests).ok).toBe(true)
    })
})
