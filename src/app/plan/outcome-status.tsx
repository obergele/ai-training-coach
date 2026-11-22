import { cn } from '@/lib/utils'

export type Outcome = { text: string; ok: boolean }

/**
 * An action's outcome, for screen readers and the eye (running plan Wave 6, U10). The region is always
 * mounted and only its text changes: a status region inserted together with its text is often not
 * announced (Wave 5 V7 did the same for the watch switch). Empty, it takes no room: its top margin
 * applies only while it has text. Place it in a wrapper with the control it reports on, not as a
 * child of a `space-y-*` stack, whose margin would then sit under that control even while this is empty.
 */
export function OutcomeStatus({ outcome, className }: { outcome: Outcome | null; className?: string }) {
    return (
        <p
            role="status"
            className={cn('text-sm empty:mt-0', outcome?.ok === false ? 'font-medium text-destructive' : 'text-muted-foreground', className)}
        >
            {outcome?.text ?? null}
        </p>
    )
}
