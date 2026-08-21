'use client'

import { useEffect, useRef, type CSSProperties } from 'react'
import { X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PlayerAccent } from '@/utils/competition/types'

/**
 * One toast. Carries finished copy, not an event: `buildNotificationCopy()`
 * has already run by the time a toast exists, so this component never learns
 * what an event type is.
 */
export type ArenaToast = {
    id: string
    title: string
    body: string
    /** The ACTOR's accent, so the pill is the colour of whoever scored. */
    accent: PlayerAccent
}

export type ArenaToastStackProps = {
    toasts: ArenaToast[]
    onDismiss: (id: string) => void
}

/** Long enough to read two short lines, short enough not to linger over the tabs. */
export const TOAST_DURATION_MS = 5000

/**
 * How many pills the stack ever shows. Three stack to about 200px, which is
 * what the bottom-anchored stack fits above the nav on a 360x640 screen
 * without reaching the hero — measured in a browser, not assumed, and worked
 * through in ArenaToastStack's comment below.
 *
 * Exported because use-competition-events.ts caps its own accumulating array
 * to the same ceiling. Two independent slices is deliberate — this component
 * is what the FR's "never covers the hero" promise rests on, so it enforces
 * the limit rather than trusting its caller to. Two independent NUMBERS was
 * not: the hook's copy was commented, this one was commented, and neither
 * comment named the other, so raising one would have silently left the other
 * winning.
 */
export const MAX_VISIBLE_TOASTS = 3

function ArenaToastPill({
    toast,
    onDismiss,
}: {
    toast: ArenaToast
    onDismiss: (id: string) => void
}) {
    /**
     * The countdown keys off the toast id alone. Held directly, a fresh
     * `onDismiss` identity from a parent re-render would restart the timer, and
     * a toast arriving during a busy Arena would sit there indefinitely.
     */
    const onDismissRef = useRef(onDismiss)
    useEffect(() => {
        onDismissRef.current = onDismiss
    })

    useEffect(() => {
        const timer = window.setTimeout(() => onDismissRef.current(toast.id), TOAST_DURATION_MS)

        return () => window.clearTimeout(timer)
    }, [toast.id])

    // Custom properties are not part of CSSProperties, hence the cast — the
    // same accent-theming pattern every other Arena component uses.
    const accentVars = { '--arena-accent': `var(--arena-${toast.accent})` } as CSSProperties

    return (
        <div
            data-testid="arena-toast"
            data-accent={toast.accent}
            style={accentVars}
            className={cn(
                // The pill is transparent to pointers, and only its dismiss
                // button takes them back. A ~328px-wide surface floating over
                // the panel for five seconds would otherwise swallow every tap
                // and every swipe that started under it, of which only the
                // 44px button was ever meant to be hit.
                'pointer-events-none flex w-full items-center gap-3 rounded-full',
                'border-2 border-[var(--arena-accent)] bg-background/95 py-2 pr-2 pl-4 backdrop-blur-sm',
                'shadow-[0_0_12px_-2px_var(--arena-accent)]',
                // transform and opacity only, and from the bottom, because that
                // is the edge the stack is anchored to. Dropped wholesale under
                // prefers-reduced-motion: the pill renders in its final state.
                'animate-in fade-in slide-in-from-bottom-4 duration-300 motion-reduce:animate-none',
            )}
        >
            <div className="min-w-0 flex-1">
                <p className="truncate text-sm leading-tight font-black tracking-wide text-[var(--arena-accent)] uppercase">
                    {toast.title}
                </p>
                <p className="text-muted-foreground truncate text-xs leading-tight">{toast.body}</p>
            </div>
            <button
                type="button"
                onClick={() => onDismiss(toast.id)}
                aria-label={`Dismiss: ${toast.title}`}
                // 44px target, and the only part of this pill that takes a
                // pointer event at all -- see the pill's className above.
                className="text-muted-foreground hover:text-foreground pointer-events-auto flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            >
                <X className="h-4 w-4" aria-hidden="true" />
            </button>
        </div>
    )
}

/**
 * Feature 11's neon pill stack.
 *
 * Fixed rather than in the document flow, because a flow element would push the
 * page down every time a toast arrived. Anchored to the BOTTOM, above the fixed
 * nav, because the FR forbids covering the hero scoreboard and there is no
 * header on this screen to sit under: measured at 360px the tab strip occupies
 * roughly 16-68px and the hero 128-230px from the top, so a top-anchored stack
 * clipped the score digits at two pills and covered them at three.
 *
 * `bottom-20` is 5rem: the bottom nav is `fixed bottom-0 h-16` (4rem), leaving a
 * 1rem gap. Three pills stack to about 200px, so the top of a full stack lands
 * around 280px from the bottom edge -- comfortably below the hero on a 640px
 * viewport, and further below on anything taller.
 *
 * Nothing here is focusable except the dismiss button: a celebration that stole
 * focus mid-workout-log would be a worse bug than a missed toast.
 */
export function ArenaToastStack({ toasts, onDismiss }: ArenaToastStackProps) {
    // Newest last, so it renders closest to the nav and the older pills move
    // up and away. Oldest dropped: a stack that grew past three would climb
    // toward the scoreboard.
    const visible = toasts.slice(-MAX_VISIBLE_TOASTS)

    return (
        <div
            data-testid="arena-toast-stack"
            role="status"
            aria-live="polite"
            /**
             * Only the added pill is announced, not the whole stack re-read
             * from the top every time one arrives.
             */
            aria-atomic="false"
            /**
             * Rendered even when empty. A live region that appears at the same
             * instant as its first child is routinely missed by screen readers;
             * the region has to be there first for the insertion to be noticed.
             */
            className="pointer-events-none fixed inset-x-0 bottom-20 z-50 mx-auto flex w-full max-w-lg flex-col gap-2 px-4"
        >
            {visible.map((toast) => (
                <ArenaToastPill key={toast.id} toast={toast} onDismiss={onDismiss} />
            ))}
        </div>
    )
}
