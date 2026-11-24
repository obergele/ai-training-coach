import { z } from 'zod'
import type { Commitment, TrainingProfile, WeeklyTarget } from '@/utils/planner/profile'
import type { BusyInterval } from '@/utils/planner/schedule'
import type { Environment, Phase, Slot, Structure, WorkoutKind, WorkoutStatus } from '@/utils/running/plan/types'
import type { HrvCheck } from './hrv'

/**
 * The Morning Coach's shared contracts (spec §5-§8). Frozen by Wave 2's seed
 * commit before either track branched: every name here is used by more than
 * one file, so changing one is a cross-track change.
 *
 * Database rows keep their snake_case column names, as elsewhere in the app.
 */

// ---------------------------------------------------------------------------
// Guardrail numbers (spec §6.4). The prompt quotes them; the validator
// enforces them. One source, so the two can never disagree.
// ---------------------------------------------------------------------------

export const PLAN_WINDOW_DAYS = 7
/** A session today starting sooner than this is frozen: never moved, never proposed. */
export const FREEZE_MINUTES = 60
export const MIN_SESSION_MINUTES = 20
export const MAX_SESSION_MINUTES = 240
export const MAX_SESSIONS_PER_DAY = 2
export const MAX_HARD_PER_DAY = 1
export const MAX_SESSIONS_PER_WINDOW = 10

/** Text caps (spec §6.3). Clamped in code by clampAgentPlan, never a violation. */
export const TEXT_LIMITS = {
    title: 60,
    notes: 400,
    headline: 80,
    guidance: 300,
    pushTitle: 40,
    pushBody: 140,
    changes: 300,
    rationale: 600,
} as const

export const INTENSITIES = ['easy', 'moderate', 'hard'] as const
export type Intensity = (typeof INTENSITIES)[number]
export type PlanSource = 'manual' | 'agent' | 'commitment'

// ---------------------------------------------------------------------------
// What the model returns (spec §6.3). Formats and ranges are checked by
// validateAgentPlan, not here: a structured-output schema that rejects a
// malformed date yields parsed_output = null, which says nothing the model
// can act on. The validator names the field.
// ---------------------------------------------------------------------------

export const agentPlanSchema = z.object({
    plan: z.array(
        z.object({
            date: z.string().describe('yyyy-MM-dd, from today to today + 6'),
            activity_type_id: z.string().describe('an id from activity_types'),
            start_time: z.string().describe('HH:mm, 24-hour, local time'),
            duration_minutes: z.number().int(),
            title: z.string().describe(`at most ${TEXT_LIMITS.title} characters`),
            intensity: z.enum(INTENSITIES),
            notes: z.string().describe(`the actual workout, at most ${TEXT_LIMITS.notes} characters`),
            // Running plan spec §8. Plan decision C14: an output stored before Wave 2c has no
            // such key, and reads as null, so the Coach card still parses it.
            running_workout_id: z
                .string()
                .nullable()
                .default(null)
                .describe('the workout_id from running.prescribed for a run; null for every other session'),
        }),
    ),
    today: z.object({
        headline: z.string().describe(`at most ${TEXT_LIMITS.headline} characters`),
        guidance: z.string().describe(`at most ${TEXT_LIMITS.guidance} characters`),
    }),
    push: z.object({
        title: z.string().describe(`at most ${TEXT_LIMITS.pushTitle} characters`),
        body: z.string().describe(`at most ${TEXT_LIMITS.pushBody} characters`),
    }),
    changes: z.string().describe(`at most ${TEXT_LIMITS.changes} characters`),
    rationale: z.string().describe(`at most ${TEXT_LIMITS.rationale} characters`),
})
export type AgentPlan = z.infer<typeof agentPlanSchema>
export type ProposedSession = AgentPlan['plan'][number]

// ---------------------------------------------------------------------------
// planned_sessions, as the coach reads and writes it.
// ---------------------------------------------------------------------------

export const PLAN_ROW_COLUMNS =
    'id, activity_type_id, planned_date, planned_time, duration_minutes, title, notes, intensity, source, status, google_event_id, updated_at, google_synced_at, running_workout_id, garmin_workout_id'

export type PlanRow = {
    id: string
    activity_type_id: string
    /** yyyy-MM-dd */
    planned_date: string
    /** HH:mm:ss as Postgres returns TIME, or null for an unplaced manual slot. */
    planned_time: string | null
    duration_minutes: number | null
    title: string | null
    notes: string | null
    intensity: Intensity | null
    source: PlanSource
    status: 'planned' | 'cancelled'
    google_event_id: string | null
    updated_at: string
    google_synced_at: string | null
    /** The running workout this session places (running plan spec §8), or null. */
    running_workout_id: string | null
    /** Wave 4: the Garmin workout this session was sent as (W3: a row holding one is cancelled, never deleted, by retirePlanRows). */
    garmin_workout_id?: number | null
}

