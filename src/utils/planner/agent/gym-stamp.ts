import { gymTypeIds } from './gym-rules'
import type { ActivityTypeInput, ProposedSession } from './types'

/**
 * Code holds the pen on gym sessions' text, as it does on runs'. The athlete
 * picks the exercises at the gym, so a gym session is titled after its
 * activity type and carries no notes, whatever the coach wrote: no exercise
 * list can reach the plan or the calendar even if the model ignores the
 * prompt. Its length, time and intensity stay the coach's, which
 * gymViolations has already checked. Runs after validation and before the
 * diff, like stampRunSessions. `output` keeps the coach's own words.
 */
export function stampGymSessions(proposal: readonly ProposedSession[], types: readonly ActivityTypeInput[]): ProposedSession[] {
    const gymTypes = gymTypeIds(types)
    const nameById = new Map(types.map(type => [type.id, type.name]))
    return proposal.map(session => {
        if (!gymTypes.has(session.activity_type_id)) return session
        return { ...session, title: nameById.get(session.activity_type_id) ?? session.title, notes: '' }
    })
}
