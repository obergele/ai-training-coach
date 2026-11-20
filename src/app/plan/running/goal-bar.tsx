'use client'

import { useState, useTransition } from 'react'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { SegmentedControl } from '@/components/segmented-control'
import { cn } from '@/lib/utils'
import { addDays } from '@/utils/running/plan/season'
import type { ManualResult, RaceDistance } from '@/utils/running/plan/types'
import type { RunningView } from '@/utils/running/tab/view'
import type { RunningActionResult } from './action-types'
import { DateField } from './date-field'
import { EMPTY_RESULT, EMPTY_TIME, fromSeconds, toResult, toSeconds, type ResultFields, type TimeFields } from './form-values'
import { ResultFieldset } from './result-fieldset'
import { RACE_DAY_MAX_DAYS, fieldErrors, goalSchema, maintenanceSchema, type GoalPayload, type MaintenancePayload } from './schemas'
import { TimeInputs } from './time-inputs'

const DISTANCES: readonly { value: RaceDistance; label: string }[] = [
    { value: '5k', label: '5K' },
    { value: '10k', label: '10K' },
    { value: 'half', label: 'Half' },
]
const NEEDS_RESULT_HINT = "Enter a recent result: there's no Garmin race prediction to start from."

type GoalBarProps = {
    today: string
    plan: RunningView['plan']
    /** No plan and no race prediction: the result is required (§9.2 empty states). */
    needsResult: boolean
    onSaveGoalAction: (payload: GoalPayload) => Promise<RunningActionResult>
    onStartMaintenanceAction: (payload: MaintenancePayload) => Promise<RunningActionResult>
}

/**
 * The goal bar (running plan spec §9.2 item 1): distance, goal time and race
 * day, then Save goal; or No race (Start maintenance plan before any plan
 * exists). It validates with the action's own schema first (B13); the action
 * validates again.
 */
export function GoalBar({ today, plan, needsResult, onSaveGoalAction, onStartMaintenanceAction }: GoalBarProps) {
    const [distance, setDistance] = useState<RaceDistance>(plan?.distance ?? 'half')
    const [time, setTime] = useState<TimeFields>(plan?.goal_seconds ? fromSeconds(plan.goal_seconds) : EMPTY_TIME)
    const [raceDate, setRaceDate] = useState<string | null>(plan?.race_date ?? null)
    const [result, setResult] = useState<ResultFields>(EMPTY_RESULT)
    const [errors, setErrors] = useState<Record<string, string>>({})
    const [outcome, setOutcome] = useState<{ text: string; ok: boolean } | null>(null)
    const [isPending, startTransition] = useTransition()

    /** The result to send: only when it is required, and then it must be there. Undefined means refused. */
    function requiredResult(): ManualResult | null | undefined {
        if (!needsResult) return null
        const value = toResult(result)
        if (value === null) {
            setErrors({ 'result.seconds': NEEDS_RESULT_HINT })
            return undefined
        }
        return value
    }

    function finish(res: RunningActionResult, done: string) {
        setOutcome('error' in res ? { text: res.error, ok: false } : { text: res.warning ?? done, ok: true })
    }

    function saveGoal() {
        setOutcome(null)
        const resultValue = requiredResult()
        if (resultValue === undefined) return
        const parsed = goalSchema(today).safeParse({ distance, goal_seconds: toSeconds(time), race_date: raceDate ?? '', result: resultValue })
        if (!parsed.success) {
            setErrors(fieldErrors(parsed.error))
            return
        }
        setErrors({})
        startTransition(async () => finish(await onSaveGoalAction(parsed.data), 'Goal saved. Your plan is updated.'))
    }

    function startMaintenance() {
        setOutcome(null)
        const resultValue = requiredResult()
        if (resultValue === undefined) return
        const parsed = maintenanceSchema(today).safeParse({ result: resultValue })
        if (!parsed.success) {
            setErrors(fieldErrors(parsed.error))
            return
        }
        setErrors({})
        startTransition(async () => finish(await onStartMaintenanceAction(parsed.data), 'Maintenance plan started.'))
    }

    return (
        <Card>
            <CardHeader className="pb-2">
                <CardTitle className="text-lg">Goal</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
                <div className="space-y-1">
                    <p className="text-sm font-medium">Distance</p>
                    <SegmentedControl label="Race distance" options={DISTANCES} value={distance} onChange={setDistance} />
                </div>
                <TimeInputs label="Goal time" value={time} onChange={setTime} error={errors.goal_seconds} />
                <DateField
                    label="Race day"
                    value={raceDate}
                    onChange={setRaceDate}
                    min={addDays(today, 1)}
                    max={addDays(today, RACE_DAY_MAX_DAYS)}
                    openAt="start"
                    error={errors.race_date}
                />
                {needsResult && <ResultFieldset value={result} onChange={setResult} today={today} errors={errors} required />}
                <div className="grid gap-2 sm:grid-cols-2">
                    <Button type="button" className="h-11" onClick={saveGoal} disabled={isPending}>
                        {isPending ? 'Saving…' : 'Save goal'}
                    </Button>
                    {plan?.kind !== 'maintenance' && (
                        <Button type="button" variant="outline" className="h-11" onClick={startMaintenance} disabled={isPending}>
                            {plan ? 'No race' : 'Start maintenance plan'}
                        </Button>
                    )}
                </div>
                {outcome && (
                    <p role="status" className={cn('text-sm', outcome.ok ? 'text-muted-foreground' : 'font-medium text-destructive')}>
                        {outcome.text}
                    </p>
                )}
            </CardContent>
        </Card>
    )
}
