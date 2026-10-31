import {
    PlusCircle,
    List,
    BarChart3,
    Target,
    Weight,
    CalendarDays,
    Swords,
    type LucideIcon,
} from 'lucide-react'
import { isRouteAllowed, type UserTier } from './tier'

export type NavLink = { href: string; label: string; icon: LucideIcon }

/**
 * Every bottom-nav destination, in display order. Warmup is not here: it is
 * reached from the /workout selector, alongside Gym and Home Workout.
 */
export const NAV_LINKS: readonly NavLink[] = [
    { href: '/history', label: 'History', icon: List },
    { href: '/goals', label: 'Goals', icon: Target },
    { href: '/arena', label: 'Arena', icon: Swords },
    { href: '/log', label: 'Log', icon: PlusCircle },
    { href: '/plan', label: 'Plan', icon: CalendarDays },
    { href: '/workout', label: 'Workout', icon: Weight },
    { href: '/stats', label: 'Stats', icon: BarChart3 },
]

export function navLinksFor(tier: UserTier): NavLink[] {
    return NAV_LINKS.filter((link) => isRouteAllowed(tier, link.href))
}
