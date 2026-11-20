import { describe, it, expect } from 'vitest'
import { z } from 'zod'
import { PLAN_JSON_SCHEMA } from './plan-schema'
import { INTENSITIES, agentPlanSchema } from './types'
import { agentPlan, proposed } from './__fixtures__/fixtures'

type JsonSchema = {
    type?: string
    properties?: Record<string, JsonSchema>
    required?: readonly string[]
    additionalProperties?: boolean
    items?: JsonSchema
    enum?: readonly string[]
    anyOf?: readonly JsonSchema[]
    description?: string
}

const schema = PLAN_JSON_SCHEMA as unknown as JsonSchema
const ALLOWED_KEYWORDS = new Set(['type', 'properties', 'required', 'additionalProperties', 'items', 'enum', 'anyOf', 'description'])

function walk(node: JsonSchema, visit: (node: JsonSchema, path: string) => void, path = '$') {
    visit(node, path)
    for (const [key, child] of Object.entries(node.properties ?? {})) walk(child, visit, `${path}.${key}`)
    if (node.items) walk(node.items, visit, `${path}[]`)
    node.anyOf?.forEach((child, index) => walk(child, visit, `${path}|${index}`))
}

/** The keys a zod object declares, for comparing against the hand-written schema. */
function keysOf(object: z.ZodObject<z.ZodRawShape>): string[] {
    return Object.keys(object.shape).sort()
}

describe('PLAN_JSON_SCHEMA', () => {
    it('declares the same fields, all required, as the parser at every level', () => {
        const planItem = agentPlanSchema.shape.plan.element
        const cases: [JsonSchema, string[]][] = [
            [schema, keysOf(agentPlanSchema)],
            [schema.properties!.plan.items!, keysOf(planItem)],
            [schema.properties!.today, keysOf(agentPlanSchema.shape.today)],
            [schema.properties!.push, keysOf(agentPlanSchema.shape.push)],
        ]
        for (const [node, expected] of cases) {
            expect(Object.keys(node.properties!).sort()).toEqual(expected)
            expect([...node.required!].sort()).toEqual(expected)
        }
    })

    it('restricts intensity to the real enum, not a description', () => {
        const intensity = schema.properties!.plan.items!.properties!.intensity
        expect(intensity).toEqual({ type: 'string', enum: [...INTENSITIES] })
    })

    it('asks for whole minutes in plain words, with no transformer noise', () => {
        expect(schema.properties!.plan.items!.properties!.duration_minutes).toEqual({
            type: 'integer',
            description: 'whole minutes, 20 to 240',
        })
    })

    it('asks for running_workout_id as a string or null through anyOf (running plan spec §8, plan decision C14)', () => {
        expect(schema.properties!.plan.items!.properties!.running_workout_id).toEqual({
            anyOf: [{ type: 'string' }, { type: 'null' }],
            description: 'the workout_id from running.prescribed for a run; null for every other session',
        })
    })

    it('closes every object and uses only keywords structured outputs honours', () => {
        walk(schema, (node, path) => {
            for (const key of Object.keys(node)) expect(ALLOWED_KEYWORDS.has(key), `${path}.${key}`).toBe(true)
            if (node.type === 'object') expect(node.additionalProperties, path).toBe(false)
            if (node.description !== undefined) expect(node.description, path).not.toMatch(/[{}]/)
        })
        expect(schema.description).toBeUndefined()
    })
})

describe('agentPlanSchema', () => {
    it('reads a plan stored before Wave 2c, with no running_workout_id, as null (plan decision C14)', () => {
        const stored = {
            ...agentPlan(),
            plan: [{ date: '2026-10-07', activity_type_id: 'run', start_time: '07:00', duration_minutes: 45, title: 'Easy run', intensity: 'easy', notes: 'Zone 2.' }],
        }
        expect(agentPlanSchema.parse(stored).plan[0].running_workout_id).toBeNull()
    })

    it('keeps the running_workout_id the model returned', () => {
        expect(agentPlanSchema.parse(agentPlan([proposed({ running_workout_id: 'w-1' })])).plan[0].running_workout_id).toBe('w-1')
    })
})
