'use client'

import { useEffect, useMemo, useState, useTransition } from 'react'
import { addDays, format, startOfDay } from 'date-fns'
import { Trash2, CalendarDays } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@/components/ui/select'
import {
    buildWeeklySchedule,
    validateRequests,
    MAX_WEEKLY_EFFORTS,
    type EffortRequest,
    type HistorySession,
    type PlannedSlot,
    type Timeframe,
} from '@/utils/planner/schedule'
import type { ActionResult } from './action-types'
import { GoogleCalendarCard } from './google-calendar-card'
import { PushToGoogleButton } from './push-to-google-button'

type ActivityType = { id: string; name: string }

interface WeeklyPlannerProps {
    activityTypes: ActivityType[]
    history: HistorySession[]
    existingPlan: PlannedSlot[]
    onSaveAction: (slots: PlannedSlot[]) => Promise<ActionResult>
    onClearAction: () => Promise<ActionResult>
    googleConnected: boolean
    timeframe: Timeframe
    onSaveTimeframeAction: (timeframe: Timeframe) => Promise<ActionResult>
    onPushToGoogleAction: (
        slots: PlannedSlot[],
    ) => Promise<ActionResult & { pushedCount?: number; skippedCount?: number }>
    onScheduleWithGoogleAction?: (
        efforts: EffortRequest[],
        start: 'today' | 'tomorrow',
    ) => Promise<ActionResult & { slots?: PlannedSlot[] }>
    onDisconnectGoogleAction?: () => Promise<ActionResult>
}

