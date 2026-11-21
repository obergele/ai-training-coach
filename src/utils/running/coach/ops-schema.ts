import { z } from 'zod'
import { MAX_REVIEW_OPERATIONS, REVIEW_TEXT_LIMITS } from '@/utils/running/plan/constants'

/**
 * The review's output (running plan spec §7.5): one flat object. The JSON
 * schema is written out by hand, as the Morning Coach's is, so the enums reach
 * the model as enums. Every operation field is present and nullable, because
 * structured outputs needs every property required (Wave 3 R29). Code checks
 * each operation's fields (ops.ts) and clamps the text here.
 */

export const REVIEW_OPS = ['ease_workout', 'hold_progression', 'cutback_next_week', 'adjust_fitness'] as const
export const EASE_TO = ['easy', 'shorter'] as const

export const reviewOperationSchema = z.object({
    op: z.enum(REVIEW_OPS),
    workout_id: z.string().nullable(),
    to: z.enum(EASE_TO).nullable(),
    distance_km: z.number().nullable(),
    // Deliberately looser than the JSON schema's `integer`: a fractional reply still parses, and ops.ts rejects it
    // with a violation the retry can act on ("weeks must be 1 or 2"). With .int() here, the whole reply would be
    // unreadable and the retry would hear only that.
    weeks: z.number().nullable(),
    vdot_delta: z.number().nullable(),
})

export const reviewOutputSchema = z.object({
    assessment: z.string(),
    operations: z.array(reviewOperationSchema),
    rationale: z.string(),
})

export type ReviewOperation = z.infer<typeof reviewOperationSchema>
export type ReviewOutput = z.infer<typeof reviewOutputSchema>

const text = (description: string) => ({ type: 'string' as const, description })
const nullable = <T extends object>(schema: T, description: string) => ({ anyOf: [schema, { type: 'null' as const }], description })

export const REVIEW_JSON_SCHEMA = {
    type: 'object',
    properties: {
        assessment: text(`at most ${REVIEW_TEXT_LIMITS.assessment} characters: how the reviewed runs went, addressed to the athlete as "you"`),
        operations: {
            type: 'array',
            description: `at most ${MAX_REVIEW_OPERATIONS}, each op at most once; empty when the plan should stand`,
            items: {
                type: 'object',
                properties: {
                    op: { type: 'string', enum: [...REVIEW_OPS] },
                    workout_id: nullable({ type: 'string' as const }, 'ease_workout: an id from upcoming; null for every other op'),
                    to: nullable({ type: 'string' as const, enum: [...EASE_TO] }, 'ease_workout only'),
                    distance_km: nullable({ type: 'number' as const }, 'ease_workout with to "shorter" only: the new distance in km'),
                    weeks: nullable({ type: 'integer' as const }, 'hold_progression only: 1 or 2'),
                    vdot_delta: nullable({ type: 'number' as const }, 'adjust_fitness only: within limits.vdot_delta_min to limits.vdot_delta_max'),
                },
                required: ['op', 'workout_id', 'to', 'distance_km', 'weeks', 'vdot_delta'],
                additionalProperties: false,
            },
        },
        rationale: text(`at most ${REVIEW_TEXT_LIMITS.rationale} characters: why these operations, or why none`),
    },
    required: ['assessment', 'operations', 'rationale'],
    additionalProperties: false,
} as const

const cut = (value: string, max: number) => (value.length <= max ? value : value.slice(0, max))

/** R29: text over its limit is cut, as the Morning Coach's clampAgentPlan does; the operations are checked, not cut. */
export function clampReviewOutput(output: ReviewOutput): ReviewOutput {
    return {
        assessment: cut(output.assessment, REVIEW_TEXT_LIMITS.assessment),
        operations: output.operations,
        rationale: cut(output.rationale, REVIEW_TEXT_LIMITS.rationale),
    }
}
