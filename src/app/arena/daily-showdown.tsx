'use client'

import { Fragment, useState } from 'react'
import { WorkoutBox } from '@/components/arena/workout-box'
import { formatDistance, formatDuration } from '@/utils/competition/format'
import type { DayEntry, DayIndex, PlayerSide, PlayerWeek, WorkoutCategory } from '@/utils/competition/types'
import { SessionDetailSheet } from './session-detail-sheet'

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

export function cellLabel(day: DayIndex, name: string, entry: DayEntry): string {
    if (entry.categories.length === 0) return `${DAY_NAMES[day]}, ${name}: no workout`

    const parts = [entry.categories.join(', '), formatDuration(entry.totalDurationMinutes)]
    if (entry.totalDistanceKm !== null) parts.push(formatDistance(entry.totalDistanceKm, 1))

    return `${DAY_NAMES[day]}, ${name}: ${parts.join(', ')}`
}

function Cell({
    side,
    day,
    name,
    accent,
    entry,
    theirs,
    showGhosts,
    desaturated,
    todayIndex,
    animate,
    expanded,
    onOpen,
}: {
    side: PlayerSide
    day: DayIndex
    name: string
    accent: PlayerWeek['accent']
    entry: DayEntry
    theirs: WorkoutCategory[]
    showGhosts: boolean
    desaturated: boolean
    todayIndex: DayIndex | null
    animate: boolean
    /** True while this exact cell is the one whose sheet is open. */
    expanded: boolean
    onOpen: () => void
}) {
    const variant = variantFor(entry.categories, theirs, showGhosts)
    const label = cellLabel(day, name, entry)

    const box = (
        <WorkoutBox
            variant={variant}
            categories={entry.categories}
            accent={accent}
            desaturated={desaturated}
            pulse={variant === 'ghost' && day === todayIndex}
            animate={animate}
            totalDurationMinutes={entry.totalDurationMinutes}
            totalDistanceKm={entry.totalDistanceKm}
        />
    )

    // Only a day this player actually trained opens anything. A ghost box is
    // the viewer's absence — see the test above for why it stays inert.
    if (entry.sessions.length === 0) {
        return (
            // role="img" with a label makes everything inside presentational.
            // That is exactly what the spec asks for: the ghost box is
            // decoration, and the empty state underneath it is what gets
            // announced.
            <div role="img" aria-label={label} data-testid={`showdown-${side}-${day}`}>
                {box}
            </div>
        )
    }

    return (
        <button
            type="button"
            aria-label={label}
            aria-haspopup="dialog"
            aria-expanded={expanded}
            onClick={onOpen}
            data-testid={`showdown-${side}-${day}`}
            className="block w-full text-left"
        >
            {box}
        </button>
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
    /**
     * Which box the sheet is showing, and whether it is open. Two pieces of
     * state, deliberately — do not collapse them into one nullable value.
     *
     * Closing by setting `openCell` back to null would unmount the whole Radix
     * <Dialog> subtree in the same render, so Presence would never get to run
     * the exit transition dialog.tsx specifies: the sheet would vanish
     * instantly instead of sliding out. `isOpen` is therefore what closes it,
     * and `openCell` stays put through the animation so the content is still
     * mounted while Radix finishes with it.
     *
     * Keyed by side and day rather than by a session id — the RPC deliberately
     * returns none (design §2.2) — and the pair is unique within one grid.
     */
    const [openCell, setOpenCell] = useState<{ side: PlayerSide; day: DayIndex } | null>(null)
    const [isOpen, setIsOpen] = useState(false)

    const openPlayer = openCell?.side === 'right' ? right : left
    const openEntry = openCell ? openPlayer.days[openCell.day] : null

    return (
        <div
            data-testid="daily-showdown"
            className="grid grid-cols-[1fr_auto_1fr] items-center gap-x-2 gap-y-1.5"
        >
            {DAY_INITIALS.map((initial, index) => {
                const day = index as DayIndex
                const emptyDay: DayEntry = {
                    day,
                    categories: [],
                    sessions: [],
                    totalDurationMinutes: null,
                    totalDistanceKm: null,
                }
                const leftEntry = left.days[day] ?? emptyDay
                const rightEntry = right.days[day] ?? emptyDay

                return (
                    <Fragment key={day}>
                        <Cell
                            side="left"
                            day={day}
                            name={left.displayName}
                            accent={left.accent}
                            entry={leftEntry}
                            theirs={rightEntry.categories}
                            showGhosts={showGhosts}
                            desaturated={loser === 'left'}
                            todayIndex={todayIndex}
                            animate={day === animateDay}
                            expanded={isOpen && openCell?.side === 'left' && openCell.day === day}
                            onOpen={() => {
                                setOpenCell({ side: 'left', day })
                                setIsOpen(true)
                            }}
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
                            entry={rightEntry}
                            theirs={leftEntry.categories}
                            showGhosts={showGhosts}
                            desaturated={loser === 'right'}
                            todayIndex={todayIndex}
                            animate={false}
                            expanded={isOpen && openCell?.side === 'right' && openCell.day === day}
                            onOpen={() => {
                                setOpenCell({ side: 'right', day })
                                setIsOpen(true)
                            }}
                        />
                    </Fragment>
                )
            })}

            {/* openCell deliberately outlives the close so Radix can animate out
                (see the state comment above), and a `router.refresh()` fired by
                an opponent's insert can re-render with fresh props while that
                state survives. The `sessions.length > 0` guard matches the
                `?? emptyDay` fallback the render loop above uses for the same
                "this day's data disappeared under us" case: without it, an
                out-of-band delete or a session moved off a scoring activity
                type empties `openEntry.sessions` and `sessions[0].date` below
                throws during render. */}
            {openCell && openEntry && openEntry.sessions.length > 0 && (
                <SessionDetailSheet
                    open={isOpen}
                    onOpenChange={setIsOpen}
                    playerName={openPlayer.displayName}
                    date={openEntry.sessions[0].date}
                    sessions={openEntry.sessions}
                    accent={openPlayer.accent}
                />
            )}
        </div>
    )
}
