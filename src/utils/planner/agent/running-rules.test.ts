import { describe, it, expect } from 'vitest'
import { buildBrief } from './brief'
import { runViolations } from './running-rules'
import { validateAgentPlan } from './validate'
import { CLOCK, GYM, RUN, agentPlan, baseInputs, planRow, proposed, runWorkout, runningInput } from './__fixtures__/fixtures'
import type { Brief, ProposedSession } from './types'
import type { HrvCheck } from './hrv'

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
        const legs = proposed({ date: '2026-10-12', start_time: '17:00', duration_minutes: 60, activity_type_id: GYM, intensity: 'hard', title: 'Gym' })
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

describe('rule 6: a low-HRV morning (HRV-guided run moves spec §7)', () => {
    const LOW: HrvCheck = { state: 'low', last_night: 41, mean: 55, sd: 5, threshold: 50, nights: 30 }
    const withHrv = (brief: Brief, hrv: HrvCheck = LOW): Brief => ({ ...brief, hrv_check: hrv })
    const lowBrief = withHrv(runBrief)
    /** This week with the long run already done: no easy run left to swap with. */
    const noEasyLeft = withHrv(buildBrief(baseInputs({
        running: runningInput({ workouts: runningInput().workouts.map(w => (w.id === 'w-long' ? { ...w, status: 'completed' as const } : w)) }),
    })))
    const today = { date: '2026-10-06', start_time: '10:00' }

    it('6a: refuses a quality run today at its prescribed intensity, naming the easy runs left', () => {
        expect(violationsOf([tempo(today)], lowBrief)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check), so quality run w-tempo must not run today as prescribed. Swap it with a later easy run of its week (w-long), or soften it only when none is left. You may also move it to a later day of its week, or leave it out and say why in changes.',
        ])
    })

    it('6a: names no easy run when the week has none left', () => {
        expect(violationsOf([tempo(today)], noEasyLeft)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check), so quality run w-tempo must not run today as prescribed. Swap it with a later easy run of its week, or soften it only when none is left. You may also move it to a later day of its week, or leave it out and say why in changes.',
        ])
    })

    it('6b: refuses softening while an easy run of the week is still to run', () => {
        expect(violationsOf([tempo({ ...today, intensity: 'easy', duration_minutes: 40 })], lowBrief)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check) and easy run w-long is still to run this week, so swap instead of softening: place w-long today and quality run w-tempo on a later day of its week. If w-long does not fit today, still move w-tempo to a later day of its week, or leave it out and say why in changes.',
        ])
    })

    it('6a: a hard quality run today gets the same refusal', () => {
        const hard = runWorkout({ id: 'w-hard', slot: 1, kind: 'intervals', intensity: 'hard', est_minutes: 50, title: '4×4 min' })
        const brief = withHrv(buildBrief(baseInputs({ running: runningInput({ workouts: [hard, runWorkout()] }) })))
        expect(violationsOf([proposed({ ...today, duration_minutes: 50, intensity: 'hard', title: '4×4 min', notes: '', running_workout_id: 'w-hard' })], brief)).toEqual([
            'plan[0] (2026-10-06 10:00): HRV is low this morning (hrv_check), so quality run w-hard must not run today as prescribed. Swap it with a later easy run of its week (w-long), or soften it only when none is left. You may also move it to a later day of its week, or leave it out and say why in changes.',
        ])
    })

    it("does not count an easy run of NEXT week as a swap partner", () => {
        const next = runWorkout({ id: 'w-next-easy', week_start: '2026-10-12', slot: 2 })
        const base = runningInput()
        const workouts = [...base.workouts.map(w => (w.id === 'w-long' ? { ...w, status: 'completed' as const } : w)), next]
        const brief = withHrv(buildBrief(baseInputs({ running: runningInput({ workouts }) })))
        expect(violationsOf([tempo({ ...today, intensity: 'easy', duration_minutes: 40 })], brief)).toEqual([])
    })

    it('does not count an easy run a started session holds as a swap partner', () => {
        const brief = withHrv(buildBrief(baseInputs({
            running: runningInput(),
            planRows: [planRow({ id: 'held', planned_date: '2026-10-06', planned_time: '09:30:00', running_workout_id: 'w-long' })],
        })))
        expect(brief.running!.prescribed.map(p => p.workout_id)).not.toContain('w-long')
        expect(violationsOf([tempo({ ...today, intensity: 'easy', duration_minutes: 40 })], brief)).toEqual([])
    })

    it('allows softening when the week has no easy run left', () => {
        expect(violationsOf([tempo({ ...today, intensity: 'easy', duration_minutes: 40 })], noEasyLeft)).toEqual([])
    })

    it("allows softening on the run's week_end, when no later day is left", () => {
        const sunday: Brief = { ...lowBrief, today: { ...lowBrief.today, date: '2026-10-11', weekday: 'Sunday' } }
        expect(violationsOf([tempo({ date: '2026-10-11', start_time: '10:00', intensity: 'easy', duration_minutes: 40 })], sunday)).toEqual([])
    })

    it('accepts the swap: the easy run today, the quality run on a later day of its week', () => {
        expect(violationsOf([long(today), tempo({ date: '2026-10-08' })], lowBrief)).toEqual([])
        expect(validateAgentPlan(agentPlan([long(today), tempo({ date: '2026-10-08' })]), lowBrief)).toEqual({ ok: true })
    })

    it('accepts leaving the quality run out (the prompt asks for a reason)', () => {
        expect(violationsOf([long(today)], lowBrief)).toEqual([])
    })

    it('leaves the race on its day', () => {
        const race = runWorkout({ id: 'w-race', slot: 1, kind: 'race', intensity: 'hard', est_minutes: 105, title: 'Race: half marathon' })
        const brief = withHrv(buildBrief(baseInputs({ running: runningInput({ race_date: '2026-10-06', workouts: [race] }) })))
        const placed = proposed({ date: '2026-10-06', start_time: '10:00', duration_minutes: 105, intensity: 'hard', running_workout_id: 'w-race' })
        expect(violationsOf([placed], brief)).toEqual([])
    })

    it('adds nothing on a normal or unknown morning', () => {
        expect(violationsOf([tempo(today)], withHrv(runBrief, { ...LOW, state: 'normal' }))).toEqual([])
        expect(runBrief.hrv_check.state).toBe('unknown')
        expect(violationsOf([tempo(today)], runBrief)).toEqual([])
    })

    it('adds nothing without a running plan', () => {
        const brief = withHrv(buildBrief(baseInputs()))
        expect(runViolations(agentPlan([proposed(today)]), brief)).toEqual([])
    })
})
