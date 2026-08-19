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

export type WeekOutcome =
    | 'p1'
    | 'p2'
    | 'draw'
    | 'tie-condition'
    | 'in-progress'
    /**
     * Nobody trained. Only reachable at 0–0, which is why it can be derived
     * rather than stored. The year grid blacks it out instead of showing it as
     * a draw — see the 2026-08-19 decision in the arena-04 design doc, which
     * supersedes feature 09's original "this is a draw" edge case.
     */
    | 'empty'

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

export type CompetitionContext = {
    competitionId: string
    timezone: string
    startedOn: string // 'yyyy-MM-dd'
    /** Which slot the caller occupies. Screens put this player on the left. */
    me: PlayerSlot
    p1: { displayName: string; accent: PlayerAccent }
    p2: { displayName: string; accent: PlayerAccent }
}

export type YearWeek = {
    isoWeek: number
    p1Points: number
    p2Points: number
    p1Secured: boolean
    p2Secured: boolean
    outcome: WeekOutcome
}

export type YearGrid = {
    competitionId: string
    isoYear: number
    /**
     * One entry per ISO week from the competition's start through the current
     * week, with no gaps. Weeks outside that range are absent entirely — that
     * is how a screen tells "not yet started / still in the future" apart from
     * "nobody trained", which is an entry with outcome 'empty'.
     */
    weeks: YearWeek[]
}
