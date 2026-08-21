import type { PlayerSlot, WorkoutCategory } from './types'

export type CompetitionEventType = 'lead_change' | 'tie_secured' | 'double_day' | 'standard'

export type CompetitionEvent = {
    id: string
    competitionId: string
    actorSlot: PlayerSlot
    eventType: CompetitionEventType
    category: WorkoutCategory | null
    p1Points: number
    p2Points: number
    isoYear: number
    isoWeek: number
    createdAt: string
}

/**
 * Spec §6, verbatim. Feature 12 renders the same strings into push payloads,
 * so this is the single source — do not restate the copy in a service worker.
 *
 * "their" throughout: the copy is about whichever player scored, and the app
 * knows their display name but not their pronouns.
 */
export function buildNotificationCopy(
    event: CompetitionEvent,
    names: { p1: string; p2: string },
): { title: string; body: string } {
    const actor = event.actorSlot === 'p1' ? names.p1 : names.p2
    const score = `${event.p1Points}-${event.p2Points}`

    /**
     * §6's `standard` line, named because two branches return it. It is the
     * one sentence here that is true of EVERY event — every row carries a
     * points snapshot — which is what makes it usable as the fallback below.
     */
    const scoreLine = { title: 'Workout Logged', body: `The score is now ${score}.` }

    switch (event.eventType) {
        case 'lead_change':
            return {
                title: 'Lead Stolen!',
                body: event.category
                    ? `${actor} just logged a ${event.category} session and took the lead (${score}).`
                    : `${actor} just logged a workout and took the lead (${score}).`,
            }
        /**
         * Two branches of the trigger produce this event: the 3rd RUN of the
         * week, and the FIRST GYM logged once three runs are already in it —
         * both complete the same 3-runs-and-1-gym safety net. Spec §6 writes
         * only the first, and that sentence is kept byte-identical for the case
         * it describes.
         *
         * Ruling of 2026-08-20, a deliberate and narrow deviation from the
         * "§6 copy is verbatim" constraint: reusing the RUN sentence for the
         * GYM branch tells a player their opponent finished a run they did not
         * do. A factual falsehood about someone's training is worse than
         * departing from a document that never contemplated the second branch,
         * and narrowing the trigger instead would delete a legitimate shield
         * moment. Parameterised on event.category, exactly like lead_change
         * above. "1st GYM" is precise: that branch only fires when the gym
         * count is exactly one.
         */
        case 'tie_secured':
            return {
                title: 'Shield Activated',
                body:
                    event.category === 'RUN'
                        ? `${actor} just finished their 3rd RUN. They have secured the tie.`
                        : event.category
                          ? `${actor} just finished their 1st ${event.category}. They have secured the tie.`
                          : `${actor} just finished their workout. They have secured the tie.`,
            }
        case 'double_day':
            return { title: 'Double Day', body: `${actor} logged their second session today.` }
        case 'standard':
            return scoreLine
        /**
         * Unreachable for every member of the union, and worth writing anyway:
         * `eventType` arrives from a Postgres column, and the type system has
         * no vote on what a database returns. Without this the switch fell off
         * the end and returned `undefined`, and the caller destructures the
         * result inside a websocket callback — so one unexpected value would
         * throw where nothing is listening. What kept that from happening was
         * the CHECK constraint at 20260820000000:21, i.e. the database rather
         * than this file.
         *
         * The fallback states only the score, which every event has. Inventing
         * a new sentence for an event nobody has defined would be worse than
         * saying less.
         *
         * `unhandled` is what keeps the switch exhaustive at COMPILE time now
         * that a default exists: add a fifth event type and `event.eventType`
         * stops narrowing to `never` here, and this line stops building.
         */
        default: {
            const unhandled: never = event.eventType
            void unhandled

            return scoreLine
        }
    }
}
