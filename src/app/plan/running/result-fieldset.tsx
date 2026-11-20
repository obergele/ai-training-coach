'use client'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { SegmentedControl } from '@/components/segmented-control'
import { addDays } from '@/utils/running/plan/season'
import { DateField } from './date-field'
import type { ResultChoice, ResultFields } from './form-values'
import { RESULT_MAX_AGE_DAYS } from './schemas'
import { TimeInputs } from './time-inputs'

const OPTIONS: readonly { value: ResultChoice; label: string }[] = [
    { value: '5k', label: '5K' },
    { value: '10k', label: '10K' },
    { value: 'half', label: 'Half' },
    { value: 'other', label: 'Other' },
]

/** A recent result (running plan spec §9.2): a distance, the time and the date within the past year. */
export function ResultFieldset({ value, onChange, today, errors, required }: {
    value: ResultFields
    onChange: (next: ResultFields) => void
    today: string
    /** Keyed 'result.distance_m', 'result.seconds', 'result.date'. */
    errors: Record<string, string>
    required: boolean
}) {
    return (
        <fieldset className="space-y-3 rounded-lg border p-3">
            <legend className="px-1 text-sm font-medium">{required ? 'Recent result' : 'Recent result (optional)'}</legend>
            <SegmentedControl label="Result distance" options={OPTIONS} value={value.distance} onChange={distance => onChange({ ...value, distance })} />
            {value.distance === 'other' && (
                <div className="space-y-1">
                    <Label htmlFor="result-km">Distance (km)</Label>
                    <Input id="result-km" inputMode="decimal" value={value.km} onChange={e => onChange({ ...value, km: e.target.value })} className="h-11 text-base" />
                    {errors['result.distance_m'] && <p className="text-sm text-destructive">{errors['result.distance_m']}</p>}
                </div>
            )}
            <TimeInputs label="Result time" value={value.time} onChange={time => onChange({ ...value, time })} error={errors['result.seconds']} />
            <DateField
                label="Result date"
                value={value.date}
                onChange={date => onChange({ ...value, date })}
                min={addDays(today, -RESULT_MAX_AGE_DAYS)}
                max={today}
                openAt="end"
                error={errors['result.date']}
            />
        </fieldset>
    )
}
