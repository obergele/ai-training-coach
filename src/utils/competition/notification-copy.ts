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

    switch (event.eventType) {
        case 'lead_change':
            return {
                title: 'Lead Stolen!',
                body: event.category
                    ? `${actor} just logged a ${event.category} session and took the lead (${score}).`
                    : `${actor} just logged a workout and took the lead (${score}).`,
            }
        case 'tie_secured':
            return {
                title: 'Shield Activated',
                body: `${actor} just finished their 3rd RUN. They have secured the tie.`,
            }
        case 'double_day':
            return { title: 'Double Day', body: `${actor} logged their second session today.` }
        case 'standard':
            return { title: 'Workout Logged', body: `The score is now ${score}.` }
    }
}
