import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { GymStats } from './gym-stats'

type Answer = { data: unknown; error: { message: string } | null }

const getUser = vi.fn()
const answers: Record<string, Answer> = {}
const filters: Record<string, unknown[][]> = {}

vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({
        auth: { getUser },
        from(table: string) {
            filters[table] = []
            const query = {
                select: () => query,
                eq: (...args: unknown[]) => (filters[table].push(['eq', ...args]), query),
                in: (...args: unknown[]) => (filters[table].push(['in', ...args]), query),
                order: () => query,
                then: (resolve: (answer: Answer) => unknown, reject: (reason: unknown) => unknown) =>
                    Promise.resolve(answers[table]).then(resolve, reject),
            }
            return query
        },
    })),
}))

vi.mock('next/navigation', () => ({
    redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`)
    }),
}))

vi.mock('./gym-stats', () => ({
    GymStats: ({ exercises, logs }: ComponentProps<typeof GymStats>) => (
        <div data-testid="gym-stats" data-exercises={JSON.stringify(exercises)} data-logs={logs.length} />
    ),
}))

const StatsPage = (await import('./page')).default

const exercises = [{ id: 'squat', name: 'Squats' }]
const logs = [{ exercise_id: 'squat', completed_at: '2026-10-26T15:00:00Z', sets: 3, reps: 6, weight_kg: 85 }]

let logged: ReturnType<typeof vi.spyOn>

beforeEach(() => {
    getUser.mockReset()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    answers.gym_exercises = { data: exercises, error: null }
    answers.gym_logs = { data: logs, error: null }
    logged = vi.spyOn(console, 'error').mockImplementation(() => {})
})

afterEach(() => {
    logged.mockRestore()
})

describe('StatsPage', () => {
    it('redirects a logged-out visitor', async () => {
        getUser.mockResolvedValue({ data: { user: null } })

        await expect(StatsPage()).rejects.toThrow('REDIRECT:/login')
    })

    it('charts weighted exercises from the user’s own logs', async () => {
        render(await StatsPage())

        expect(filters.gym_exercises).toContainEqual(['eq', 'exercise_type', 'sets_reps_kg'])
        expect(filters.gym_logs).toContainEqual(['eq', 'user_id', 'user-1'])
        expect(filters.gym_logs).toContainEqual(['in', 'exercise_id', ['squat']])
        expect(screen.getByTestId('gym-stats')).toHaveAttribute('data-exercises', JSON.stringify(exercises))
        expect(screen.getByTestId('gym-stats')).toHaveAttribute('data-logs', '1')
    })

    it('says so when the logs cannot be loaded', async () => {
        answers.gym_logs = { data: null, error: { message: 'boom' } }

        render(await StatsPage())

        expect(screen.queryByTestId('gym-stats')).not.toBeInTheDocument()
        expect(screen.getByText(/couldn’t load your gym logs/i)).toBeInTheDocument()
        expect(logged).toHaveBeenCalled()
    })

    it('says so when the exercises cannot be loaded', async () => {
        answers.gym_exercises = { data: null, error: { message: 'boom' } }

        render(await StatsPage())

        expect(screen.queryByTestId('gym-stats')).not.toBeInTheDocument()
        expect(screen.getByText(/couldn’t load your gym logs/i)).toBeInTheDocument()
    })
})
