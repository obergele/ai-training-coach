import { cn } from '@/lib/utils'

interface SegmentedControlProps<T extends string> {
    /** Names the group for screen readers. */
    label: string
    options: readonly { value: T; label: string }[]
    value: T
    onChange: (value: T) => void
}

/** A row of equal-width toggle buttons, exactly one pressed. Each is 44 px tall. */
export function SegmentedControl<T extends string>({ label, options, value, onChange }: SegmentedControlProps<T>) {
    return (
        // Styled as the app's TabsList / TabsTrigger, so a pressed button reads
        // the same as an active tab in both themes.
        <div role="group" aria-label={label} className="grid auto-cols-fr grid-flow-col gap-1 rounded-lg bg-muted p-1">
            {options.map((option) => {
                const selected = option.value === value
                return (
                    <button
                        key={option.value}
                        type="button"
                        aria-pressed={selected}
                        onClick={() => onChange(option.value)}
                        className={cn(
                            'min-h-11 rounded-md border border-transparent px-2 text-sm font-medium transition-colors',
                            selected
                                ? 'bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30'
                                : 'text-muted-foreground hover:text-foreground',
                        )}
                    >
                        {option.label}
                    </button>
                )
            })}
        </div>
    )
}
