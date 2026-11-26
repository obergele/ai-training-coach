'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { beltStatusText, type BeltView } from '@/utils/running/belt/view'
import { formatPace } from '@/utils/running/tab/format'
import { BELT_SAVE_FAILED, type BeltActionResult } from './action-types'
import { beltSpeedsSchema, parseSpeed, type BeltPayload } from './schemas'

/** The pace a typed belt speed works out to, or nothing while it is not a usable speed. */
function paceOf(text: string): string | null {
    const kmh = parseSpeed(text)
    return kmh !== null && kmh > 0 ? formatPace(3600 / kmh) : null
}

/**
 * Belt speeds (treadmill belt speeds spec §4): one km/h per workout step, as
 * the treadmill showed it, for a treadmill run whose day has come. Saving
 * applies the speeds at once when the run is already in; the outcome shows
 * here, and the page refreshes behind it.
 */
export function BeltSpeedsDialog({ workoutId, title, belt, onSaveBeltSpeedsAction }: {
    workoutId: string
    title: string
    belt: BeltView
    onSaveBeltSpeedsAction: (payload: BeltPayload) => Promise<BeltActionResult>
}) {
    const [open, setOpen] = useState(false)
    const [speeds, setSpeeds] = useState<string[]>(belt.rows.map(r => r.speed))
    const [errors, setErrors] = useState<Record<number, string>>({})
    const [failure, setFailure] = useState<string | null>(null)
    const [outcome, setOutcome] = useState<string | null>(null)
    const [isPending, startTransition] = useTransition()

    /** Opens on the saved speeds: a dismissed draft does not come back, and the saved entry's status shows. */
    function openDialog() {
        setSpeeds(belt.rows.map(r => r.speed))
        setErrors({})
        setFailure(null)
        setOutcome(belt.statusText)
        setOpen(true)
    }

    function save() {
        setFailure(null)
        setOutcome(null)
        const parsed = beltSpeedsSchema.safeParse({ workout_id: workoutId, speeds: speeds.map(parseSpeed) })
        if (!parsed.success) {
            const next: Record<number, string> = {}
            for (const issue of parsed.error.issues) {
                const row = issue.path[1]
                if (typeof row === 'number' && next[row] === undefined) next[row] = issue.message
            }
            setErrors(next)
            return
        }
        setErrors({})
        startTransition(async () => {
            let res: BeltActionResult
            try {
                res = await onSaveBeltSpeedsAction(parsed.data)
            } catch {
                // A dropped connection or a stale action after a deploy: a failed save, never Next's error screen.
                res = { error: BELT_SAVE_FAILED }
            }
            if ('error' in res) {
                setFailure(res.error)
                return
            }
            setOutcome(beltStatusText(res.status, res.message))
        })
    }

    return (
        <>
            <Button type="button" variant="outline" className="h-11 w-full" onClick={openDialog}>
                Belt speeds
            </Button>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent className="max-h-[100dvh] overflow-y-auto">
                    <DialogTitle>Belt speeds</DialogTitle>
                    <DialogDescription>
                        {title}: the speed the treadmill showed for each step. If you changed speed during a step, enter the average.
                    </DialogDescription>
                    <div className="mt-4 space-y-3">
                        {belt.rows.map((row, i) => {
                            const id = `belt-${workoutId}-${i}`
                            const pace = paceOf(speeds[i])
                            return (
                                <div key={id} className="space-y-1">
                                    <Label htmlFor={id} className="flex justify-between gap-2">
                                        <span>{row.label}</span>
                                        <span className="font-normal text-muted-foreground">{row.amount}</span>
                                    </Label>
                                    <div className="flex items-center gap-3">
                                        <Input
                                            id={id}
                                            inputMode="decimal"
                                            value={speeds[i]}
                                            onChange={e => setSpeeds(speeds.map((s, j) => (j === i ? e.target.value : s)))}
                                            aria-invalid={errors[i] ? true : undefined}
                                            aria-describedby={errors[i] ? `${id}-error` : undefined}
                                            className="h-11 w-28 text-base"
                                        />
                                        <span className="text-sm text-muted-foreground">{pace ? `km/h · ${pace}` : 'km/h'}</span>
                                    </div>
                                    {errors[i] && <p id={`${id}-error`} className="text-sm text-destructive">{errors[i]}</p>}
                                </div>
                            )
                        })}
                        {belt.note && <p className="text-sm text-muted-foreground">{belt.note}</p>}
                        <div>
                            <Button type="button" className="h-11 w-full" onClick={save} disabled={isPending}>
                                {isPending ? 'Saving…' : 'Save'}
                            </Button>
                            <p role="status" className="mt-4 text-sm empty:mt-0">{outcome}</p>
                            <p role="alert" className="mt-4 text-sm font-medium text-destructive empty:mt-0">{failure}</p>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}
