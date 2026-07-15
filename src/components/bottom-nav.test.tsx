import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { AnchorHTMLAttributes } from 'react'
import { BottomNav } from './bottom-nav'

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
        render(<BottomNav />)

        const workoutLink = screen.getByRole('link', { name: /workout/i })
        expect(workoutLink).toHaveAttribute('href', '/workout')
        expect(screen.queryByRole('link', { name: /^gym$/i })).not.toBeInTheDocument()
    })

    it('keeps the other navigation entries', () => {
        render(<BottomNav />)

        for (const name of [/history/i, /^log$/i, /stats/i, /goals/i, /plan/i, /warmup/i]) {
            expect(screen.getByRole('link', { name })).toBeInTheDocument()
        }
    })
})

describe('BottomNav - active state', () => {
    it('marks the Workout tab active on /workout', () => {
        mockUsePathname.mockReturnValue('/workout')
        render(<BottomNav />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on nested workout routes', () => {
        mockUsePathname.mockReturnValue('/workout/home')
        render(<BottomNav />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('marks the Workout tab active on the gym page', () => {
        mockUsePathname.mockReturnValue('/gym')
        render(<BottomNav />)

        expect(screen.getByRole('link', { name: /workout/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })

    it('does not mark the Workout tab active on other routes', () => {
        mockUsePathname.mockReturnValue('/log')
        render(<BottomNav />)

        expect(screen.getByRole('link', { name: /workout/i })).not.toHaveAttribute(
            'aria-current',
        )
        expect(screen.getByRole('link', { name: /^log$/i })).toHaveAttribute(
            'aria-current',
            'page',
        )
    })
})
