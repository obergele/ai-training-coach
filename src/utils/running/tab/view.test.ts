import { describe, it, expect } from 'vitest'
import type { Fitness, Phase, RunningPlanRow, RunningWorkoutRow, Slot, Structure, WorkoutKind } from '@/utils/running/plan/types'
import { buildRunningView, NO_HR_WARNING, NO_TREADMILL_TYPE_WARNING, seasonLabel, type ViewInput } from './view'

// Wednesday 25 November 2026: this week is the week of Monday 23 November.
const TODAY = '2026-11-25'
const FITNESS: Fitness = {
    vdot: 43.8, source: 'time_trial', distance_m: 5000, seconds: 1340, date: '2026-11-04', confidence: 'high',
    last_raise_on: null, last_reanchor_on: '2026-11-04', last_detrain_on: null,
}
const PLAN: RunningPlanRow = {
    id: 'p', user_id: 'u', kind: 'race', distance: 'half', goal_seconds: 6300, race_date: '2027-03-14', start_week: '2026-11-02',
    fitness: FITNESS, manual_result: null, hr: { max: { value: 188, source: 'manual' }, lthr: { value: 171, source: 'garmin' } },
    send_to_watch: false, generated_at: '2026-11-02T06:00:00Z',
}
const easy: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 6000, hr_max: 152, pace_s_per_km: [330, 372] }] }] }
const tempo: Structure = { segments: [{ label: 'Main', repeat: 3, steps: [{ kind: 'work', seconds: 600, hr_range: [158, 166], pace_s_per_km: [281, 281] }, { kind: 'recover', seconds: 120 }] }] }

function workout(id: string, week_start: string, slot: Slot, kind: WorkoutKind, distance_km: number, over: Partial<RunningWorkoutRow> = {}): RunningWorkoutRow {
    return {
        id, user_id: 'u', plan_id: 'p', week_start, slot, phase: 'build' as Phase, environment: 'outdoor', kind, intensity: 'easy',
        distance_km, est_minutes: 50, structure: kind === 'tempo' ? tempo : easy, title: `${kind} ${distance_km}`, notes: `${id} notes`,
        status: 'planned', garmin_activity_id: null, actual: null, source: 'generator', ...over,
    }
}

const input = (over: Partial<ViewInput> = {}): ViewInput => ({
    today: TODAY, plan: PLAN, workouts: [], sessions: [], runs: [], predictor: null, restingMedian: 49, categories: ['RUN', 'TREADMILL'], reviews: [], timezone: 'Europe/Helsinki', ...over,
})

