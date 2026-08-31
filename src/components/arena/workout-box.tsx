import type { CSSProperties } from 'react'
import { cva } from 'class-variance-authority'
import { cn } from '@/lib/utils'
import { formatDistance, formatDuration } from '@/utils/competition/format'
import type { PlayerAccent, WorkoutCategory } from '@/utils/competition/types'

const workoutBox = cva(
    'flex min-h-11 flex-col items-center justify-center gap-0.5 rounded-md px-1 text-center text-xs leading-tight font-black tracking-wider uppercase',
    {
        variants: {
            variant: {
                single: 'bg-[var(--arena-accent)] text-[var(--arena-accent-contrast)]',
                double: 'border-4 border-double border-[var(--arena-accent)] bg-transparent text-[var(--arena-accent)]',
                ghost: 'border-2 border-dotted border-arena-ghost text-[var(--arena-accent)] opacity-35',
                empty: 'border border-arena-empty',
                locked: 'border border-arena-empty opacity-60',
            },
            desaturated: {
                true: 'opacity-50',
                false: '',
            },
        },
        defaultVariants: { desaturated: false },
    },
)

export type WorkoutBoxProps = {
    variant: 'single' | 'double' | 'ghost' | 'empty' | 'locked'
    /** Up to two are rendered; the rest are dropped. Required for single/double. */
    categories?: WorkoutCategory[]
    accent: PlayerAccent
    desaturated?: boolean
    /** Ghost only. True for today, so a past taunt stays static. */
    pulse?: boolean
    /**
     * Feature 10's dopamine choreography: zoom and fade the box in once, for
     * the day the workout just landed on. Skipped under prefers-reduced-motion,
     * which paints the final box immediately.
     */
    animate?: boolean
    className?: string
    /**
     * The day's totals, summed across every session that day. Rendered only on
     * the filled variants — a ghost box is the viewer's absence, and numbers
     * there would read as a workout they did not do.
     */
    totalDurationMinutes?: number | null
    totalDistanceKm?: number | null
}

export function WorkoutBox({
    variant,
    categories = [],
    accent,
    desaturated = false,
    pulse = false,
    animate = false,
    className,
    totalDurationMinutes = null,
    totalDistanceKm = null,
}: WorkoutBoxProps) {
    const shown = categories.slice(0, 2)

    // A filled variant with nothing to show is an empty day, not an empty box.
    const effectiveVariant =
        (variant === 'single' || variant === 'double') && shown.length === 0 ? 'empty' : variant

    const isPulsing = effectiveVariant === 'ghost' && pulse

    // Custom properties are not part of CSSProperties, hence the cast. Setting
    // the accent here rather than as a CVA variant keeps the matrix at five
    // entries instead of ten.
    const accentVars = {
        '--arena-accent': `var(--arena-${accent})`,
        '--arena-accent-contrast': `var(--arena-${accent}-contrast)`,
    } as CSSProperties

    return (
        <div
            data-testid="workout-box"
            data-variant={effectiveVariant}
            data-accent={accent}
            data-desaturated={desaturated ? 'true' : undefined}
            data-pulse={isPulsing ? 'true' : undefined}
            data-animate={animate ? 'true' : undefined}
            style={accentVars}
            className={cn(
                workoutBox({ variant: effectiveVariant, desaturated }),
                isPulsing && 'animate-arena-ghost-pulse motion-reduce:animate-none',
                animate && 'animate-in zoom-in-75 fade-in duration-500 motion-reduce:animate-none',
                className,
            )}
        >
            {shown.map((category, index) => (
                <span key={`${category}-${index}`}>{category}</span>
            ))}
            {(effectiveVariant === 'single' || effectiveVariant === 'double') && (
                <span
                    data-testid="workout-totals"
                    // Deliberately NOT inheriting the category line's
                    // tracking-wider font-black: at 360 px a column is roughly
                    // 148 px and the widest realistic value ('1h 15m · 32.6 km')
                    // does not fit at that weight and letter-spacing. normal-case
                    // is also required, not cosmetic: the box's cva base sets
                    // uppercase unconditionally (text-transform is inherited),
                    // and uppercase glyphs are wider than lowercase ones — at
                    // this column width that difference is exactly the margin
                    // this line exists to protect. toHaveTextContent cannot
                    // catch a missing normal-case here since it reads raw
                    // textContent, which text-transform does not touch.
                    className="text-[0.625rem] font-semibold tracking-normal tabular-nums normal-case"
                >
                    {formatDuration(totalDurationMinutes)}
                    {totalDistanceKm !== null && ` · ${formatDistance(totalDistanceKm, 1)}`}
                </span>
            )}
        </div>
    )
}
