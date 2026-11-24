import type { Environment, Intensity, RaceDistance, Season, Slot, WorkoutKind } from './types'

/**
 * Every number of the running plan model (running plan spec §6), in one
 * place: the generator, the validators and both prompts read these. A value
 * marked "plan decision" is not in the spec; the Wave 2a plan's "Decisions
 * this plan makes" section records why.
 */

// ── §6.1 Calendar and season ─────────────────────────────────────────────
/** Months (1–12) whose weeks are winter: two treadmill runs. */
export const WINTER_MONTHS: readonly number[] = [12, 1, 2]
export const SLOTS_BY_SEASON: Record<Season, readonly Slot[]> = { winter: [1, 2], summer: [1, 2, 3] }
export const ENVIRONMENT_BY_SEASON: Record<Season, Environment> = { winter: 'treadmill', summer: 'outdoor' }
/** The plan starts this week when today is Monday (1) to Wednesday (3), ISO day numbers. */
export const START_THIS_WEEK_LAST_ISO_DAY = 3

// ── §6.2 Fitness anchor and VDOT ─────────────────────────────────────────
export const ANCHOR_MAX_AGE_DAYS = 56
export const RACE_PREDICTOR_FACTOR = 1.02
export const RACE_DISTANCE_M: Record<RaceDistance, number> = { '5k': 5000, '10k': 10000, half: 21097.5 }
/** Plan decision (final review): a race result counts only when the watch distance is within this fraction of the official distance; it is then scored at the official distance. */
export const RACE_DISTANCE_TOLERANCE = 0.1
/** Daniels–Gilbert: VO2 = −4.60 + 0.182258·v + 0.000104·v² (v in m/min). */
export const VO2_INTERCEPT = -4.6
export const VO2_LINEAR = 0.182258
export const VO2_QUADRATIC = 0.000104
/** pct = 0.8 + 0.1894393·e^(−0.012778·t) + 0.2989558·e^(−0.1932605·t) (t in minutes). */
export const PCT_BASE = 0.8
export const PCT_FAST_WEIGHT = 0.1894393
export const PCT_FAST_RATE = 0.012778
export const PCT_SLOW_WEIGHT = 0.2989558
export const PCT_SLOW_RATE = 0.1932605
/** Zones as fractions of VDOT, [low, high]. */
export const ZONE_FRACTIONS = {
    E: [0.59, 0.74],
    T: [0.83, 0.88],
    I: [0.97, 1.0],
} as const
/** Predicted times are solved to within this many seconds. */
export const PREDICT_TOLERANCE_S = 1
/** Detraining starts at a gap of this many days. */
export const DETRAINING_MIN_GAP_DAYS = 10
/** Daniels' factor by gap length in days; linear between points, flat outside. */
export const DETRAINING_POINTS: readonly (readonly [number, number])[] = [
    [5, 1.0],
    [14, 0.973],
    [28, 0.931],
    [72, 0.8],
]

// ── §6.3 Goal check ──────────────────────────────────────────────────────
export const GOAL_GAIN_CAP = 4
export const OUTDOOR_WEEK_GAIN = 0.25
export const TREADMILL_WEEK_GAIN = 0.125
export const STRETCH_FACTOR = 0.97

// ── §6.4 Heart rate ──────────────────────────────────────────────────────
export const LTHR_EASY_CAP = 0.89
export const LTHR_SUB_THRESHOLD = [0.92, 0.97] as const
export const LTHR_FOUR_BY_FOUR = [1.0, 1.05] as const
export const KARVONEN_EASY_CAP = 0.75
export const KARVONEN_SUB_THRESHOLD = [0.78, 0.84] as const
export const KARVONEN_FOUR_BY_FOUR = [0.86, 0.93] as const
export const MAX_EASY_CAP = 0.79
export const MAX_SUB_THRESHOLD = [0.84, 0.88] as const
export const MAX_FOUR_BY_FOUR = [0.9, 0.95] as const
/**
 * Garmin's LTHR zones, in whole percent of LTHR: the floors of Z1–Z5 (Z5 runs to 114). Labels only; no target uses
 * them. Whole percents keep the floor comparison in exact integer arithmetic.
 */
export const GARMIN_LTHR_ZONE_FLOORS_PCT = [65, 80, 89, 95, 100] as const
export const TREADMILL_INCLINE_PCT = 1
/** Days of garmin_daily_metrics.resting_hr the resting-HR median reads (§4.4). */
export const RESTING_HR_DAYS = 7

// ── §6.5 Phases ──────────────────────────────────────────────────────────
export const TAPER_WEEKS: Record<RaceDistance, number> = { half: 2, '10k': 1, '5k': 1 }
export const PEAK_WEEKS = 4
export const BUILD_WEEKS = 6
export const PEAK_LONG_KM: Record<RaceDistance, number> = { half: 18, '10k': 14, '5k': 11 }
export const SHORT_PLAN_WEEKS: Record<RaceDistance, number> = { half: 10, '10k': 8, '5k': 6 }
export const ALL_TAPER_MAX_WEEKS = 3

