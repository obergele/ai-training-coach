import { NextResponse } from 'next/server'
import { z } from 'zod'
import { formatInTimeZone } from 'date-fns-tz'
import { authenticateBearer, requireFullTier } from '@/utils/supabase/bearer'
import { syncGarmin } from '@/utils/garmin/sync'
import { getPlannerTimezone } from '@/utils/planner/settings'

/**
 * The Morning Coach's entry point (spec §3.2). Called by the GitHub Actions
 * clock every 30 minutes with the owner's own access token, and by the
 * Plan page's Re-plan action in Wave 2.
 *
 * Wave 1: this route only syncs Garmin. Wave 2 replaces the body with
 * runMorningPlanner() — gates, brief, Claude, diff, calendar, push — and
 * keeps this envelope: 200 with a status for every outcome the clock should
 * simply record, 502 for the ones a person should hear about.
 *
 * Excluded from the middleware matcher (no cookie), authenticated by the
 * bearer token, full-tier only. Nothing here is logged that contains a token
 * or a payload.
 */

export const runtime = 'nodejs'
export const maxDuration = 120

const bodySchema = z.object({
    trigger: z.enum(['schedule', 'manual']).default('schedule'),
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
        return NextResponse.json({ error: 'trigger must be "schedule" or "manual"' }, { status: 400 })
    }

    const timezone = await getPlannerTimezone(supabase, user.id)
    const today = formatInTimeZone(new Date(), timezone, 'yyyy-MM-dd')

    const result = await syncGarmin(supabase, user.id, { today })

    if (result.status === 'synced') {
        return NextResponse.json({
            status: 'synced',
            daysUpserted: result.daysUpserted,
            activitiesUpserted: result.activitiesUpserted,
            warnings: result.warnings,
        })
    }
    if (result.status === 'disconnected') {
        return NextResponse.json({ status: 'garmin_disconnected', reason: result.reason })
    }

    console.error('Garmin sync failed:', result.message)
    return NextResponse.json({ status: 'sync_error' }, { status: 502 })
}