/** A row to insert; user_id is added by the writer from the session. */
export type NewPlanRow = {
    activity_type_id: string
    planned_date: string
    /** HH:mm:00 */
    planned_time: string
    duration_minutes: number
    title: string | null
    notes: string | null
    intensity: Intensity | null
    source: 'agent' | 'commitment'
    /** Set only on a run the coach placed (running plan spec §8). */
    running_workout_id?: string
}

export type SessionPatch = {
    planned_time: string
    duration_minutes: number
    title: string
    notes: string
    intensity: Intensity
    /** Set only when a run moves (plan decisions C3, C9); an update never changes running_workout_id. */
    planned_date?: string
    activity_type_id?: string
}

/** diffPlan's verdict. Row ids only; the writer looks rows up again. */
export type PlanDiff = {
    keep: string[]
    update: { id: string; patch: SessionPatch }[]
    cancel: string[]
    insert: NewPlanRow[]
}

/** What applyPlanDiff did, stored on the run as `changes`. */
export type AppliedChanges = {
    kept: string[]
    updated: string[]
    cancelled: string[]
    inserted: string[]
}

// ---------------------------------------------------------------------------
// The clock. Derived once per run from planner_settings.timezone, never from
// the request (spec §3.4).
// ---------------------------------------------------------------------------

export type PlannerClock = {
    /** yyyy-MM-dd, local */
    today: string
    /** HH:mm, local */
    localTime: string
    /** IANA name */
    timezone: string
}

// ---------------------------------------------------------------------------
// The running plan (running plan spec §8). The loader reads the workouts; the
// brief turns the placeable ones into `prescribed`; code stamps each placed
// run's title, notes and length from its workout after validation.
// ---------------------------------------------------------------------------

/** One running_workouts row, as the Morning Coach reads it. */
export type RunWorkoutInput = {
    id: string
    /** The Monday of its week, yyyy-MM-dd. */
    week_start: string
    slot: Slot
    phase: Phase
    environment: Environment
    kind: WorkoutKind
    intensity: Intensity
    est_minutes: number
    title: string
    notes: string
    structure: Structure
    status: WorkoutStatus
}

export type RunningInput = {
    race_date: string | null
    /** The plan's LTHR (running_plans.hr), which labels a softened run's cap with its Garmin zone; null labels nothing. */
    lthr: number | null
    /** Every workout, any status, of the weeks the window touches. */
    workouts: RunWorkoutInput[]
    /** Today's latest running_reviews.summary, or null (plan decision C12). */
    lastReview: string | null
}

export type PrescribedRun = {
    workout_id: string
    week_start: string
    /** The Sunday of its week. */
    week_end: string
    slot: Slot
    kind: WorkoutKind
    intensity: Intensity
    /** The session's length: est_minutes within MIN..MAX_SESSION_MINUTES (plan decision C7). */
    est_minutes: number
    title: string
    activity_type_id: string
    /** The race's date; null for every other run. */
    fixed_date: string | null
}

export type RunningBrief = {
    /** This week's phase and environment; null when the plan has no workout this week (plan decision C13). */
    phase: Phase | null
    environment: Environment | null
    race_date: string | null
    last_review: string | null
    prescribed: PrescribedRun[]
}

// ---------------------------------------------------------------------------
// The brief (spec §6.2): its inputs, as the loader fetches them, and the JSON
// the model reads.
// ---------------------------------------------------------------------------

export type MetricsInput = {
    date: string
    resting_hr: number | null
    hrv_last_night: number | null
    hrv_weekly_avg: number | null
    hrv_status: string | null
    sleep_score: number | null
    sleep_minutes: number | null
    body_battery_wake: number | null
    stress_avg: number | null
    training_readiness: number | null
    training_status: string | null
    acute_load: number | null
    load_ratio: number | null
    vo2max: number | null
    steps: number | null
}

export type GarminActivityInput = {
    started_at: string
    sport: string | null
    duration_minutes: number | null
    distance_km: number | null
    avg_hr: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    training_load: number | null
}

export type AppSessionInput = {
    date: string
    activity_type_id: string
    duration_minutes: number
    distance_km: number | null
    aerobic_te: number | null
    anaerobic_te: number | null
    load: number
}

export type GymLogInput = {
    completed_at: string
    exercise_name: string
    exercise_type: 'sets_reps_kg' | 'sets_time' | 'plyometric'
    sets: number | null
    reps: number | null
    weight_kg: number | null
    duration_seconds: number | null
}

