import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'

const getUser = vi.fn()

vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({ auth: { getUser } })),
}))

vi.mock('next/navigation', () => ({
    redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`)
    }),
}))

const WorkoutPage = (await import('./page')).default

beforeEach(() => {
    getUser.mockReset()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
})

describe('WorkoutPage', () => {
    it('redirects a logged-out visitor', async () => {
        getUser.mockResolvedValue({ data: { user: null } })

        await expect(WorkoutPage()).rejects.toThrow('REDIRECT:/login')
    })

    // Warmup left the bottom nav on 2026-10-31; this selector is now its
    // only entry point, so losing the card would orphan the page.
    it('offers Gym, Home Workout and Warmup, in that order', async () => {
        render(await WorkoutPage())

        const links = screen.getAllByRole('link')
        expect(links.map((link) => link.getAttribute('href'))).toEqual([
            '/gym',
            '/workout/home',
            '/warmup',
        ])
        expect(links[2]).toHaveTextContent(/warmup/i)
    })
})
