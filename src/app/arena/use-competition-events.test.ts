import { describe, it, expect, beforeEach, vi } from 'vitest'
import { act, renderHook } from '@testing-library/react'
import type { CompetitionContext, DayEntry, DayIndex, WeekScore } from '@/utils/competition/types'
import { useCompetitionEvents } from './use-competition-events'

type Listener = (payload: { new: Record<string, unknown> }) => void
type StatusListener = (status: string) => void

let channelName = ''
let subscription: Record<string, unknown> = {}
let insert: Listener | null = null
let status: StatusListener | null = null
let channelMock: { on: ReturnType<typeof vi.fn>; subscribe: ReturnType<typeof vi.fn> }
let supabaseMock: { channel: ReturnType<typeof vi.fn>; removeChannel: ReturnType<typeof vi.fn> }
const refresh = vi.fn()
let routerIsMounted = true
let clientIsBuildable = true

vi.mock('@/utils/supabase/client', () => ({
    createClient: () => {
        // The real one throws when the public Supabase env vars are absent.
        if (!clientIsBuildable) throw new Error('supabaseUrl is required.')
        return supabaseMock
    },
}))

vi.mock('next/navigation', () => ({
    // The real one throws rather than returning null when no app-router
    // context is mounted, which is what every unit test that renders an Arena
    // component without a router around it looks like.
    useRouter: () => {
        if (!routerIsMounted) throw new Error('invariant expected app router to be mounted')
        return { refresh }
    },
}))

const competition: CompetitionContext = {
    competitionId: 'c1',
    timezone: 'Europe/Helsinki',
    startedOn: '2026-01-05',
    me: 'p1',
    p1: { displayName: 'Ada', accent: 'cyan' },
    p2: { displayName: 'Linus', accent: 'lime' },
}

const emptyDays: DayEntry[] = [0, 1, 2, 3, 4, 5, 6].map((day) => ({
    day: day as DayIndex,
    categories: [],
}))

const thisWeek: WeekScore = {
    competitionId: 'c1',
    isoYear: 2026,
    isoWeek: 34,
    weekStart: '2026-08-17',
    timezone: 'Europe/Helsinki',
    p1: {
        slot: 'p1',
        displayName: 'Ada',
        accent: 'cyan',
        days: emptyDays,
        points: 1,
        runCount: 1,
        gymCount: 0,
        safetyNetSecured: false,
    },
    p2: {
        slot: 'p2',
        displayName: 'Linus',
        accent: 'lime',
        days: emptyDays,
        points: 0,
        runCount: 0,
        gymCount: 0,
        safetyNetSecured: false,
    },
    outcome: 'in-progress',
}

function eventRow(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        id: 'e1',
        competition_id: 'c1',
        actor_slot: 'p2',
        event_type: 'standard',
        category: 'RUN',
        p1_points: 1,
        p2_points: 1,
        iso_year: 2026,
        iso_week: 34,
        created_at: '2026-08-20T10:00:00Z',
        ...overrides,
    }
}

function emit(overrides: Record<string, unknown> = {}): void {
    act(() => {
        insert!({ new: eventRow(overrides) })
    })
}

beforeEach(() => {
    channelName = ''
    subscription = {}
    insert = null
    status = null
    routerIsMounted = true
    clientIsBuildable = true
    refresh.mockClear()

    channelMock = {
        on: vi.fn((_event: string, config: Record<string, unknown>, listener: Listener) => {
            subscription = config
            insert = listener
            return channelMock
        }),
        subscribe: vi.fn((listener: StatusListener) => {
            status = listener
            return channelMock
        }),
    }

    supabaseMock = {
        channel: vi.fn((name: string) => {
            channelName = name
            return channelMock
        }),
        removeChannel: vi.fn(),
    }
})

