import { addDays, format, getDay, parseISO } from 'date-fns'
import { formatInTimeZone } from 'date-fns-tz'
import { WEEKDAY_LABELS } from '@/utils/planner/profile'
import { hrvCheck } from './hrv'
import { buildRunningBrief, withoutRunTargets } from './running-brief'
import { hhmm, isFrozen, windowDates } from './window'
import type { Brief, BriefInputs, GymLogInput } from './types'

/**
 * The single user message the coach reads (spec §6.2). Pure: a function of
 * rows the caller already fetched. Everything in it is the calling user's
 * own data.
 *
 * Determinism matters twice. The golden test pins the shape, so a change
 * here is a reviewable diff. And the retry turn re-sends this exact string
 * as a cached block, so it must serialise identically both times.
 * Every list is sorted explicitly with plain string comparison, never
 * localeCompare, which varies by runtime locale.
 */

const HISTORY_DAYS = 14
const READINESS_DAYS = 7
const WEIGHT_ENTRIES = 4

function byString<T>(key: (item: T) => string) {
    return (a: T, b: T) => {
        const ka = key(a)
        const kb = key(b)
        return ka < kb ? -1 : ka > kb ? 1 : 0
    }
}

function topSet(logs: GymLogInput[]): string {
    const timed = logs[0].exercise_type === 'sets_time'
    const best = [...logs].sort((a, b) =>
        timed
            ? (b.duration_seconds ?? 0) - (a.duration_seconds ?? 0)
            : (b.weight_kg ?? 0) - (a.weight_kg ?? 0) || (b.reps ?? 0) - (a.reps ?? 0),
    )[0]
    const sets = best.sets ?? 1
    if (timed) return `${sets}×${best.duration_seconds ?? 0} s`
    const reps = best.reps ?? 0
    return best.weight_kg === null ? `${sets}×${reps}` : `${sets}×${reps} @ ${best.weight_kg} kg`
}

