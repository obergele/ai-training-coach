import { isRunCategory } from './score'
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
 * Finnish copy, superseding the English sentences spec §6 writes verbatim:
 * the Arena's two players read Finnish, and §6's wording was never what they
 * saw. Feature 12 renders these same strings into push payloads, so this is
 * still the single source — do not restate the copy in a service worker.
 *
 * Every sentence names the actor rather than referring back to them, so the
 * pronoun problem §6 answered with "their" does not arise in the translation.
 */
export function buildNotificationCopy(
    event: CompetitionEvent,
    names: { p1: string; p2: string },
): { title: string; body: string } {
    const actor = event.actorSlot === 'p1' ? names.p1 : names.p2
    const score = `${event.p1Points}-${event.p2Points}`

    /**
     * The `standard` line, named because two branches return it. It is the
     * one sentence here that is true of EVERY event — every row carries a
     * points snapshot — which is what makes it usable as the fallback below.
     */
    const scoreLine = { title: 'Treeni lisätty', body: `Tilanne on nyt ${score}.` }

    switch (event.eventType) {
        /**
         * Not parameterised on event.category, unlike the English line it
         * replaces: this one is a jab at the reader rather than a report of
         * what the opponent logged, and naming the sport inside it reads as
         * filler. The translation kept the old ternary with both arms spelling
         * the same sentence; the branch is gone rather than dead.
         */
        case 'lead_change':
            return {
                title: 'Johtoasema vaihtunut',
                body: `${actor} kävi treenaamassa, kun sä vaan laiskottelet (${score}).`,
            }
        /**
         * Two branches of the trigger produce this event: the 3rd RUN of the
         * week, and the FIRST GYM logged once three runs are already in it —
         * both complete the same 3-runs-and-1-gym safety net.
         *
         * Ruling of 2026-08-20, carried across the translation: reusing the RUN
         * sentence for the GYM branch tells a player their opponent finished a
         * run they did not do. A factual falsehood about someone's training is
         * worse than departing from a document that never contemplated the
         * second branch, and narrowing the trigger instead would delete a
         * legitimate shield moment.
         *
         * Where the English answered that with a parameterised "1st {CATEGORY}",
         * the Finnish answers it with one sentence that names no category at
         * all — true of the GYM branch and of a null category alike. So the
         * ruling holds with one branch fewer, and nothing here claims a run.
         *
         * A treadmill run counts toward the three runs, so the RUN branch
         * covers it too: it was a run, and saying so is true.
         */
        case 'tie_secured':
            return {
                title: 'Viikkotavoite suoritettu',
                body:
                    isRunCategory(event.category)
                        ? `${actor} juoksi kolmannen kerran tällä viikolla.`
                        : `${actor} kävi treenaamassa ja saavutti viikkotavoitteen.`,
            }
        case 'double_day':
            return { title: 'Tuplapäivä!', body: `${actor} treenasi jo toista kertaa tänään.` }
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