// ── §6.6 Weekly shape and the quality catalogue ──────────────────────────
export const WARMUP_M = 2000
export const COOLDOWN_M = 1500
export const TEMPO_RECOVER_S = 120
export const INTERVALS_RECOVER_S = 180
/** §6.6: an interval rep is 4 minutes. */
export const INTERVAL_REP_S = 240
/** §6.6: jog between half-marathon race-pace reps, 3 minutes. */
export const HALF_RACE_PACE_RECOVER_S = 180
/** §6.6: jog between 10K, 5K and taper race-pace reps, 2 minutes. */
export const SHORT_RACE_PACE_RECOVER_S = 120
/** §6.6: race-pace rep lengths in metres. */
export const RACE_PACE_REP_M = { half3k: 3000, tenK1500: 1500, tenK2k: 2000, fiveK800: 800, fiveK1k: 1000, taper1k: 1000 } as const
/** §6.6: long-finish goal-pace kilometres in peak (half only): 3, then 5. */
export const LONG_FINISH_STEPS_KM: readonly number[] = [3, 5]
/** Wave 4 W12: a long finish takes at most this share of its long run. */
export const LONG_FINISH_MAX_SHARE = 0.5
export const STRIDE_S = 20
/** Plan decision D7: 6 strides (the top of 4–6), 4 in race week; 40 s easy between. */
export const STRIDE_COUNT = 6
export const RACE_WEEK_STRIDE_COUNT = 4
export const STRIDE_RECOVER_S = 40
export const TIME_TRIAL_M = 5000
/** Plan decision (Task 14 review): D11's "a trial without 5 km of laps is skipped". A trial's distance may be this fraction short of (or, on the treadmill, off) 5 km. */
export const TIME_TRIAL_DISTANCE_TOLERANCE = 0.1
/** Plan decision (Task 14 review): D11's "a trial without 5 km of laps is skipped". A run matched to a time trial must reach this fraction of the current VDOT to count as one. */
export const TIME_TRIAL_MIN_VDOT_FRACTION = 0.9
/** A time trial is due once the anchor is more than 8 weeks old. */
export const TIME_TRIAL_ANCHOR_AGE_DAYS = 56
/** Caps per session. */
export const SUB_THRESHOLD_MAX_S = 30 * 60
export const FOUR_BY_FOUR_BAND_MAX_S = 18 * 60
/** §6.6: each distance's last peak race-pace step (3×3 km, 4×2 km, 5×1 km). */
export const GOAL_PACE_MAX_M: Record<RaceDistance, number> = { half: 9000, '10k': 8000, '5k': 5000 }
/** Race week, in minutes, [low, high]. */
export const RACE_WEEK_EASY_STRIDES_MIN = [25, 30] as const
export const RACE_WEEK_EASY_MIN = [20, 30] as const
export const INTENSITY_BY_KIND: Record<WorkoutKind, Intensity> = {
    easy: 'easy',
    easy_strides: 'easy',
    long: 'easy',
    recovery: 'easy',
    long_finish: 'moderate',
    tempo: 'moderate',
    race_pace: 'moderate',
    intervals: 'hard',
    time_trial: 'hard',
    race: 'hard',
}

// ── §6.7 Volume ──────────────────────────────────────────────────────────
export const RECENT_WEEKS = 4
export const LONGEST_DAYS = 30
export const LONGEST_FLOOR_KM = 5
export const LONG_STEP_KM = 1
export const LONG_RAMP = 1.1
export const TREADMILL_LONG_MAX_MIN = 90
export const EASY_MIN_KM = 4
export const EASY_MAX_KM = 10
export const WEEKLY_RAMP = 1.1
export const WEEKLY_RAMP_SLOT3_RETURN = 1.2
export const CUTBACK_EVERY_WEEKS = 4
export const CUTBACK_FACTOR = 0.75
export const TAPER_WEEK_FACTOR = 0.7
export const RACE_WEEK_FACTOR = 0.5
/** Recovery runs are 30–40 minutes; plan decision D10 gives the long-run slot the 40. */
export const RECOVERY_MINUTES: Record<Slot, number> = { 1: 30, 2: 40, 3: 30 }
/** Plan decision D7: long and easy runs are sized in half kilometres, rounded down. */
export const DISTANCE_STEP_KM = 0.5

// ── §6.9 Maintenance ─────────────────────────────────────────────────────
export const MAINTENANCE_BLOCK_WEEKS = 4
export const MAINTENANCE_LONG_MAX_OUTDOOR_KM = 16
export const MAINTENANCE_LONG_MAX_TREADMILL_MIN = 90
export const MAINTENANCE_LONG_STEP_KM = 1
export const MAINTENANCE_EASY_STEP_KM = 0.5
export const MAINTENANCE_EASY_MAX_KM = 10
export const AFTER_RACE_LONG_FACTOR = 0.7
/**
 * Wave 5 V2: a maintenance generation that starts after the after-race week, and no later than this many weeks
 * after it, takes its long-run references from the plan's own progression (spec §6.9, the after-race window).
 */
export const AFTER_RACE_WINDOW_WEEKS = 4
export const MAINTENANCE_HORIZON_WEEKS = 4
export const MAINTENANCE_EXTEND_BELOW_WEEKS = 2

