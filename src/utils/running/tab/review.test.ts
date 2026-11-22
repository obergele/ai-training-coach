import { describe, it, expect } from 'vitest'
import { REVIEW_STATUS_LINE, reviewDay, reviewView, stepWords, type ReviewRow } from './review'

const TZ = 'Europe/Helsinki'
const TODAY = '2026-11-22'
const WORKOUTS = [{ id: 'w1', title: '4×4 min', week_start: '2026-11-09' }]
const workoutOf = (id: string) => WORKOUTS.find(w => w.id === id) ?? null
const row = (over: Partial<ReviewRow>): ReviewRow => ({ status: 'done', summary: 'A good week.', applied: [], started_at: '2026-11-21T06:14:00Z', ...over })

describe('stepWords (R22)', () => {
    it('words each operation', () => {
        expect(stepWords({ step: 'op', op: 'ease_workout', workout_id: 'w', to: 'easy', from_title: '4×4 min', distance_km: null, week_start: '2026-11-23', scheduled: '2026-11-26' }, workoutOf))
            .toBe("Eased Thursday's 4×4 min to an easy run")
        expect(stepWords({ step: 'op', op: 'ease_workout', workout_id: 'w', to: 'easy', from_title: '4×4 min', distance_km: null, week_start: '2026-11-30', scheduled: null }, workoutOf))
            .toBe('Eased 4×4 min (week of 30 Nov) to an easy run')
        expect(stepWords({ step: 'op', op: 'ease_workout', workout_id: 'w', to: 'shorter', from_title: 'Long run 14 km', distance_km: 12, week_start: '2026-11-23', scheduled: '2026-11-29' }, workoutOf))
            .toBe("Shortened Sunday's Long run 14 km to 12 km")
        expect(stepWords({ step: 'op', op: 'hold_progression', weeks: 2, until_week: '2026-11-30' }, workoutOf)).toBe('Held your volume and long run for 2 weeks')
        expect(stepWords({ step: 'op', op: 'hold_progression', weeks: 1, until_week: '2026-11-23' }, workoutOf)).toBe('Held your volume and long run for a week')
        expect(stepWords({ step: 'op', op: 'cutback_next_week', week: '2026-11-30' }, workoutOf)).toBe('Made the week of 30 Nov a cutback week')
        expect(stepWords({ step: 'op', op: 'adjust_fitness', vdot_from: 45, vdot_to: 44 }, workoutOf)).toBe('Paces slowed by 1 VDOT point')
        expect(stepWords({ step: 'op', op: 'adjust_fitness', vdot_from: 45, vdot_to: 45.5 }, workoutOf)).toBe('Paces sped up by 0.5 VDOT points')
    })

    it('words the code steps worth showing, and none of the rest', () => {
        expect(stepWords({ step: 'reanchor', garmin_activity_id: 1, source: 'time_trial', vdot_from: 44, vdot_to: 45.2 }, workoutOf)).toBe('New fitness from your time trial: VDOT 44 → 45.2')
        expect(stepWords({ step: 'reanchor', garmin_activity_id: 1, source: 'race', vdot_from: 45.2, vdot_to: 46 }, workoutOf)).toBe('New fitness from your race: VDOT 45.2 → 46')
        expect(stepWords({ step: 'reanchor_skipped', garmin_activity_id: 1, reason: 'implausibly slow' }, workoutOf)).toBe("Your time trial didn't change your fitness: it was far slower than your current fitness")
        expect(stepWords({ step: 'reanchor_skipped', garmin_activity_id: 1, reason: 'already anchored' }, workoutOf)).toBeNull()
        expect(stepWords({ step: 'detraining', garmin_activity_id: 1, gap_days: 16, factor: 0.97, vdot_from: 45, vdot_to: 43.7 }, workoutOf)).toBe('Paces eased after 16 days without running: VDOT 45 → 43.7')
        expect(stepWords({ step: 'missed', workout_id: 'w1' }, workoutOf)).toBe('Missed: 4×4 min (week of 9 Nov)')
        expect(stepWords({ step: 'missed', workout_id: 'gone' }, workoutOf)).toBe('Missed a run')
        expect(stepWords({ step: 'held', garmin_activity_id: 1, reason: 'race_day' }, workoutOf)).toBe('Waiting for the day after the race to record your race-day runs')
        expect(stepWords({ step: 'maintenance', reason: 'race_completed', start_week: '2026-11-30' }, workoutOf)).toBe('Race recorded. Your maintenance plan starts Mon 30 Nov')
        expect(stepWords({ step: 'maintenance', reason: 'race_missed', start_week: '2026-11-30' }, workoutOf)).toBe("Your race wasn't recorded. Your maintenance plan starts Mon 30 Nov")
        for (const step of [
            { step: 'match', garmin_activity_id: 1, workout_id: 'w1', via: 'week' },
            { step: 'unplanned', garmin_activity_id: 1 },
            { step: 'regenerate', from_week: '2026-11-30' },
            { step: 'extend', from_week: '2026-11-30' },
        ] as const) expect(stepWords(step, workoutOf)).toBeNull()
    })
})

describe('reviewView (§9.2 item 3, R21)', () => {
    it('is null before any review ran', () => {
        expect(reviewView([], WORKOUTS, TZ, TODAY)).toBeNull()
    })

    it('shows the latest review that ran: when, its summary, and what changed, each once', () => {
        const held = { step: 'held' as const, garmin_activity_id: 1, reason: 'race_day' as const }
        const view = reviewView([row({ applied: [{ step: 'match', garmin_activity_id: 1, workout_id: 'w1', via: 'week' }, held, held, { step: 'missed', workout_id: 'w1' }] })], WORKOUTS, TZ, TODAY)
        expect(view).toEqual({
            when: 'Sat 21 Nov, 08:14',
            summary: 'A good week.',
            changes: ['Waiting for the day after the race to record your race-day runs', 'Missed: 4×4 min (week of 9 Nov)'],
            status: null,
        })
    })

    it('adds a status line naming the day when a later run was skipped or failed, and shows only that before any review ran (W17)', () => {
        const rows = [row({ status: 'failed_retryable', summary: null, started_at: '2026-11-22T06:10:00Z' }), row({})]
        expect(reviewView(rows, WORKOUTS, TZ, TODAY)).toMatchObject({
            summary: 'A good week.',
            status: "Today's review couldn't finish. It runs again when the coach next plans, or when you tap Review my run.",
        })
        expect(reviewView([row({ status: 'skipped_budget', summary: null })], WORKOUTS, TZ, TODAY)).toEqual({
            when: null, summary: null, changes: [], status: REVIEW_STATUS_LINE.skipped_budget("Yesterday's"),
        })
    })

    it('names the day a review ran in the planner timezone (W17)', () => {
        expect(reviewDay('2026-11-22T06:10:00Z', TODAY, TZ)).toBe("Today's")
        // 22:30 UTC on the 21st is 00:30 on the 22nd in Helsinki.
        expect(reviewDay('2026-11-21T22:30:00Z', TODAY, TZ)).toBe("Today's")
        expect(reviewDay('2026-11-21T06:10:00Z', TODAY, TZ)).toBe("Yesterday's")
        expect(reviewDay('2026-11-19T06:10:00Z', TODAY, TZ)).toBe("Thursday's")
    })

    it('shows a review that could not adjust the plan by its own summary', () => {
        const summary = "The review couldn't adjust the plan; it stands as it was."
        expect(reviewView([row({ status: 'failed_final', summary })], WORKOUTS, TZ, TODAY)).toMatchObject({ summary, changes: [], status: null })
    })
})
