'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { addDays, format, startOfDay } from 'date-fns'
import { CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import type { PlannedSlot } from '@/utils/planner/schedule'
import type { ActionResult } from './action-types'
import { PushToGoogleButton } from './push-to-google-button'
import { PlanSlotRow } from './plan-slot-row'
import type { CalendarSyncCounts } from '@/utils/planner/calendar-sync'

type ActivityType = { id: string; name: string }

interface WeeklyPlannerProps {
    activityTypes: ActivityType[]
    existingPlan: PlannedSlot[]
    onClearAction: () => Promise<ActionResult>
    googleConnected: boolean
    onSyncCalendarAction: () => Promise<ActionResult & Partial<CalendarSyncCounts>>
}

export function WeeklyPlanner({
    activityTypes,
    existingPlan,
    onClearAction,
    googleConnected,
    onSyncCalendarAction,
}: WeeklyPlannerProps) {
    const [schedule, setSchedule] = useState<PlannedSlot[]>(existingPlan)
    const [error, setError] = useState<string | null>(null)
    const [isPending, startTransition] = useTransition()

    const weekStart = startOfDay(new Date())

    // The server has no timezone of its own; let it know ours via a cookie so
    // Google Calendar sync reasons about the right local day/clock.
    useEffect(() => {
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
        document.cookie = `tz=${encodeURIComponent(timeZone)}; path=/; max-age=31536000; samesite=lax`
    }, [])

    const nameById = useMemo(() => {
        const map = new Map<string, string>()
        for (const a of activityTypes) map.set(a.id, a.name)
        return map
    }, [activityTypes])

    function handleClear() {
        setError(null)
        setSchedule([])
        startTransition(async () => {
            const res = await onClearAction()
            if (res?.error) setError(res.error)
        })
    }

    const days = Array.from({ length: 7 }, (_, offset) => {
        const date = addDays(weekStart, offset)
        const dateStr = format(date, 'yyyy-MM-dd')
        const daySlots = schedule
            .filter(s => s.date === dateStr)
            .sort((a, b) => (a.time ?? '').localeCompare(b.time ?? ''))
        return { date, dateStr, daySlots }
    })

    const hasSchedule = schedule.length > 0

    return (
        <div className="space-y-3">
            <div className="flex items-center justify-between">
                <h2 className="flex items-center gap-2 text-lg font-semibold">
                    <CalendarDays className="h-5 w-5" />
                    Next 7 days
                </h2>
                {hasSchedule && (
                    <Button
                        type="button"
                        variant="ghost"
                        className="h-11 text-muted-foreground"
                        onClick={handleClear}
                        disabled={isPending}
                    >
                        Clear
                    </Button>
                )}
            </div>

            {error && <p className="text-sm font-medium text-destructive">{error}</p>}

            {hasSchedule ? (
                <ul className="space-y-2">
                    {days.map(({ date, dateStr, daySlots }) => (
                        <li key={dateStr} className="rounded-md border p-3">
                            <p className="text-sm font-medium">{format(date, 'EEE, MMM d')}</p>
                            {daySlots.length > 0 ? (
                                <ul className="mt-1 space-y-1">
                                    {daySlots.map((slot, i) => (
                                        <PlanSlotRow
                                            key={slot.details?.id ?? `${slot.activityTypeId}-${i}`}
                                            slot={slot}
                                            activityName={nameById.get(slot.activityTypeId) ?? 'Unknown'}
                                        />
                                    ))}
                                </ul>
                            ) : (
                                <p className="mt-1 text-sm text-muted-foreground">Rest day</p>
                            )}
                        </li>
                    ))}
                </ul>
            ) : (
                <Card>
                    <CardContent className="py-8 text-center text-sm text-muted-foreground">
                        No plan yet. The Morning Coach plans your week each morning.
                    </CardContent>
                </Card>
            )}

            {googleConnected && hasSchedule && (
                <PushToGoogleButton onSyncCalendarAction={onSyncCalendarAction} />
            )}
        </div>
    )
}
