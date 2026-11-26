import { format, isValid, parseISO } from 'date-fns'
import { z } from 'zod'
import { BELT_SPEED_MAX_KMH, BELT_SPEED_MIN_KMH } from '@/utils/running/belt/types'
import { VDOT_MAX, VDOT_MIN } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'
import { vdotFromResult } from '@/utils/running/plan/vdot'

/**
 * The Running tab's inputs (running plan spec §9.2; Wave 2b B12, B13). One
 * set of schemas, built from the planner's today, validates in the form and
 * again in the Server Action. Not a 'use server' file: both sides import it.
 */

export const RACE_DISTANCES = ['5k', '10k', 'half'] as const
export const GOAL_SECONDS_MIN = 600
export const GOAL_SECONDS_MAX = 14_400
/** A race day from tomorrow to 52 weeks ahead (§9.2). */
export const RACE_DAY_MAX_DAYS = 364
/** A result from the past year (§9.2). */
export const RESULT_MAX_AGE_DAYS = 365
export const HR_LIMITS = { max: [100, 230], rest: [30, 100], lthr: [100, 220] } as const

/** A yyyy-MM-dd string that is a real calendar date: the shape, then a round trip, so 2027-02-30 is refused. */
const isoDate = z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date.')
    .refine(d => {
        const parsed = parseISO(d)
        return isValid(parsed) && format(parsed, 'yyyy-MM-dd') === d
    }, 'Pick a date.')

export function resultSchema(today: string) {
    return z
        .object({
            distance_m: z.number({ error: 'Enter a distance.' })
                .min(1000, 'A result must be at least 1 km.')
                .max(42_195, 'A result can be at most a marathon.'),
            seconds: z.number({ error: 'Enter a time.' }).int('Enter a time in whole seconds.').positive('Enter a time.'),
            date: isoDate,
        })
        .refine(r => r.date <= today && r.date >= addDays(today, -RESULT_MAX_AGE_DAYS), { error: 'Pick a date in the past year.', path: ['date'] })
        .refine(r => {
            const vdot = vdotFromResult(r.distance_m, r.seconds)
            return Number.isFinite(vdot) && vdot >= VDOT_MIN && vdot <= VDOT_MAX
        }, { error: 'That time is outside what the plan can use. Check the distance and the time.', path: ['seconds'] })
}

export function goalSchema(today: string) {
    return z.object({
        distance: z.enum(RACE_DISTANCES, { error: 'Pick a distance.' }),
        goal_seconds: z.number({ error: 'Enter a goal time.' })
            .int('Enter a goal time in whole seconds.')
            .min(GOAL_SECONDS_MIN, 'A goal time is at least 10 minutes.')
            .max(GOAL_SECONDS_MAX, 'A goal time is at most 4 hours.'),
        race_date: isoDate.refine(d => d > today && d <= addDays(today, RACE_DAY_MAX_DAYS), {
            error: 'Pick a race day from tomorrow to a year ahead.',
        }),
        result: resultSchema(today).nullable(),
    })
}

export function maintenanceSchema(today: string) {
    return z.object({ result: resultSchema(today).nullable() })
}

function hrField(key: keyof typeof HR_LIMITS, label: string) {
    const [min, max] = HR_LIMITS[key]
    const message = `${label}: whole beats per minute, ${min}–${max}.`
    return z.number({ error: message }).int(message).min(min, message).max(max, message).nullable()
}

export function fitnessSchema(today: string) {
    return z
        .object({
            result: resultSchema(today).nullable(),
            max_hr: hrField('max', 'Max HR'),
            rest_hr: hrField('rest', 'Resting HR'),
            lthr: hrField('lthr', 'LTHR'),
        })
        .refine(v => v.max_hr === null || v.lthr === null || v.lthr < v.max_hr, { error: 'LTHR must be below max HR.', path: ['lthr'] })
        .refine(v => v.max_hr === null || v.rest_hr === null || v.rest_hr < v.max_hr, { error: 'Resting HR must be below max HR.', path: ['rest_hr'] })
}

export type GoalPayload = z.infer<ReturnType<typeof goalSchema>>
export type MaintenancePayload = z.infer<ReturnType<typeof maintenanceSchema>>
export type FitnessPayload = z.infer<ReturnType<typeof fitnessSchema>>

/** One message per field, keyed by its dotted path ('goal_seconds', 'result.date'); the first issue wins. */
export function fieldErrors(error: z.ZodError): Record<string, string> {
    const out: Record<string, string> = {}
    for (const issue of error.issues) {
        const key = issue.path.map(String).join('.')
        if (!(key in out)) out[key] = issue.message
    }
    return out
}

/** The first issue's message, for an action's single error line. */
export function firstIssue(error: z.ZodError): string {
    return error.issues[0]?.message ?? 'Check the form and try again.'
}

/** W10: the switch sends nothing but its new state. */
export const watchSchema = z.object({ on: z.boolean() })
export type WatchPayload = z.infer<typeof watchSchema>

const BELT_RANGE = `Enter ${BELT_SPEED_MIN_KMH} to ${BELT_SPEED_MAX_KMH} km/h.`

/** Treadmill belt speeds §4: one km/h per workout step, 3–25, one decimal. */
export const beltSpeedsSchema = z.object({
    workout_id: z.uuid(),
    speeds: z.array(
        z.number({ error: 'Enter a speed.' })
            .min(BELT_SPEED_MIN_KMH, BELT_RANGE)
            .max(BELT_SPEED_MAX_KMH, BELT_RANGE)
            .refine(n => Math.abs(n * 10 - Math.round(n * 10)) < 1e-9, 'Use one decimal, like 12.5.'),
    ).min(1).max(80),
})
export type BeltPayload = z.infer<typeof beltSpeedsSchema>

/** A typed speed: a plain decimal, a comma working as the point; anything else is null, which the schema refuses. */
export function parseSpeed(text: string): number | null {
    const t = text.trim().replace(',', '.')
    return /^\d{1,2}(\.\d+)?$/.test(t) ? Number(t) : null
}