describe('buildRunningView', () => {
    it('with no plan, only the form, which asks for a result when Garmin has no race prediction', () => {
        expect(buildRunningView(input({ plan: null }))).toEqual({
            today: TODAY, plan: null, status: null, startsOn: null, thisWeek: [], weeks: [], chart: [], review: null,
            form: { needsResult: { '5k': true, '10k': true, half: true }, result: null, hr: { max: null, rest: null, lthr: null }, placeholders: { max: null, rest: 49, lthr: null } },
        })
        const predictor = { date: '2026-11-24', race_pred_5k_seconds: 1300, race_pred_10k_seconds: 2700, race_pred_half_seconds: 6000 }
        expect(buildRunningView(input({ plan: null, predictor })).form.needsResult).toEqual({ '5k': false, '10k': false, half: false })
    })

    it("shows this week's runs with their day, distance, key target, status and the run itself", () => {
        const rows = [
            workout('w1', '2026-11-23', 1, 'tempo', 9.5, {
                status: 'completed', garmin_activity_id: 7,
                actual: { distance_km: 9.6, moving_seconds: 2900, pace_s_per_km: 302, avg_hr: 158, flags: [] },
            }),
            workout('w2', '2026-11-23', 2, 'long', 14),
            workout('w3', '2026-11-23', 3, 'easy_strides', 6, { status: 'missed' }),
        ]
        const view = buildRunningView(input({ workouts: rows, sessions: [{ planned_date: '2026-11-28', running_workout_id: 'w2' }] }))
        expect(view.thisWeek).toEqual([
            { id: 'w1', slot: 1, title: 'tempo 9.5', notes: 'w1 notes', distance: '9.5 km', target: '158–166 bpm (Z3–Z4, ~4:41/km)', status: 'completed', actual: '9.6 km · 5:02/km · 158 bpm', scheduled: null },
            { id: 'w2', slot: 2, title: 'long 14', notes: 'w2 notes', distance: '14 km', target: '≤ 152 bpm (Z2)', status: 'planned', actual: null, scheduled: 'Sat 28 Nov' },
            { id: 'w3', slot: 3, title: 'easy_strides 6', notes: 'w3 notes', distance: '6 km', target: '≤ 152 bpm (Z2)', status: 'missed', actual: null, scheduled: null },
        ])
        expect(view.form).toMatchObject({ hr: { max: 188, rest: null, lthr: null }, placeholders: { max: null, rest: 49, lthr: 171 } })
    })

    it('reports the goal check, the fitness source, the phase, the weeks to race and the season', () => {
        const view = buildRunningView(input({ workouts: [workout('w1', '2026-11-23', 1, 'tempo', 9.5)] }))
        expect(view.status).toMatchObject({
            title: 'Half marathon plan',
            fitness: 'VDOT 43.8 · Time trial, 4 Nov · high confidence',
            timeline: 'Build · 15 weeks to race day · Outdoor season until 29 Nov',
            warnings: [],
            sendToWatch: false,
        })
        expect(view.status!.goal).toMatchObject({ goal: '1:45:00' })
        expect(['on_track', 'stretch', 'unrealistic']).toContain(view.status!.goal!.status)
        expect(view.status!.goal!.predicted_now).toMatch(/^\d:\d{2}:\d{2}$/)
        expect(view.status!.goal!.predicted_race).toMatch(/^\d:\d{2}:\d{2}$/)
    })

    it("carries the plan's Send runs to my watch (W11)", () => {
        expect(buildRunningView(input({ plan: { ...PLAN, send_to_watch: true } })).status!.sendToWatch).toBe(true)
    })

    it('warns of a short plan, of no HR, and of a missing activity type for the weeks ahead', () => {
        const short = { ...PLAN, start_week: '2026-11-23', race_date: '2027-01-10', hr: {} }
        const rows = [workout('w1', '2026-11-23', 1, 'tempo', 9.5), workout('w2', '2026-12-07', 1, 'tempo', 9.5, { environment: 'treadmill' })]
        const view = buildRunningView(input({ plan: short, workouts: rows, restingMedian: null, categories: ['RUN'] }))
        expect(view.status!.warnings).toEqual([
            'Only 7 weeks to race day: a half-marathon plan wants at least 10. The base phase is shortened first.',
            NO_HR_WARNING,
            NO_TREADMILL_TYPE_WARNING,
        ])
    })

    it("lists the plan's weeks from its start, with phase, environment, totals and markers, this week marked", () => {
        const rows = [
            workout('old', '2026-10-26', 1, 'easy', 5),
            workout('t1', '2026-11-02', 1, 'time_trial', 8.5, { phase: 'base' }), workout('t2', '2026-11-02', 2, 'long', 10, { phase: 'base' }), workout('t3', '2026-11-02', 3, 'easy_strides', 4, { phase: 'base' }),
            workout('c1', '2026-11-23', 1, 'tempo', 8, { phase: 'base' }), workout('c2', '2026-11-23', 2, 'long', 9, { phase: 'base' }), workout('c3', '2026-11-23', 3, 'easy_strides', 4, { phase: 'base' }),
        ]
        const weeks = buildRunningView(input({ workouts: rows })).weeks
        expect(weeks.map(w => w.week_start)).toEqual(['2026-11-02', '2026-11-23'])
        expect(weeks[0]).toEqual({
            week_start: '2026-11-02', label: '2–8 Nov', summary: 'Base · Outdoor · 22.5 km · long 10 km', markers: ['time_trial'], current: false,
            workouts: [{ id: 't1', title: 'time_trial 8.5', distance: '8.5 km' }, { id: 't2', title: 'long 10', distance: '10 km' }, { id: 't3', title: 'easy_strides 4', distance: '4 km' }],
        })
        expect(weeks[1]).toMatchObject({ markers: ['cutback'], current: true })
    })

    it('says when a plan that starts next week begins', () => {
        const view = buildRunningView(input({ plan: { ...PLAN, start_week: '2026-11-30' } }))
        expect(view.startsOn).toBe('Mon 30 Nov')
        expect(view.thisWeek).toEqual([])
    })

    it("gives a treadmill run whose day has come its Belt speeds form, and leaves other rows as they were (treadmill belt speeds §4)", () => {
        const treadmill: Structure = { segments: [{ label: 'Main', steps: [{ kind: 'steady', distance_m: 8000, hr_max: 152 }] }] }
        const rows = [
            workout('t1', '2026-11-23', 1, 'easy', 8, { environment: 'treadmill', structure: treadmill }),
            workout('t2', '2026-11-23', 2, 'long', 14),
        ]
        const view = buildRunningView(input({
            workouts: rows,
            sessions: [{ planned_date: TODAY, running_workout_id: 't1' }, { planned_date: TODAY, running_workout_id: 't2' }],
            beltEntries: [],
        }))
        expect(view.thisWeek[0].belt).toEqual({ rows: [{ label: 'Run', amount: '8 km', speed: '' }], status: 'none', statusText: null, note: null })
        expect(view.thisWeek[1]).not.toHaveProperty('belt')
    })

    it("keeps an earlier goal's rows of this week under This week, but lists only the plan's own weeks", () => {
        const rows = [workout('old', '2026-11-23', 1, 'easy', 5), workout('new', '2026-11-30', 1, 'easy', 5)]
        const view = buildRunningView(input({ plan: { ...PLAN, start_week: '2026-11-30' }, workouts: rows }))
        expect(view.startsOn).toBe('Mon 30 Nov')
        expect(view.thisWeek.map(w => w.id)).toEqual(['old'])
        expect(view.weeks.map(w => w.week_start)).toEqual(['2026-11-30'])
    })

    it('gives a maintenance plan no goal, and names its block', () => {
        const maintenance = { ...PLAN, kind: 'maintenance' as const, distance: null, goal_seconds: null, race_date: null }
        const view = buildRunningView(input({ plan: maintenance, workouts: [workout('m1', '2026-11-23', 1, 'tempo', 9.5, { phase: 'maintenance_pace' })] }))
        expect(view.status).toMatchObject({ title: 'Maintenance plan', goal: null, timeline: 'Pace block · Outdoor season until 29 Nov' })
    })
})

