import { Fragment } from 'react'
import { WorkoutBox } from '@/components/arena/workout-box'
import type { DayIndex, PlayerSide, PlayerWeek, WorkoutCategory } from '@/utils/competition/types'

/**
 * The seven-day grid behind spec §4.A and §4.B. Both week screens render it;
 * every difference between them is a prop, never a second copy.
 *
 * It takes two PlayerWeeks and never a PlayerSlot. That is deliberate: which
 * player is on the left is the panel's decision, and a component that is never
 * told which slot it is holding cannot render the wrong player there.
 */

/** Monday first, matching DayEntry.day and the spec's M T W T F S S spine. */
const DAY_INITIALS = ['M', 'T', 'W', 'T', 'F', 'S', 'S'] as const

const DAY_NAMES = [
    'Monday',
    'Tuesday',
    'Wednesday',
    'Thursday',
    'Friday',
    'Saturday',
    'Sunday',
] as const

export type DailyShowdownProps = {
    /** Always the viewer. The panel maps slot → side before calling this. */
    left: PlayerWeek
    right: PlayerWeek
    /** This Week: true. Last Week: false — spec §4.B forbids ghosts. */
    showGhosts?: boolean
    /** Last Week only: which side drops to 50%. Null on draw, tie, no contest. */
    loser?: PlayerSide | null
    /** This Week only: 0–6 in the competition timezone. Only today's ghost pulses. */
    todayIndex?: DayIndex | null
    /**
     * Feature 10's dopamine hook: which day's box should zoom+fade in. Left
     * (viewer) side only — the opponent's box for that day did not just
     * change, so animating it would be decorating a number that never moved.
     */
    animateDay?: DayIndex | null
}

export type ShowdownVariant = 'single' | 'double' | 'ghost' | 'empty'

export function variantFor(
    mine: WorkoutCategory[],
    theirs: WorkoutCategory[],
    showGhosts: boolean,
): ShowdownVariant {
    if (mine.length === 1) return 'single'
    if (mine.length >= 2) return 'double'
    if (showGhosts && theirs.length > 0) return 'ghost'

    return 'empty'
}

export function cellLabel(day: DayIndex, name: string, categories: WorkoutCategory[]): string {
    return categories.length === 0
        ? `${DAY_NAMES[day]}, ${name}: no workout`
        : `${DAY_NAMES[day]}, ${name}: ${categories.join(', ')}`
}

function Cell({
    side,
    day,
    name,
    accent,
    mine,
    theirs,
    showGhosts,
    desaturated,
    todayIndex,
    animate,
}: {
    side: PlayerSide
    day: DayIndex
    name: string
    accent: PlayerWeek['accent']
    mine: WorkoutCategory[]
    theirs: WorkoutCategory[]
    showGhosts: boolean
    desaturated: boolean
    todayIndex: DayIndex | null
    animate: boolean
}) {
    const variant = variantFor(mine, theirs, showGhosts)

    return (
        // role="img" with a label makes everything inside presentational. That
        // is exactly what the spec asks for: the ghost box is decoration, and
        // the empty state underneath it is what gets announced.
        <div role="img" aria-label={cellLabel(day, name, mine)} data-testid={`showdown-${side}-${day}`}>
            <WorkoutBox
                variant={variant}
                categories={mine}
                accent={accent}
                desaturated={desaturated}
                pulse={variant === 'ghost' && day === todayIndex}
                animate={animate}
            />
        </div>
    )
}

export function DailyShowdown({
    left,
    right,
    showGhosts = false,
    loser = null,
    todayIndex = null,
    animateDay = null,
}: DailyShowdownProps) {
    return (
        <div
            data-testid="daily-showdown"
            className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-2 gap-y-1.5"
        >
            {DAY_INITIALS.map((initial, index) => {
                const day = index as DayIndex
                const leftCategories = left.days[day]?.categories ?? []
                const rightCategories = right.days[day]?.categories ?? []

                return (
                    <Fragment key={day}>
                        <Cell
                            side="left"
                            day={day}
                            name={left.displayName}
                            accent={left.accent}
                            mine={leftCategories}
                            theirs={rightCategories}
                            showGhosts={showGhosts}
                            desaturated={loser === 'left'}
                            todayIndex={todayIndex}
                            animate={day === animateDay}
                        />
                        <span
                            data-testid="day-spine"
                            aria-hidden="true"
                            className="w-5 text-center text-xs font-black tracking-widest text-muted-foreground uppercase"
                        >
                            {initial}
                        </span>
                        <Cell
                            side="right"
                            day={day}
                            name={right.displayName}
                            accent={right.accent}
                            mine={rightCategories}
                            theirs={leftCategories}
                            showGhosts={showGhosts}
                            desaturated={loser === 'right'}
                            todayIndex={todayIndex}
                            animate={false}
                        />
                    </Fragment>
                )
            })}
        </div>
    )
}
