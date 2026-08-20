'use client'

import type { KeyboardEvent } from 'react'
import { cn } from '@/lib/utils'
import { ARENA_TABS, type ArenaTab } from './arena-tab'

const LABELS: Record<ArenaTab, string> = {
    'last-week': 'LAST WEEK',
    'this-week': 'THIS WEEK',
    'all-time': 'ALL-TIME',
}

export function tabId(tab: ArenaTab): string {
    return `arena-tab-${tab}`
}

export function panelId(tab: ArenaTab): string {
    return `arena-panel-${tab}`
}

/**
 * Hand-written rather than built on `@/components/ui/tabs`. Radix unmounts
 * inactive panels, and `forceMount` still stamps `hidden` on them — neither
 * works with a track that must hold all three panels side by side for the
 * swipe. The ARIA the primitive would have provided is written out here and
 * covered by tests instead.
 */
export function SegmentedTabs({
    value,
    onValueChange,
}: {
    value: ArenaTab
    onValueChange: (tab: ArenaTab) => void
}) {
    const index = ARENA_TABS.indexOf(value)

    function select(nextIndex: number) {
        const clamped = Math.min(Math.max(nextIndex, 0), ARENA_TABS.length - 1)
        const next = ARENA_TABS[clamped]

        onValueChange(next)
        // Focus follows selection. Every button is always mounted, so the
        // element is already in the document and needs no effect to find.
        document.getElementById(tabId(next))?.focus()
    }

    function onKeyDown(event: KeyboardEvent<HTMLDivElement>) {
        const target =
            event.key === 'ArrowLeft'
                ? index - 1
                : event.key === 'ArrowRight'
                  ? index + 1
                  : event.key === 'Home'
                    ? 0
                    : event.key === 'End'
                      ? ARENA_TABS.length - 1
                      : null

        if (target === null) return

        event.preventDefault()
        select(target)
    }

    return (
        <div
            role="tablist"
            aria-label="Arena view"
            onKeyDown={onKeyDown}
            className="flex w-full rounded-full bg-zinc-800 p-1"
        >
            {ARENA_TABS.map((tab) => {
                const selected = tab === value

                return (
                    <button
                        key={tab}
                        id={tabId(tab)}
                        type="button"
                        role="tab"
                        aria-selected={selected}
                        aria-controls={panelId(tab)}
                        tabIndex={selected ? 0 : -1}
                        onClick={() => onValueChange(tab)}
                        className={cn(
                            'min-h-11 flex-1 rounded-full px-2 text-xs font-bold uppercase tracking-wide transition-colors',
                            'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring',
                            selected ? 'bg-zinc-100 text-zinc-900' : 'text-zinc-400',
                        )}
                    >
                        {LABELS[tab]}
                    </button>
                )
            })}
        </div>
    )
}
