'use client'

import { Input } from '@/components/ui/input'
import type { TimeFields } from './form-values'

const PARTS = [
    { key: 'h', unit: 'h', name: 'hours' },
    { key: 'm', unit: 'min', name: 'minutes' },
    { key: 's', unit: 's', name: 'seconds' },
] as const

/** Three numeric boxes, h / min / s (running plan spec §9.2): 44 px tall, 16 px text so iOS does not zoom. */
export function TimeInputs({ label, value, onChange, error }: {
    label: string
    value: TimeFields
    onChange: (next: TimeFields) => void
    error?: string
}) {
    return (
        <fieldset className="space-y-1">
            <legend className="text-sm font-medium">{label}</legend>
            <div className="flex items-center gap-3">
                {PARTS.map(part => (
                    <span key={part.key} className="flex items-center gap-1 text-sm text-muted-foreground">
                        <Input
                            aria-label={`${label}, ${part.name}`}
                            inputMode="numeric"
                            maxLength={2}
                            value={value[part.key]}
                            onChange={e => onChange({ ...value, [part.key]: e.target.value })}
                            aria-invalid={error ? true : undefined}
                            className="h-11 w-14 text-center text-base"
                        />
                        {part.unit}
                    </span>
                ))}
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
        </fieldset>
    )
}
