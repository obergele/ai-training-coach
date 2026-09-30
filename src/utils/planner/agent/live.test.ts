// @vitest-environment node
import { describe, it, expect } from 'vitest'
import { anthropicTransport, planWithCoach } from './call'
import { buildBrief } from './brief'
import { validateAgentPlan } from './validate'
import { baseInputs } from './__fixtures__/fixtures'

// Opt-in: spends real money (roughly USD 0.05-0.20). Run with PLANNER_LIVE=1
// and ANTHROPIC_API_KEY in the environment. Skipped everywhere else,
// including CI. Sends only the made-up fixture brief, never owner data.
describe.skipIf(process.env.PLANNER_LIVE !== '1')('coach, live', () => {
    it('returns a plan that passes the guardrails', async () => {
        const brief = buildBrief(baseInputs())
        const result = await planWithCoach({
            transport: anthropicTransport(),
            brief,
            validate: plan => validateAgentPlan(plan, brief),
            deadline: Date.now() + 250_000,
        })
        // Print only what is safe to read in a terminal: the kind, counts,
        // model, and the coach's own words for this fixture.
        console.log(JSON.stringify({
            kind: result.kind,
            model: result.model,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            ...(result.kind === 'ok'
                ? { firstViolations: result.firstViolations, plan: result.plan }
                : result.kind === 'invalid'
                  ? { violations: result.violations }
                  : { error: result.error }),
        }, null, 2))
        expect(result.kind).toBe('ok')
    }, 300_000)
})
