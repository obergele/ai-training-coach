'use client'

import { useSyncExternalStore } from 'react'

const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)'

function query(): MediaQueryList | null {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return null

    return window.matchMedia(REDUCED_MOTION_QUERY)
}

function subscribe(onChange: () => void): () => void {
    const list = query()
    // Older Safari exposes addListener but not addEventListener. Nothing here
    // depends on live updates — the animations read the preference once, when
    // they start — so a missing listener API degrades to "never re-renders"
    // rather than to a crash.
    if (!list || typeof list.addEventListener !== 'function') return () => {}

    list.addEventListener('change', onChange)

    return () => list.removeEventListener('change', onChange)
}

function getSnapshot(): boolean {
    // Only ever runs in the browser. A browser with no matchMedia at all has
    // no way to express the preference, so it keeps the animation — the
    // cautious default below is about the SERVER not knowing, which is a
    // different question with a different right answer.
    return query()?.matches ?? false
}

/**
 * The server cannot know the user's motion preference, so it assumes the
 * cautious answer: reduced.
 *
 * This is the whole point of the hook. Reading `matchMedia` during render
 * behind a `typeof window` guard makes the server answer "not reduced", which
 * is a hydration mismatch AND the worst possible one — the server paints the
 * animation's start state, so a reduced-motion user sees exactly the change
 * they opted out of before the client corrects it. Answering "reduced" on the
 * server paints the final state instead, which is right for that user and
 * merely undramatic for everyone else.
 *
 * The cost is that an animation gated on this hook does not play on a
 * server-rendered load: React re-reads the real value only after hydration,
 * by which time a once-per-mount latch has already been taken. For feature
 * 10 that is the right trade — the celebration arrives via router.push from
 * the log form, a client-side navigation with no hydration in it at all, and
 * the only way to reach the Arena's celebrate flag through SSR is to type or
 * bookmark the URL by hand.
 */
export function usePrefersReducedMotion(): boolean {
    return useSyncExternalStore(subscribe, getSnapshot, () => true)
}
