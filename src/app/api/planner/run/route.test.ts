import { describe, it, expect, vi, beforeEach } from 'vitest'
import { NextResponse } from 'next/server'

const authenticateBearer = vi.fn()
const requireFullTier = vi.fn()
const runMorningPlanner = vi.fn()

vi.mock('@/utils/supabase/bearer', () => ({
    authenticateBearer: (...args: unknown[]) => authenticateBearer(...args),
    requireFullTier: (...args: unknown[]) => requireFullTier(...args),
}))
vi.mock('@/utils/planner/agent/run', () => ({ runMorningPlanner: (...args: unknown[]) => runMorningPlanner(...args) }))

import { POST, maxDuration } from './route'

function post(body: unknown = { trigger: 'schedule' }) {
    return POST(new Request('http://x/api/planner/run', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: 'Bearer t' },
        body: JSON.stringify(body),
    }))
}

/** A request with no body at all: the clock's curl always sends one, but the route must not depend on it. */
function postWithoutBody() {
    return POST(new Request('http://x/api/planner/run', {
        method: 'POST',
        headers: { authorization: 'Bearer t' },
    }))
}

beforeEach(() => {
    vi.clearAllMocks()
    authenticateBearer.mockResolvedValue({ supabase: { tag: 'bearer-client' }, user: { id: 'user-1' } })
    requireFullTier.mockResolvedValue(true)
    runMorningPlanner.mockResolvedValue({ status: 'done', runId: 'run-1', message: 'Easy day' })
})

describe('POST /api/planner/run', () => {
    it('allows the full Hobby-plan duration (plan deviation D3)', () => {
        expect(maxDuration).toBe(300)
    })

    it('returns the authenticator’s 401 untouched', async () => {
        authenticateBearer.mockResolvedValue(NextResponse.json({ error: 'Not signed in' }, { status: 401 }))
        expect((await post()).status).toBe(401)
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })

    it('answers 403 for a competitor', async () => {
        requireFullTier.mockResolvedValue(false)
        expect((await post()).status).toBe(403)
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })

    it('answers 400 for an unknown trigger', async () => {
        expect((await post({ trigger: 'cron' })).status).toBe(400)
    })

    it('runs the coach as the bearer user and returns its result', async () => {
        const res = await post({ trigger: 'schedule' })
        expect(res.status).toBe(200)
        expect(await res.json()).toEqual({ status: 'done', runId: 'run-1', message: 'Easy day' })
        expect(runMorningPlanner).toHaveBeenCalledWith({ tag: 'bearer-client' }, 'user-1', { trigger: 'schedule' })
    })

    it('refuses a manual trigger, which would skip the window and once-a-day gates', async () => {
        const res = await post({ trigger: 'manual' })
        expect(res.status).toBe(400)
        expect((await res.json()).error).toContain('Plan page')
        expect(runMorningPlanner).not.toHaveBeenCalled()
    })

    it('defaults to the schedule trigger when the request has no body', async () => {
        expect((await postWithoutBody()).status).toBe(200)
        expect(runMorningPlanner).toHaveBeenCalledWith(expect.anything(), 'user-1', { trigger: 'schedule' })
    })

    it('defaults to the schedule trigger for an empty JSON object', async () => {
        await post({})
        expect(runMorningPlanner).toHaveBeenCalledWith(expect.anything(), 'user-1', { trigger: 'schedule' })
    })

    it('answers 200 for every outcome the clock should just record', async () => {
        for (const status of ['outside_window', 'already_planned', 'waiting_sync', 'no_data', 'busy', 'garmin_disconnected', 'failed_retryable']) {
            runMorningPlanner.mockResolvedValue({ status })
            expect((await post()).status).toBe(200)
        }
    })

    it('answers 502 when the run asks for an alert, so the workflow fails and GitHub emails (plan deviation D16)', async () => {
        runMorningPlanner.mockResolvedValue({ status: 'failed_final', runId: 'run-2', alert: true })
        const res = await post()
        expect(res.status).toBe(502)
        expect(await res.json()).toEqual({ status: 'failed_final', runId: 'run-2' })
    })
})
