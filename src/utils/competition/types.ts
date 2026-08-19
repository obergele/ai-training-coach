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
