import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/utils/supabase/server'
import { exchangeCodeForTokens } from '@/utils/google/oauth'
import { encryptToken } from '@/utils/google/token-crypto'

const STATE_COOKIE = 'google_oauth_state'

/** Handles Google's OAuth redirect: exchanges the code and stores the refresh token. */
export async function GET(request: NextRequest) {
    const supabase = await createClient()
    const { data: userData } = await supabase.auth.getUser()

    if (!userData?.user) {
        return NextResponse.redirect(new URL('/login', request.url))
    }

    const settingsUrl = new URL('/settings', request.url)
    const params = request.nextUrl.searchParams
    const oauthError = params.get('error')
    const code = params.get('code')
    const returnedState = params.get('state')
    const expectedState = request.cookies.get(STATE_COOKIE)?.value

    if (oauthError) {
        settingsUrl.searchParams.set('google_error', 'denied')
        return NextResponse.redirect(settingsUrl)
    }

    if (!code || !returnedState || returnedState !== expectedState) {
        settingsUrl.searchParams.set('google_error', 'invalid_state')
        return NextResponse.redirect(settingsUrl)
    }

    const redirectUri = new URL('/api/google/callback', request.url).toString()
    const result = await exchangeCodeForTokens(code, redirectUri)

    if ('error' in result) {
        settingsUrl.searchParams.set('google_error', 'exchange_failed')
        const response = NextResponse.redirect(settingsUrl)
        response.cookies.delete(STATE_COOKIE)
        return response
    }

    const { error } = await supabase.from('google_calendar_credentials').upsert(
        {
            user_id: userData.user.id,
            refresh_token: encryptToken(result.refreshToken),
            access_token: encryptToken(result.accessToken),
            access_token_expires_at: new Date(result.expiresAt).toISOString(),
        },
        { onConflict: 'user_id' },
    )

    if (error) {
        console.error('Failed to store Google Calendar credentials:', error.message)
        settingsUrl.searchParams.set('google_error', 'save_failed')
        const response = NextResponse.redirect(settingsUrl)
        response.cookies.delete(STATE_COOKIE)
        return response
    }

    const response = NextResponse.redirect(settingsUrl)
    response.cookies.delete(STATE_COOKIE)
    return response
}
