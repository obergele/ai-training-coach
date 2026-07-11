import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { buildGoogleAuthUrl } from '@/utils/google/oauth'

const STATE_COOKIE = 'google_oauth_state'

/** Redirects the user to Google's consent screen for Calendar access. */
export async function GET(request: NextRequest) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        return NextResponse.redirect(new URL('/login', request.url))
    }

    const state = crypto.randomUUID()
    const redirectUri = new URL('/api/google/callback', request.url).toString()

    const response = NextResponse.redirect(buildGoogleAuthUrl(redirectUri, state))
    response.cookies.set(STATE_COOKIE, state, {
        httpOnly: true,
        secure: true,
        sameSite: 'lax',
        maxAge: 600,
        path: '/',
    })
    return response
}
