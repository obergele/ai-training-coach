import { describe, it, expect, vi, beforeEach } from 'vitest'
import { render, screen } from '@testing-library/react'
import type { CompetitionContext, WeekScore, YearGrid } from '@/utils/competition/types'
import { parseCelebrate } from './page'

const getUser = vi.fn()
const loadArenaScreen = vi.fn()

vi.mock('@/utils/supabase/server', () => ({
    createClient: vi.fn(async () => ({ auth: { getUser } })),
}))

vi.mock('@/utils/competition/queries', () => ({
    loadArenaScreen: (now: Date) => loadArenaScreen(now),
}))

vi.mock('next/navigation', () => ({
    redirect: vi.fn((url: string) => {
        throw new Error(`REDIRECT:${url}`)
    }),
}))

// The real client component is Track B's; the page's contract is which props
// it hands over, not what they render into.
vi.mock('./arena-tabs', () => ({
    ArenaTabs: ({ initialTab, celebrate }: { initialTab: string; celebrate: boolean }) => (
        <div data-testid="arena-tabs" data-initial-tab={initialTab} data-celebrate={celebrate} />
    ),
}))

const ArenaPage = (await import('./page')).default

const competition = {
    competitionId: 'comp-1',
    timezone: 'Europe/Helsinki',
    startedOn: '2026-01-05',
    me: 'p1',
    p1: { displayName: 'Ada', accent: 'cyan' },
    p2: { displayName: 'Linus', accent: 'lime' },
} as CompetitionContext

const thisWeek = { isoYear: 2026, isoWeek: 24 } as WeekScore
const yearGrid = { isoYear: 2026, weeks: [] } as unknown as YearGrid

function screenData(overrides: Record<string, unknown> = {}) {
    return { status: 'ok', data: { competition, thisWeek, lastWeek: null, yearGrid, ...overrides } }
}

beforeEach(() => {
    getUser.mockReset()
    loadArenaScreen.mockReset()
    getUser.mockResolvedValue({ data: { user: { id: 'user-1' } } })
    loadArenaScreen.mockResolvedValue(screenData())
})

describe('ArenaPage', () => {
    it('redirects a logged-out visitor', async () => {
        getUser.mockResolvedValue({ data: { user: null } })

        await expect(ArenaPage({ searchParams: Promise.resolve({}) })).rejects.toThrow(
            'REDIRECT:/login',
        )
    })

    it('renders the tabs on the default tab', async () => {
        render(await ArenaPage({ searchParams: Promise.resolve({}) }))

        expect(screen.getByTestId('arena-tabs')).toHaveAttribute('data-initial-tab', 'this-week')
    })

    it('opens on the tab named in the URL', async () => {
        render(await ArenaPage({ searchParams: Promise.resolve({ tab: 'all-time' }) }))

        expect(screen.getByTestId('arena-tabs')).toHaveAttribute('data-initial-tab', 'all-time')
    })

    it('falls back on an unknown tab', async () => {
        render(await ArenaPage({ searchParams: Promise.resolve({ tab: 'nonsense' }) }))

        expect(screen.getByTestId('arena-tabs')).toHaveAttribute('data-initial-tab', 'this-week')
    })

    it('passes celebrate=true through when the URL asks for it', async () => {
        render(await ArenaPage({ searchParams: Promise.resolve({ celebrate: '1' }) }))

        expect(screen.getByTestId('arena-tabs')).toHaveAttribute('data-celebrate', 'true')
    })

    it('passes celebrate=false through when the parameter is absent', async () => {
        render(await ArenaPage({ searchParams: Promise.resolve({}) }))

        expect(screen.getByTestId('arena-tabs')).toHaveAttribute('data-celebrate', 'false')
    })

    // A repeated ?celebrate=1&celebrate=0 arrives as an array; parseCelebrate
    // reads the first entry. This proves that decision actually reaches
    // ArenaTabs rather than being lost or transposed at the call site.
    it('reads the first entry when celebrate is repeated in the URL', async () => {
        render(await ArenaPage({ searchParams: Promise.resolve({ celebrate: ['1', '0'] }) }))

        expect(screen.getByTestId('arena-tabs')).toHaveAttribute('data-celebrate', 'true')
    })

    it('shows an empty state and no tab control when there is no competition', async () => {
        loadArenaScreen.mockResolvedValue({ status: 'no-competition' })

        render(await ArenaPage({ searchParams: Promise.resolve({}) }))

        expect(screen.getByTestId('arena-empty-state')).toBeInTheDocument()
        expect(screen.queryByTestId('arena-tabs')).not.toBeInTheDocument()
    })

    it('shows an error state when the current week fails to load', async () => {
        loadArenaScreen.mockResolvedValue(screenData({ thisWeek: null }))

        render(await ArenaPage({ searchParams: Promise.resolve({}) }))

        expect(screen.getByTestId('arena-error-state')).toBeInTheDocument()
        expect(screen.queryByTestId('arena-tabs')).not.toBeInTheDocument()
    })

    // F2: a failed context RPC must render the error card, not the empty
    // card — the previous behaviour told a real competitor they were not in
    // a competition during an outage.
    it('shows an error state, not the empty state, when the context RPC fails', async () => {
        loadArenaScreen.mockResolvedValue({ status: 'error' })

        render(await ArenaPage({ searchParams: Promise.resolve({}) }))

        expect(screen.getByTestId('arena-error-state')).toBeInTheDocument()
        expect(screen.queryByTestId('arena-empty-state')).not.toBeInTheDocument()
        expect(screen.queryByTestId('arena-tabs')).not.toBeInTheDocument()
    })

    // A failed year or last-week RPC is survivable; the screen still opens.
    it('still renders when only the optional datasets are missing', async () => {
        loadArenaScreen.mockResolvedValue(screenData({ lastWeek: null, yearGrid: null }))

        render(await ArenaPage({ searchParams: Promise.resolve({}) }))

        expect(screen.getByTestId('arena-tabs')).toBeInTheDocument()
    })
})

describe('parseCelebrate', () => {
    it('is true only for the exact string "1"', () => {
        expect(parseCelebrate('1')).toBe(true)
    })

    it('is false when absent', () => {
        expect(parseCelebrate(undefined)).toBe(false)
    })

    it('is false for any other value', () => {
        expect(parseCelebrate('true')).toBe(false)
        expect(parseCelebrate('0')).toBe(false)
        expect(parseCelebrate('<script>')).toBe(false)
    })

    it('reads the first entry of a repeated parameter', () => {
        expect(parseCelebrate(['1', '0'])).toBe(true)
        expect(parseCelebrate(['0', '1'])).toBe(false)
    })
})
