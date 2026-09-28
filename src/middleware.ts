import { NextResponse, type NextRequest } from 'next/server'
import { updateSession } from '@/utils/supabase/middleware'
import { isRouteAllowed, type UserTier } from '@/utils/profile/tier'

export async function middleware(request: NextRequest) {
    const { response, user, supabase } = await updateSession(request)
    if (!user) return response

    const { pathname } = request.nextUrl

    // Fast path: a route every tier may reach costs no database read.
    if (isRouteAllowed('competitor', pathname)) return response

    const { data, error } = await supabase
        .from('profiles')
        .select('tier')
        .eq('id', user.id)
        .maybeSingle()

    if (error) console.error('Failed to load tier in middleware:', error.message)

    // A missing row means a profile that was never created. Deny by default.
    const tier: UserTier = data?.tier === 'full' ? 'full' : 'competitor'
    if (isRouteAllowed(tier, pathname)) return response

    if (pathname.startsWith('/api/')) {
        return NextResponse.json({ error: 'Forbidden' }, { status: 403 })
    }

    const url = request.nextUrl.clone()
    url.pathname = '/log'
    return NextResponse.redirect(url)
}

export const config = {
    matcher: [
        /*
         * Match all request paths except for the ones starting with:
         * - _next/static (static files)
         * - _next/image (image optimization files)
         * - favicon.ico (favicon file)
         * - manifest.json, sw.js (feature 12: a service worker script and a
         *   web app manifest must be fetchable without a session, or the app
         *   cannot install and the worker cannot register)
         * - api/push/send (feature 12: the delivery webhook arrives from
         *   Postgres with no session cookie. Without this exclusion
         *   updateSession() 307s it to /login and every notification is
         *   silently lost. The route is not left unguarded -- it requires the
         *   shared secret and is never reachable from a browser.)
         * - api/garmin/tokens, api/planner/run (Planner 2.0: called with a
         *   bearer token by the local login script and the GitHub Actions
         *   clock, never by a browser. Each authenticates itself through
         *   authenticateBearer() and checks the full tier, so excluding them
         *   here removes the cookie redirect, not the guard.)
         */
        '/((?!_next/static|_next/image|favicon.ico|manifest.json|sw.js|api/push/send|api/garmin/tokens|api/planner/run|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
