'use client'

import { useState, useTransition } from 'react'
import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { PlannedSlot } from '@/utils/planner/schedule'
import type { ActionResult } from './action-types'

interface PushToGoogleButtonProps {
    schedule: PlannedSlot[]
    onPushToGoogleAction: (
        slots: PlannedSlot[],
    ) => Promise<ActionResult & { pushedCount?: number; skippedCount?: number }>
}

export function PushToGoogleButton({ schedule, onPushToGoogleAction }: PushToGoogleButtonProps) {
    const [isPending, startTransition] = useTransition()
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)

    function handlePush() {
        setError(null)
        setMessage(null)
        startTransition(async () => {
            const res = await onPushToGoogleAction(schedule)
            if (res?.error) {
                setError(res.error)
                return
            }
            const pushed = res?.pushedCount ?? 0
            const skipped = res?.skippedCount ?? 0
            if (pushed === 0 && skipped === 0) {
                setMessage('All sessions were already added to Google Calendar.')
                return
            }
            let text = `Added ${pushed} event${pushed === 1 ? '' : 's'} to Google Calendar.`
            if (skipped > 0) {
                text += ` ${skipped} session${skipped === 1 ? '' : 's'} skipped because they conflict with an existing event.`
            }
            setMessage(text)
        })
    }

    return (
        <div className="space-y-2">
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
            {message && !error && <p className="text-sm text-muted-foreground">{message}</p>}
            <Button type="button" className="w-full h-11" onClick={handlePush} disabled={isPending}>
                <CalendarPlus className="h-4 w-4" />
                {isPending ? 'Adding…' : 'Add to Google Calendar'}
            </Button>
        </div>
    )
}
