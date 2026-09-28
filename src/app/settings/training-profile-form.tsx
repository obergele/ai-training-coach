'use client'

import { useActionState, useEffect, useState } from 'react'
import { Trash2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SubmitButton } from '@/components/submit-button'
import { WEEKDAY_LABELS, type Commitment, type TrainingProfile, type WeeklyTarget } from '@/utils/planner/profile'

export type TrainingProfileState = { error?: string; success?: boolean } | null

type ActivityType = { id: string; name: string }

interface TrainingProfileFormProps {
    activityTypes: ActivityType[]
    initial: TrainingProfile
    onSubmitAction: (state: TrainingProfileState, formData: FormData) => Promise<TrainingProfileState>
}

const SELECT_CLASS = 'h-11 w-full rounded-md border border-input bg-background px-3 text-sm'

function timeZoneOptions(current: string): string[] {
    const zones = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : []
    return zones.includes(current) ? zones : [current, ...zones]
}

export function TrainingProfileForm({ activityTypes, initial, onSubmitAction }: TrainingProfileFormProps) {
    const [state, formAction] = useActionState(onSubmitAction, null)
    const [timezone, setTimezone] = useState(initial.timezone)
    const [targets, setTargets] = useState<WeeklyTarget[]>(initial.weekly_targets)
    const [commitments, setCommitments] = useState<Commitment[]>(initial.commitments)
    const firstType = activityTypes[0]?.id ?? ''
    const hasActivityTypes = activityTypes.length > 0

    // A profile never saved carries the column default 'UTC'; propose the
    // phone's own zone instead, once, on the client. Read after mount, not
    // during render: the server and the client can disagree about the local
    // zone, so doing this in the initializer would be a hydration mismatch.
    useEffect(() => {
        if (initial.timezone === 'UTC') {
            const local = Intl.DateTimeFormat().resolvedOptions().timeZone
            /* eslint-disable-next-line react-hooks/set-state-in-effect */
            if (local) setTimezone(local)
        }
    }, [initial.timezone])

    function updateTarget(index: number, patch: Partial<WeeklyTarget>) {
        setTargets(list => list.map((row, i) => (i === index ? { ...row, ...patch } : row)))
    }
    function updateCommitment(index: number, patch: Partial<Commitment>) {
        setCommitments(list => list.map((row, i) => (i === index ? { ...row, ...patch } : row)))
    }

    return (
        <form action={formAction} className="grid gap-5">
            <div className="grid gap-2">
                <Label htmlFor="timezone">Timezone</Label>
                <select id="timezone" name="timezone" className={SELECT_CLASS} value={timezone} onChange={e => setTimezone(e.target.value)}>
                    {timeZoneOptions(timezone).map(zone => <option key={zone} value={zone}>{zone}</option>)}
                </select>
            </div>

            <div className="grid gap-2">
                <Label htmlFor="coach_notes">Coach notes</Label>
                <textarea
                    id="coach_notes"
                    name="coach_notes"
                    rows={4}
                    maxLength={4000}
                    defaultValue={initial.coach_notes}
                    className="min-h-[88px] w-full rounded-md border border-input bg-background px-3 py-2 text-sm"
                    placeholder="3 runs a week: one short easy, one interval, one long easy. At least one gym."
                />
                <p className="text-sm text-muted-foreground">The coach reads this word for word every morning.</p>
            </div>

            {!hasActivityTypes && (
                <p className="text-sm text-muted-foreground">Add an activity type on the Log page first.</p>
            )}

            <div className="grid gap-2" data-testid="targets">
                <Label>Weekly targets</Label>
                {targets.map((row, index) => (
                    <div key={index} role="row" className="grid grid-cols-[1fr_5rem_2.75rem] items-end gap-2">
                        <div className="grid gap-1">
                            <Label htmlFor={`target-type-${index}`} className="text-xs">Activity</Label>
                            <select id={`target-type-${index}`} className={SELECT_CLASS} value={row.activity_type_id}
                                onChange={e => updateTarget(index, { activity_type_id: e.target.value })}>
                                {activityTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                            </select>
                        </div>
                        <div className="grid gap-1">
                            <Label htmlFor={`target-count-${index}`} className="text-xs">Per week</Label>
                            <Input id={`target-count-${index}`} type="number" min={0} max={7} className="h-11" value={row.per_week}
                                onChange={e => updateTarget(index, { per_week: Number(e.target.value) })} />
                        </div>
                        <Button type="button" variant="ghost" size="icon" className="h-11 w-11" aria-label="Remove target"
                            onClick={() => setTargets(list => list.filter((_, i) => i !== index))}>
                            <Trash2 className="h-4 w-4" />
                        </Button>
                    </div>
                ))}
                <Button type="button" variant="outline" className="h-11" disabled={!hasActivityTypes} onClick={() => setTargets(list => [...list, { activity_type_id: firstType, per_week: 1 }])}>
                    Add target
                </Button>
            </div>

            <div className="grid gap-2" data-testid="commitments">
                <Label>Fixed commitments</Label>
                {commitments.map((row, index) => (
                    <div key={index} role="row" className="grid gap-2 rounded-md border p-3">
                        <div className="grid gap-1">
                            <Label htmlFor={`commit-label-${index}`} className="text-xs">Label</Label>
                            <Input id={`commit-label-${index}`} className="h-11" maxLength={60} value={row.label}
                                onChange={e => updateCommitment(index, { label: e.target.value })} />
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-type-${index}`} className="text-xs">Activity</Label>
                                <select id={`commit-type-${index}`} className={SELECT_CLASS} value={row.activity_type_id}
                                    onChange={e => updateCommitment(index, { activity_type_id: e.target.value })}>
                                    {activityTypes.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                                </select>
                            </div>
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-day-${index}`} className="text-xs">Weekday</Label>
                                <select id={`commit-day-${index}`} className={SELECT_CLASS} value={row.weekday}
                                    onChange={e => updateCommitment(index, { weekday: Number(e.target.value) })}>
                                    {WEEKDAY_LABELS.map((label, day) => <option key={day} value={day}>{label}</option>)}
                                </select>
                            </div>
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-start-${index}`} className="text-xs">Start</Label>
                                <Input id={`commit-start-${index}`} type="time" className="h-11" value={row.start_time}
                                    onChange={e => updateCommitment(index, { start_time: e.target.value })} />
                            </div>
                            <div className="grid gap-1">
                                <Label htmlFor={`commit-minutes-${index}`} className="text-xs">Minutes</Label>
                                <Input id={`commit-minutes-${index}`} type="number" min={15} max={300} step={15} className="h-11" value={row.duration_minutes}
                                    onChange={e => updateCommitment(index, { duration_minutes: Number(e.target.value) })} />
                            </div>
                        </div>
                        <Button type="button" variant="ghost" className="h-11 justify-start text-muted-foreground" aria-label="Remove commitment"
                            onClick={() => setCommitments(list => list.filter((_, i) => i !== index))}>
                            <Trash2 className="mr-2 h-4 w-4" /> Remove
                        </Button>
                    </div>
                ))}
                <Button type="button" variant="outline" className="h-11" disabled={!hasActivityTypes}
                    onClick={() => setCommitments(list => [...list, { activity_type_id: firstType, weekday: 2, start_time: '18:00', duration_minutes: 90, label: '' }])}>
                    Add commitment
                </Button>
            </div>

            <input type="hidden" name="weekly_targets" value={JSON.stringify(targets)} />
            <input type="hidden" name="commitments" value={JSON.stringify(commitments)} />

            {state?.error && <p className="text-sm font-medium text-red-500">{state.error}</p>}
            {state?.success && <p className="text-sm font-medium text-green-500">Saved</p>}

            <SubmitButton className="h-11 w-full" pendingText="Saving...">
                Save profile
            </SubmitButton>
        </form>
    )
}
