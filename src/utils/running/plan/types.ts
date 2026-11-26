/**
 * The running plan's shared vocabulary (running plan spec §5.1, §6). Rows keep
 * their snake_case column names, as everywhere else in the app.
 */

export type RaceDistance = '5k' | '10k' | 'half'
export type PlanKind = 'race' | 'maintenance'
export type Season = 'winter' | 'summer'
export type Environment = 'outdoor' | 'treadmill'
export type Phase = 'base' | 'build' | 'peak' | 'taper' | 'recovery' | 'maintenance_distance' | 'maintenance_pace'
export type WorkoutKind =
    | 'easy' | 'easy_strides' | 'long' | 'long_finish' | 'tempo'
    | 'intervals' | 'race_pace' | 'time_trial' | 'race' | 'recovery'
export type Intensity = 'easy' | 'moderate' | 'hard'
export type WorkoutStatus = 'planned' | 'completed' | 'missed'
export type WorkoutSource = 'generator' | 'review'
export type Slot = 1 | 2 | 3

/** §6.8. Paces are whole seconds per km, [fast, slow]; HR is whole bpm. */
export type StepKind = 'warmup' | 'work' | 'recover' | 'cooldown' | 'steady'
export type Step = {
    kind: StepKind
    distance_m?: number
    seconds?: number
    pace_s_per_km?: [number, number]
    hr_max?: number
    hr_range?: [number, number]
    speed_kmh?: number
    incline_pct?: number
}
export type SegmentLabel = 'Warm-up' | 'Main' | 'Cool-down' | 'Strides'
export type Segment = { label: SegmentLabel; repeat?: number; steps: Step[] }
export type Structure = { segments: Segment[] }

/** §6.2 */
export type FitnessSource = 'manual' | 'time_trial' | 'race' | 'race_predictor'
export type Confidence = 'high' | 'medium' | 'low'
export type Fitness = {
    vdot: number
    source: FitnessSource
    distance_m: number
    seconds: number
    /** The local date of the result the VDOT came from, yyyy-MM-dd. */
    date: string
    confidence: Confidence
    last_raise_on: string | null
    last_reanchor_on: string | null
    /** The local date of the run that last applied a detraining factor (plan decision D6). */
    last_detrain_on?: string | null
}

/** §5.1 `running_plans.hr`: each value `{ value, source }`; '{}' when nothing is known. */
export type HrSource = 'garmin' | 'manual'
export type HrValue = { value: number; source: HrSource }
export type HrInputs = { max?: HrValue; rest?: HrValue; lthr?: HrValue }

/** The three HR numbers the zones are computed from, after the resting-HR fallback. */
export type EffectiveHr = { max: number | null; rest: number | null; lthr: number | null }

export type ManualResult = { distance_m: number; seconds: number; date: string }

/** §7.6 hold_progression (Wave 3 R2): volume and the long run held at one week's level, from_week to until_week (Mondays). */
export type HoldAdjustment = { from_week: string; until_week: string; km: number; long_km: number }
/** Wave 4 W14: the first maintenance week after a race, and the race plan's peak long run its long run is capped from. */
export type AfterRaceAdjustment = { peak_long_km: number; week: string }
/**
 * `running_plans.adjustments` (Wave 3 R2, Wave 4 W14, W15): what every later regeneration keeps. '{}'
 * when nothing is adjusted. `restarts` holds every cutback restart; `rhythm_from` is Wave 3's single
 * restart, still read on rows written before Wave 4 and never written again.
 */
export type PlanAdjustments = { hold?: HoldAdjustment; restarts?: string[]; rhythm_from?: string; after_race?: AfterRaceAdjustment }

/** One `running_plans` row as the app reads it. */
export type RunningPlanRow = {
    id: string
    user_id: string
    kind: PlanKind
    distance: RaceDistance | null
    goal_seconds: number | null
    race_date: string | null
    start_week: string
    fitness: Fitness
    manual_result: ManualResult | null
    hr: HrInputs
    send_to_watch: boolean
    generated_at: string | null
    /** Wave 3 R2. The database always returns it; optional so hand-built rows need not carry '{}'. */
    adjustments?: PlanAdjustments
}

/** What the generator decides for one slot of one week, before the row has an id. */
export type WorkoutDraft = {
    week_start: string
    slot: Slot
    phase: Phase
    environment: Environment
    kind: WorkoutKind
    intensity: Intensity
    distance_km: number
    est_minutes: number
    structure: Structure
    title: string
    notes: string
}

/** Wave 3 R7: where a quality run's reps came from. Only structure and shape give a reference. */
export type WorkSource = 'structure' | 'shape' | 'fallback'

/** `running_workouts.actual`: the matched run (§5.1). The review adds the flags and R10's fields. */
export type WorkoutActual = {
    distance_km: number | null
    moving_seconds: number | null
    pace_s_per_km: number | null
    avg_hr: number | null
    flags: string[]
    /** §7.3: the pace held over the reps' second halves, whole s/km (R6, R9). */
    pace_at_hr?: number | null
    work_source?: WorkSource | null
    /** R11: the Morning Coach softened the session, so the run was judged as an easy run. */
    softened?: boolean
    /** Treadmill belt speeds §7.3: the run's distance and pace come from the belt speeds the owner entered. */
    belt?: boolean
}

/** A workout as the invariants and the reconcile see it: a draft plus its row state. */
export type PlanWorkout = WorkoutDraft & {
    id?: string
    status: WorkoutStatus
    garmin_activity_id?: number | null
    actual?: WorkoutActual | null
}

/** One `running_workouts` row. */
export type RunningWorkoutRow = WorkoutDraft & {
    id: string
    user_id: string
    plan_id: string
    status: WorkoutStatus
    garmin_activity_id: number | null
    actual: WorkoutActual | null
    source: WorkoutSource
}

/** §6.7 inputs. */
export type VolumeInputs = { recent_weekly_km: number; longest_30d_km: number }

/** One week of the plan's calendar. */
export type PlanWeek = {
    week_start: string
    /** 0 for the plan's start week. */
    index: number
    season: Season
    phase: Phase
    cutback: boolean
    /** Wave 3 R2: the cutback a review asked for (cutback_next_week). It never holds a time trial. */
    restart?: boolean
}
