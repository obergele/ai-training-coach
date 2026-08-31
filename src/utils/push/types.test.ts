import { describe, it, expect } from 'vitest'
import { buildNotificationCopy } from '@/utils/competition/notification-copy'
import {
    ARENA_PUSH_TAG,
    ARENA_PUSH_URL,
    pushSubscriptionSchema,
    pushTargetsSchema,
    pushWebhookBodySchema,
    toCompetitionEvent,
    unsubscribeBodySchema,
} from './types'

const VALID_ENDPOINT = 'https://fcm.googleapis.com/fcm/send/abc123'
const VALID_UUID = '3f2504e0-4f89-11d3-9a0c-0305e82c3301'

describe('pushSubscriptionSchema', () => {
    it('accepts what PushSubscription.toJSON() produces', () => {
        const result = pushSubscriptionSchema.safeParse({
            endpoint: VALID_ENDPOINT,
            keys: { p256dh: 'BNc', auth: 'k9s' },
        })
        expect(result.success).toBe(true)
    })

    it('rejects a non-URL endpoint', () => {
        const result = pushSubscriptionSchema.safeParse({
            endpoint: 'not-a-url',
            keys: { p256dh: 'BNc', auth: 'k9s' },
        })
        expect(result.success).toBe(false)
    })

    it('rejects a subscription with no keys', () => {
        expect(pushSubscriptionSchema.safeParse({ endpoint: VALID_ENDPOINT }).success).toBe(false)
    })

    it('rejects an empty auth key', () => {
        const result = pushSubscriptionSchema.safeParse({
            endpoint: VALID_ENDPOINT,
            keys: { p256dh: 'BNc', auth: '' },
        })
        expect(result.success).toBe(false)
    })
})

describe('unsubscribeBodySchema', () => {
    it('accepts an endpoint', () => {
        expect(unsubscribeBodySchema.safeParse({ endpoint: VALID_ENDPOINT }).success).toBe(true)
    })

    it('rejects a missing endpoint', () => {
        expect(unsubscribeBodySchema.safeParse({}).success).toBe(false)
    })
})

describe('pushWebhookBodySchema', () => {
    it('accepts an event id and nothing else', () => {
        expect(pushWebhookBodySchema.safeParse({ event_id: VALID_UUID }).success).toBe(true)
    })

    it('rejects a non-uuid event id', () => {
        expect(pushWebhookBodySchema.safeParse({ event_id: 'nope' }).success).toBe(false)
    })

    // The reason the payload is an id and nothing else: a forged body cannot
    // carry a score, because there is nowhere in the schema to put one.
    it('strips any score a forged body tries to smuggle in', () => {
        const result = pushWebhookBodySchema.safeParse({ event_id: VALID_UUID, p1_points: 99 })
        expect(result.success).toBe(true)
        expect(result.data).toEqual({ event_id: VALID_UUID })
    })
})

describe('pushTargetsSchema', () => {
    const targets = {
        event: {
            id: VALID_UUID,
            competition_id: '3f2504e0-4f89-11d3-9a0c-0305e82c3302',
            actor_slot: 'p1',
            event_type: 'lead_change',
            category: 'RUN',
            p1_points: 3,
            p2_points: 2,
            iso_year: 2026,
            iso_week: 34,
            created_at: '2026-08-21T06:00:00Z',
        },
        names: { p1: 'Ada', p2: 'Linus' },
        subscriptions: [{ id: VALID_UUID, endpoint: VALID_ENDPOINT, p256dh: 'BNc', auth: 'k9s' }],
    }

    it('accepts what get_push_targets returns', () => {
        expect(pushTargetsSchema.safeParse(targets).success).toBe(true)
    })

    it('accepts a null category', () => {
        const result = pushTargetsSchema.safeParse({
            ...targets,
            event: { ...targets.event, category: null },
        })
        expect(result.success).toBe(true)
    })

    it('accepts zero subscriptions - the opponent has simply not enabled push', () => {
        expect(pushTargetsSchema.safeParse({ ...targets, subscriptions: [] }).success).toBe(true)
    })

    it('rejects an event type the database CHECK constraint would not allow', () => {
        const result = pushTargetsSchema.safeParse({
            ...targets,
            event: { ...targets.event, event_type: 'invented' },
        })
        expect(result.success).toBe(false)
    })

    // toCompetitionEvent() assigns this straight into CompetitionEvent['category']
    // with no runtime check of its own, so a category the CHECK constraint would
    // reject must be caught here, at the schema boundary.
    it('rejects a category the database CHECK constraint would not allow', () => {
        const result = pushTargetsSchema.safeParse({
            ...targets,
            event: { ...targets.event, category: 'invented' },
        })
        expect(result.success).toBe(false)
    })
})

describe('constants', () => {
    // The feature request says celebrate=1. It is wrong; see the spec.
    it('deep links to the opponent celebration, not the self celebration', () => {
        expect(ARENA_PUSH_URL).toBe('/arena?tab=this-week&celebrate=opponent')
    })

    it('uses one tag so the lock screen shows current state, not a stack', () => {
        expect(ARENA_PUSH_TAG).toBe('arena-competition')
    })
})

describe('toCompetitionEvent', () => {
    const row = {
        id: VALID_UUID,
        competition_id: '3f2504e0-4f89-11d3-9a0c-0305e82c3302',
        actor_slot: 'p2' as const,
        event_type: 'lead_change' as const,
        category: 'TENNIS' as const,
        p1_points: 2,
        p2_points: 3,
        iso_year: 2026,
        iso_week: 34,
        created_at: '2026-08-21T06:00:00Z',
    }

    it('renames every column the copy generator reads', () => {
        expect(toCompetitionEvent(row)).toEqual({
            id: row.id,
            competitionId: row.competition_id,
            actorSlot: 'p2',
            eventType: 'lead_change',
            category: 'TENNIS',
            p1Points: 2,
            p2Points: 3,
            isoYear: 2026,
            isoWeek: 34,
            createdAt: row.created_at,
        })
    })

    // "The copy exists in exactly one place" is only true if this conversion
    // feeds the real generator. Asserting the real rendered sentence here is
    // what makes a silent field rename fail loudly.
    it('produces a row buildNotificationCopy renders correctly', () => {
        const copy = buildNotificationCopy(toCompetitionEvent(row), { p1: 'Ada', p2: 'Linus' })
        expect(copy.title).toBe('Johtoasema vaihtunut')
        expect(copy.body).toBe('Linus kävi treenaamassa, kun sä vaan laiskottelet (2-3).')
    })
})
