import { isTreadmillSport } from '@/utils/garmin/sports'
import { MIN_STRUCTURED_REPS, REFERENCE_DAYS, REFERENCE_MIN_SESSIONS, REFERENCE_SESSIONS } from '@/utils/running/plan/constants'
import { addDays } from '@/utils/running/plan/season'
import type { Environment } from '@/utils/running/plan/types'
import { detectSessionShape, paceAtHr, structuredReps, type ShapeKind, type SignalLap } from './shape'

/**
 * The athlete's own 3×10s and 4×4s, for §7.3's reference (Wave 3 R9). Pure.
 * They come from laps at review time: runs that completed one of these
 * workouts, and every other run whose laps show the shape, so backfilled and
 * unplanned sessions count. A run found only by the HR fallback never counts.
 */

/** A past run: its laps, and the kind of the workout it completed when that was a 3×10 or a 4×4. */
export type HistoryRun = { garmin_activity_id: number; date: string; sport: string | null; laps: readonly SignalLap[]; kind: ShapeKind | null; corrected?: boolean }
export type HistorySession = { garmin_activity_id: number; date: string; kind: ShapeKind; environment: Environment; pace_at_hr: number; corrected?: true }

export function historySessions(runs: readonly HistoryRun[]): HistorySession[] {
    const out: HistorySession[] = []
    for (const run of runs) {
        const shape = detectSessionShape(run.laps)
        // A run whose laps show the other session was not the workout it completed (R7).
        if (shape && run.kind !== null && shape.kind !== run.kind) continue
        const structured = structuredReps(run.laps)
        const found: { kind: ShapeKind; reps: SignalLap[][] } | null = run.kind !== null && structured.length >= MIN_STRUCTURED_REPS
            ? { kind: run.kind, reps: structured }
            : shape
        if (!found) continue
        const pace = paceAtHr(found.reps)
        if (pace === null) continue
        out.push({
            garmin_activity_id: run.garmin_activity_id,
            date: run.date,
            kind: found.kind,
            environment: isTreadmillSport(run.sport) ? 'treadmill' : 'outdoor',
            pace_at_hr: pace,
            ...(run.corrected ? { corrected: true as const } : {}),
        })
    }
    return out
}

/**
 * §7.3 reference: the median pace_at_hr of the last three sessions of this
 * kind and environment, within 84 days before `date` (the run's own day
 * excluded). Null with fewer than two; two are averaged. On the treadmill only
 * corrected sessions count (treadmill belt speeds §7.3): Garmin's own treadmill
 * pace reads slow.
 */
export function referenceFor(sessions: readonly HistorySession[], kind: ShapeKind, environment: Environment, date: string): number | null {
    const since = addDays(date, -REFERENCE_DAYS)
    const paces = sessions
        .filter(s => s.kind === kind && s.environment === environment && (environment !== 'treadmill' || s.corrected === true) && s.date < date && s.date >= since)
        .sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0))
        .slice(0, REFERENCE_SESSIONS)
        .map(s => s.pace_at_hr)
        .sort((a, b) => a - b)
    if (paces.length < REFERENCE_MIN_SESSIONS) return null
    const mid = Math.floor(paces.length / 2)
    return paces.length % 2 === 1 ? paces[mid] : Math.round((paces[mid - 1] + paces[mid]) / 2)
}
