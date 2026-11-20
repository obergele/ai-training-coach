import { describe, it, expect } from 'vitest'
import type { PredictorRow } from './anchor'
import { firstOpenWeek, raceDateProblem, resolveFitness, startWeekFor, unresolvedRaceProblem, type LockRow } from './lifecycle'
import type { Fitness, ManualResult, WorkoutStatus } from './types'

// Wednesday 18 November 2026: this week is the week of Monday 16 November.
const TODAY = '2026-11-18'
const row = (week_start: string, status: WorkoutStatus): LockRow => ({ week_start, status })

describe('firstOpenWeek (B7)', () => {
    it('is the start week while the plan has not begun', () => {
        expect(firstOpenWeek([], '2026-11-19', '2026-11-23')).toBe('2026-11-23')
    })

    it('is this Monday once the plan runs and nothing this week is done', () => {
        expect(firstOpenWeek([row('2026-11-09', 'completed'), row('2026-11-16', 'planned')], TODAY, '2026-11-02')).toBe('2026-11-16')
    })

    it('is next Monday when this week already holds a completed or missed workout', () => {
        expect(firstOpenWeek([row('2026-11-16', 'completed')], TODAY, '2026-11-02')).toBe('2026-11-23')
        expect(firstOpenWeek([row('2026-11-16', 'missed')], TODAY, '2026-11-02')).toBe('2026-11-23')
    })
})

describe('startWeekFor (B6)', () => {
    it('starts a new plan this week from Monday to Wednesday, and next Monday from Thursday (§6.1)', () => {
        expect(startWeekFor(null, 'race', [], TODAY)).toBe('2026-11-16')
        expect(startWeekFor(null, 'race', [], '2026-11-19')).toBe('2026-11-23')
    })

    it("keeps a race plan's start week when its goal changes", () => {
        expect(startWeekFor({ kind: 'race', start_week: '2026-10-05' }, 'race', [row('2026-11-16', 'completed')], TODAY)).toBe('2026-10-05')
    })

    it('restarts on a change of kind, after any week that already holds a completed workout', () => {
        const racePlan = { kind: 'race' as const, start_week: '2026-10-05' }
        expect(startWeekFor(racePlan, 'maintenance', [row('2026-11-09', 'completed')], TODAY)).toBe('2026-11-16')
        expect(startWeekFor(racePlan, 'maintenance', [row('2026-11-16', 'completed')], TODAY)).toBe('2026-11-23')
    })
})

describe('raceDateProblem (B7)', () => {
    it('accepts a race in or after the first open week', () => {
        expect(raceDateProblem('2026-11-22', '2026-11-16')).toBeNull()
        expect(raceDateProblem('2027-04-11', '2026-11-23')).toBeNull()
    })

    it('names the first week a race can go in', () => {
        expect(raceDateProblem('2026-11-21', '2026-11-23')).toBe('Pick a race day on or after Mon 23 Nov: the plan can only change from that week.')
    })
})

