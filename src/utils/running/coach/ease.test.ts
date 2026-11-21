import { describe, it, expect } from 'vitest'
import { generatePlan, structureContext, type GeneratePlan } from '@/utils/running/plan/generate'
import type { WorkoutDraft, WorkoutKind } from '@/utils/running/plan/types'
import { easeProblem, easeWorkout } from './ease'

const HR = { max: 190, rest: 50, lthr: 172 }
// A half marathon on Sunday 11 April 2027, from Monday 23 November 2026: outdoor weeks in November and from March.
const HALF: GeneratePlan = {
    kind: 'race', distance: 'half', goal_seconds: 6000, race_date: '2027-04-11', start_week: '2026-11-23',
    fitness: { vdot: 45, source: 'manual', distance_m: 5000, seconds: 1350, date: '2026-11-10', confidence: 'high', last_raise_on: null, last_reanchor_on: null },
}
const drafts = generatePlan({ plan: HALF, hr: HR, fromWeek: '2026-11-23', volume: { recent_weekly_km: 22, longest_30d_km: 10 }, existing: [] }).drafts
const find = (kind: WorkoutKind): WorkoutDraft => drafts.find(d => d.kind === kind && d.environment === 'outdoor')!
const ctxFor = (d: WorkoutDraft) => structureContext(HALF, HR, {}, d.environment)
const LONG = { kind: 'long' as const, distance_km: 15, title: 'Long run 15 km' }

describe('easeProblem (R14)', () => {
    it('never eases the race', () => {
        expect(easeProblem(find('race'), { to: 'easy', distance_km: null })).toBe('the race is never eased')
    })

    it('eases a hard run to easy, and an easy or long run shorter, never the other way round', () => {
        const easy = find('easy_strides')
        const tempo = find('tempo')
        expect(easeProblem(tempo, { to: 'easy', distance_km: null })).toBeNull()
        expect(easeProblem(easy, { to: 'easy', distance_km: null })).toBe(`"${easy.title}" is already easy; use to "shorter"`)
        expect(easeProblem(tempo, { to: 'shorter', distance_km: 5 })).toBe(`"${tempo.title}" is a quality run; use to "easy"`)
        expect(easeProblem(LONG, { to: 'shorter', distance_km: null })).toBe('to "shorter" needs distance_km')
    })

    it('shortens to at least 0.6 of the run and below it, to 0.1 km', () => {
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 9 })).toBeNull()
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 14.94 })).toBeNull()
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 8.9 })).toBe('distance_km must be at least 9.0 and below 15 km')
        expect(easeProblem(LONG, { to: 'shorter', distance_km: 14.96 })).toBe('distance_km must be at least 9.0 and below 15 km')
    })
})

describe('easeWorkout (R14)', () => {
    it('turns a quality run into an easy run of the same minutes', () => {
        const tempo = find('tempo')
        const eased = easeWorkout(tempo, { to: 'easy', distance_km: null }, ctxFor(tempo))
        expect(eased).toMatchObject({
            week_start: tempo.week_start, slot: 1, environment: 'outdoor', kind: 'easy', intensity: 'easy',
            est_minutes: tempo.est_minutes, title: `Easy ${tempo.est_minutes} min`,
        })
        expect(eased.distance_km).toBeLessThan(tempo.distance_km)
    })

    it('turns a long finish into an all-easy long run that lasts no longer', () => {
        const finish = find('long_finish')
        const eased = easeWorkout(finish, { to: 'easy', distance_km: null }, ctxFor(finish))
        expect(eased).toMatchObject({ slot: 2, kind: 'long', intensity: 'easy' })
        expect(eased.est_minutes).toBeLessThanOrEqual(finish.est_minutes)
    })

    it('shortens an easy run and keeps its strides', () => {
        const easy = find('easy_strides')
        const km = Math.round(easy.distance_km * 0.75 * 10) / 10
        const eased = easeWorkout(easy, { to: 'shorter', distance_km: km }, ctxFor(easy))
        expect(eased).toMatchObject({ kind: 'easy_strides', distance_km: km })
        expect(eased.structure.segments.find(s => s.label === 'Strides')?.repeat).toBe(6)
    })

    it('shortens a long finish into a plain long run: an ease drops the goal-pace finish', () => {
        const finish = find('long_finish')
        expect(easeWorkout(finish, { to: 'shorter', distance_km: 12 }, ctxFor(finish))).toMatchObject({ kind: 'long', distance_km: 12, title: 'Long run 12 km' })
    })
})
