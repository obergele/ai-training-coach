'use client'

import { useState, useTransition } from 'react'
import { CalendarPlus } from 'lucide-react'
import { Button } from '@/components/ui/button'
import type { CalendarSyncCounts } from '@/utils/planner/calendar-sync'
import type { ActionResult } from './action-types'

interface PushToGoogleButtonProps {
    onSyncCalendarAction: () => Promise<ActionResult & Partial<CalendarSyncCounts>>
}

function plural(n: number, word: string): string {
    return `${n} ${word}${n === 1 ? '' : 's'}`
}

export function PushToGoogleButton({ onSyncCalendarAction }: PushToGoogleButtonProps) {
    const [isPending, startTransition] = useTransition()
    const [error, setError] = useState<string | null>(null)
    const [message, setMessage] = useState<string | null>(null)

    function handleSync() {
        setError(null)
        setMessage(null)
        startTransition(async () => {
            const res = await onSyncCalendarAction()
            if (res?.error) {
                setError(res.error)
                return
            }
            const inserted = res?.inserted ?? 0
            const updated = res?.updated ?? 0
            const deleted = res?.deleted ?? 0
            const skipped = res?.skipped ?? 0
            if (inserted + updated + deleted + skipped === 0) {
                setMessage('Google Calendar is already up to date.')
                return
            }
            const done = [
                inserted > 0 ? `${plural(inserted, 'event')} added` : null,
                updated > 0 ? `${updated} changed` : null,
                deleted > 0 ? `${deleted} removed` : null,
            ].filter(Boolean)
            let text = done.length > 0 ? `Google Calendar updated: ${done.join(', ')}.` : ''
            if (skipped > 0) {
                text += `${text ? ' ' : ''}${plural(skipped, 'session')} skipped because ${skipped === 1 ? 'it conflicts with an existing event or has' : 'they conflict with an existing event or have'} no time.`
            }
            setMessage(text)
        })
    }

    return (
        <div className="space-y-2">
            {error && <p className="text-sm font-medium text-destructive">{error}</p>}
            {message && !error && <p className="text-sm text-muted-foreground">{message}</p>}
            <Button type="button" className="w-full h-11" onClick={handleSync} disabled={isPending}>
                <CalendarPlus className="h-4 w-4" />
                {isPending ? 'Updating…' : 'Add to Google Calendar'}
            </Button>
        </div>
    )
}
