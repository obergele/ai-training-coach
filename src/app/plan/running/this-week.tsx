import { Check, Circle, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { WorkoutView } from '@/utils/running/tab/view'
import type { BeltActionResult } from './action-types'
import { BeltSpeedsDialog } from './belt-speeds-dialog'
import type { BeltPayload } from './schemas'

const ICON = { completed: Check, missed: X, planned: Circle } as const
/** The icon's text equivalent: a screen reader hears the status once, first. */
const STATUS = { completed: 'Done', missed: 'Missed', planned: 'Planned' } as const

/**
 * This week (running plan spec §9.2 item 4): one row per workout with its
 * scheduled day, title, distance, key target and status; tapping a row shows
 * its notes. A treadmill run whose day has come offers its Belt speeds form (treadmill belt speeds §4). A planned run with no session yet reads "Not scheduled yet"; a done or missed run whose session is gone shows no day (Wave 2c plan decision C15).
 */
export function ThisWeek({ workouts, startsOn, onSaveBeltSpeedsAction }: {
    workouts: WorkoutView[]
    startsOn: string | null
    onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult>
}) {
    return (
        <section aria-labelledby="this-week-heading" className="space-y-2">
            <h2 id="this-week-heading" className="text-lg font-semibold">This week</h2>
            {workouts.length === 0 ? (
                <p className="text-sm text-muted-foreground">{startsOn ? `Your plan starts ${startsOn}.` : 'No runs planned this week.'}</p>
            ) : (
                <ul className="divide-y rounded-lg border">
                    {workouts.map(w => {
                        const Icon = ICON[w.status]
                        const day = w.scheduled ?? (w.status === 'planned' ? 'Not scheduled yet' : null)
                        return (
                            <li key={w.id}>
                                <details>
                                    <summary className="flex min-h-11 cursor-pointer list-none items-start gap-3 p-3 [&::-webkit-details-marker]:hidden">
                                        <Icon className={cn('mt-1 h-4 w-4 shrink-0', w.status === 'missed' ? 'text-destructive' : 'text-muted-foreground')} aria-hidden />
                                        <span className="sr-only">{STATUS[w.status]}</span>
                                        <span className="min-w-0 flex-1 space-y-0.5">
                                            {day && <span className="block text-xs text-muted-foreground">{day}</span>}
                                            <span className="block font-medium leading-snug">{w.title}</span>
                                            <span className="block text-sm text-muted-foreground">{[w.distance, w.target].filter(Boolean).join(' · ')}</span>
                                            {w.actual && <span className="block text-sm">Done: {w.actual}</span>}
                                            {w.status === 'missed' && <span className="block text-sm text-destructive" aria-hidden>Missed</span>}
                                            {w.belt?.statusText && <span className="block text-sm">{w.belt.statusText}</span>}
                                        </span>
                                    </summary>
                                    <p className="px-3 pb-3 pl-10 text-sm text-muted-foreground">{w.notes}</p>
                                    {w.belt && (
                                        <div className="px-3 pb-3 pl-10">
                                            <BeltSpeedsDialog workoutId={w.id} title={w.title} belt={w.belt} onSaveBeltSpeedsAction={onSaveBeltSpeedsAction} />
                                        </div>
                                    )}
                                </details>
                            </li>
                        )
                    })}
                </ul>
            )}
        </section>
    )
}
