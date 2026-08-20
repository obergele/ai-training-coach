'use client'

import { useEffect, useState } from 'react'
import { getWeekReset } from '@/utils/competition/week'

/**
 * The only ticking state in the whole Arena. Everything else on these screens
 * is static once rendered.
 *
 * All the date arithmetic goes through getWeekReset(), which is already
 * DST-tested. This component does none of its own.
 */

/** Above an hour, a minute-resolution readout cannot go visibly stale. */
export const SLOW_TICK_MS = 60_000
export const FAST_TICK_MS = 1_000
export const FAST_TICK_THRESHOLD_MS = 3_600_000

type Reset = { days: number; hours: number; minutes: number; totalMs: number }

export function formatReset(reset: Reset): string {
    if (reset.totalMs <= 0) return 'RESETS IN 0D 0H'
    if (reset.totalMs < FAST_TICK_THRESHOLD_MS) return `RESETS IN 0D 0H ${reset.minutes}M`

    return `RESETS IN ${reset.days}D ${reset.hours}H`
}

export type WeekCountdownProps = {
    isoWeek: number
    timezone: string
    /** Both players secured the safety net: spec §5 replaces the countdown. */
    tied?: boolean
}

export function WeekCountdown({ isoWeek, timezone, tied = false }: WeekCountdownProps) {
    /**
     * Null on both the server render and the first client render, so the two
     * agree and there is no hydration mismatch. `now` cannot be handed down
     * from the server without adding a prop to ArenaTabsProps, which Wave 3
     * froze and two other files depend on.
     */
    const [text, setText] = useState<string | null>(null)

    useEffect(() => {
        if (tied) return

        let timer: number | undefined

        /**
         * getWeekReset counts down to the *next* boundary from whatever
         * instant it is given. The moment `now` actually crosses that
         * boundary, the boundary it targets rolls forward a full week too,
         * so totalMs jumps back up to ~7 days instead of ever landing on
         * zero — there is no tick where it reads <= 0. A rising totalMs
         * (it can only shrink while still counting down to the same
         * boundary) is therefore the only signal that the reset has already
         * happened, and that is when the display freezes at zero instead of
         * quietly restarting a countdown for a week this page has not
         * fetched.
         */
        let previousTotalMs: number | null = null

        /**
         * A chained setTimeout rather than setInterval, so the cadence can
         * change as the final hour is crossed, and so reaching zero simply
         * stops scheduling instead of burning a wakeup a minute forever.
         */
        const tick = () => {
            const reset = getWeekReset(new Date(), timezone)

            if (previousTotalMs !== null && reset.totalMs > previousTotalMs) {
                setText(formatReset({ days: 0, hours: 0, minutes: 0, totalMs: 0 }))
                return
            }
            previousTotalMs = reset.totalMs

            setText(formatReset(reset))

            if (reset.totalMs <= 0) return

            timer = window.setTimeout(
                tick,
                reset.totalMs < FAST_TICK_THRESHOLD_MS ? FAST_TICK_MS : SLOW_TICK_MS,
            )
        }

        tick()

        return () => window.clearTimeout(timer)
    }, [timezone, tied])

    return (
        <div data-testid="week-countdown" className="flex flex-col items-center gap-1">
            <p className="text-xs font-bold tracking-[0.2em] text-muted-foreground uppercase">
                WEEK {isoWeek}
            </p>
            <p
                data-testid="countdown-text"
                className="text-lg font-black tracking-wide uppercase tabular-nums"
            >
                {tied ? 'WEEK TIED!' : (text ?? 'RESETS IN —')}
            </p>
        </div>
    )
}
