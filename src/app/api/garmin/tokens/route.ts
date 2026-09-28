import { NextResponse } from 'next/server'
import { authenticateBearer, requireFullTier } from '@/utils/supabase/bearer'
import { SupabaseTokenStore } from '@/utils/garmin/token-store'
import { diTokensSchema } from '@/utils/garmin/types'

/**
 * The hand-over point for the one-time local Garmin login (spec §4.2).
 *
 * Garmin blocks its login from cloud IP ranges, so `scripts/garmin-login.py`
 * runs on the owner's machine and posts the resulting DI tokens here with the
 * owner's own Supabase access token. The route encrypts and stores them; the
 * encryption key never leaves the server.
 *
 * Excluded from the middleware matcher (no cookie), authenticated by the
 * bearer token, and full-tier only. Nothing here is logged that contains a
 * token; a failure names a step and a code.
 */

export const runtime = 'nodejs'

async function parseBody(request: Request): Promise<unknown> {
    try {
        return await request.json()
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

    const parsed = diTokensSchema.safeParse(await parseBody(request))
    if (!parsed.success) {
        return NextResponse.json({ error: 'Body must carry di_token, di_refresh_token and di_client_id' }, { status: 400 })
    }

    try {
        await new SupabaseTokenStore(supabase, user.id).connect(parsed.data)
    } catch (err) {
        console.error('Failed to store Garmin tokens:', err instanceof Error ? err.message : 'unknown error')
        return NextResponse.json({ error: 'Could not store the Garmin connection' }, { status: 500 })
    }

    return NextResponse.json({ ok: true })
}
