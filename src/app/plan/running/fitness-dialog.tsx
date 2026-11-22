'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { FormView } from '@/utils/running/tab/view'
import { OutcomeStatus, type Outcome } from '../outcome-status'
import { RUNNING_SAVE_FAILED, type RunningActionResult } from './action-types'
import { fromHr, fromResult, toHr, toResult, type HrFields, type ResultFields } from './form-values'
import { ResultFieldset } from './result-fieldset'
import { fieldErrors, fitnessSchema, type FitnessPayload } from './schemas'

const HR_ROWS = [
    { key: 'max', id: 'hr-max', label: 'Max HR', error: 'max_hr' },
    { key: 'rest', id: 'hr-rest', label: 'Resting HR', error: 'rest_hr' },
    { key: 'lthr', id: 'hr-lthr', label: 'LTHR', error: 'lthr' },
] as const

const hrFieldsOf = (form: FormView): HrFields => ({ max: fromHr(form.hr.max), rest: fromHr(form.hr.rest), lthr: fromHr(form.hr.lthr) })

const SAVED: Outcome = { ok: true, text: 'Fitness inputs saved. Your plan is updated.' }

/**
 * Edit fitness inputs (running plan spec §9.2): a recent result and the three
 * HR values, Garmin's and the resting median as placeholders. A box left
 * empty hands that value back to Garmin (B9). Saving regenerates the plan.
 */
export function FitnessDialog({ today, form, onSaveFitnessAction }: {
    today: string
    form: FormView
    onSaveFitnessAction: (payload: FitnessPayload) => Promise<RunningActionResult>
}) {
    const [open, setOpen] = useState(false)
    const [result, setResult] = useState<ResultFields>(fromResult(form.result))
    const [hr, setHr] = useState<HrFields>(hrFieldsOf(form))
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [failure, setFailure] = useState<string | null>(null)
    const [saved, setSaved] = useState(false)
    const [isPending, startTransition] = useTransition()

    function placeholder(key: keyof HrFields): string | undefined {
        const value = form.placeholders[key]
        if (value === null) return undefined
        return key === 'rest' ? `${value} (last 7 days)` : `${value} from Garmin`
    }

    /** Opens on the saved values: an outside change shows, and a dismissed draft or an old error does not come back. */
    function openDialog() {
        setResult(fromResult(form.result))
        setHr(hrFieldsOf(form))
        setErrors({})
        setFailure(null)
        setSaved(false)
        setOpen(true)
    }

    function save() {
        setFailure(null)
        const parsed = fitnessSchema(today).safeParse({
            result: toResult(result), max_hr: toHr(hr.max), rest_hr: toHr(hr.rest), lthr: toHr(hr.lthr),
        })
        if (!parsed.success) {
            setErrors(fieldErrors(parsed.error))
            return
        }
        setErrors({})
        startTransition(async () => {
            let res: RunningActionResult
            try {
                res = await onSaveFitnessAction(parsed.data)
            } catch {
                // A dropped connection or a stale action after a deploy: a failed save, never Next's error screen.
                res = { error: RUNNING_SAVE_FAILED }
            }
            if ('error' in res) {
                setFailure(res.error)
                return
            }
            setSaved(true)
            setOpen(false)
        })
    }

    return (
        <>
            <div>
                <Button type="button" variant="outline" className="h-11 w-full" onClick={openDialog}>
                    Edit fitness inputs
                </Button>
                <OutcomeStatus outcome={saved ? SAVED : null} className="mt-3" />
            </div>
            <Dialog open={open} onOpenChange={setOpen}>
                <DialogContent>
                    <DialogTitle>Fitness inputs</DialogTitle>
                    <DialogDescription>
                        A recent result sets your training paces. Heart-rate values steer easy runs and the 3×10 and 4×4 sessions.
                    </DialogDescription>
                    <div className="mt-4 space-y-4">
                        <ResultFieldset value={result} onChange={setResult} today={today} errors={errors} required={false} />
                        <p className="text-xs text-muted-foreground">
                            A result older than 8 weeks is kept, but the plan then starts from Garmin&apos;s race prediction.
                        </p>
                        {HR_ROWS.map(row => (
                            <div key={row.key} className="space-y-1">
                                <Label htmlFor={row.id}>{row.label}</Label>
                                <Input
                                    id={row.id}
                                    inputMode="numeric"
                                    value={hr[row.key]}
                                    placeholder={placeholder(row.key)}
                                    onChange={e => setHr({ ...hr, [row.key]: e.target.value })}
                                    aria-invalid={errors[row.error] ? true : undefined}
                                    className="h-11 text-base"
                                />
                                {errors[row.error] && <p className="text-sm text-destructive">{errors[row.error]}</p>}
                            </div>
                        ))}
                        <div>
                            <Button type="button" className="h-11 w-full" onClick={save} disabled={isPending}>
                                {isPending ? 'Saving…' : 'Save'}
                            </Button>
                            <p role="alert" className="mt-4 text-sm font-medium text-destructive empty:mt-0">{failure}</p>
                        </div>
                    </div>
                </DialogContent>
            </Dialog>
        </>
    )
}
