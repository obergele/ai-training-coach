import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { AnchorHTMLAttributes } from 'react'
import { BottomNav } from './bottom-nav'
import { NAV_LINKS, navLinksFor } from '@/utils/profile/nav-links'

// Contract under test (partially not yet implemented):
// The bottom nav's Gym entry is replaced by a "Workout" entry linking to the
// new /workout selector page (the gym page itself stays at /gym, reachable
// from the selector). The active entry carries aria-current="page", and the
// Workout entry counts as active on /workout, on nested routes like
// /workout/home, and on /gym.

const { mockUsePathname } = vi.hoisted(() => ({
    mockUsePathname: vi.fn<() => string>(),
}))

vi.mock('next/navigation', () => ({
    usePathname: mockUsePathname,
}))

vi.mock('next/link', () => ({
    default: ({
        href,
        children,
        ...rest
    }: AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
        <a href={href} {...rest}>
            {children}
        </a>
    ),
}))

beforeEach(() => {
    mockUsePathname.mockReturnValue('/log')
})

describe('BottomNav - workout entry', () => {
    it('links to the workout selector instead of the gym page', () => {
        render(<BottomNav tier="full" />)

        const workoutLink = screen.getByRole('link', { name: /workout/i })
        expect(workoutLink).toHaveAttribute('href', '/workout')
        expect(screen.queryByRole('link', { name: /^gym$/i })).not.toBeInTheDocument()
    })

    it('keeps the other navigation entries', () => {
        render(<BottomNav tier="full" />)

        for (const name of [/history/i, /^log$/i, /stats/i, /goals/i, /plan/i]) {
            expect(screen.getByRole('link', { name })).toBeInTheDocument()
        }
    })

    it('has no Warmup tab: warmup is reached from the workout selector', () => {
        render(<BottomNav tier="full" />)

        expect(screen.queryByRole('link', { name: /warmup/i })).not.toBeInTheDocument()
    })
})

describe('BottomNav - active state', () => {
    it('marks the Workout tab active on /workout', () => {
        mockUsePathname.mockReturnValue('/workout')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on nested workout routes', () => {
        mockUsePathname.mockReturnValue('/workout/home')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on the gym page', () => {
        mockUsePathname.mockReturnValue('/gym')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on the warmup page', () => {
        mockUsePathname.mockReturnValue('/warmup')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('does not mark the Workout tab active on other routes', () => {
        mockUsePathname.mockReturnValue('/log')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /workout/i })).not.toHaveAttribute(
            'aria-current',
        )
        expect(screen.getByRole('link', { name: /^log$/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })
})

describe('BottomNav - tier filtering', () => {
    it('shows a competitor Log, History and Arena', () => {
        render(<BottomNav tier="competitor" />)

        expect(screen.getByRole('link', { name: /^log$/i })).toBeInTheDocument()
        expect(screen.getByRole('link', { name: /history/i })).toBeInTheDocument()
        expect(screen.getByRole('link', { name: /arena/i })).toBeInTheDocument()
        expect(screen.getAllByRole('link')).toHaveLength(3)
    })

    it('hides every owner-only destination from a competitor', () => {
        render(<BottomNav tier="competitor" />)

        for (const name of [/stats/i, /goals/i, /plan/i, /workout/i]) {
            expect(screen.queryByRole('link', { name })).not.toBeInTheDocument()
        }
    })

    it('still marks the active entry for a competitor', () => {
        mockUsePathname.mockReturnValue('/history')
        render(<BottomNav tier="competitor" />)

        expect(screen.getByRole('link', { name: /history/i })).toHaveAttribute('aria-current', 'page')
    })
})

describe('BottomNav - server/client boundary', () => {
    // Regression for the 2026-08-19 production outage: the root layout is a
    // Server Component and this component is 'use client', so React serialises
    // every prop into the RSC payload. Passing navLinksFor(tier) put lucide
    // forwardRef objects (`{$$typeof, render, displayName}`) in that payload and
    // threw "Functions cannot be passed directly to Client Components" on every
    // route. The nav must therefore derive its own links from a plain tier.
    it('renders from a tier alone, passing no component across the boundary', () => {
        render(<BottomNav tier="competitor" />)

        expect(screen.getByRole('link', { name: /^log$/i })).toBeInTheDocument()
        expect(screen.getAllByRole('link')).toHaveLength(3)
    })

    it('still resolves every entry for a full tier', () => {
        render(<BottomNav tier="full" />)

        expect(screen.getAllByRole('link')).toHaveLength(NAV_LINKS.length)
    })
})

describe('BottomNav - arena entry', () => {
    it('links to the arena route', () => {
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /arena/i })).toHaveAttribute('href', '/arena')
    })

    it('marks the Arena tab active on /arena', () => {
        mockUsePathname.mockReturnValue('/arena')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /arena/i })).toHaveAttribute('aria-current', 'page')
    })

    it('does not mark the Arena tab active elsewhere', () => {
        mockUsePathname.mockReturnValue('/log')
        render(<BottomNav tier="full" />)

        expect(screen.getByRole('link', { name: /arena/i })).not.toHaveAttribute('aria-current')
    })
})