describe('unresolvedRaceProblem (final review FIX 1)', () => {
    // A 10K on Sunday 29 November: race week is the week of Monday 23 November.
    const racePlan = { kind: 'race' as const, race_date: '2026-11-29' }
    const raceRow = row('2026-11-23', 'planned')
    const base = { current: racePlan, raceRow, today: '2026-11-18', from: '2026-11-16' }
    const UNRECORDED = "Your race on Sun 29 Nov hasn't been recorded yet. Set your next goal once the morning review has recorded it."
    const WEEK_STARTED = "Your race week has started, so the race can't change now. Tap No race first, then save your new goal."

    it('has nothing to say without a plan, on a maintenance plan, or once the race row is completed or missed', () => {
        for (const changingRace of [true, false]) {
            expect(unresolvedRaceProblem({ ...base, current: null, raceRow: undefined, changingRace })).toBeNull()
            expect(unresolvedRaceProblem({ ...base, current: { kind: 'maintenance', race_date: null }, raceRow: undefined, changingRace })).toBeNull()
            expect(unresolvedRaceProblem({ ...base, today: '2026-11-30', from: '2026-11-30', raceRow: row('2026-11-23', 'completed'), changingRace })).toBeNull()
            expect(unresolvedRaceProblem({ ...base, today: '2026-11-30', from: '2026-11-30', raceRow: row('2026-11-23', 'missed'), changingRace })).toBeNull()
        }
    })

    it('refuses a new goal and No race on race day', () => {
        const raceDay = { ...base, today: '2026-11-29', from: '2026-11-30' }
        expect(unresolvedRaceProblem({ ...raceDay, changingRace: true })).toBe(UNRECORDED)
        expect(unresolvedRaceProblem({ ...raceDay, changingRace: false })).toBe(UNRECORDED)
        // Nothing done in race week yet: the race row is still in the open week, and race day still holds.
        expect(unresolvedRaceProblem({ ...raceDay, from: '2026-11-23', changingRace: true })).toBe(UNRECORDED)
    })

    it('refuses both after race day while the race row is still planned', () => {
        const after = { ...base, today: '2026-12-01', from: '2026-11-30' }
        expect(unresolvedRaceProblem({ ...after, changingRace: true })).toBe(UNRECORDED)
        expect(unresolvedRaceProblem({ ...after, changingRace: false })).toBe(UNRECORDED)
    })

    it('refuses a new goal, but allows No race, once race week holds a done run and the race is still ahead', () => {
        const started = { ...base, today: '2026-11-25', from: '2026-11-30' }
        expect(unresolvedRaceProblem({ ...started, changingRace: true })).toBe(WEEK_STARTED)
        expect(unresolvedRaceProblem({ ...started, changingRace: false })).toBeNull()
    })

    it('has nothing to say in an ordinary week, race week included while nothing in it is done', () => {
        expect(unresolvedRaceProblem({ ...base, changingRace: true })).toBeNull()
        expect(unresolvedRaceProblem({ ...base, today: '2026-11-25', from: '2026-11-23', changingRace: true })).toBeNull()
        expect(unresolvedRaceProblem({ ...base, changingRace: false })).toBeNull()
    })
})

describe('resolveFitness (B8)', () => {
    const result = (date: string, seconds = 1340): ManualResult => ({ distance_m: 5000, seconds, date })
    const predictor: PredictorRow = { date: '2026-11-17', race_pred_5k_seconds: 1300, race_pred_10k_seconds: 2700, race_pred_half_seconds: 6000 }
    const fromResult: Fitness = {
        vdot: 43.8, source: 'manual', distance_m: 5000, seconds: 1340, date: '2026-11-08', confidence: 'high',
        last_raise_on: null, last_reanchor_on: null, last_detrain_on: null,
    }
    const trial: Fitness = {
        vdot: 46, source: 'time_trial', distance_m: 5000, seconds: 1290, date: '2026-11-10', confidence: 'high',
        last_raise_on: null, last_reanchor_on: '2026-11-10', last_detrain_on: null,
    }
    const base = { today: TODAY, distance: 'half' as const, prior: null, priorManual: null, manual: null, predictor }

    it('creates from a result dated within 56 days, with high confidence', () => {
        expect(resolveFitness({ ...base, manual: result('2026-11-08') })).toMatchObject({
            source: 'manual', confidence: 'high', date: '2026-11-08', distance_m: 5000, seconds: 1340,
        })
    })

    it("creates from Garmin's race predictor when the result is older than 56 days, and from nothing returns null", () => {
        expect(resolveFitness({ ...base, manual: result('2026-09-01') })).toMatchObject({
            source: 'race_predictor', confidence: 'low', distance_m: 21097.5, seconds: 6120,
        })
        expect(resolveFitness({ ...base, predictor: null })).toBeNull()
    })

    it('keeps the stored fitness, a detraining included, when the result is unchanged', () => {
        const detrained = { ...fromResult, vdot: 41.2, last_detrain_on: '2026-11-15' }
        expect(resolveFitness({ ...base, prior: detrained, priorManual: result('2026-11-08'), manual: result('2026-11-08') })).toBe(detrained)
    })

    it('re-anchors on a new result newer than a measured anchor, keeping its stamps', () => {
        expect(resolveFitness({ ...base, prior: trial, manual: result('2026-11-15') })).toMatchObject({
            source: 'manual', date: '2026-11-15', last_reanchor_on: '2026-11-10',
        })
    })

    it('keeps a measured anchor newer than the new result; a result on the same date wins (D6)', () => {
        expect(resolveFitness({ ...base, prior: trial, manual: result('2026-11-05') })).toBe(trial)
        expect(resolveFitness({ ...base, prior: trial, manual: result('2026-11-10') })).toMatchObject({ source: 'manual' })
    })

    it('falls back to the predictor when the result is removed', () => {
        expect(resolveFitness({ ...base, prior: fromResult, priorManual: result('2026-11-08'), manual: null })).toMatchObject({ source: 'race_predictor' })
    })
})
