'use client'

import { useEffect, useRef } from 'react'
import type { CelebrateMode } from './celebrate-mode'
import { usePrefersReducedMotion } from '@/lib/use-prefers-reduced-motion'

/**
 * True for exactly one mount, then never again.
 *
 * The URL is deliberately NOT touched here. arena-tabs.tsx is the single
 * writer of the Arena's query string and strips `celebrate` in the same
 * effect that syncs `tab`; a second replaceState from this hook would race it
 * on a 150ms timer. So "the animation runs exactly once" is guaranteed twice
 * over: within a mount by the ref below, and across a refresh by the strip.
 *
 * The decision is READ during render, not in an effect: the choreography has
 * to start on the first painted frame or the score is visibly wrong before it
 * animates. But the ref is only WRITTEN after the commit, and that separation
 * is load-bearing rather than tidiness.
 *
 * Next wraps the App Router tree in React.StrictMode whenever `reactStrictMode`
 * is unset, which it is here. StrictMode invokes the render function twice on
 * mount and throws the first call's return value away. An earlier version spent
 * the gate during render — the first invocation set the ref and returned true,
 * React discarded it, and the second invocation saw a ref that was already
 * spent and returned false. The celebration therefore never fired in `next dev`,
 * which is exactly where anyone would go to watch it.
 *
 * Writing the flag in an effect makes both invocations of a render pass agree,
 * because nothing has committed between them. Note this is why the analogous
 * ref write at warmup/page.tsx:239 is safe and this one was not: that write is
 * idempotent, and a single-fire gate is not.
 *
 * The motion preference comes from usePrefersReducedMotion rather than a bare
 * `typeof window` guard around matchMedia. That guard answered "not reduced"
 * on the server, so a server-rendered `?celebrate=1` painted the animation's
 * start state into the HTML and a reduced-motion client then corrected it —
 * showing that user the exact change they opted out of. See that hook for what
 * the safe answer costs.
 */
export function useCelebration(celebrate: CelebrateMode | null): CelebrateMode | null {
    const spent = useRef(false)
    const reduced = usePrefersReducedMotion()

    // Spending the gate belongs here and nowhere else. A ref written during
    // render would make the two StrictMode invocations of a single pass
    // disagree; written after the commit, they cannot. Writing it whenever the
    // conditions hold — rather than only when this render fired — keeps it
    // idempotent, so StrictMode's mount/unmount/mount of the effect is a no-op
    // after the first.
    useEffect(() => {
        if (celebrate && !reduced) spent.current = true
    }, [celebrate, reduced])

    // Reading a ref during render is what this rule exists to flag, and here
    // it is the point: the gate has to resolve on the very render that fires
    // it. A state flag would flip after this render's return value had already
    // been observed, so the celebration could never be read as true.
    /* eslint-disable-next-line react-hooks/refs */
    if (!celebrate || reduced || spent.current) return null

    return celebrate
}
