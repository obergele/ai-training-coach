import { describe, it, expect } from 'vitest'
import { summariseWeeklyGoals, type GoalSession, type WeeklyGoalTarget } from './weekly-summary'

const SICK = 'sick-type'
const RUN = 'run-type'

function goal(year: number, week: number, duration = 120, load = 400): WeeklyGoalTarget {
    return { year, week, duration_target_minutes: duration, load_target: load }
}

function session(date: string, duration: number | null, load: number | null, type = RUN): GoalSession {
    return { date, duration_minutes: duration, load, activity_type_id: type }
}

describe('summariseWeeklyGoals', () => {
    // 2026-10-26 is the Monday of ISO week 2026-W44.
    it('counts a week as both met when duration and load reach their targets', () => {
        const summary = summariseWeeklyGoals(
            [goal(2026, 44)],
            [session('2026-10-26', 60, 200), session('2026-10-28', 60, 200)],
            2026,
            SICK,
        )

        expect(summary).toEqual({ total: 1, both: 1, either: 0, neither: 0, sick: 0 })
    })

    it('counts a week as either met when only one target is reached', () => {
        const summary = summariseWeeklyGoals(
            [goal(2026, 44)],
            [session('2026-10-26', 150, 100)],
            2026,
            SICK,
        )

        expect(summary).toEqual({ total: 1, both: 0, either: 1, neither: 0, sick: 0 })
    })

    it('counts a goal week with no sessions as neither met', () => {
        const summary = summariseWeeklyGoals([goal(2026, 44)], [], 2026, SICK)

        expect(summary).toEqual({ total: 1, both: 0, either: 0, neither: 1, sick: 0 })
    })

    it('treats a missing duration or load as zero', () => {
        const summary = summariseWeeklyGoals(
            [goal(2026, 44, 60, 0)],
            [session('2026-10-26', null, null)],
            2026,
            SICK,
        )

        expect(summary).toEqual({ total: 1, both: 0, either: 1, neither: 0, sick: 0 })
    })

    it('ignores goals from other years', () => {
        const summary = summariseWeeklyGoals(
            [goal(2025, 44), goal(2026, 44)],
            [],
            2026,
            SICK,
        )

        expect(summary.total).toBe(1)
    })

    // 2027-01-01 is a Friday, so it belongs to ISO week 2026-W53, not 2027.
    it('assigns a session to its ISO week across the new year', () => {
        const summary = summariseWeeklyGoals(
            [goal(2026, 53)],
            [session('2027-01-01', 120, 400)],
            2026,
            SICK,
        )

        expect(summary.both).toBe(1)
    })

    it('counts a week with a sick session, alongside its met/unmet bucket', () => {
        const summary = summariseWeeklyGoals(
            [goal(2026, 43), goal(2026, 44)],
            [session('2026-10-27', 30, 10, SICK)],
            2026,
            SICK,
        )

        expect(summary).toEqual({ total: 2, both: 0, either: 0, neither: 2, sick: 1 })
    })

    it('counts no sick weeks when the user has no Sick activity type', () => {
        const summary = summariseWeeklyGoals(
            [goal(2026, 44)],
            [session('2026-10-27', 30, 10, SICK)],
            2026,
            undefined,
        )

        expect(summary.sick).toBe(0)
    })
})
