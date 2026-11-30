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
let clientIsBuildable = true

vi.mock('@/utils/supabase/client', () => ({
    createClient: () => {
        // The real one throws when the public Supabase env vars are absent.
        if (!clientIsBuildable) throw new Error('supabaseUrl is required.')
        return supabaseMock
    },
}))

// The hook calls useRouter() bare, the way every other client component in
// this app does. A unit test renders outside the app router, so the module is
// mocked here rather than the call being guarded in the hook.
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }))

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
    sessions: [],
    totalDurationMinutes: null,
    totalDistanceKm: null,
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

    // The prop is the server's truth: a navigation or router.refresh() hands
    // the hook a fresh week, and that must replace whatever the live layer
    // accumulated from events in the meantime.
    it('re-seeds the week from a fresh server prop, over live-event state', () => {
        const { result, rerender } = renderHook(
            ({ week }: { week: WeekScore }) => useCompetitionEvents({ competition, thisWeek: week }),
            { initialProps: { week: thisWeek } },
        )

        emit({ p1_points: 1, p2_points: 2 })
        expect(result.current.week.p2.points).toBe(2)

        const fresh: WeekScore = {
            ...thisWeek,
            p1: { ...thisWeek.p1, points: 3 },
            p2: { ...thisWeek.p2, points: 2 },
        }
        rerender({ week: fresh })

        expect(result.current.week).toEqual(fresh)
    })

    it('raises a toast for an opponent event', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'lead_change', p1_points: 1, p2_points: 2 })

        expect(result.current.toasts).toHaveLength(1)
        expect(result.current.toasts[0]).toMatchObject({
            id: 'e1',
            title: 'Johtoasema vaihtunut',
            body: 'Linus kävi treenaamassa, kun sä vaan laiskottelet (1-2).',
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

    // A redelivered INSERT after a reconnect carries the row id it carried the
    // first time. Two children under one React key is the visible symptom; a
    // dismiss that clears both at once is the one that annoys a user.
    it('ignores a redelivered event rather than stacking it twice', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ id: 'e1', event_type: 'lead_change', p1_points: 1, p2_points: 2 })
        emit({ id: 'e1', event_type: 'lead_change', p1_points: 1, p2_points: 2 })

        expect(result.current.toasts.map((toast) => toast.id)).toEqual(['e1'])
    })

    // .channel() registers with the client before .on() and .subscribe() run,
    // so a throw part-way through the chain must still leave something for the
    // cleanup to remove.
    it('removes a channel that was registered before the subscribe chain threw', () => {
        channelMock.subscribe.mockImplementation(() => {
            throw new Error('websocket refused')
        })

        const { unmount } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))
        unmount()

        expect(supabaseMock.removeChannel).toHaveBeenCalledWith(channelMock)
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
    /**
     * I1. A `tie_secured` toast makes a claim about SafetyNetPips, the
     * tug-of-war bar, the countdown and the daily grid — four fields no event
     * row carries. Advancing `points` alone leaves every one of them stale
     * beside a pill describing them, so these two event types resettle the
     * whole panel from the server instead.
     */
    it('refreshes the panel for a tie_secured event instead of advancing points alone', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'tie_secured', category: 'RUN', p1_points: 1, p2_points: 3 })

        expect(refresh).toHaveBeenCalledTimes(1)
        expect(result.current.toasts[0]).toMatchObject({ title: 'Viikkotavoite suoritettu' })
    })

    it('refreshes the panel for a double_day event instead of advancing points alone', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'double_day', p1_points: 1, p2_points: 2 })

        expect(refresh).toHaveBeenCalledTimes(1)
        expect(result.current.toasts[0]).toMatchObject({ title: 'Tuplapäivä!' })
    })

    // The refresh is the whole update for these two. Writing the new points in
    // as well would put the score ahead of the pips beside it for the length of
    // the round trip — a smaller copy of the inconsistency this fixes.
    it('does not half-apply a tie_secured: the score waits for the server too', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'tie_secured', category: 'RUN', p1_points: 1, p2_points: 3 })

        expect(result.current.week.p1.points).toBe(1)
        expect(result.current.week.p2.points).toBe(0)
    })

    // Score-only claims. Nothing else on the panel is asserted by their copy,
    // so the instant local update stays.
    it.each(['standard', 'lead_change'])(
        'keeps the optimistic points fast path for a %s event',
        (eventType) => {
            const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

            emit({ event_type: eventType, p1_points: 1, p2_points: 2 })

            expect(result.current.week.p2.points).toBe(2)
            expect(refresh).not.toHaveBeenCalled()
        },
    )

    // The week gate runs first: another week's shield is not news this panel
    // can show, and refreshing would re-render the same week it already has.
    it('does not refresh for a back-dated tie_secured', () => {
        renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        emit({ event_type: 'tie_secured', category: 'RUN', iso_week: 30, p1_points: 9, p2_points: 9 })

        expect(refresh).not.toHaveBeenCalled()
    })

    /**
     * M5. Client construction and subscribe are both wrapped, with an explicit
     * "a missing toast beats a blank screen" rationale, and the trigger carries
     * the same rationale in SQL. The message handler was the one link with no
     * guard — and it runs inside a websocket callback, so anything it throws
     * escapes into the realtime client rather than into an error boundary.
     */
    it('survives an event_type outside the four the code knows', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        expect(() => emit({ event_type: 'photo_finish', p1_points: 1, p2_points: 5 })).not.toThrow()

        expect(result.current.week.p2.points).toBe(5)
        expect(result.current.toasts[0]).toMatchObject({ title: 'Treeni lisätty' })
    })

    // A different malformed row, so the handler's own guard is exercised rather
    // than buildNotificationCopy's fallback: `context['p3']` is undefined and
    // reading `.accent` off it throws.
    it('survives a malformed row and keeps working afterwards', () => {
        const { result } = renderHook(() => useCompetitionEvents({ competition, thisWeek }))

        expect(() => emit({ id: 'bad', actor_slot: 'p3' })).not.toThrow()

        emit({ id: 'e2', p1_points: 1, p2_points: 6 })

        expect(result.current.week.p2.points).toBe(6)
        expect(result.current.toasts.map((toast) => toast.id)).toEqual(['e2'])
    })
})