describe('useCompetitionEvents', () => {
    it('opens no channel at all for a user in no competition', () => {
        renderHook(() =>
            useCompetitionEvents({
                competition: { ...competition, competitionId: '' },
                thisWeek,
            }),
        )

        expect(supabaseMock.channel).not.toHaveBeenCalled()
        expect(channelMock.subscribe).not.toHaveBeenCalled()
    })

    it('filters server-side by competition id, never in the callback', () => {
        renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        expect(channelName).toBe('competition_events:c1')
        expect(subscription).toMatchObject({
            event: 'INSERT',
            schema: 'public',
            table: 'competition_events',
            filter: 'competition_id=eq.c1',
        })
    })

    it('advances the week score when an opponent event arrives', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ p1_points: 1, p2_points: 2 })

        expect(result.current.week.p1.points).toBe(1)
        expect(result.current.week.p2.points).toBe(2)
    })

    it('raises a toast for an opponent event', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'lead_change', p1_points: 1, p2_points: 2 })

        expect(result.current.toasts).toHaveLength(1)
        expect(result.current.toasts[0]).toMatchObject({
            id: 'e1',
            title: 'Lead Stolen!',
            body: 'Linus just logged a RUN session and took the lead (1-2).',
            accent: 'lime',
        })
    })

    it("raises NO toast for the viewer's own event — feature 10 already celebrated it", () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ actor_slot: 'p1', p1_points: 4, p2_points: 0 })

        expect(result.current.week.p1.points).toBe(4)
        expect(result.current.toasts).toEqual([])
    })

    it('ignores an event for another ISO week, so a back-dated log cannot rewrite this week', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ iso_week: 30, p1_points: 9, p2_points: 9 })

        expect(result.current.week.p1.points).toBe(1)
        expect(result.current.week.p2.points).toBe(0)
        expect(result.current.toasts).toEqual([])
    })

    it('stacks at most three toasts, dropping the oldest', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ id: 'e1' })
        emit({ id: 'e2' })
        emit({ id: 'e3' })
        emit({ id: 'e4' })

        expect(result.current.toasts.map((toast) => toast.id)).toEqual(['e2', 'e3', 'e4'])
    })

    it('removes a toast when dismiss is called', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ id: 'e1' })
        emit({ id: 'e2' })
        act(() => {
            result.current.dismiss('e1')
        })

        expect(result.current.toasts.map((toast) => toast.id)).toEqual(['e2'])
    })

    it('removes the channel on unmount', () => {
        const { unmount } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        unmount()

        expect(supabaseMock.removeChannel).toHaveBeenCalledWith(channelMock)
    })

    it('does not refresh on the first successful subscribe', () => {
        renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        act(() => {
            status!('SUBSCRIBED')
        })

        expect(refresh).not.toHaveBeenCalled()
    })

    it('renders the server week when the browser client cannot be built at all', () => {
        clientIsBuildable = false

        const { result, unmount } = renderHook(() =>
            useCompetitionEvents({ competition, thisWeek }),
        )

        expect(result.current.week).toEqual(thisWeek)
        expect(result.current.toasts).toEqual([])

        // And the teardown must not blow up on a channel that never existed.
        expect(() => unmount()).not.toThrow()
        expect(supabaseMock.removeChannel).not.toHaveBeenCalled()
    })

    // The live layer must never be the reason the Arena fails to render — the
    // same trade the event trigger was approved on. Without this, filling the
    // seeded stub would take down every test that renders ArenaTabs without a
    // router around it.
    it('still runs when no app router is mounted, losing only the reconnect refresh', () => {
        routerIsMounted = false

        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'lead_change', p1_points: 1, p2_points: 2 })

        expect(result.current.week.p2.points).toBe(2)
        expect(result.current.toasts).toHaveLength(1)

        act(() => {
            status!('CHANNEL_ERROR')
        })
        act(() => {
            status!('SUBSCRIBED')
        })

        expect(refresh).not.toHaveBeenCalled()
    })

    it('refreshes the week on reconnect rather than replaying missed toasts', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        act(() => {
            status!('SUBSCRIBED')
        })
        act(() => {
            status!('CHANNEL_ERROR')
        })
        act(() => {
            status!('SUBSCRIBED')
        })

        expect(refresh).toHaveBeenCalledTimes(1)
        expect(result.current.toasts).toEqual([])
    })
})
