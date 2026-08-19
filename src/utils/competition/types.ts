/**
 * Shared competition types.
 *
 * arena-03 (competition foundation) will own this file and extend it with the
 * week/score types. It must MOVE these definitions here, never redefine them
 * elsewhere.
 */

export type WorkoutCategory =
    | 'RUN'
    | 'GYM'
    | 'TENNIS'
    | 'CYCLING'
    | 'SWIM'
    | 'SKATING'
    | 'TREADMILL'
    | 'SKIING'
    | 'OTHER'

/** Canonical slot within a competition. Absolute — not viewer-relative. */
export type PlayerSlot = 'p1' | 'p2'

/** Accent colour. Bound to the person, so it is the same on both players' screens. */
export type PlayerAccent = 'cyan' | 'lime'

/**
 * Viewer-relative screen position. Every player sees themselves on the left, so
 * this is NOT interchangeable with PlayerSlot. Owned by the design system.
 */
export type PlayerSide = 'left' | 'right'

/** 0 = Monday … 6 = Sunday. Matches the spec's M T W T F S S column order. */
export type DayIndex = 0 | 1 | 2 | 3 | 4 | 5 | 6

export type WeekOutcome = 'p1' | 'p2' | 'draw' | 'tie-condition' | 'in-progress'

export type DayEntry = { day: DayIndex; categories: WorkoutCategory[] }

export type PlayerWeek = {
    slot: PlayerSlot
    displayName: string
    accent: PlayerAccent
    days: DayEntry[] // always length 7; categories may be empty
    points: number
    runCount: number
    gymCount: number
    safetyNetSecured: boolean
}

export type WeekScore = {
    competitionId: string
    isoYear: number
    isoWeek: number
    weekStart: string // 'yyyy-MM-dd' in the competition timezone
    timezone: string
    p1: PlayerWeek
    p2: PlayerWeek
    outcome: WeekOutcome
}
