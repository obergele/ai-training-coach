import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { runViolations } from './running-rules'
import { validateAgentPlan } from './validate'
import { CLOCK, GYM, RUN, agentPlan, baseInputs, planRow, proposed, runWorkout, runningInput } from './__fixtures__/fixtures'
import type { ProposedSession } from './types'

const runBrief = buildBrief(baseInputs({ running: runningInput() }))

const tempo = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-08', start_time: '07:00', duration_minutes: 55, intensity: 'moderate', title: '3×10 min', notes: '', running_workout_id: 'w-tempo', ...o,
})
const long = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-10', start_time: '08:00', duration_minutes: 75, intensity: 'easy', title: 'Long run 12 km', notes: '', running_workout_id: 'w-long', ...o,
})
const intervals = (o: Partial<ProposedSession> = {}) => proposed({
    date: '2026-10-12', start_time: '07:00', duration_minutes: 50, intensity: 'hard', title: '4×4 min', notes: '', running_workout_id: 'w-intervals', ...o,
})

function violationsOf(plan: ProposedSession[], brief = runBrief): string[] {
    return runViolations(agentPlan(plan), brief)
}

describe('runViolations (running plan spec §8)', () => {
    it('counts only prescribed runs towards placing a run twice (roborev 314)', () => {
        expect(violationsOf([tempo({ running_workout_id: 'w-easy' }), tempo({ running_workout_id: 'w-easy', date: '2026-10-09' })])).toEqual([
            'plan[0] (2026-10-08 07:00): running_workout_id w-easy is not one of running.prescribed.',
            'plan[1] (2026-10-09 07:00): running_workout_id w-easy is not one of running.prescribed.',
        ])
    })

    it('accepts every prescribed run placed as prescribed, through the whole validator', () => {
        expect(validateAgentPlan(agentPlan([tempo(), long(), intervals()]), runBrief)).toEqual({ ok: true })
    })

    it('holds runs to the general rules too: one hard session a day (§8)', () => {
        const legs = proposed({ date: '2026-10-12', start_time: '17:00', activity_type_id: GYM, intensity: 'hard', title: 'Heavy legs' })
        expect(validateAgentPlan(agentPlan([intervals(), legs]), runBrief)).toEqual({ ok: false, violations: ['2026-10-12 holds 2 hard sessions; the most is 1.'] })
    })

    it('accepts a plan that leaves a run out: the prompt asks for a reason, code does not', () => {
        expect(violationsOf([long()])).toEqual([])
    })

    it('refuses a run that is not one of the prescribed (rule 1: never add a run)', () => {
        expect(violationsOf([proposed()])).toEqual([
            'plan[0] (2026-10-07 07:00): a session on a running activity type must be a run from running.prescribed, with its workout_id as running_workout_id; never add a run.',
        ])
    })

    it('refuses an id that is not prescribed, such as a done run', () => {
        expect(violationsOf([tempo({ running_workout_id: 'w-easy' })])).toEqual([
            'plan[0] (2026-10-08 07:00): running_workout_id w-easy is not one of running.prescribed.',
        ])
    })

    it("refuses a run on another activity type than its workout's (rule 1)", () => {
        expect(violationsOf([tempo({ activity_type_id: GYM })])).toEqual([`plan[0] (2026-10-08 07:00): run w-tempo must use activity_type_id ${RUN}.`])
    })

    it('refuses the same run placed twice (rule 2)', () => {
        expect(violationsOf([tempo(), tempo({ date: '2026-10-09' })])).toEqual(['running_workout_id w-tempo appears 2 times; place each run at most once.'])
    })

    it("refuses a run outside its own week (rule 3: a run is never moved into the next week)", () => {
        expect(violationsOf([tempo({ date: '2026-10-12' })])).toEqual(['plan[0] (2026-10-12 07:00): run w-tempo must be dated in its week, 2026-10-05 to 2026-10-11.'])
        expect(violationsOf([intervals({ date: '2026-10-11' })])).toEqual(['plan[0] (2026-10-11 07:00): run w-intervals must be dated in its week, 2026-10-12 to 2026-10-18.'])
    })

    it('refuses a run made harder than prescribed (rule 4)', () => {
        expect(violationsOf([long({ intensity: 'moderate' })])).toEqual(['plan[0] (2026-10-10 08:00): run w-long must not be harder than prescribed (easy).'])
    })

    it('refuses softening to anything but easy (plan decision C5)', () => {
        expect(violationsOf([intervals({ intensity: 'moderate' })])).toEqual(['plan[0] (2026-10-12 07:00): to soften run w-intervals, set intensity to easy.'])
    })

    it('accepts a run softened to easy and shortened (rule 5)', () => {
        expect(violationsOf([intervals({ intensity: 'easy', duration_minutes: 40 })])).toEqual([])
    })

    it('refuses a softened run longer than prescribed (rule 5)', () => {
        expect(violationsOf([intervals({ intensity: 'easy', duration_minutes: 60 })])).toEqual(['plan[0] (2026-10-12 07:00): a softened run lasts at most 50 minutes.'])
    })

    it('refuses a run at its prescribed intensity with another length (rule 5)', () => {
        expect(violationsOf([long({ duration_minutes: 60 })])).toEqual([
            "plan[0] (2026-10-10 08:00): duration_minutes must be 75, the run's est_minutes; only a run softened to easy may be shorter.",
        ])
    })

    it('puts the race on its day, exactly as prescribed (rule 3, plan decision C6)', () => {
        const race = runWorkout({ id: 'w-race', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 105, title: 'Race: half marathon' })
        const brief = buildBrief(baseInputs({ running: runningInput({ race_date: '2026-10-11', workouts: [race] }) }))
        const placed = (o: Partial<ProposedSession> = {}) => proposed({ date: '2026-10-11', start_time: '08:00', duration_minutes: 105, intensity: 'hard', running_workout_id: 'w-race', ...o })
        expect(violationsOf([placed()], brief)).toEqual([])
        expect(violationsOf([placed({ date: '2026-10-10' })], brief)).toEqual(['plan[0] (2026-10-10 08:00): the race must be on 2026-10-11.'])
        expect(violationsOf([placed({ intensity: 'easy', duration_minutes: 60 })], brief)).toEqual([
            'plan[0] (2026-10-11 08:00): the race is placed as prescribed: intensity hard, duration_minutes 105.',
        ])
    })

    it('refuses placing a run a started session holds: it is not prescribed (plan decision C4)', () => {
        const brief = buildBrief(baseInputs({
            running: runningInput(),
            planRows: [planRow({ id: 'now', planned_date: CLOCK.today, planned_time: '09:30:00', running_workout_id: 'w-tempo' })],
        }))
        expect(violationsOf([tempo()], brief)).toEqual(['plan[0] (2026-10-08 07:00): running_workout_id w-tempo is not one of running.prescribed.'])
    })

    it('without a running plan, refuses any running_workout_id and leaves runs free (plan decision C2)', () => {
        const brief = buildBrief(baseInputs())
        expect(violationsOf([proposed()], brief)).toEqual([])
        expect(violationsOf([tempo()], brief)).toEqual(['plan[0] (2026-10-08 07:00): running_workout_id must be null: there is no running plan.'])
    })
})
