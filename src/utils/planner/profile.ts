import { z } from 'zod'

/**
 * The owner's training profile (spec §5.2): what the coach plans toward.
 * Stored as columns on planner_settings; the two lists as JSONB. Validated
 * here on the way in (Server Action) and on the way out (the brief), so a
 * hand-edited row can never reach the model unchecked.
 */

const TIME_24H = /^([01]\d|2[0-3]):[0-5]\d$/

function isValidTimeZone(name: string): boolean {
    try {
        new Intl.DateTimeFormat('en', { timeZone: name })
        return true
    } catch {
        return false
    }
}

export const weeklyTargetSchema = z.object({
    activity_type_id: z.uuid(),
    per_week: z.number().int().min(0).max(7),
})
export const weeklyTargetsSchema = z.array(weeklyTargetSchema).max(20)

export const commitmentSchema = z.object({
    activity_type_id: z.uuid(),
    /** 0 = Sunday … 6 = Saturday, matching date-fns getDay(). */
    weekday: z.number().int().min(0).max(6),
    start_time: z.string().regex(TIME_24H, 'Use HH:mm'),
    duration_minutes: z.number().int().min(15).max(300),
    label: z.string().trim().min(1).max(60),
})
export const commitmentsSchema = z.array(commitmentSchema).max(20)

export const trainingProfileSchema = z.object({
    timezone: z.string().refine(isValidTimeZone, 'Unknown timezone'),
    coach_notes: z.string().max(4000),
    weekly_targets: weeklyTargetsSchema,
    commitments: commitmentsSchema,
})

export type WeeklyTarget = z.infer<typeof weeklyTargetSchema>
export type Commitment = z.infer<typeof commitmentSchema>
export type TrainingProfile = z.infer<typeof trainingProfileSchema>

export const DEFAULT_TRAINING_PROFILE: TrainingProfile = {
    timezone: 'UTC',
    coach_notes: '',
    weekly_targets: [],
    commitments: [],
}

/** A planner_settings row (or null) → a profile, never throwing. */
export function parseTrainingProfile(row: unknown): { profile: TrainingProfile; warning: string | null } {
    if (row === null || row === undefined) return { profile: DEFAULT_TRAINING_PROFILE, warning: null }
    const parsed = trainingProfileSchema.safeParse(row)
    if (parsed.success) return { profile: parsed.data, warning: null }
    return {
        profile: DEFAULT_TRAINING_PROFILE,
        warning: `training profile did not parse: ${parsed.error.issues[0]?.path.join('.') ?? 'unknown field'}`,
    }
}

/** The weekday labels the form shows, indexed like `Commitment.weekday`. */
export const WEEKDAY_LABELS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const
