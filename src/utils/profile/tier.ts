import { PlusCircle, List, BarChart3, Target, Dumbbell, Weight, CalendarDays, type LucideIcon } from 'lucide-react'

export type UserTier = 'full' | 'competitor'

export type NavLink = { href: string; label: string; icon: LucideIcon }

/** Every bottom-nav destination, in display order. */
export const NAV_LINKS: readonly NavLink[] = [
    { href: '/history', label: 'History', icon: List },
    { href: '/log', label: 'Log', icon: PlusCircle },
    { href: '/stats', label: 'Stats', icon: BarChart3 },
    { href: '/goals', label: 'Goals', icon: Target },
    { href: '/plan', label: 'Plan', icon: CalendarDays },
    { href: '/warmup', label: 'Warmup', icon: Dumbbell },
    { href: '/workout', label: 'Workout', icon: Weight },
]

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

export function navLinksFor(tier: UserTier): NavLink[] {
    return NAV_LINKS.filter((link) => isRouteAllowed(tier, link.href))
}