export function WeeklyPlanner({
    activityTypes,
    history,
    existingPlan,
    onSaveAction,
    onClearAction,
    googleConnected,
    timeframe,
    onSaveTimeframeAction,
    onPushToGoogleAction,
    onScheduleWithGoogleAction,
    onDisconnectGoogleAction,
}: WeeklyPlannerProps) {
    const [efforts, setEfforts] = useState<EffortRequest[]>([])
    const [activityId, setActivityId] = useState('')
    const [count, setCount] = useState(1)
    const [start, setStart] = useState<'today' | 'tomorrow'>('today')
    const [schedule, setSchedule] = useState<PlannedSlot[]>(existingPlan)
    const [error, setError] = useState<string | null>(null)
    const [isPending, startTransition] = useTransition()

    // The chosen first day of the plan (today or tomorrow), used both to build
    // the schedule and to frame the 7-day display window.
    const weekStart = start === 'tomorrow' ? addDays(startOfDay(new Date()), 1) : startOfDay(new Date())

    // The server has no timezone of its own; let it know ours via a cookie so
    // Google Calendar-aware scheduling reasons about the right local day/clock.
    useEffect(() => {
        const timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone
        document.cookie = `tz=${encodeURIComponent(timeZone)}; path=/; max-age=31536000; samesite=lax`
    }, [])

    const nameById = useMemo(() => {
        const map = new Map<string, string>()
        for (const a of activityTypes) map.set(a.id, a.name)
        return map
    }, [activityTypes])

    const totalEfforts = efforts.reduce((sum, e) => sum + e.count, 0)

    function addEffort() {
        setError(null)
        if (!activityId) {
            setError('Select an activity to add.')
            return
        }
        const addCount = Number.isFinite(count) && count > 0 ? Math.floor(count) : 1
        if (totalEfforts + addCount > MAX_WEEKLY_EFFORTS) {
            setError(`You can plan at most ${MAX_WEEKLY_EFFORTS} sessions for the week.`)
            return
        }
        setEfforts(prev => {
            const existing = prev.find(e => e.activityTypeId === activityId)
            if (existing) {
                return prev.map(e =>
                    e.activityTypeId === activityId ? { ...e, count: e.count + addCount } : e,
                )
            }
            return [...prev, { activityTypeId: activityId, count: addCount }]
        })
        setActivityId('')
        setCount(1)
    }

    function removeEffort(id: string) {
        setEfforts(prev => prev.filter(e => e.activityTypeId !== id))
        setError(null)
    }

    function handleSchedule() {
        setError(null)
        const result = validateRequests(efforts)
        if (!result.ok) {
            setError(result.error)
            return
        }

        if (googleConnected && onScheduleWithGoogleAction) {
            startTransition(async () => {
                const res = await onScheduleWithGoogleAction(efforts, start)
                if (res?.error) {
                    setError(res.error)
                    return
                }
                if (res?.slots) setSchedule(res.slots)
            })
            return
        }

        const slots = buildWeeklySchedule(efforts, history, weekStart)
        setSchedule(slots)
        startTransition(async () => {
            const res = await onSaveAction(slots)
            if (res?.error) setError(res.error)
        })
    }

    function handleClear() {
        setError(null)
        setSchedule([])
        setEfforts([])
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
        <div className="space-y-6">
            <GoogleCalendarCard
                googleConnected={googleConnected}
                timeframe={timeframe}
                onSaveTimeframeAction={onSaveTimeframeAction}
                onDisconnectGoogleAction={onDisconnectGoogleAction}
            />

            {/* Effort builder */}
            <Card>
                <CardHeader>
                    <CardTitle className="text-lg">Training efforts</CardTitle>
                </CardHeader>
                <CardContent className="space-y-4">
                    <div className="grid grid-cols-[1fr_auto] gap-3 items-end">
                        <div className="space-y-1.5">
                            <Label htmlFor="activity">Activity</Label>
                            <Select value={activityId} onValueChange={setActivityId}>
                                <SelectTrigger id="activity" className="h-11">
                                    <SelectValue placeholder="Select an activity" />
                                </SelectTrigger>
                                <SelectContent>
                                    {activityTypes.map(type => (
                                        <SelectItem key={type.id} value={type.id}>
                                            {type.name}
                                        </SelectItem>
                                    ))}
                                </SelectContent>
                            </Select>
                        </div>
                        <div className="space-y-1.5 w-20">
                            <Label htmlFor="count">Count</Label>
                            <Input
                                id="count"
                                type="number"
                                min={1}
                                max={MAX_WEEKLY_EFFORTS}
                                inputMode="numeric"
                                className="h-11"
                                value={count}
                                onChange={e => setCount(Number(e.target.value))}
                            />
                        </div>
                    </div>

                    <Button
                        type="button"
                        variant="outline"
                        className="w-full h-11"
                        onClick={addEffort}
                        disabled={activityTypes.length === 0}
                    >
                        Add effort
                    </Button>

                    {activityTypes.length === 0 && (
                        <p className="text-sm text-muted-foreground">
                            No activities yet. Log a session first to create activity types.
                        </p>
                    )}

                    {/* Efforts list */}
                    {efforts.length > 0 ? (
                        <ul className="space-y-2">
                            {efforts.map(effort => (
                                <li
                                    key={effort.activityTypeId}
                                    className="flex items-center justify-between rounded-md border px-3 py-2"
                                >
                                    <span className="font-medium">
                                        {nameById.get(effort.activityTypeId) ?? 'Unknown'}
                                    </span>
                                    <div className="flex items-center gap-3">
                                        <span className="text-sm text-muted-foreground">
                                            ×{effort.count}
                                        </span>
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="icon"
                                            className="h-11 w-11 text-muted-foreground"
                                            onClick={() => removeEffort(effort.activityTypeId)}
                                            aria-label={`Remove ${nameById.get(effort.activityTypeId) ?? 'effort'}`}
                                        >
                                            <Trash2 className="h-4 w-4" />
                                        </Button>
                                    </div>
                                </li>
                            ))}
                        </ul>
                    ) : (
                        <p className="text-sm text-muted-foreground">
                            Add the training efforts you want to fit into the next 7 days.
                        </p>
                    )}

                    <p className="text-xs text-muted-foreground">
                        {totalEfforts} / {MAX_WEEKLY_EFFORTS} sessions
                    </p>

                    {error && <p className="text-sm font-medium text-destructive">{error}</p>}

                    <div className="space-y-1.5">
                        <Label>Start the plan</Label>
                        <div className="grid grid-cols-2 gap-2">
                            <Button
                                type="button"
                                variant={start === 'today' ? 'default' : 'outline'}
                                aria-pressed={start === 'today'}
                                className="h-11"
                                onClick={() => setStart('today')}
                            >
                                Today
                            </Button>
                            <Button
                                type="button"
                                variant={start === 'tomorrow' ? 'default' : 'outline'}
                                aria-pressed={start === 'tomorrow'}
                                className="h-11"
                                onClick={() => setStart('tomorrow')}
                            >
                                Tomorrow
                            </Button>
                        </div>
                    </div>

                    <Button
                        type="button"
                        className="w-full h-11"
                        onClick={handleSchedule}
                        disabled={isPending || efforts.length === 0}
                    >
                        {isPending ? 'Scheduling…' : 'Schedule'}
                    </Button>
                </CardContent>
            </Card>

            {/* Schedule display */}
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

                {hasSchedule ? (
                    <ul className="space-y-2">
                        {days.map(({ date, dateStr, daySlots }) => (
                            <li key={dateStr} className="rounded-md border p-3">
                                <p className="text-sm font-medium">{format(date, 'EEE, MMM d')}</p>
                                {daySlots.length > 0 ? (
                                    <ul className="mt-1 space-y-1">
                                        {daySlots.map((slot, i) => (
                                            <li
                                                key={`${slot.activityTypeId}-${i}`}
                                                className="flex items-center justify-between text-sm"
                                            >
                                                <span>{nameById.get(slot.activityTypeId) ?? 'Unknown'}</span>
                                                {slot.unplaceable ? (
                                                    <span className="text-destructive">No free slot</span>
                                                ) : (
                                                    slot.time && (
                                                        <span className="text-muted-foreground">
                                                            {slot.time.slice(0, 5)}
                                                        </span>
                                                    )
                                                )}
                                            </li>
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
                            No plan yet. Add efforts above and tap Schedule.
                        </CardContent>
                    </Card>
                )}

                {googleConnected && hasSchedule && (
                    <PushToGoogleButton schedule={schedule} onPushToGoogleAction={onPushToGoogleAction} />
                )}
            </div>
        </div>
    )
}
