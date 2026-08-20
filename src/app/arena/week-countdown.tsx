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

/**
 * Above an hour, a minute-resolution readout cannot go visibly stale.
 *
 * Below it the tick drops to 1 Hz even though the display still shows only
 * minutes, for two reasons. A 60s timer started at an arbitrary offset shows a
 * minutes value up to 59s stale, which matters most in the final hour when
 * someone is watching it. And the reset instant is detected by the remaining
 * time GROWING — getWeekReset() rolls to the next week rather than returning
 * zero — so 1 Hz freezes the readout within a second of the boundary instead of
 * up to a minute late. Costs at most 3600 wakeups in the last hour of a week,
 * and only while the Arena is open.
 */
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

        /**
         * This call sets state synchronously inside the effect, the same
         * exception `this-week-panel.tsx` marks with an
         * `eslint-disable-next-line react-hooks/set-state-in-effect`.
         *
         * There is no directive here because there is nothing to suppress:
         * the rule only inspects the effect body's own top-level statements
         * and does not follow calls into `tick`, so it never fires. A
         * disable comment would be reported as unused. `tick` has to be a
         * named function regardless — it reschedules itself via
         * `setTimeout(tick, …)`.
         *
         * This comment exists so that grepping for the rule name still finds
         * this site, which is the audit the directive convention is for.
         */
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
