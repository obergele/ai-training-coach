export type UserTier = 'full' | 'competitor'

/**
 * An ALLOW-list, deliberately. A block-list silently opens every page added
 * later; with this shape a new route stays closed to the competitor until
 * someone adds it here on purpose. `/arena` is listed before feature 06
 * creates the route, so 06 does not have to edit this table.
 */
export const COMPETITOR_ROUTES: readonly string[] = [
    '/log',
    '/arena',
    '/history',
    '/session',
    '/settings',
    '/login',
    '/signup',
    /**
     * Feature 12 (Wave 6). The competitor tier is half the competition, so
     * a player on it must be able to enable notifications. Without this
     * entry the middleware answers /api/push/subscribe with 403 and the
     * toggle fails for exactly one of the two people the Arena is for.
     *
     * /api/push/send sits under this prefix too but never reaches the
     * middleware: it is excluded from the matcher in src/middleware.ts,
     * because a webhook carries no session and would otherwise be
     * redirected to /login. Its guard is the shared secret, not this list.
     */
    '/api/push',
]

/** Matches an entry exactly, or as a path segment prefix — never `startsWith` alone. */
export function isRouteAllowed(tier: UserTier, pathname: string): boolean {
    if (tier === 'full') return true
    return COMPETITOR_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}