export type WeightInput = {
    date: string
    weight_kg: number
    muscle_mass_kg: number | null
    body_fat_mass_kg: number | null
}

export type ActivityTypeInput = { id: string; name: string; category: string }

export type BriefInputs = {
    clock: PlannerClock
    profile: TrainingProfile
    /** HH:mm */
    timeframe: { start: string; end: string }
    metrics: MetricsInput[]
    garminActivities: GarminActivityInput[]
    sessions: AppSessionInput[]
    gymLogs: GymLogInput[]
    weights: WeightInput[]
    /** status = 'planned', planned_date within the window. */
    planRows: PlanRow[]
    /** Naive local busy intervals for the window, as fetchNaiveBusyIntervals returns them. */
    busy: BusyInterval[]
    /** Calendar event ids the user's own planned_sessions rows hold, any status (deviation D7). */
    ownEventIds: string[]
    activityTypes: ActivityTypeInput[]
    /** Null when there is no running plan, or it could not be read (running plan spec §3.3, plan decision C2). */
    running: RunningInput | null
}

export type BriefReadiness = MetricsInput

export type Brief = {
    today: { date: string; weekday: string; local_time: string; timezone: string }
    profile: {
        weekly_targets: WeeklyTarget[]
        commitments: Commitment[]
        coach_notes: string
        timeframe: { start: string; end: string }
    }
    readiness: BriefReadiness[]
    /** Last night's HRV against the 30 nights before it (HRV-guided run moves spec §4, §6). */
    hrv_check: HrvCheck
    garmin_activities: {
        date: string
        sport: string | null
        duration_minutes: number | null
        distance_km: number | null
        avg_hr: number | null
        aerobic_te: number | null
        anaerobic_te: number | null
        training_load: number | null
    }[]
    app_sessions: {
        date: string
        activity: string
        duration_minutes: number
        distance_km: number | null
        aerobic_te: number | null
        anaerobic_te: number | null
        load: number
    }[]
    gym_days: { date: string; exercises: { name: string; top_set: string }[] }[]
    weight: { date: string; weight_kg: number; muscle_mass_kg: number | null; body_fat_mass_kg: number | null }[]
    current_plan: {
        id: string
        date: string
        start_time: string | null
        duration_minutes: number | null
        activity_type_id: string
        title: string | null
        notes: string | null
        intensity: Intensity | null
        source: PlanSource
        locked: boolean
        started: boolean
        running_workout_id: string | null
    }[]
    running: RunningBrief | null
    calendar_busy: { date: string; start_time: string; end_time: string }[]
    activity_types: ActivityTypeInput[]
}

// ---------------------------------------------------------------------------
// Validation and the coach call.
// ---------------------------------------------------------------------------

export type ValidationResult = { ok: true } | { ok: false; violations: string[] }

export type CoachUsage = { model: string; inputTokens: number; outputTokens: number }

export type CoachResult =
    /** A valid plan. firstViolations is non-empty when it took the retry. */
    | ({ kind: 'ok'; plan: AgentPlan; firstViolations: string[] } & CoachUsage)
    /** Two unusable attempts (invalid, refused or unreadable): failed_final. */
    | ({ kind: 'invalid'; violations: string[] } & CoachUsage)
    /** 429, 5xx, timeout, connection, or no time left: failed_retryable. */
    | ({ kind: 'transient'; error: string } & CoachUsage)
    /** Any other error (bad request, bad key): failed_retryable, and the route alerts. */
    | ({ kind: 'error'; error: string } & CoachUsage)

// ---------------------------------------------------------------------------
// Runs (spec §8). 'busy' is an answer, never a stored status: the partial
// unique index refuses the INSERT that would have stored it.
// ---------------------------------------------------------------------------

export type StoredRunStatus =
    | 'running'
    | 'outside_window'
    | 'already_planned'
    | 'calendar_retry'
    | 'waiting_sync'
    | 'no_data'
    | 'garmin_disconnected'
    | 'failed_retryable'
    | 'failed_final'
    | 'done'

export type RunStatus = Exclude<StoredRunStatus, 'running'> | 'busy'
export type RunTrigger = 'schedule' | 'manual'

export type RunResult = {
    status: RunStatus
    runId?: string
    message?: string
    /** The route answers 502 so the workflow's failure email fires (deviation D16). */
    alert?: boolean
}

/** A run with one of these ends the day for scheduled slots (deviation D4). */
export const FINAL_STATUSES: readonly StoredRunStatus[] = ['done', 'no_data', 'garmin_disconnected', 'failed_final']
