import { describe, it, expect } from 'vitest'
import { buildNotificationCopy, type CompetitionEvent } from './notification-copy'

const base: CompetitionEvent = {
    id: 'e1',
    competitionId: 'c1',
    actorSlot: 'p1',
    eventType: 'standard',
    category: 'RUN',
    p1Points: 3,
    p2Points: 2,
    isoYear: 2026,
    isoWeek: 34,
    createdAt: '2026-08-20T10:00:00Z',
}

const names = { p1: 'Ada', p2: 'Linus' }

describe('buildNotificationCopy', () => {
    it('lead_change', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'lead_change' }, names)).toEqual({
            title: 'Lead Stolen!',
            body: 'Ada just logged a RUN session and took the lead (3-2).',
        })
    })

    it('tie_secured', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'tie_secured' }, names)).toEqual({
            title: 'Shield Activated',
            body: 'Ada just finished their 3rd RUN. They have secured the tie.',
        })
    })

    // The trigger's OTHER tie_secured branch: the first GYM of a week that
    // already holds three runs. Spec §6 only writes the 3rd-RUN wording, and
    // emitting it here would tell the opponent about a run that never happened.
    it('tie_secured names the GYM when the gym is what secured it', () => {
        expect(
            buildNotificationCopy({ ...base, eventType: 'tie_secured', category: 'GYM' }, names),
        ).toEqual({
            title: 'Shield Activated',
            body: 'Ada just finished their 1st GYM. They have secured the tie.',
        })
    })

    it('tie_secured falls back to a plain workout when the category is null', () => {
        const copy = buildNotificationCopy({ ...base, eventType: 'tie_secured', category: null }, names)
        expect(copy.body).toBe('Ada just finished their workout. They have secured the tie.')
    })

    it('double_day', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'double_day' }, names)).toEqual({
            title: 'Double Day',
            body: 'Ada logged their second session today.',
        })
    })

    it('standard', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'standard' }, names)).toEqual({
            title: 'Workout Logged',
            body: 'The score is now 3-2.',
        })
    })

    it('names the p2 actor when the actor is p2', () => {
        const copy = buildNotificationCopy({ ...base, actorSlot: 'p2', eventType: 'double_day' }, names)
        expect(copy.body).toBe('Linus logged their second session today.')
    })

    it('falls back to OTHER when the category is null', () => {
        const copy = buildNotificationCopy({ ...base, eventType: 'lead_change', category: null }, names)
        expect(copy.body).toBe('Ada just logged a workout and took the lead (3-2).')
    })

    /**
     * M5. The switch is exhaustive over the union, so nothing in TypeScript
     * stops it returning `undefined` for a value that reaches it from outside
     * the type system — and every value here comes from a Postgres column. The
     * CHECK constraint at 20260820000000:21 is what prevents it today, i.e. the
     * database, not this function; and the caller destructures the result
     * inside a websocket callback, where a TypeError takes the Arena down.
     *
     * §6's own `standard` line is the fallback because it is true of every
     * event: the row always carries the score. Nothing new is invented, so the
     * verbatim-copy constraint is untouched.
     */
    it('falls back to the score line for an event type it does not know', () => {
        const copy = buildNotificationCopy(
            { ...base, eventType: 'photo_finish' as CompetitionEvent['eventType'] },
            names,
        )

        expect(copy).toEqual({ title: 'Workout Logged', body: 'The score is now 3-2.' })
    })
})
