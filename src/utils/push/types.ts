import { z } from 'zod'
import type { CompetitionEvent } from '@/utils/competition/notification-copy'

/**
 * Mirrors `WorkoutCategory` in `@/utils/competition/types` and the
 * `activity_types_category_check` CHECK constraint. Zod can't derive an enum
 * from a TS union at runtime, so the values are repeated here; if the CHECK
 * constraint ever grows a new category, this list and the TS union both need
 * the addition.
 */
const WORKOUT_CATEGORIES = [
    'RUN',
    'GYM',
    'TENNIS',
    'CYCLING',
    'SWIM',
    'SKATING',
    'TREADMILL',
    'SKIING',
    'OTHER',
] as const

/**
 * Everything that crosses a wire in feature 12, in one place.
 *
 * Two naming rules, both deliberate. Anything the DATABASE produces keeps its
 * snake_case column names -- PostgREST does not rename columns, and inventing a
 * camelCase mirror here would mean two names for one field and a mapping nobody
 * asked for. Anything the BROWSER produces keeps the shape the Push API gives
 * it, so a subscription can be posted with JSON.stringify(subscription.toJSON())
 * and no reshaping at the call site.
 */

/** Exactly what `PushSubscription.toJSON()` produces in Chrome. */
export const pushSubscriptionSchema = z.object({
    endpoint: z.url().max(2048),
    keys: z.object({
        p256dh: z.string().min(1).max(512),
        auth: z.string().min(1).max(512),
    }),
})
export type PushSubscriptionPayload = z.infer<typeof pushSubscriptionSchema>

/** DELETE /api/push/subscribe. The endpoint identifies the browser. */
export const unsubscribeBodySchema = z.object({
    endpoint: z.url().max(2048),
})

/**
 * The entire body /api/push/send accepts.
 *
 * An id and nothing else, which is the point: every score, slot and display
 * name is re-read from the database under that id, so a replayed or forged
 * request cannot state a score. Zod strips unknown keys by default, and the
 * test pins that behaviour so a later `.passthrough()` cannot quietly reopen
 * the hole.
 */
export const pushWebhookBodySchema = z.object({
    event_id: z.uuid(),
})
export type PushWebhookBody = z.infer<typeof pushWebhookBodySchema>

/**
 * What `public.get_push_targets(p_event_id)` returns.
 *
 * `subscriptions` holds the OPPONENT's rows only. That is enforced in SQL, not
 * here -- see 20260821001000_push_targets_rpc.sql -- but it is worth stating at
 * the type level, because a reader of the send route will otherwise wonder
 * where the actor gets filtered out.
 */
export const pushTargetsSchema = z.object({
    event: z.object({
        id: z.uuid(),
        competition_id: z.uuid(),
        actor_slot: z.enum(['p1', 'p2']),
        event_type: z.enum(['lead_change', 'tie_secured', 'double_day', 'standard']),
        category: z.enum(WORKOUT_CATEGORIES).nullable(),
        p1_points: z.number().int(),
        p2_points: z.number().int(),
        iso_year: z.number().int(),
        iso_week: z.number().int(),
        created_at: z.string(),
    }),
    names: z.object({ p1: z.string(), p2: z.string() }),
    subscriptions: z.array(
        z.object({
            id: z.uuid(),
            endpoint: z.string().min(1),
            p256dh: z.string().min(1),
            auth: z.string().min(1),
        }),
    ),
})
export type PushTargets = z.infer<typeof pushTargetsSchema>

/**
 * What the service worker receives and renders verbatim.
 *
 * `title` and `body` are produced by buildNotificationCopy() on the server, so
 * spec section 6's sentences exist in exactly one file. public/sw.js must never
 * compose copy.
 */
export type PushPayload = {
    title: string
    body: string
    url: string
    tag: string
}

/**
 * One tag for every competition notification, so a second event REPLACES the
 * first on the lock screen instead of stacking beside it. Only the newest score
 * is still true; three stale sentences under it are noise.
 */
export const ARENA_PUSH_TAG = 'arena-competition'

/**
 * The deep link. `celebrate=opponent`, NOT the feature request's `celebrate=1`.
 *
 * `celebrate=1` means "the viewer just scored" -- this-week-panel reconstructs
 * the previous tug-of-war position by subtracting a point from the VIEWER's
 * slot, and hero-scoreboard animates the side the viewer is on. A push is only
 * ever about the opponent, so `celebrate=1` would animate a point the reader
 * did not score. See the spec's "Why ?celebrate=1 is a defect".
 */
export const ARENA_PUSH_URL = '/arena?tab=this-week&celebrate=opponent'

/**
 * The database row, renamed to what buildNotificationCopy() takes. The single
 * snake_case-to-camelCase crossing in this feature; keeping it here rather than
 * inline in the route means the send path contains no field mapping at all.
 */
export function toCompetitionEvent(event: PushTargets['event']): CompetitionEvent {
    return {
        id: event.id,
        competitionId: event.competition_id,
        actorSlot: event.actor_slot,
        eventType: event.event_type,
        category: event.category,
        p1Points: event.p1_points,
        p2Points: event.p2_points,
        isoYear: event.iso_year,
        isoWeek: event.iso_week,
        createdAt: event.created_at,
    }
}
