'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { cn } from '@/lib/utils'
import { navLinksFor } from '@/utils/profile/nav-links'
import type { UserTier } from '@/utils/profile/tier'

/**
 * Takes a tier, not a resolved link list. The root layout is a Server
 * Component and this one is 'use client', so React serialises every prop into
 * the RSC payload — and a NavLink carries a lucide icon, which is a forwardRef
 * object that cannot be serialised. Resolving the links on this side of the
 * boundary keeps only a plain string crossing it.
 */
export function BottomNav({ tier }: { tier: UserTier }) {
    const pathname = usePathname()
    const links = navLinksFor(tier)

    // Hide nav on auth routes
    if (pathname.startsWith('/login') || pathname.startsWith('/signup') || pathname === '/') {
        return null;
    }

    return (
        <nav className="fixed bottom-0 left-0 right-0 z-50 flex h-16 border-t bg-background/80 backdrop-blur-md">
            {links.map(({ href, label, icon: Icon }) => {
                // The Workout tab covers the selector, its nested routes, and
                // the gym and warmup pages (both reached via the selector).
                const isActive = href === '/workout'
                    ? pathname === '/workout' || pathname.startsWith('/workout/') || pathname === '/gym' || pathname === '/warmup'
                    : pathname === href
                return (
                    <Link
                        key={href}
                        href={href}
                        aria-current={isActive ? 'page' : undefined}
                        className={cn(
                            "flex flex-1 flex-col items-center justify-center gap-1 text-xs font-medium transition-colors",
                            isActive ? "text-primary" : "text-muted-foreground hover:text-primary"
                        )}
                    >
                        <Icon className={cn("h-5 w-5", isActive && "stroke-[2.5px]")} />
                        {label}
                    </Link>
                )
            })}
        </nav>
    )
}
