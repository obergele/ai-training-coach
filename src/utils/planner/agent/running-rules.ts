import { INTENSITY_RANK, RUN_CATEGORIES } from './running-brief'
import type { AgentPlan, Brief, Intensity, PrescribedRun } from './types'

/** HRV-guided run moves spec §7: the intensities a quality run is prescribed at. The race is excluded by its fixed_date. */
const QUALITY: readonly Intensity[] = ['moderate', 'hard']

/**
 * The Morning Coach's rules for runs (running plan spec §8, rules 1–6, rule 6
 * from the HRV-guided run moves spec §7, with plan decisions C2, C5 and C6). Each violation is a sentence the model can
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
    const running = brief.running
    const low = brief.hrv_check.state === 'low'
    /** The easy runs still prescribed in a run's week, other than itself, by slot: rule 6's swap partners. */
    const easyLeft = (run: PrescribedRun) => running.prescribed
        .filter(p => p.week_start === run.week_start && p.workout_id !== run.workout_id && p.intensity === 'easy' && p.fixed_date === null)
        .sort((a, b) => a.slot - b.slot)
        .map(p => p.workout_id)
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

        // Rule 6 (HRV-guided run moves spec §7): on a low morning a quality run does not run today as
        // prescribed, and is softened only when no swap is left: no easy run in its week, or today is
        // its week_end. Moving it to a later day of its week, or leaving it out, always passes.
        if (low && session.date === brief.today.date && QUALITY.includes(run.intensity)) {
            const partners = easyLeft(run)
            if (!softened) {
                violations.push(`${label(index)}: HRV is low this morning (hrv_check), so quality run ${id} must not run today as prescribed. Swap it with a later easy run of its week${partners.length > 0 ? ` (${partners.join(', ')})` : ''}, or soften it only when none is left. You may also move it to a later day of its week, or leave it out and say why in changes.`)
            } else if (brief.today.date < run.week_end && partners.length > 0) {
                violations.push(`${label(index)}: HRV is low this morning (hrv_check) and easy run ${partners[0]} is still to run this week, so swap instead of softening: place ${partners[0]} today and quality run ${id} on a later day of its week. If ${partners[0]} does not fit today, still move ${id} to a later day of its week, or leave it out and say why in changes.`)
            }
        }
    })

    // Rule 2: each run at most once.
    for (const [id, times] of count) {
        if (times > 1) violations.push(`running_workout_id ${id} appears ${times} times; place each run at most once.`)
    }
    return violations
}
