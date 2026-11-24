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
            title: 'Johtoasema vaihtunut',
            body: 'Ada kävi treenaamassa, kun sä vaan laiskottelet (3-2).',
        })
    })

    it('tie_secured', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'tie_secured' }, names)).toEqual({
            title: 'Viikkotavoite suoritettu',
            body: 'Ada juoksi kolmannen kerran tällä viikolla.',
        })
    })

    // The trigger's OTHER tie_secured branch: the first GYM of a week that
    // already holds three runs. The Finnish copy no longer names the category
    // the way the English "1st GYM" did, but the claim it must not make is
    // unchanged — a gym session may not be reported as a run.
    it('does not claim a run when the gym is what secured the tie', () => {
        const copy = buildNotificationCopy(
            { ...base, eventType: 'tie_secured', category: 'GYM' },
            names,
        )

        expect(copy).toEqual({
            title: 'Viikkotavoite suoritettu',
            body: 'Ada kävi treenaamassa ja saavutti viikkotavoitteen.',
        })
        expect(copy.body).not.toMatch(/juoksi/)
    })

    // A treadmill run counts toward the three runs, so a treadmill run can be
    // the one that secures the tie. It was a run, and the copy says so.
    it('says a run when a treadmill run secured the tie', () => {
        const copy = buildNotificationCopy({ ...base, eventType: 'tie_secured', category: 'TREADMILL' }, names)
        expect(copy.body).toBe('Ada juoksi kolmannen kerran tällä viikolla.')
    })

    it('tie_secured falls back to a plain workout when the category is null', () => {
        const copy = buildNotificationCopy({ ...base, eventType: 'tie_secured', category: null }, names)
        expect(copy.body).toBe('Ada kävi treenaamassa ja saavutti viikkotavoitteen.')
    })

    it('double_day', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'double_day' }, names)).toEqual({
            title: 'Tuplapäivä!',
            body: 'Ada treenasi jo toista kertaa tänään.',
        })
    })

    it('standard', () => {
        expect(buildNotificationCopy({ ...base, eventType: 'standard' }, names)).toEqual({
            title: 'Treeni lisätty',
            body: 'Tilanne on nyt 3-2.',
        })
    })

    it('names the p2 actor when the actor is p2', () => {
        const copy = buildNotificationCopy({ ...base, actorSlot: 'p2', eventType: 'double_day' }, names)
        expect(copy.body).toBe('Linus treenasi jo toista kertaa tänään.')
    })

    // The English line named the category and so had to say something else
    // when there was none. The Finnish one names no sport, which means a null
    // category is no longer a separate case — and this is what would catch a
    // reintroduced branch that only one of the two arms updates.
    it('gives lead_change the same line whether or not the event names a category', () => {
        const withCategory = buildNotificationCopy({ ...base, eventType: 'lead_change' }, names)
        const withoutCategory = buildNotificationCopy(
            { ...base, eventType: 'lead_change', category: null },
            names,
        )

        expect(withoutCategory).toEqual(withCategory)
        expect(withoutCategory.body).toBe('Ada kävi treenaamassa, kun sä vaan laiskottelet (3-2).')
    })

    /**
     * M5. The switch is exhaustive over the union, so nothing in TypeScript
     * stops it returning `undefined` for a value that reaches it from outside
     * the type system — and every value here comes from a Postgres column. The
     * CHECK constraint at 20260820000000:21 is what prevents it today, i.e. the
     * database, not this function; and the caller destructures the result
     * inside a websocket callback, where a TypeError takes the Arena down.
     *
     * The `standard` line is the fallback because it is true of every event:
     * the row always carries the score. Nothing new is invented, so no sentence
     * exists here that the rest of the copy does not already say.
     */
    it('falls back to the score line for an event type it does not know', () => {
        const copy = buildNotificationCopy(
            { ...base, eventType: 'photo_finish' as CompetitionEvent['eventType'] },
            names,
        )

        expect(copy).toEqual({ title: 'Treeni lisätty', body: 'Tilanne on nyt 3-2.' })
    })
})
