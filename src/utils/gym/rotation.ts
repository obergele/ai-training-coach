import { pickRandomExercises } from '@/utils/workout/random'

const MS_PER_DAY = 86_400_000

/** Exercises last done this many calendar days ago, or more, share one shuffled group. */
const STALE_AFTER_DAYS = 14

export interface RotatableExercise {
    id: string
    sort_order: number
    last_completed_at: string | null
}

/** UTC calendar date (YYYY-MM-DD) of an ISO timestamp. */
function dateKey(iso: string): string {
    return iso.slice(0, 10)
}

/**
 * Order exercises for the gym rotation:
 * - Never-done exercises first, in `sort_order`.
 * - Then every exercise last done 14 or more calendar days before `nowIso`,
 *   as one shuffled group: once an exercise is two weeks overdue, how much
 *   longer it has waited no longer matters.
 * - Then the rest by UTC calendar date of the last completion, oldest first.
 *   Exercises last done on the same date carry equal weight — their relative
 *   order is shuffled on every call, so consecutive sessions present them in
 *   a different order.
 *
 * Does not mutate the input. `rng` replaces Math.random and `nowIso` the
 * current time, for deterministic tests.
 */
export function orderGymExercises<T extends RotatableExercise>(
    exercises: T[],
    rng: () => number = Math.random,
    nowIso: string = new Date().toISOString(),
): T[] {
    const neverDone = exercises
        .filter((ex) => !ex.last_completed_at)
        .sort((a, b) => a.sort_order - b.sort_order)

    const stale: T[] = []
    const byDate = new Map<string, T[]>()
    for (const ex of exercises) {
        if (!ex.last_completed_at) continue
        if (daysBetweenDates(ex.last_completed_at, nowIso) >= STALE_AFTER_DAYS) {
            stale.push(ex)
            continue
        }
        const key = dateKey(ex.last_completed_at)
        const group = byDate.get(key)
        if (group) group.push(ex)
        else byDate.set(key, [ex])
    }

    const ordered: T[] = [...neverDone, ...pickRandomExercises(stale, stale.length, { rng })]
    for (const key of [...byDate.keys()].sort()) {
        const group = byDate.get(key)!
        ordered.push(...pickRandomExercises(group, group.length, { rng }))
    }
    return ordered
}

/**
 * Whole calendar days between two ISO timestamps, compared on UTC dates
 * (time of day is ignored): same date → 0, consecutive dates → 1.
 */
export function daysBetweenDates(earlierIso: string, laterIso: string): number {
    const earlier = Date.parse(dateKey(earlierIso))
    const later = Date.parse(dateKey(laterIso))
    return Math.round((later - earlier) / MS_PER_DAY)
}
