import {
    PlusCircle,
    List,
    BarChart3,
    Target,
    Dumbbell,
    Weight,
    CalendarDays,
    Swords,
    type LucideIcon,
} from 'lucide-react'
import { isRouteAllowed, type UserTier } from './tier'

export type NavLink = { href: string; label: string; icon: LucideIcon }

/** Every bottom-nav destination, in display order. */
export const NAV_LINKS: readonly NavLink[] = [
    { href: '/history', label: 'History', icon: List },
    { href: '/log', label: 'Log', icon: PlusCircle },
    { href: '/arena', label: 'Arena', icon: Swords },
    { href: '/stats', label: 'Stats', icon: BarChart3 },
    { href: '/goals', label: 'Goals', icon: Target },
    { href: '/plan', label: 'Plan', icon: CalendarDays },
    { href: '/warmup', label: 'Warmup', icon: Dumbbell },
    { href: '/workout', label: 'Workout', icon: Weight },
]

export function navLinksFor(tier: UserTier): NavLink[] {
    return NAV_LINKS.filter((link) => isRouteAllowed(tier, link.href))
}
