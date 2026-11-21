import { describe, it, expect } from 'vitest'
import { REVIEW_TEXT_LIMITS } from '@/utils/running/plan/constants'
import { REVIEW_JSON_SCHEMA, REVIEW_OPS, clampReviewOutput, reviewOutputSchema } from './ops-schema'

const OPERATION = { op: 'hold_progression', workout_id: null, to: null, distance_km: null, weeks: 1, vdot_delta: null }

describe('REVIEW_JSON_SCHEMA', () => {
    it('declares the parser\'s fields, all required, every operation field nullable through anyOf (R29)', () => {
        expect([...REVIEW_JSON_SCHEMA.required].sort()).toEqual(Object.keys(reviewOutputSchema.shape).sort())
        const item = REVIEW_JSON_SCHEMA.properties.operations.items
        expect([...item.required].sort()).toEqual(Object.keys(reviewOutputSchema.shape.operations.element.shape).sort())
        expect(item.properties.op.enum).toEqual([...REVIEW_OPS])
        for (const key of ['workout_id', 'to', 'distance_km', 'weeks', 'vdot_delta'] as const) {
            expect(item.properties[key].anyOf).toContainEqual({ type: 'null' })
        }
        expect(item.additionalProperties).toBe(false)
        expect(REVIEW_JSON_SCHEMA.additionalProperties).toBe(false)
    })

    it('uses only keywords structured outputs honours', () => {
        const allowed = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf', 'description'])
        const visit = (node: unknown): void => {
            if (Array.isArray(node)) return node.forEach(visit)
            if (node === null || typeof node !== 'object') return
            for (const [key, value] of Object.entries(node)) {
                if (key !== 'properties') expect(allowed.has(key)).toBe(true)
                if (key === 'properties') Object.values(value as object).forEach(visit)
                else visit(value)
            }
        }
        visit(REVIEW_JSON_SCHEMA)
    })
})

describe('reviewOutputSchema', () => {
    it('reads a full reply and refuses one with a missing field', () => {
        expect(reviewOutputSchema.safeParse({ assessment: 'a', operations: [OPERATION], rationale: 'r' }).success).toBe(true)
        expect(reviewOutputSchema.safeParse({ assessment: 'a', operations: [{ op: 'hold_progression' }], rationale: 'r' }).success).toBe(false)
        expect(reviewOutputSchema.safeParse({ assessment: 'a', operations: [{ ...OPERATION, op: 'add_run' }], rationale: 'r' }).success).toBe(false)
    })
})

describe('clampReviewOutput', () => {
    it('cuts the assessment and the rationale to their limits (R29)', () => {
        const out = clampReviewOutput({ assessment: 'x'.repeat(500), operations: [], rationale: 'y'.repeat(700) })
        expect(out.assessment).toHaveLength(REVIEW_TEXT_LIMITS.assessment)
        expect(out.rationale).toHaveLength(REVIEW_TEXT_LIMITS.rationale)
    })
})
