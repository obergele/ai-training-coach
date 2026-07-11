'use client'

import { useState, useTransition } from 'react'
import { CalendarPlus, CalendarCheck } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import type { Timeframe } from '@/utils/planner/schedule'
import type { ActionResult } from './action-types'

interface GoogleCalendarCardProps {
    googleConnected: boolean
    timeframe: Timeframe
    onSaveTimeframeAction: (timeframe: Timeframe) => Promise<ActionResult>
    onDisconnectGoogleAction?: () => Promise<ActionResult>
}

export function GoogleCalendarCard({
    googleConnected,
    timeframe,
    onSaveTimeframeAction,
    onDisconnectGoogleAction,
}: GoogleCalendarCardProps) {
    const [isPending, startTransition] = useTransition()
    const [timeframeDraft, setTimeframeDraft] = useState<Timeframe>(timeframe)
    const [timeframeError, setTimeframeError] = useState<string | null>(null)
    const [timeframeSaved, setTimeframeSaved] = useState(false)
    const [disconnectError, setDisconnectError] = useState<string | null>(null)

    function handleSaveTimeframe() {
        setTimeframeError(null)
        setTimeframeSaved(false)
        if (timeframeDraft.endTime <= timeframeDraft.startTime) {
            setTimeframeError('End time must be after start time.')
            return
        }
        startTransition(async () => {
            const res = await onSaveTimeframeAction(timeframeDraft)
            if (res?.error) {
                setTimeframeError(res.error)
                return
            }
            setTimeframeSaved(true)
        })
    }

    function handleDisconnectGoogle() {
        if (!onDisconnectGoogleAction) return
        setDisconnectError(null)
        startTransition(async () => {
            const res = await onDisconnectGoogleAction()
            if (res?.error) setDisconnectError(res.error)
        })
    }

    if (!googleConnected) {
        return (
            <div className="flex items-center justify-between gap-3 rounded-md border px-3 py-2.5">
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                    <CalendarPlus className="h-4 w-4 shrink-0" />
                    Connect Google Calendar to plan around your events.
                </p>
                <Button asChild size="sm" className="h-11 shrink-0">
                    <a href="/api/google/connect" aria-label="Connect Google Calendar">
                        Connect
                    </a>
                </Button>
            </div>
        )
    }

    return (
        <Card>
            <CardHeader>
                <CardTitle className="text-lg">Google Calendar</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="flex items-center justify-between">
                    <p className="flex items-center gap-2 text-sm font-medium">
                        <CalendarCheck className="h-4 w-4 text-primary" />
                        Google Calendar connected
                    </p>
                    {onDisconnectGoogleAction && (
                        <Button
                            type="button"
                            variant="ghost"
                            className="h-11 text-muted-foreground"
                            onClick={handleDisconnectGoogle}
                            disabled={isPending}
                        >
                            Disconnect
                        </Button>
                    )}
                </div>

                {disconnectError && (
                    <p className="text-sm font-medium text-destructive">{disconnectError}</p>
                )}

                <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1.5">
                        <Label htmlFor="timeframe-start">Start time</Label>
                        <Input
                            id="timeframe-start"
                            type="time"
                            className="h-11"
                            value={timeframeDraft.startTime}
                            onChange={e => setTimeframeDraft(d => ({ ...d, startTime: e.target.value }))}
                        />
                    </div>
                    <div className="space-y-1.5">
                        <Label htmlFor="timeframe-end">End time</Label>
                        <Input
                            id="timeframe-end"
                            type="time"
                            className="h-11"
                            value={timeframeDraft.endTime}
                            onChange={e => setTimeframeDraft(d => ({ ...d, endTime: e.target.value }))}
                        />
                    </div>
                </div>

                {timeframeError && <p className="text-sm font-medium text-destructive">{timeframeError}</p>}
                {timeframeSaved && !timeframeError && (
                    <p className="text-sm text-muted-foreground">Timeframe saved.</p>
                )}

                <Button
                    type="button"
                    variant="outline"
                    className="w-full h-11"
                    onClick={handleSaveTimeframe}
                    disabled={isPending}
                >
                    Save timeframe
                </Button>
            </CardContent>
        </Card>
    )
}