export function buildBrief(inputs: BriefInputs): Brief {
    const { clock } = inputs
    const dates = windowDates(clock.today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    const today = parseISO(clock.today)
    const readinessFrom = format(addDays(today, -(READINESS_DAYS - 1)), 'yyyy-MM-dd')
    const historyFrom = format(addDays(today, -(HISTORY_DAYS - 1)), 'yyyy-MM-dd')
    const localDate = (iso: string) => formatInTimeZone(new Date(iso), clock.timezone, 'yyyy-MM-dd')
    const nameById = new Map(inputs.activityTypes.map(type => [type.id, type.name]))
    const ownEvents = new Set(inputs.ownEventIds)

    const gymByDate = new Map<string, Map<string, GymLogInput[]>>()
    for (const log of inputs.gymLogs) {
        const date = localDate(log.completed_at)
        if (date < historyFrom || date > clock.today) continue
        const exercises = gymByDate.get(date) ?? new Map<string, GymLogInput[]>()
        exercises.set(log.exercise_name, [...(exercises.get(log.exercise_name) ?? []), log])
        gymByDate.set(date, exercises)
    }

    const currentPlan = inputs.planRows
        .filter(r => r.status === 'planned' && r.planned_date >= first && r.planned_date <= last)
        .sort(byString(r => `${r.planned_date} ${r.planned_time ?? '99'} ${r.id}`))
        .map(r => ({
            id: r.id,
            date: r.planned_date,
            start_time: r.planned_time === null ? null : hhmm(r.planned_time),
            duration_minutes: r.duration_minutes,
            activity_type_id: r.activity_type_id,
            title: r.title,
            notes: r.notes,
            intensity: r.intensity,
            source: r.source,
            locked: r.source === 'commitment',
            started: isFrozen(r, clock),
            running_workout_id: r.running_workout_id,
        }))
    // Plan decision C4: a run a started session holds is the app's to keep, never the coach's to place again.
    const heldByStarted = new Set(currentPlan.flatMap(r => (r.started && r.running_workout_id !== null ? [r.running_workout_id] : [])))

    return {
        today: {
            date: clock.today,
            weekday: WEEKDAY_LABELS[getDay(today)],
            local_time: clock.localTime,
            timezone: clock.timezone,
        },
        profile: {
            weekly_targets: inputs.running === null ? inputs.profile.weekly_targets : withoutRunTargets(inputs.profile.weekly_targets, inputs.activityTypes),
            commitments: inputs.profile.commitments,
            coach_notes: inputs.profile.coach_notes,
            timeframe: inputs.timeframe,
        },
        readiness: inputs.metrics
            .filter(m => m.date >= readinessFrom && m.date <= clock.today)
            .sort(byString(m => m.date))
            .map(m => ({
                date: m.date,
                resting_hr: m.resting_hr,
                hrv_last_night: m.hrv_last_night,
                hrv_weekly_avg: m.hrv_weekly_avg,
                hrv_status: m.hrv_status,
                sleep_score: m.sleep_score,
                sleep_minutes: m.sleep_minutes,
                body_battery_wake: m.body_battery_wake,
                stress_avg: m.stress_avg,
                training_readiness: m.training_readiness,
                training_status: m.training_status,
                acute_load: m.acute_load,
                load_ratio: m.load_ratio,
                vo2max: m.vo2max,
                steps: m.steps,
            })),
        hrv_check: hrvCheck(clock.today, inputs.metrics),
        garmin_activities: [...inputs.garminActivities]
            .sort(byString(a => a.started_at))
            .map(a => ({
                date: localDate(a.started_at),
                sport: a.sport,
                duration_minutes: a.duration_minutes,
                distance_km: a.distance_km,
                avg_hr: a.avg_hr,
                aerobic_te: a.aerobic_te,
                anaerobic_te: a.anaerobic_te,
                training_load: a.training_load,
            }))
            .filter(a => a.date >= historyFrom && a.date <= clock.today),
        app_sessions: inputs.sessions
            .filter(s => s.date >= historyFrom && s.date <= clock.today)
            .sort(byString(s => s.date))
            .map(s => ({
                date: s.date,
                activity: nameById.get(s.activity_type_id) ?? 'Unknown',
                duration_minutes: s.duration_minutes,
                distance_km: s.distance_km,
                aerobic_te: s.aerobic_te,
                anaerobic_te: s.anaerobic_te,
                load: s.load,
            })),
        gym_days: [...gymByDate.entries()]
            .sort(byString(([date]) => date))
            .map(([date, exercises]) => ({
                date,
                exercises: [...exercises.entries()]
                    .sort(byString(([name]) => name))
                    .map(([name, logs]) => ({ name, top_set: topSet(logs) })),
            })),
        weight: [...inputs.weights]
            .sort(byString(w => w.date))
            .slice(-WEIGHT_ENTRIES)
            .map(w => ({
                date: w.date,
                weight_kg: w.weight_kg,
                muscle_mass_kg: w.muscle_mass_kg,
                body_fat_mass_kg: w.body_fat_mass_kg,
            })),
        current_plan: currentPlan,
        running: inputs.running === null
            ? null
            : buildRunningBrief({ running: inputs.running, today: clock.today, activityTypes: inputs.activityTypes, heldByStarted }),
        calendar_busy: inputs.busy
            .filter(b => !(b.eventId !== undefined && ownEvents.has(b.eventId)))
            .map(b => ({ date: b.start.slice(0, 10), start_time: b.start.slice(11, 16), end_time: b.end.slice(11, 16) }))
            .filter(b => b.date >= first && b.date <= last)
            .sort(byString(b => `${b.date} ${b.start_time} ${b.end_time}`)),
        activity_types: [...inputs.activityTypes]
            .sort(byString(t => t.name))
            .map(t => ({ id: t.id, name: t.name, category: t.category })),
    }
}
