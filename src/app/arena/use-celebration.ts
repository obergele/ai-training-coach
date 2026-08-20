'use client'

import { useRef } from 'react'

/**
 * True for exactly one mount, then never again.
 *
 * The URL is deliberately NOT touched here. arena-tabs.tsx is the single
 * writer of the Arena's query string and strips `celebrate` in the same
 * effect that syncs `tab`; a second replaceState from this hook would race it
 * on a 150ms timer. So "the animation runs exactly once" is guaranteed twice
 * over: within a mount by the ref below, and across a refresh by the strip.
 *
 * Read during render, not in an effect: the choreography has to start on the
 * first painted frame or the score is visibly wrong before it animates.
 * matchMedia is safe here because this file is a client component and the
 * server never runs it — but guard it anyway, since jsdom and older Safari
 * both have it missing in some configurations.
 */
export function useCelebration(celebrate: boolean): boolean {
    const spent = useRef(false)

    const reduced =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches

    // Intentional read+write of a ref during render — the gate has to resolve
    // on the very render that fires it. An effect-based flag (setState after
    // mount) is too late: it would flip before this render's return value is
    // ever observed, so the celebration could never be read as true.
    /* eslint-disable-next-line react-hooks/refs */
    if (!celebrate || reduced || spent.current) return false

    /* eslint-disable-next-line react-hooks/refs */
    spent.current = true

    return true
}
