import { describe, it, expect } from 'vitest'
import { mapLaps } from '@/utils/garmin/mapping'
import splits3x10 from '@/utils/garmin/__fixtures__/splits-3x10.json'
import type { MetricsInput } from '@/utils/planner/agent/types'
import { paceZones } from '@/utils/running/plan/vdot'
import { hrZones } from '@/utils/running/plan/zones'
import { buildReviewBrief, fitLaps, type BriefLap } from './brief'
import { reviewLimits } from './ops'
import { runSignals } from './signals'
import { HR, context } from './__fixtures__/review-context'

const READINESS: MetricsInput = {
    date: '2026-03-18', resting_hr: 48, hrv_last_night: 62, hrv_weekly_avg: 60, hrv_status: 'BALANCED', sleep_score: 81,
    sleep_minutes: 455, body_battery_wake: 78, stress_avg: 24, training_readiness: 70, training_status: 'PRODUCTIVE',
    acute_load: 410, load_ratio: 1.05, vo2max: 51, steps: 9000,
}
const ctx = { ...context(), sessions: [{ planned_date: '2026-03-19', running_workout_id: '2026-03-16:2' }] }
const tempo = ctx.workouts.find(w => w.id === '2026-03-16:1')!
const laps = mapLaps('u', 1, splits3x10, '2026-03-16T08:00:00Z')
const signals = runSignals({ laps, sport: 'running', distance_km: 9.5, workout: tempo, softened: null, hr: hrZones(HR), paces: paceZones(45), reference: null })
const brief = buildReviewBrief({
    ctx, timezone: 'Europe/Helsinki', readiness: [READINESS], missed: [],
    runs: [{ garmin_activity_id: 1, date: '2026-03-16', sport: 'running', workout: tempo, softened: false, laps, signals }],
})

describe('buildReviewBrief (§7.4)', () => {
    it('matches the golden file (a changed brief shape is a visible diff in review)', async () => {
        await expect(JSON.stringify(brief, null, 2) + '\n').toMatchFileSnapshot('./__fixtures__/review-brief.golden.json')
    })

    it('describes the plan, the run with its workout and laps, the upcoming runs with their day, and the limits', () => {
        expect(brief.today).toEqual({ date: '2026-03-18', weekday: 'Wednesday', timezone: 'Europe/Helsinki' })
        expect(brief.plan).toMatchObject({ kind: 'maintenance', phase: 'maintenance_distance', weeks_to_race: null, goal_status: null, paces: { goal: null } })
        expect(brief.reviewed[0]).toMatchObject({ date: '2026-03-16', environment: 'outdoor', softened: false, workout: { id: '2026-03-16:1', kind: 'tempo' } })
        expect(brief.reviewed[0].laps).toHaveLength(14)
        expect(brief.reviewed[0].laps[2]).toEqual({ i: 3, km: 1, sec: 319, pace: 319, hr: 160, max_hr: 165, cad: brief.reviewed[0].laps[2].cad, gain: brief.reviewed[0].laps[2].gain, type: 'ACTIVE', step: 1 })
        expect(brief.upcoming.find(u => u.id === '2026-03-16:2')).toMatchObject({ scheduled: '2026-03-19', eased: false })
        expect(brief.upcoming.some(u => u.id === '2026-03-16:1')).toBe(false)
        expect(brief.limits).toEqual(reviewLimits(ctx))
    })

    it('lists the last six weeks before this one, and this week\'s completed and missed runs, as history', () => {
        expect(brief.history.map(h => h.week_start).every(w => w >= '2026-02-02' && w <= '2026-03-16')).toBe(true)
        expect(brief.history.filter(h => h.week_start === '2026-03-16')).toEqual([
            { week_start: '2026-03-16', slot: 1, kind: 'tempo', title: tempo.title, status: 'completed', flags: [] },
        ])
    })

    it("takes this week's phase from this week's rows, even when the plan now starts next week (W13)", () => {
        // The morning after a race: the plan turned into maintenance from next Monday, and this
        // week's rows are the race plan's recovery week.
        const recovery = ctx.workouts.map(w => (w.week_start === '2026-03-16' ? { ...w, phase: 'recovery' as const } : w))
        const after = buildReviewBrief({
            ctx: { ...ctx, plan: { ...ctx.plan, start_week: '2026-03-23' }, workouts: recovery },
            timezone: 'Europe/Helsinki', readiness: [], missed: [], runs: [],
        })
        expect(after.plan.phase).toBe('recovery')
    })
})

describe('fitLaps (§7.4)', () => {
    const lap = (n: number): BriefLap => ({ i: n, km: 1, sec: 300, pace: 300, hr: 150 + (n % 2) * 10, max_hr: 160, cad: 170, gain: 2, type: null, step: null })

    it('merges adjacent laps in pairs until at most 40 remain', () => {
        const fit = fitLaps(Array.from({ length: 85 }, (_, n) => lap(n + 1)))
        expect(fit).toHaveLength(22)
        expect(fit[0]).toEqual({ i: 1, km: 4, sec: 1200, pace: 300, hr: 155, max_hr: 160, cad: 170, gain: 8, type: null, step: null })
        expect(fitLaps(Array.from({ length: 41 }, (_, n) => lap(n + 1)))).toHaveLength(21)
        expect(fitLaps(Array.from({ length: 40 }, (_, n) => lap(n + 1)))).toHaveLength(40)
    })
})
