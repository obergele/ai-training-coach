import { renderSoftened } from '@/utils/running/plan/render'
import { INTENSITY_RANK, sessionMinutes } from './running-brief'
import type { ProposedSession, RunWorkoutInput } from './types'

/**
 * Code holds the pen on runs (running plan spec §2 decision 2, §8). Each run
 * the validator passed gets its title, notes and length from its workout.
 * A run the coach softened keeps the coach's length, which the validator has
 * already held to at most the prescribed one, and gets an easy variant headed
 * "Softened by your coach" (plan decision C5), its cap labelled with the
 * Garmin zone of the plan's LTHR. Any other session passes through
 * untouched. Runs after validation and before the diff (C10).
 */
export function stampRunSessions(proposal: readonly ProposedSession[], workouts: readonly RunWorkoutInput[], lthr: number | null): ProposedSession[] {
    const byId = new Map(workouts.map(workout => [workout.id, workout]))
    return proposal.map(session => {
        const workout = session.running_workout_id === null ? undefined : byId.get(session.running_workout_id)
        if (!workout) return session
        if (INTENSITY_RANK[session.intensity] < INTENSITY_RANK[workout.intensity]) {
            return { ...session, ...renderSoftened(workout, session.duration_minutes, lthr) }
        }
        return { ...session, title: workout.title, notes: workout.notes, duration_minutes: sessionMinutes(workout.est_minutes) }
    })
}