// ── §7.2 The Running Coach's code steps ──────────────────────────────────
/** Plan decision (final review): a failed activities fetch must not make a missed race irreversible. A planned workout is marked missed only this many days after its week ends. */
export const MISSED_GRACE_DAYS = 2
/** Owner decision 2026-11-20 (Wave 2c C18): a run done before its session's day takes that workout only when it covers this fraction of the prescribed distance, so an extra short run never takes a later run's place. 0.8 is §7.3's cut_short line. */
export const EARLY_RUN_MIN_COMPLETION = 0.8

// ── Wave 2b: the Running tab's inputs ────────────────────────────────────
/** Plan decision B12: a result outside this VDOT range is refused, so no 0, NaN or absurd anchor reaches the model. Daniels' tables span 30–85; 20 leaves room for a beginner. */
export const VDOT_MIN = 20
export const VDOT_MAX = 85

// ── §7.3–§7.7 The review (Wave 3) ────────────────────────────────────────
/** §7.3: below this share of the prescribed distance a run is cut short. */
export const CUT_SHORT_RATIO = 0.8
/** §7.3: hr_above_cap when more than this share of moving time is above the easy cap. */
export const HR_ABOVE_CAP_SHARE = 0.2
/** §7.3: decoupling is measured on runs of at least 40 minutes, and flagged above 5%. */
export const DECOUPLING_MIN_S = 40 * 60
export const DECOUPLING_HIGH = 0.05
/** §7.3: pace_at_hr more than 3% slower than the reference is short; at least 2% faster is strong. */
export const QUALITY_SLOWER = 0.03
export const QUALITY_FASTER = 0.02
/** §7.3: a pace-steered work lap hits within ±2%; a mean delta over 3% is short; for strong, the last rep's HR at most 3% above the first's. */
export const PACE_HIT_PCT = 2
export const PACE_SHORT_PCT = 3
export const HR_DRIFT_MAX = 0.03
/** §7.3: over_ceiling and under_band need this many reps outside the band. */
export const BAND_REPS = 2
/** §7.3: the reference is the median of the last three same-kind sessions within 12 weeks; fewer than two gives none. */
export const REFERENCE_SESSIONS = 3
export const REFERENCE_MIN_SESSIONS = 2
export const REFERENCE_DAYS = 84
/** §7.3's shapes, in seconds, [min, max]: a rep, then its recovery. */
export const SHAPE_4X4 = { kind: 'intervals', reps: 4, work: [210, 270], recover: [120, 240] } as const
export const SHAPE_3X10 = { kind: 'tempo', reps: 3, work: [540, 660], recover: [30, 150] } as const
/** Plan decision R8: a shape's recovery runs at most this fraction of its reps' mean speed. */
export const SHAPE_RECOVERY_SPEED_MAX = 0.85
/** Plan decision R8: a lap this close to a whole kilometre is an auto-lap. */
export const AUTO_LAP_TOLERANCE_M = 5
/** Plan decision R7: a lap shorter than this is never a fallback work lap (the stop lap is 1–4 s). */
export const MIN_WORK_LAP_S = 30
/** Plan decision R7: structured reps count from this many (a long finish's one work step is enough). */
export const MIN_STRUCTURED_REPS = 2
/** §7.4: at most this many laps per run in the brief; six weeks of history; fourteen days ahead. */
export const BRIEF_MAX_LAPS = 40
export const BRIEF_HISTORY_WEEKS = 6
export const UPCOMING_DAYS = 14
/** Plan decision R18: the brief carries at most this many runs, the newest. */
export const MAX_REVIEW_RUNS = 6
/** §7.5 and §7.6. */
export const MAX_REVIEW_OPERATIONS = 3
export const REVIEW_TEXT_LIMITS = { assessment: 400, rationale: 600 } as const
export const MIN_SHORTEN_FRACTION = 0.6
export const VDOT_DELTA_MIN = -2
export const VDOT_DELTA_MAX = 0.5
/** §7.6: a raise or a cut needs its flag on this many of the last EVIDENCE_RUNS completed quality runs (R12). */
export const EVIDENCE_FLAGS = 2
export const EVIDENCE_RUNS = 3
/** §7.6: no raise within this many days of the last raise or re-anchor. */
export const RAISE_GAP_DAYS = 21
/** §7.6: hold_progression holds one or two weeks. */
export const HOLD_WEEKS_MAX = 2

// ── Wave 4: the watch (spec §10) ──
/** §10.3: easy steps and 4×4 recoveries are steered by an HR range of [cap − 20, cap]. */
export const EASY_HR_RANGE_BPM = 20
/** W5: a single pace widens by this many s/km either side into a pace target, so the watch does not alert all the way through. */
export const PACE_TARGET_TOLERANCE_S = 5
/** §10.1: the watch holds the runs of today and the next six days. */
export const WATCH_WINDOW_DAYS = 7
/** W4: a workout whose day is this many days past is deleted from Garmin (owner decision 2026-11-22). */
export const WATCH_PRUNE_DAYS = 14
