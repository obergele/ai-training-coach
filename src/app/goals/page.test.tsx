import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { ComponentProps } from 'react'
import type { GoalsDashboard } from './goals-dashboard'

type Row = Record<string, unknown>

const getUser = vi.fn()
const tables: Record<string, Row[]> = {}

// A fake query builder that answers from `tables` and honours the one filter
// that decides which weigh-ins reach the charts, `.not(column, 'is', null)`,
// as Postgres would. The rest pass every row through.
vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({
        auth: { getUser },
        from(table: string) {
            const notNull: string[] = []
            const query = {
                select: () => query,
                eq: () => query,
                gte: () => query,
                order: () => query,
                not: (column: string, op: string, value: unknown) => {
                    if (op === 'is' && value === null) notNull.push(column)
                    return query
                },
                then: (resolve: (answer: { data: Row[]; error: null }) => unknown, reject: (reason: unknown) => unknown) =>
                    Promise.resolve({
                        data: (tables[table] ?? []).filter((row) => notNull.every((column) => row[column] != null)),
                        error: null,
                    }).then(resolve, reject),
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

vi.mock('./goals-dashboard', () => ({
    GoalsDashboard: ({ compositionLogs }: ComponentProps<typeof GoalsDashboard>) => (
        <div data-testid="goals-dashboard" data-composition={JSON.stringify(compositionLogs)} />
    ),
}))

const GoalsPage = (await import('./page')).default

beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date(2026, 9, 31, 12)) // ISO week 2026-W44
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    // This week's goal exists, so the page does not try to create one.
    tables.weekly_goals = [{ year: 2026, week: 44, duration_target_minutes: 210, load_target: 400 }]
    tables.sessions = []
    tables.activity_types = []
    tables.weight_logs = []
})

afterEach(() => {
    vi.useRealTimers()
})

function compositionLogs() {
    return JSON.parse(screen.getByTestId('goals-dashboard').dataset.composition ?? '[]') as Row[]
}

describe('GoalsPage', () => {
    it('redirects a logged-out visitor', async () => {
        getUser.mockResolvedValue({ data: { user: null } })

        await expect(GoalsPage()).rejects.toThrow('REDIRECT:/login')
    })

    // roborev 215: the two measurements are independent nullable columns and
    // the weight form saves either alone. Filtering on muscle mass dropped
    // body-fat-only weigh-ins before the Body Fat chart ever saw them.
    it('hands a body-fat-only weigh-in to the body composition charts', async () => {
        tables.weight_logs = [
            { date: '2026-10-01', weight_kg: 99, muscle_mass_kg: 44.1, body_fat_mass_kg: 22.4 },
            { date: '2026-10-15', weight_kg: 98.8, muscle_mass_kg: null, body_fat_mass_kg: 22.1 },
        ]

        render(await GoalsPage())

        expect(compositionLogs().map((l) => l.date)).toEqual(['2026-10-01', '2026-10-15'])
    })
})
