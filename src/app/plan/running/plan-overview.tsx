'use client'

import { useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { cn } from '@/lib/utils'
import type { WeekDistance, WeekMarker } from '@/utils/running/tab/chart'
import type { WeekView } from '@/utils/running/tab/view'
import { WeeklyDistanceChart } from './weekly-distance-chart'

const MARKER_LABEL: Record<WeekMarker, string> = { cutback: 'Cutback', time_trial: 'Time trial', race: 'Race' }

export const weekRowId = (week: string) => `plan-week-${week}`

/**
 * The plan overview (running plan spec §9.2 item 5): the weekly distance
 * chart, then one collapsible row per week with its dates, phase, environment,
 * totals and markers. This week starts open and highlighted; a tap on a bar
 * opens that week's row and scrolls to it.
 */
export function PlanOverview({ weeks, chart }: { weeks: WeekView[]; chart: WeekDistance[] }) {
    const [open, setOpen] = useState<string | null>(weeks.find(w => w.current)?.week_start ?? null)

    function selectWeek(week: string) {
        if (!weeks.some(w => w.week_start === week)) return
        setOpen(week)
        requestAnimationFrame(() => document.getElementById(weekRowId(week))?.scrollIntoView?.({ behavior: 'smooth', block: 'center' }))
    }

    return (
        <section aria-labelledby="plan-overview-heading" className="space-y-3">
            <h2 id="plan-overview-heading" className="text-lg font-semibold">Plan overview</h2>
            <WeeklyDistanceChart series={chart} onSelectWeek={selectWeek} />
            <ul className="space-y-2">
                {weeks.map(w => (
                    <li key={w.week_start} id={weekRowId(w.week_start)}>
                        <Collapsible open={open === w.week_start} onOpenChange={next => setOpen(next ? w.week_start : null)}>
                            <CollapsibleTrigger
                                className={cn('flex min-h-11 w-full items-center gap-2 rounded-lg border p-3 text-left', w.current && 'border-primary bg-accent')}
                            >
                                <span className="min-w-0 flex-1">
                                    <span className="block text-sm font-medium">{w.label}{w.current ? ' · This week' : ''}</span>
                                    <span className="block text-xs text-muted-foreground">{w.summary}</span>
                                </span>
                                {w.markers.map(m => (
                                    <span key={m} className="shrink-0 rounded-full border px-2 py-0.5 text-xs">{MARKER_LABEL[m]}</span>
                                ))}
                                <ChevronDown className={cn('h-4 w-4 shrink-0 transition-transform', open === w.week_start && 'rotate-180')} aria-hidden />
                            </CollapsibleTrigger>
                            <CollapsibleContent>
                                <ul className="space-y-1 px-3 py-2 text-sm">
                                    {w.workouts.map(x => (
                                        <li key={x.id} className="flex justify-between gap-3">
                                            <span className="min-w-0">{x.title}</span>
                                            <span className="shrink-0 text-muted-foreground">{x.distance}</span>
                                        </li>
                                    ))}
                                </ul>
                            </CollapsibleContent>
                        </Collapsible>
                    </li>
                ))}
            </ul>
        </section>
    )
}
