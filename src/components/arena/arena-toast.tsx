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
 * Belt to the hook's braces. The hook already caps its stack, but this
 * component is what the FR's "never covers the hero" promise rests on, so it
 * enforces its own ceiling rather than trusting its caller to.
 */
const MAX_VISIBLE = 3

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
                // pointer-events-auto: the container is transparent to taps so
                // it cannot swallow one meant for the page underneath; the pill
                // itself has to take them back to be dismissible.
                'pointer-events-auto flex w-full items-center gap-3 rounded-full',
                'border-2 border-[var(--arena-accent)] bg-background/95 py-2 pr-2 pl-4 backdrop-blur-sm',
                'shadow-[0_0_12px_-2px_var(--arena-accent)]',
                // transform and opacity only. Dropped wholesale under
                // prefers-reduced-motion: the pill renders in its final state.
                'animate-in fade-in slide-in-from-top-4 duration-300 motion-reduce:animate-none',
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
                // 44px target. The pill is 360px-wide furniture and this is the
                // only thing on it a thumb is meant to hit.
                className="text-muted-foreground hover:text-foreground flex h-11 w-11 shrink-0 items-center justify-center rounded-full"
            >
                <X className="h-4 w-4" aria-hidden="true" />
            </button>
        </div>
    )
}

/**
 * Feature 11's neon pill stack.
 *
 * Fixed above the tab strip rather than in the document flow, because the FR
 * forbids covering the hero scoreboard and a flow element would push it down
 * the page every time a toast arrived. Nothing here is focusable except the
 * dismiss button: a celebration that stole focus mid-workout-log would be a
 * worse bug than a missed toast.
 */
export function ArenaToastStack({ toasts, onDismiss }: ArenaToastStackProps) {
    // Newest last, oldest dropped — a stack that grew upward past three would
    // reach the scoreboard.
    const visible = toasts.slice(-MAX_VISIBLE)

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
            className="pointer-events-none fixed inset-x-0 top-2 z-50 mx-auto flex w-full max-w-lg flex-col gap-2 px-4"
        >
            {visible.map((toast) => (
                <ArenaToastPill key={toast.id} toast={toast} onDismiss={onDismiss} />
            ))}
        </div>
    )
}
