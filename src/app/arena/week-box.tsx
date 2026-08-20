import type { CSSProperties } from 'react'
import { cn } from '@/lib/utils'
import type { PlayerAccent } from '@/utils/competition/types'
import type { WeekBoxState } from '@/utils/competition/year-grid-months'

/**
 * One square of the year grid. Distinct from the design system's <WorkoutBox>:
 * that one is a workout, this one is a week's result.
 *
 * Not interactive. Tapping it does nothing in this feature.
 */

export type WeekBoxProps = {
    isoWeek: number
    state: WeekBoxState
    p1Accent: PlayerAccent
    p2Accent: PlayerAccent
    p1Name: string
    p2Name: string
}

const FILL: Record<WeekBoxState, string> = {
    p1: 'bg-[var(--arena-p1)] text-[var(--arena-p1-contrast)]',
    p2: 'bg-[var(--arena-p2)] text-[var(--arena-p2-contrast)]',
    draw: 'arena-week-split text-black',
    'tie-condition': 'arena-week-split arena-week-radiant text-black',
    // Played, nobody trained. Darker than charcoal so it reads as a hole in
    // the season rather than as a week that has not happened yet.
    empty: 'bg-black text-white/35',
    'in-progress': 'border-2 border-dashed border-foreground/60 bg-arena-empty text-foreground',
    'out-of-range': 'bg-arena-empty',
}

export function weekBoxLabel(
    isoWeek: number,
    state: WeekBoxState,
    p1Name: string,
    p2Name: string,
): string {
    switch (state) {
        case 'p1':
            return `Week ${isoWeek}, ${p1Name} won`
        case 'p2':
            return `Week ${isoWeek}, ${p2Name} won`
        case 'draw':
            return `Week ${isoWeek}, draw`
        case 'tie-condition':
            return `Week ${isoWeek}, tied`
        case 'empty':
            return `Week ${isoWeek}, no workouts`
        case 'in-progress':
            return `Week ${isoWeek}, in progress`
        case 'out-of-range':
            return `Week ${isoWeek}, not played`
    }
}

export function WeekBox({ isoWeek, state, p1Accent, p2Accent, p1Name, p2Name }: WeekBoxProps) {
    // Custom properties are not part of CSSProperties, hence the cast. Both
    // accents are always set: the split and radiant classes need both, and a
    // solid fill simply ignores the one it does not use.
    const accentVars = {
        '--arena-p1': `var(--arena-${p1Accent})`,
        '--arena-p2': `var(--arena-${p2Accent})`,
        '--arena-p1-contrast': `var(--arena-${p1Accent}-contrast)`,
        '--arena-p2-contrast': `var(--arena-${p2Accent}-contrast)`,
    } as CSSProperties

    return (
        <div
            data-testid="week-box"
            data-state={state}
            role="img"
            aria-label={weekBoxLabel(isoWeek, state, p1Name, p2Name)}
            style={accentVars}
            className={cn(
                'flex aspect-square min-w-0 items-center justify-center rounded-[0.25rem] text-[0.625rem] font-black tabular-nums',
                FILL[state],
            )}
        >
            {state !== 'out-of-range' && <span>{isoWeek}</span>}
        </div>
    )
}
