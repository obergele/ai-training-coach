import { INTENSITY_RANK, RUN_CATEGORIES } from './running-brief'
import type { AgentPlan, Brief } from './types'

/**
 * The Morning Coach's rules for runs (running plan spec §8, rules 1–5, with
 * plan decisions C2, C5 and C6). Each violation is a sentence the model can
 * act on in its one corrected attempt. The general rules (the window, the
 * timeframe, overlaps, two sessions and one hard session a day) reach runs
 * through validateAgentPlan, as they reach every session.
 *
 * Leaving a run out is not a violation: the prompt asks for a reason in
 * `changes`, and judging that reason is the coach's call.
 */
export function runViolations(plan: AgentPlan, brief: Brief): string[] {
    const violations: string[] = []
    const label = (index: number) => `plan[${index}] (${plan.plan[index].date} ${plan.plan[index].start_time})`

    if (brief.running === null) {
        plan.plan.forEach((session, index) => {
            if (session.running_workout_id !== null) violations.push(`${label(index)}: running_workout_id must be null: there is no running plan.`)
        })
        return violations
    }

    const prescribed = new Map(brief.running.prescribed.map(run => [run.workout_id, run]))
    const runTypes = new Set(brief.activity_types.filter(type => RUN_CATEGORIES.includes(type.category)).map(type => type.id))
    const count = new Map<string, number>()

    plan.plan.forEach((session, index) => {
        const id = session.running_workout_id
        // Rule 1: a run is one of the prescribed, never one the coach adds.
        if (id === null) {
            if (runTypes.has(session.activity_type_id)) {
                violations.push(`${label(index)}: a session on a running activity type must be a run from running.prescribed, with its workout_id as running_workout_id; never add a run.`)
            }
            return
        }
        const run = prescribed.get(id)
        if (!run) {
            violations.push(`${label(index)}: running_workout_id ${id} is not one of running.prescribed.`)
            return
        }
        count.set(id, (count.get(id) ?? 0) + 1)
        if (session.activity_type_id !== run.activity_type_id) {
            violations.push(`${label(index)}: run ${id} must use activity_type_id ${run.activity_type_id}.`)
        }

        // Rule 3 and plan decision C6: the race goes on its day, exactly as prescribed.
        if (run.fixed_date !== null) {
            if (session.date !== run.fixed_date) violations.push(`${label(index)}: the race must be on ${run.fixed_date}.`)
            if (session.intensity !== run.intensity || session.duration_minutes !== run.est_minutes) {
                violations.push(`${label(index)}: the race is placed as prescribed: intensity ${run.intensity}, duration_minutes ${run.est_minutes}.`)
            }
            return
        }

        // Rule 3: within its own week (the window is validateAgentPlan's).
        if (session.date < run.week_start || session.date > run.week_end) {
            violations.push(`${label(index)}: run ${id} must be dated in its week, ${run.week_start} to ${run.week_end}.`)
        }

        // Rules 4 and 5, with plan decision C5: as prescribed, or softened to easy and no longer.
        const raised = INTENSITY_RANK[session.intensity] > INTENSITY_RANK[run.intensity]
        const softened = INTENSITY_RANK[session.intensity] < INTENSITY_RANK[run.intensity]
        if (raised) {
            violations.push(`${label(index)}: run ${id} must not be harder than prescribed (${run.intensity}).`)
        } else if (softened && session.intensity !== 'easy') {
            violations.push(`${label(index)}: to soften run ${id}, set intensity to easy.`)
        } else if (softened && session.duration_minutes > run.est_minutes) {
            violations.push(`${label(index)}: a softened run lasts at most ${run.est_minutes} minutes.`)
        } else if (!softened && session.duration_minutes !== run.est_minutes) {
            violations.push(`${label(index)}: duration_minutes must be ${run.est_minutes}, the run's est_minutes; only a run softened to easy may be shorter.`)
        }
    })

    // Rule 2: each run at most once.
    for (const [id, times] of count) {
        if (times > 1) violations.push(`running_workout_id ${id} appears ${times} times; place each run at most once.`)
    }
    return violations
}
