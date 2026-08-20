import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest'
import { act, render, screen } from '@testing-library/react'
import { WeekCountdown, formatReset } from './week-countdown'

const TZ = 'Europe/Helsinki'

// Wednesday 2026-06-10 12:00 Helsinki. ISO week 24 resets at Monday
// 2026-06-15 00:00 Helsinki, so 4 days and 12 hours remain.
const MIDWEEK = new Date('2026-06-10T09:00:00.000Z')

describe('formatReset', () => {
    it('reads in days and hours above the hour mark', () => {
        expect(formatReset({ days: 2, hours: 14, minutes: 30, totalMs: 224_000_000 })).toBe(
            'RESETS IN 2D 14H',
        )
    })

    // Inside the last hour the days and hours fields are both frozen at zero,
    // so a readout without minutes would look stopped.
    it('adds minutes inside the final hour', () => {
        expect(formatReset({ days: 0, hours: 0, minutes: 42, totalMs: 2_520_000 })).toBe(
            'RESETS IN 0D 0H 42M',
        )
    })

    it('floors at zero rather than going negative', () => {
        expect(formatReset({ days: 0, hours: 0, minutes: 0, totalMs: -5_000 })).toBe('RESETS IN 0D 0H')
    })
})

describe('WeekCountdown', () => {
    beforeEach(() => {
        vi.useFakeTimers()
        vi.setSystemTime(MIDWEEK)
    })

    afterEach(() => {
        vi.useRealTimers()
    })

    it('always shows the week number', () => {
        render(<WeekCountdown isoWeek={24} timezone={TZ} />)

        expect(screen.getByTestId('week-countdown')).toHaveTextContent('WEEK 24')
    })

    // `now` is not available at render time on the server, and a value that
    // differs between the server and client renders is a hydration mismatch.
    // Both sides paint the dash; the effect fills it in on mount.
    it('fills the countdown in after mount', async () => {
        render(<WeekCountdown isoWeek={24} timezone={TZ} />)

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })

        expect(screen.getByTestId('countdown-text')).toHaveTextContent('RESETS IN 4D 12H')
    })

    it('ticks down without a re-render from outside', async () => {
        render(<WeekCountdown isoWeek={24} timezone={TZ} />)

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })
        expect(screen.getByTestId('countdown-text')).toHaveTextContent('RESETS IN 4D 12H')

        await act(async () => {
            await vi.advanceTimersByTimeAsync(2 * 60 * 60 * 1000)
        })
        expect(screen.getByTestId('countdown-text')).toHaveTextContent('RESETS IN 4D 10H')
    })

    it('replaces the countdown entirely when the week is tied', async () => {
        render(<WeekCountdown isoWeek={24} timezone={TZ} tied />)

        await act(async () => {
            await vi.advanceTimersByTimeAsync(0)
        })

        expect(screen.getByTestId('countdown-text')).toHaveTextContent('WEEK TIED!')
        expect(screen.getByTestId('countdown-text')).not.toHaveTextContent('RESETS IN')
    })

    // Reaching zero with the page open must not refetch: the next navigation
    // picks up the new week.
    it('stops at zero without refetching', async () => {
        vi.setSystemTime(new Date('2026-06-14T20:59:30.000Z'))
        render(<WeekCountdown isoWeek={24} timezone={TZ} />)

        await act(async () => {
            await vi.advanceTimersByTimeAsync(60_000)
        })

        // Exact, not a substring match: "RESETS IN 0D 0H 0M" contains
        // "RESETS IN 0D 0H", so toHaveTextContent would pass on the wrong string.
        expect(screen.getByTestId('countdown-text').textContent).toBe('RESETS IN 0D 0H')
    })
})
