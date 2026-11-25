import type { ActivityTypeInput, AgentPlan, Brief } from './types'

/**
 * Gym sessions are a length, not a workout: the athlete picks the exercises at
 * the gym, so the coach plans only how long to train. Every gym session is
 * planned at GYM_MINUTES. Only today's may be eased, because only today has
 * readiness to judge it by; each morning judges its own day again.
 */
export const GYM_MINUTES = 60
/** The lengths today's gym session may take, longest first. */
export const GYM_TODAY_MINUTES: readonly number[] = [60, 45, 30]
/** "60, 45 or 30": the prompt and the violation quote the same words. */
export const GYM_TODAY_LENGTHS = GYM_TODAY_MINUTES.join(', ').replace(/, (\d+)$/, ' or $1')

/** The ids of the activity types a gym session is on (category GYM). */
export function gymTypeIds(types: readonly ActivityTypeInput[]): Set<string> {
    return new Set(types.filter(type => type.category === 'GYM').map(type => type.id))
}

/**
 * The Morning Coach's rules for gym sessions. A rule, not a clamp: the length
 * has to be right before validateAgentPlan checks overlaps and the timeframe,
 * or a session stretched to 60 minutes afterwards could run into a calendar
 * event. Each violation is a sentence the model can act on in its retry.
 */
export function gymViolations(plan: AgentPlan, brief: Brief): string[] {
    const gymTypes = gymTypeIds(brief.activity_types)
    const today = brief.today.date
    const violations: string[] = []
    plan.plan.forEach((session, index) => {
        if (!gymTypes.has(session.activity_type_id)) return
        const label = `plan[${index}] (${session.date} ${session.start_time})`
        if (session.date === today) {
            if (!GYM_TODAY_MINUTES.includes(session.duration_minutes)) {
                violations.push(`${label}: today's gym session lasts ${GYM_TODAY_LENGTHS} minutes.`)
            }
        } else if (session.date > today && session.duration_minutes !== GYM_MINUTES) {
            // A date before today is the window check's (validateAgentPlan): one message, not two.
            violations.push(`${label}: a gym session after today lasts exactly ${GYM_MINUTES} minutes; if the day has no room for that, move it or leave it out.`)
        }
    })
    return violations
}