describe('buildRunningView: this week\'s phase the week after a race (W13)', () => {
    it("shows this week's phase from this week's rows the week after a race (W13)", () => {
        const view = buildRunningView(input({
            plan: { ...PLAN, kind: 'maintenance', distance: null, goal_seconds: null, race_date: null, start_week: '2026-11-30' },
            workouts: [
                workout('r1', '2026-11-23', 1, 'recovery', 5, { phase: 'recovery' }),
                workout('r2', '2026-11-23', 2, 'recovery', 6, { phase: 'recovery' }),
            ],
        }))
        expect(view.status!.timeline.startsWith('Recovery')).toBe(true)
    })
})

describe('seasonLabel', () => {
    it("names the season and the Sunday it ends on, by the Thursday rule", () => {
        expect(seasonLabel('2026-11-23')).toBe('Outdoor season until 29 Nov')
        expect(seasonLabel('2027-01-04')).toBe('Treadmill season until 28 Feb')
    })
})

describe('buildRunningView: a restarted cutback rhythm (Wave 3 R2)', () => {
    it('marks the cutback where the restart put it', () => {
        const rows = [workout('a', '2026-11-16', 1, 'tempo', 9.5), workout('b', '2026-11-23', 1, 'tempo', 9.5)]
        expect(buildRunningView(input({ workouts: rows })).weeks.map(w => w.markers)).toEqual([[], ['cutback']])
        const restarted = buildRunningView(input({ plan: { ...PLAN, adjustments: { rhythm_from: '2026-11-16' } }, workouts: rows }))
        expect(restarted.weeks.map(w => w.markers)).toEqual([['cutback'], []])
    })
})

describe('buildRunningView: the result asked for, per distance (R23)', () => {
    it('asks only for the distances Garmin has no prediction for, and never once a plan exists', () => {
        const predictor = { date: '2026-11-24', race_pred_5k_seconds: null, race_pred_10k_seconds: 2700, race_pred_half_seconds: 6000 }
        expect(buildRunningView(input({ plan: null, predictor })).form.needsResult).toEqual({ '5k': true, '10k': false, half: false })
        expect(buildRunningView(input({ predictor: null })).form.needsResult).toEqual({ '5k': false, '10k': false, half: false })
    })
})

describe('buildRunningView: the latest review (§9.2 item 3)', () => {
    it("shows the latest review with its changes worded against the plan's workouts", () => {
        const rows = [workout('w1', '2026-11-16', 1, 'tempo', 9.5, { status: 'missed' })]
        const reviews = [{ status: 'done', summary: 'You missed the 3×10.', applied: [{ step: 'missed' as const, workout_id: 'w1' }], started_at: '2026-11-25T06:14:00Z' }]
        expect(buildRunningView(input({ workouts: rows, reviews })).review).toEqual({
            when: 'Wed 25 Nov, 08:14', summary: 'You missed the 3×10.', changes: ['Missed: tempo 9.5 (week of 16 Nov)'], status: null,
        })
        expect(buildRunningView(input({ plan: null, reviews })).review).toBeNull()
    })
})
