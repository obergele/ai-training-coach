'use client'

import { useRef, type PointerEvent as ReactPointerEvent } from 'react'

/** Below this, a drag is a tap or a jitter, not a swipe. */
export const SWIPE_THRESHOLD_PX = 48

/**
 * Pure. Which tab index a finished gesture lands on.
 *
 * Threshold-snap rather than follow-the-finger: nothing re-renders while the
 * finger is down, the decision is one function call on release, and the whole
 * rule is testable without a browser.
 */
export function resolveSwipe({
    dx,
    dy,
    index,
    count,
}: {
    dx: number
    dy: number
    index: number
    count: number
}): number {
    if (Math.abs(dx) < SWIPE_THRESHOLD_PX) return index

    // Strictly greater: a diagonal drag belongs to the page, not to us.
    if (Math.abs(dx) <= Math.abs(dy)) return index

    const next = dx < 0 ? index + 1 : index - 1

    return Math.min(Math.max(next, 0), count - 1)
}

/** Pointer handlers to spread onto the swipe container. */
export function useSwipe(index: number, count: number, onChange: (next: number) => void) {
    const start = useRef<{ x: number; y: number } | null>(null)

    return {
        onPointerDown: (event: ReactPointerEvent) => {
            start.current = { x: event.clientX, y: event.clientY }
        },
        onPointerUp: (event: ReactPointerEvent) => {
            const from = start.current
            start.current = null
            if (!from) return

            const next = resolveSwipe({
                dx: event.clientX - from.x,
                dy: event.clientY - from.y,
                index,
                count,
            })

            if (next !== index) onChange(next)
        },
        onPointerCancel: () => {
            start.current = null
        },
    }
}
