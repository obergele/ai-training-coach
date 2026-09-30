import { Lock } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PlannedSlot } from '@/utils/planner/schedule'

/**
 * One row of the "Next 7 days" list. A slot the manual scheduler just built
 * has no details and renders exactly as before; a saved row carries its
 * title, intensity, source and notes (spec §9.2).
 *
 * Laid out for 360 px: the title truncates, the badges never wrap under it,
 * and time/duration/activity sit on their own line.
 */

const INTENSITY_STYLE = {
    easy: 'bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100',
    moderate: 'bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100',
    hard: 'bg-rose-100 text-rose-900 dark:bg-rose-900/40 dark:text-rose-100',
} as const

const SOURCE_LABEL = { agent: 'Coach', manual: 'Manual', commitment: 'Fixed' } as const

export function PlanSlotRow({ slot, activityName }: { slot: PlannedSlot; activityName: string }) {
    const details = slot.details
    const time = slot.time ? slot.time.slice(0, 5) : null

    if (!details) {
        return (
            <li className="flex items-center justify-between text-sm">
                <span>{activityName}</span>
                {slot.unplaceable ? (
                    <span className="text-destructive">No free slot</span>
                ) : (
                    time && <span className="text-muted-foreground">{time}</span>
                )}
            </li>
        )
    }

    const title = details.title ?? activityName
    const meta = [time, slot.durationMinutes ? `${slot.durationMinutes} min` : null, title !== activityName ? activityName : null]
        .filter(Boolean)
        .join(' · ')

    const header = (
        <div className="flex min-w-0 flex-1 flex-col py-1">
            <div className="flex items-center justify-between gap-2">
                <span className="flex min-w-0 items-center gap-1.5">
                    {details.source === 'commitment' && (
                        <Lock className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-label="Fixed commitment" />
                    )}
                    <span className="truncate font-medium">{title}</span>
                </span>
                <span className="flex shrink-0 items-center gap-1">
                    {details.intensity && (
                        <span className={cn('rounded px-1.5 py-0.5 text-xs font-medium', INTENSITY_STYLE[details.intensity])}>
                            {details.intensity}
                        </span>
                    )}
                    <span className="rounded border px-1.5 py-0.5 text-[11px] text-muted-foreground">{SOURCE_LABEL[details.source]}</span>
                </span>
            </div>
            {meta && <span className="text-xs text-muted-foreground">{meta}</span>}
        </div>
    )

    return (
        <li className="text-sm">
            {details.notes ? (
                <details>
                    <summary className="flex min-h-11 cursor-pointer list-none items-center">{header}</summary>
                    <p className="whitespace-pre-line pb-2 text-muted-foreground">{details.notes}</p>
                </details>
            ) : (
                <div className="flex min-h-11 items-center">{header}</div>
            )}
        </li>
    )
}
