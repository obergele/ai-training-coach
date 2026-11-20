import type { WeeklyTarget } from '@/utils/planner/profile'
import { addDays, weekStartOf } from '@/utils/running/plan/season'
import { windowDates } from './window'
import {
    MAX_SESSION_MINUTES,
    MIN_SESSION_MINUTES,
    type ActivityTypeInput,
    type Intensity,
    type PrescribedRun,
    type RunWorkoutInput,
    type RunningBrief,
    type RunningInput,
} from './types'

/**
 * The running block of the Morning Coach's brief (running plan spec §8). Pure.
 * `prescribed` holds only runs the coach may place: planned, in a week the
 * window touches, with an activity type of their category (plan decision C8),
 * not held by a session that has started (C4), and the race only once its day
 * is inside the window (C6).
 */

/** The activity type categories a run is placed on (§8). */
export const RUN_CATEGORIES: readonly string[] = ['RUN', 'TREADMILL']

/** Ordering for the run rules: a run is softened when its intensity drops (plan decision C5). */
export const INTENSITY_RANK: Record<Intensity, number> = { easy: 0, moderate: 1, hard: 2 }

/** A run's session length: its estimate, inside the bounds every session keeps (plan decision C7). */
export function sessionMinutes(estMinutes: number): number {
    return Math.min(MAX_SESSION_MINUTES, Math.max(MIN_SESSION_MINUTES, estMinutes))
}

function byName(a: ActivityTypeInput, b: ActivityTypeInput): number {
    return a.name < b.name ? -1 : a.name > b.name ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0
}

/** The owner's first type by name in the run's category: TREADMILL for a treadmill run, RUN for every other run and always for the race. */
export function runActivityTypeId(workout: Pick<RunWorkoutInput, 'environment' | 'kind'>, types: readonly ActivityTypeInput[]): string | null {
    const category = workout.environment === 'treadmill' && workout.kind !== 'race' ? 'TREADMILL' : 'RUN'
    return types.filter(t => t.category === category).sort(byName)[0]?.id ?? null
}

/** §8: while a plan exists its runs replace the RUN and TREADMILL weekly targets. */
export function withoutRunTargets(targets: readonly WeeklyTarget[], types: readonly ActivityTypeInput[]): WeeklyTarget[] {
    const runTypes = new Set(types.filter(t => RUN_CATEGORIES.includes(t.category)).map(t => t.id))
    return targets.filter(t => !runTypes.has(t.activity_type_id))
}

export function buildRunningBrief(input: {
    running: RunningInput
    today: string
    activityTypes: readonly ActivityTypeInput[]
    /** Workouts a started session holds (plan decision C4). */
    heldByStarted: ReadonlySet<string>
}): RunningBrief {
    const { running, today, activityTypes, heldByStarted } = input
    const dates = windowDates(today)
    const first = dates[0]
    const last = dates[dates.length - 1]
    const thisMonday = weekStartOf(today)
    const thisWeek = running.workouts.filter(w => w.week_start === thisMonday).sort((a, b) => a.slot - b.slot)
    const anchor = thisWeek.find(w => w.slot === 2) ?? thisWeek[0] ?? null

    const ordered = [...running.workouts].sort((a, b) => (a.week_start < b.week_start ? -1 : a.week_start > b.week_start ? 1 : a.slot - b.slot))
    const prescribed: PrescribedRun[] = []
    for (const w of ordered) {
        const weekEnd = addDays(w.week_start, 6)
        if (w.status !== 'planned' || weekEnd < first || w.week_start > last || heldByStarted.has(w.id)) continue
        const fixed = w.kind === 'race' ? running.race_date : null
        if (w.kind === 'race' && (fixed === null || fixed < first || fixed > last)) continue
        const typeId = runActivityTypeId(w, activityTypes)
        if (typeId === null) continue
        prescribed.push({
            workout_id: w.id,
            week_start: w.week_start,
            week_end: weekEnd,
            slot: w.slot,
            kind: w.kind,
            intensity: w.intensity,
            est_minutes: sessionMinutes(w.est_minutes),
            title: w.title,
            activity_type_id: typeId,
            fixed_date: fixed,
        })
    }

    return {
        phase: anchor?.phase ?? null,
        environment: anchor?.environment ?? null,
        race_date: running.race_date,
        last_review: running.lastReview,
        prescribed,
    }
}
