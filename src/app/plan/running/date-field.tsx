'use client'

import { useState } from 'react'
import { format, parseISO } from 'date-fns'
import { CalendarIcon } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Calendar } from '@/components/ui/calendar'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { cn } from '@/lib/utils'

/** A date from the popover calendar (running plan spec §9.2), as yyyy-MM-dd, from `min` to `max` inclusive. */
export function DateField({ label, value, onChange, min, max, openAt, error }: {
    label: string
    value: string | null
    onChange: (next: string | null) => void
    min: string
    max: string
    /** The month the calendar opens on while empty: the first allowed day's, or the last's. */
    openAt: 'start' | 'end'
    error?: string
}) {
    const [open, setOpen] = useState(false)
    const shown = value ? format(parseISO(value), 'EEE d MMM yyyy') : null
    return (
        <div className="space-y-1">
            <p className="text-sm font-medium">{label}</p>
            <Popover open={open} onOpenChange={setOpen}>
                <PopoverTrigger asChild>
                    <Button
                        type="button"
                        variant="outline"
                        aria-label={`${label}: ${shown ?? 'not set'}`}
                        aria-invalid={error ? true : undefined}
                        className={cn('h-11 w-full justify-start gap-2 font-normal', !value && 'text-muted-foreground')}
                    >
                        <CalendarIcon className="h-4 w-4" aria-hidden />
                        {shown ?? 'Pick a date'}
                    </Button>
                </PopoverTrigger>
                <PopoverContent className="w-auto p-0" align="start">
                    <Calendar
                        mode="single"
                        selected={value ? parseISO(value) : undefined}
                        defaultMonth={parseISO(value ?? (openAt === 'end' ? max : min))}
                        startMonth={parseISO(min)}
                        endMonth={parseISO(max)}
                        disabled={(date: Date) => {
                            const day = format(date, 'yyyy-MM-dd')
                            return day < min || day > max
                        }}
                        onSelect={(date?: Date) => {
                            onChange(date ? format(date, 'yyyy-MM-dd') : null)
                            setOpen(false)
                        }}
                    />
                </PopoverContent>
            </Popover>
            {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
    )
}
