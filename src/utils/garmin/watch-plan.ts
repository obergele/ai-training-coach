import { WATCH_PRUNE_DAYS, WATCH_WINDOW_DAYS } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'

/**
 * What the watch reconcile does with each planned session (running plan spec
 * §10.2; Wave 4 plan decision W4). Pure: it reads row state only, so running
 * the reconcile again is always safe.
 */

/** One planned_sessions row as the watch reconcile reads it. */
export type WatchRow = {
    id: string
    status: 'planned' | 'cancelled'
    planned_date: string
    running_workout_id: string | null
    title: string | null
    notes: string | null
    intensity: string | null
    duration_minutes: number | null
    updated_at: string
    google_event_id: string | null
    garmin_workout_id: number | null
    garmin_schedule_id: number | null
    garmin_synced_at: string | null
}

export const WATCH_ROW_COLUMNS =
    'id, status, planned_date, running_workout_id, title, notes, intensity, duration_minutes, updated_at, google_event_id, garmin_workout_id, garmin_schedule_id, garmin_synced_at'

/** A row holding a workout: what the reconcile removes, recreates or forgets (running plan Wave 8 S12). */
export type HeldRow = WatchRow & { garmin_workout_id: number }

export function holdsWorkout(row: WatchRow): row is HeldRow {
    return row.garmin_workout_id !== null
}

export type WatchWork = { create: WatchRow[]; recreate: HeldRow[]; remove: HeldRow[] }

/** The last day the watch holds, today being the first (§10.1). */
export function watchWindowEnd(today: string): string {
    return addDays(today, WATCH_WINDOW_DAYS - 1)
}

export function planWatchSync(rows: readonly WatchRow[], ctx: { today: string; sendToWatch: boolean }): WatchWork {
    const windowEnd = watchWindowEnd(ctx.today)
    const pruneOnOrBefore = addDays(ctx.today, -WATCH_PRUNE_DAYS)
    const work: WatchWork = { create: [], recreate: [], remove: [] }
    for (const row of rows) {
        const inWindow = row.planned_date >= ctx.today && row.planned_date <= windowEnd
        if (!holdsWorkout(row)) {
            if (ctx.sendToWatch && row.status === 'planned' && row.running_workout_id !== null && inWindow) work.create.push(row)
            continue
        }
        // 1. Cancelled, sending off, or old enough to prune.
        if (row.status === 'cancelled' || !ctx.sendToWatch || row.planned_date <= pruneOnOrBefore) {
            work.remove.push(row)
            continue
        }
        // 2. The past is left alone until the prune: the run may have been recorded against this workout.
        if (row.planned_date < ctx.today) continue
        // 3. No longer one of the plan's runs.
        if (row.running_workout_id === null) {
            work.remove.push(row)
            continue
        }
        // 4. Changed since it was sent, or its send never finished.
        const stale = row.garmin_synced_at === null || Date.parse(row.updated_at) > Date.parse(row.garmin_synced_at)
        if (!stale) continue
        if (inWindow) work.recreate.push(row)
        else work.remove.push(row)
    }
    return work
}
