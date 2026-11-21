// @vitest-environment node
import { describe, it, expect } from 'vitest'
import Anthropic from '@anthropic-ai/sdk'
import { PLANNER_MODEL, anthropicTransport, type CoachRequest } from './call'
import { PLAN_JSON_SCHEMA } from './plan-schema'
import { agentPlan } from './__fixtures__/fixtures'
import { REVIEW_SPEC, reviewTransport } from '@/utils/running/coach/call'
import { REVIEW_JSON_SCHEMA } from '@/utils/running/coach/ops-schema'

/**
 * anthropicTransport against the REAL SDK request/response path: only
 * fetch is fake. No network, no API key.
 */

type Captured = { url: string; headers: Headers; body: Record<string, unknown> }

function message(text: string, stopReason: string, usage: Partial<Record<string, number>> = {}) {
    return {
        id: 'msg_test',
        type: 'message',
        role: 'assistant',
        model: PLANNER_MODEL,
        content: [{ type: 'text', text }],
        stop_reason: stopReason,
        stop_sequence: null,
        usage: { input_tokens: 1200, output_tokens: 900, cache_read_input_tokens: 3000, cache_creation_input_tokens: 500, ...usage },
    }
}

function fakeClient(status: number, body: unknown) {
    const calls: Captured[] = []
    const fetch = async (url: string | URL | Request, init?: RequestInit): Promise<Response> => {
        calls.push({ url: String(url), headers: new Headers(init?.headers), body: JSON.parse(String(init?.body)) })
        return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'request-id': 'req_test' } })
    }
    const client = new Anthropic({ apiKey: 'test', fetch, maxRetries: 0 })
    return { client, calls }
}

const REQUEST: CoachRequest = { brief: '{"today":{}}', followUp: null }
const call = (client: Anthropic, request = REQUEST) => anthropicTransport(client)(request, { timeoutMs: 60_000 })

describe('anthropicTransport', () => {
    it('reads a valid JSON plan and sums input usage across the cache', async () => {
        const plan = agentPlan()
        const { client } = fakeClient(200, message(JSON.stringify(plan), 'end_turn'))
        expect(await call(client)).toEqual({
            parsed: plan,
            stopReason: 'end_turn',
            model: PLANNER_MODEL,
            inputTokens: 1200 + 3000 + 500,
            outputTokens: 900,
        })
    })

    it('sends the model, the fallback beta, effort high and a plain json_schema format', async () => {
        const { client, calls } = fakeClient(200, message(JSON.stringify(agentPlan()), 'end_turn'))
        await call(client, { brief: 'BRIEF', followUp: 'FIX IT' })

        expect(calls).toHaveLength(1)
        const { url, headers, body } = calls[0]
        expect(url).toContain('/v1/messages')
        expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')
        expect(headers.get('anthropic-beta')).toContain('structured-outputs-2025-12-15')
        expect(body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', max_tokens: 16000 })
        expect(body).not.toHaveProperty('betas')
        const outputConfig = body.output_config as { effort: string; format: Record<string, unknown> }
        expect(outputConfig.effort).toBe('high')
        expect(outputConfig.format.type).toBe('json_schema')
        // Exactly the hand-written schema, serialised: the intensity enum reaches the wire.
        expect(outputConfig.format.schema).toEqual(JSON.parse(JSON.stringify(PLAN_JSON_SCHEMA)))
        expect(Object.keys(outputConfig.format).sort()).toEqual(['schema', 'type'])
        expect(body.messages).toEqual([
            {
                role: 'user',
                content: [
                    { type: 'text', text: 'BRIEF', cache_control: { type: 'ephemeral' } },
                    { type: 'text', text: 'FIX IT' },
                ],
            },
        ])
    })

    it('returns parsed null with the real stop reason for a reply truncated mid-JSON', async () => {
        const truncated = JSON.stringify(agentPlan()).slice(0, 80)
        const { client } = fakeClient(200, message(truncated, 'max_tokens', { output_tokens: 16000 }))
        expect(await call(client)).toMatchObject({ parsed: null, stopReason: 'max_tokens', outputTokens: 16000, inputTokens: 4700 })
    })

    it('returns parsed null for valid JSON that fails the plan schema', async () => {
        const { client } = fakeClient(200, message(JSON.stringify({ plan: 'none', today: null }), 'end_turn'))
        expect(await call(client)).toMatchObject({ parsed: null, stopReason: 'end_turn' })
    })

    it('returns parsed null for a refusal, even when its text happens to parse', async () => {
        const { client } = fakeClient(200, message(JSON.stringify(agentPlan()), 'refusal'))
        expect(await call(client)).toMatchObject({ parsed: null, stopReason: 'refusal' })
    })

    it('returns parsed null for a refusal with no text at all', async () => {
        const { client } = fakeClient(200, { ...message('', 'refusal'), content: [] })
        expect(await call(client)).toMatchObject({ parsed: null, stopReason: 'refusal' })
    })

    it('throws an APIError for an overloaded API, so planWithCoach calls it transient', async () => {
        const { client, calls } = fakeClient(529, { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } })
        const error = await call(client).catch((e: unknown) => e)
        expect(error).toBeInstanceOf(Anthropic.APIError)
        expect((error as InstanceType<typeof Anthropic.APIError>).status).toBe(529)
        expect(calls).toHaveLength(1)
    })
})

describe('structuredTransport with the review spec (running plan spec §7.8, R30)', () => {
    it('sends the review prompt and schema at effort medium, on the same model, betas and fallback', async () => {
        const output = { assessment: 'Fine.', operations: [], rationale: 'None needed.' }
        const { client, calls } = fakeClient(200, message(JSON.stringify(output), 'end_turn'))
        const reply = await reviewTransport(client)({ brief: 'BRIEF', followUp: null }, { timeoutMs: 45_000 })

        expect(reply).toMatchObject({ parsed: output, stopReason: 'end_turn', model: PLANNER_MODEL })
        const { headers, body } = calls[0]
        expect(headers.get('anthropic-beta')).toContain('server-side-fallback-2026-07-01')
        expect(headers.get('anthropic-beta')).toContain('structured-outputs-2025-12-15')
        expect(body).toMatchObject({ model: 'claude-opus-5-5', fallbacks: 'default', max_tokens: 16000, system: REVIEW_SPEC.system })
        const outputConfig = body.output_config as { effort: string; format: Record<string, unknown> }
        expect(outputConfig.effort).toBe('medium')
        expect(outputConfig.format.schema).toEqual(JSON.parse(JSON.stringify(REVIEW_JSON_SCHEMA)))
    })

    it('returns parsed null for a reply that is not a review', async () => {
        const { client } = fakeClient(200, message(JSON.stringify({ plan: [] }), 'end_turn'))
        expect(await reviewTransport(client)({ brief: 'BRIEF', followUp: null }, { timeoutMs: 45_000 })).toMatchObject({ parsed: null })
    })
})
