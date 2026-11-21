import { describe, it, expect } from 'vitest'
import type { Phase, WorkoutKind } from '@/utils/running/plan/types'
import { chartRange, weeklyDistanceSeries, type ChartWorkout } from './chart'

// Wednesday 25 November 2026: this week is the week of Monday 23 November.
const TODAY = '2026-11-25'
const PLAN = { kind: 'race' as const, start_week: '2026-11-16', race_date: '2026-12-20' }
const w = (week_start: string, distance_km: number, kind: WorkoutKind = 'easy', phase: Phase = 'base'): ChartWorkout =>
    ({ week_start, distance_km, kind, phase })

describe('chartRange (§9.3)', () => {
    it('runs from eight weeks before a race plan started through race week', () => {
        expect(chartRange(PLAN, TODAY)).toEqual({ from: '2026-09-21', to: '2026-12-14' })
    })

    it('shows a maintenance plan eight weeks back and four ahead', () => {
        expect(chartRange({ kind: 'maintenance', start_week: '2026-11-16', race_date: null }, TODAY)).toEqual({ from: '2026-09-28', to: '2026-12-21' })
    })
})

describe('weeklyDistanceSeries (§9.3)', () => {
    it('has one entry per week of the range', () => {
        const series = weeklyDistanceSeries([], [], PLAN, TODAY)
        expect(series).toHaveLength(13)
        expect(series[0].week_start).toBe('2026-09-21')
        expect(series.at(-1)!.week_start).toBe('2026-12-14')
    })

    it('shows actual km for past weeks, planned km ahead, and done plus remaining this week', () => {
        const runs = [{ date: '2026-09-22', km: 5 }, { date: '2026-11-17', km: 6 }, { date: '2026-11-19', km: 4.5 }, { date: '2026-11-24', km: 7 }]
        const workouts = [
            w('2026-11-16', 8, 'tempo'), w('2026-11-16', 10, 'long'),
            w('2026-11-23', 8, 'intervals'), w('2026-11-23', 11, 'long'), w('2026-11-23', 5, 'easy_strides'),
            w('2026-11-30', 9, 'tempo'), w('2026-11-30', 11.5, 'long'),
        ]
        const byWeek = new Map(weeklyDistanceSeries(runs, workouts, PLAN, TODAY).map(e => [e.week_start, e]))
        expect(byWeek.get('2026-09-21')).toEqual({
            week_start: '2026-09-21', actual_km: 5, planned_km: null, remaining_km: null, season: 'summer', phase: null, marker: null,
        })
        expect(byWeek.get('2026-10-05')).toMatchObject({ actual_km: 0, planned_km: null })
        expect(byWeek.get('2026-11-16')).toMatchObject({ actual_km: 10.5, planned_km: null, phase: 'base' })
        expect(byWeek.get('2026-11-23')).toMatchObject({ actual_km: 7, planned_km: 24, remaining_km: 17 })
        expect(byWeek.get('2026-11-30')).toMatchObject({ actual_km: null, planned_km: 20.5, remaining_km: null, season: 'winter' })
    })

    it('marks race week, a time-trial week and a cutback week', () => {
        const workouts = [w('2026-11-16', 8.5, 'time_trial'), w('2026-12-07', 8, 'tempo', 'build'), w('2026-12-14', 21.1, 'race', 'taper')]
        const byWeek = new Map(weeklyDistanceSeries([], workouts, PLAN, TODAY).map(e => [e.week_start, e]))
        expect(byWeek.get('2026-11-16')!.marker).toBe('time_trial')
        expect(byWeek.get('2026-12-07')!.marker).toBe('cutback')
        expect(byWeek.get('2026-12-14')!.marker).toBe('race')
        expect(byWeek.get('2026-11-23')!.marker).toBeNull()
    })
})

describe('weeklyDistanceSeries: a restarted cutback rhythm (Wave 3 R2)', () => {
    it('marks the cutback where the restart put it', () => {
        const plan = { kind: 'race' as const, start_week: '2026-11-02', race_date: '2027-03-14', adjustments: { rhythm_from: '2026-11-16' } }
        const rows = [
            { week_start: '2026-11-16', distance_km: 20, kind: 'tempo' as const, phase: 'build' as const },
            { week_start: '2026-11-23', distance_km: 20, kind: 'tempo' as const, phase: 'build' as const },
        ]
        const series = weeklyDistanceSeries([], rows, plan, '2026-11-25')
        expect(series.filter(w => w.marker === 'cutback').map(w => w.week_start)).toEqual(['2026-11-16'])
    })
})
