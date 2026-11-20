import { INTENSITIES, MAX_SESSION_MINUTES, MIN_SESSION_MINUTES, TEXT_LIMITS } from './types'

/**
 * The structured-output schema sent to Claude, written out by hand.
 *
 * The SDK's zodOutputFormat helper rewrites every keyword structured outputs
 * does not enforce into description text, and with zod 4 that included the
 * intensity enum ("{enum: [...]}" as a description, so any string passed) and
 * the safe-integer bounds of z.number().int() on duration_minutes. This file
 * says exactly what the model sees: real enums, plain descriptions, and only
 * keywords structured outputs honours (type, properties, required,
 * additionalProperties, items, enum, anyOf, description).
 *
 * agentPlanSchema (types.ts) stays the parser for the reply; plan-schema.test
 * pins the two to the same shape, so neither can drift from the other.
 */

const text = (description: string) => ({ type: 'string' as const, description })

export const PLAN_JSON_SCHEMA = {
    type: 'object',
    properties: {
        plan: {
            type: 'array',
            description: 'Every session in the seven days except commitments and started sessions.',
            items: {
                type: 'object',
                properties: {
                    date: text('yyyy-MM-dd, from today to today + 6'),
                    activity_type_id: text('an id from activity_types'),
                    start_time: text('HH:mm, 24-hour, local time'),
                    duration_minutes: {
                        type: 'integer',
                        description: `whole minutes, ${MIN_SESSION_MINUTES} to ${MAX_SESSION_MINUTES}`,
                    },
                    title: text(`at most ${TEXT_LIMITS.title} characters`),
                    intensity: { type: 'string', enum: [...INTENSITIES] },
                    notes: text(`the actual workout, at most ${TEXT_LIMITS.notes} characters`),
                    // Running plan spec §8. anyOf rather than a type array: structured outputs lists
                    // anyOf and the null type among the keywords it honours, and no type arrays
                    // (plan decision C14).
                    running_workout_id: {
                        anyOf: [{ type: 'string' }, { type: 'null' }],
                        description: 'the workout_id from running.prescribed for a run; null for every other session',
                    },
                },
                required: ['date', 'activity_type_id', 'start_time', 'duration_minutes', 'title', 'intensity', 'notes', 'running_workout_id'],
                additionalProperties: false,
            },
        },
        today: {
            type: 'object',
            properties: {
                headline: text(`at most ${TEXT_LIMITS.headline} characters`),
                guidance: text(`at most ${TEXT_LIMITS.guidance} characters`),
            },
            required: ['headline', 'guidance'],
            additionalProperties: false,
        },
        push: {
            type: 'object',
            properties: {
                title: text(`at most ${TEXT_LIMITS.pushTitle} characters`),
                body: text(`at most ${TEXT_LIMITS.pushBody} characters`),
            },
            required: ['title', 'body'],
            additionalProperties: false,
        },
        changes: text(`at most ${TEXT_LIMITS.changes} characters`),
        rationale: text(`at most ${TEXT_LIMITS.rationale} characters`),
    },
    required: ['plan', 'today', 'push', 'changes', 'rationale'],
    additionalProperties: false,
} as const
