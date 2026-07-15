'use client'

import Link from 'next/link'
import { usePathname } from 'next/navigation'
import { PlusCircle, List, BarChart3, Target, Dumbbell, Weight, CalendarDays } from 'lucide-react'
import { cn } from '@/lib/utils'

export function BottomNav() {
    const pathname = usePathname()

    // Hide nav on auth routes
    if (pathname.startsWith('/login') || pathname.startsWith('/signup') || pathname === '/') {
        return null;
    }

    const links = [
        { href: '/history', label: 'History', icon: List },
        { href: '/log', label: 'Log', icon: PlusCircle },
        { href: '/stats', label: 'Stats', icon: BarChart3 },
        { href: '/goals', label: 'Goals', icon: Target },
        { href: '/plan', label: 'Plan', icon: CalendarDays },
        { href: '/warmup', label: 'Warmup', icon: Dumbbell },
        { href: '/workout', label: 'Workout', icon: Weight },
    ]

    return (
        <nav className="fixed bottom-0 left-0 right-0 z-50 flex h-16 border-t bg-background/80 backdrop-blur-md">
            {links.map(({ href, label, icon: Icon }) => {
                // The Workout tab covers the selector, its nested routes, and
                // the gym page (reached via the selector).
                const isActive = href === '/workout'
                    ? pathname === '/workout' || pathname.startsWith('/workout/') || pathname === '/gym'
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
