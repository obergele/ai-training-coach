import { describe, it, expect } from 'vitest'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import { agentPlanSchema } from './types'

// Spec §12 asked the spike to confirm zodOutputFormat accepts the project's
// Zod 4; the spike did not. This is that confirmation, kept as a test so a
// Zod or SDK upgrade that breaks it fails here and not at 08:07 some morning.
describe('agentPlanSchema as a structured-output format', () => {
    it('converts under Zod 4 without throwing', () => {
        expect(() => zodOutputFormat(agentPlanSchema)).not.toThrow()
    })

    it('produces a JSON schema whose top level names every output field', () => {
        const format = zodOutputFormat(agentPlanSchema) as unknown as { schema: { properties: Record<string, unknown> } }
        expect(Object.keys(format.schema.properties).sort()).toEqual(['changes', 'plan', 'push', 'rationale', 'today'])
    })
})
