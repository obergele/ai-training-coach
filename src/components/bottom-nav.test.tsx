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
        render(<BottomNav links={NAV_LINKS} />)

        const workoutLink = screen.getByRole('link', { name: /workout/i })
        expect(workoutLink).toHaveAttribute('href', '/workout')
        expect(screen.queryByRole('link', { name: /^gym$/i })).not.toBeInTheDocument()
    })

    it('keeps the other navigation entries', () => {
        render(<BottomNav links={NAV_LINKS} />)

        for (const name of [/history/i, /^log$/i, /stats/i, /goals/i, /plan/i, /warmup/i]) {
            expect(screen.getByRole('link', { name })).toBeInTheDocument()
        }
    })
})

describe('BottomNav - active state', () => {
    it('marks the Workout tab active on /workout', () => {
        mockUsePathname.mockReturnValue('/workout')
        render(<BottomNav links={NAV_LINKS} />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on nested workout routes', () => {
        mockUsePathname.mockReturnValue('/workout/home')
        render(<BottomNav links={NAV_LINKS} />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on the gym page', () => {
        mockUsePathname.mockReturnValue('/gym')
        render(<BottomNav links={NAV_LINKS} />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('does not mark the Workout tab active on other routes', () => {
        mockUsePathname.mockReturnValue('/log')
        render(<BottomNav links={NAV_LINKS} />)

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
    it('shows a competitor only Log and History', () => {
        render(<BottomNav links={navLinksFor('competitor')} />)

        expect(screen.getByRole('link', { name: /^log$/i })).toBeInTheDocument()
        expect(screen.getByRole('link', { name: /history/i })).toBeInTheDocument()
        expect(screen.getAllByRole('link')).toHaveLength(2)
    })

    it('hides every owner-only destination from a competitor', () => {
        render(<BottomNav links={navLinksFor('competitor')} />)

        for (const name of [/stats/i, /goals/i, /plan/i, /warmup/i, /workout/i]) {
            expect(screen.queryByRole('link', { name })).not.toBeInTheDocument()
        }
    })

    it('still marks the active entry for a competitor', () => {
        mockUsePathname.mockReturnValue('/history')
        render(<BottomNav links={navLinksFor('competitor')} />)

        expect(screen.getByRole('link', { name: /history/i })).toHaveAttribute('aria-current', 'page')
    })
})
