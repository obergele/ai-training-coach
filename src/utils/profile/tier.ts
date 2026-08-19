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
]

/** Matches an entry exactly, or as a path segment prefix — never `startsWith` alone. */
export function isRouteAllowed(tier: UserTier, pathname: string): boolean {
    if (tier === 'full') return true
    return COMPETITOR_ROUTES.some((route) => pathname === route || pathname.startsWith(`${route}/`))
}
