'use client'

import { useState, useTransition } from 'react'
import { Label } from '@/components/ui/label'
import { Switch } from '@/components/ui/switch'
import { RUNNING_SAVE_FAILED, type RunningActionResult } from './action-types'
import type { WatchPayload } from './schemas'

/**
 * Send runs to my watch (running plan spec §9.2 item 2, §10.4; Wave 4 W11).
 * The switch shows its new state at once and reverts if the save is refused.
 * The whole row is its label, at least 44 px tall. Its two message regions are
 * always mounted, and only their text changes, so a screen reader announces them
 * (Wave 5 V7). It is not keyed on the
 * saved value: the save's revalidation would remount it and drop the warning
 * it just showed, and it is the only writer of send_to_watch.
 */
export function WatchSwitch({ on, onSetAction }: { on: boolean; onSetAction: (payload: WatchPayload) => Promise<RunningActionResult> }) {
    const [checked, setChecked] = useState(on)
    const [pending, startTransition] = useTransition()
    const [message, setMessage] = useState<{ tone: 'warning' | 'error'; text: string } | null>(null)

    const change = (next: boolean) => {
        setChecked(next)
        setMessage(null)
        startTransition(async () => {
            let result: RunningActionResult
            try {
                result = await onSetAction({ on: next })
            } catch {
                result = { error: RUNNING_SAVE_FAILED }
            }
            if ('error' in result) {
                setChecked(!next)
                setMessage({ tone: 'error', text: result.error })
            } else if (result.warning) {
                setMessage({ tone: 'warning', text: result.warning })
            }
        })
    }

    return (
        <div className="space-y-1 border-t pt-3">
            <Label htmlFor="send-to-watch" className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-normal leading-normal">
                <span>Send runs to my watch</span>
                <Switch id="send-to-watch" checked={checked} onCheckedChange={change} disabled={pending} aria-describedby="send-to-watch-help" />
            </Label>
            <p id="send-to-watch-help" className="text-xs text-muted-foreground">
                Your next seven days of runs go to Garmin Connect as structured workouts. Sync your watch to get them.
            </p>
            {/* V7: both regions are always mounted, and only their text changes, so a screen reader announces it. */}
            <div className="text-sm">
                <p role="status">{message?.tone === 'warning' ? message.text : null}</p>
                <p role="alert" className="text-destructive">{message?.tone === 'error' ? message.text : null}</p>
            </div>
        </div>
    )
}
