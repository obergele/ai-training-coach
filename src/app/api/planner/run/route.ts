import { NextResponse } from 'next/server'
import { z } from 'zod'
import { authenticateBearer, requireFullTier } from '@/utils/supabase/bearer'
import { runMorningPlanner } from '@/utils/planner/agent/run'

/**
 * The Morning Coach's entry point (spec §3.2). Called by the GitHub Actions
 * clock with the owner's own access token; runs the whole coach as that
 * user, under RLS.
 *
 * Scheduled runs only. A 'manual' trigger skips the planning window and the
 * once-a-day gate, so it is refused here (400): Re-plan runs from the Plan
 * page, through the replanNow Server Action, as the signed-in user.
 *
 * 200 with a status for every outcome the clock should simply record; 502
 * when the run asks for an alert (failed_final, a non-transient Claude
 * error, a failed apply, an unexpected throw), so the workflow's curl
 * --fail turns it into GitHub's failure email (plan deviation D16).
 *
 * Excluded from the middleware matcher (no cookie), authenticated by the
 * bearer token, full-tier only. Nothing here is logged that contains a token
 * or a payload.
 */

export const runtime = 'nodejs'
/** A full run with one corrective Claude retry needs more than 120 s (plan deviation D3). */
export const maxDuration = 300

const bodySchema = z.object({
    trigger: z.literal('schedule').default('schedule'),
})

async function parseBody(request: Request): Promise<unknown> {
    try {
        const text = await request.text()
        return text.length === 0 ? {} : JSON.parse(text)
    } catch {
        return null
    }
}

export async function POST(request: Request) {
    const auth = await authenticateBearer(request)
    if (auth instanceof NextResponse) return auth
    const { supabase, user } = auth

    if (!(await requireFullTier(supabase, user.id))) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const parsed = bodySchema.safeParse(await parseBody(request))
    if (!parsed.success) {
        return NextResponse.json({ error: 'trigger must be "schedule"; Re-plan runs from the Plan page' }, { status: 400 })
    }

    const result = await runMorningPlanner(supabase, user.id, { trigger: parsed.data.trigger })
    return NextResponse.json(
        { status: result.status, runId: result.runId, message: result.message },
        { status: result.alert ? 502 : 200 },
    )
}
