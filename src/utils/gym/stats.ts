/**
 * Gym stats: the series behind /stats' single chart. Estimated one-rep max per
 * day, and rep count / average weight / total volume per day, week, month or
 * year. Pure functions, no React, no Supabase. Dates are bucketed in local
 * time, so they run in the browser; weeks are ISO weeks, as everywhere else.
 */
import {
    addDays,
    addMonths,
    addWeeks,
    addYears,
    format,
    parseISO,
    startOfDay,
    startOfISOWeek,
    startOfMonth,
    startOfYear,
    subMonths,
    subYears,
} from 'date-fns'
import { wathen1RM } from './progression'

export type Timeframe = '1M' | '3M' | '6M' | '1Y' | 'all'
export type Bucket = 'day' | 'week' | 'month' | 'year'
export type VolumeMetric = 'reps' | 'weight' | 'volume'

export type StatLog = {
    completed_at: string
    sets: number | null
    reps: number | null
    weight_kg: number | null
}

export type RepMaxPoint = { ts: number; oneRepMax: number; sets: number; reps: number; weightKg: number }
export type VolumePoint = { ts: number; value: number | null }

const START_OF: Record<Bucket, (date: Date) => Date> = {
    day: startOfDay,
    week: startOfISOWeek,
    month: startOfMonth,
    year: startOfYear,
}

const NEXT: Record<Bucket, (date: Date, amount: number) => Date> = {
    day: addDays,
    week: addWeeks,
    month: addMonths,
    year: addYears,
}

const GO_BACK: Record<Exclude<Timeframe, 'all'>, (now: Date) => Date> = {
    '1M': (now) => subMonths(now, 1),
    '3M': (now) => subMonths(now, 3),
    '6M': (now) => subMonths(now, 6),
    '1Y': (now) => subYears(now, 1),
}

/**
 * Where a timeframe begins, snapped back to the start of its first period so
 * the first bar is never a partial one. Null for all time.
 */
export function rangeStart(timeframe: Timeframe, bucket: Bucket, now: Date): Date | null {
    if (timeframe === 'all') return null
    return START_OF[bucket](GO_BACK[timeframe](now))
}

type CompleteLog = { at: Date; sets: number; reps: number; kg: number }

/** Logs with both sets and reps, from `start` on. A missing weight counts as 0 kg. */
function completeLogs(logs: StatLog[], start: Date | null): CompleteLog[] {
    const out: CompleteLog[] = []
    for (const l of logs) {
        if (l.sets == null || l.reps == null) continue
        const at = parseISO(l.completed_at)
        if (start && at < start) continue
        out.push({ at, sets: l.sets, reps: l.reps, kg: l.weight_kg ?? 0 })
    }
    return out
}

const round1 = (n: number) => Math.round(n * 10) / 10

/**
 * One point per day logged: that day's best Wathen estimate. 0 kg sets have no
 * one-rep max and are left out.
 */
export function repMaxSeries(logs: StatLog[], start: Date | null): RepMaxPoint[] {
    const best = new Map<number, { oneRepMax: number; log: CompleteLog }>()

    for (const log of completeLogs(logs, start)) {
        if (log.kg <= 0) continue
        const day = startOfDay(log.at).getTime()
        const oneRepMax = wathen1RM(log.kg, log.reps)
        const current = best.get(day)
        if (!current || oneRepMax > current.oneRepMax) best.set(day, { oneRepMax, log })
    }

    return [...best.entries()]
        .sort(([a], [b]) => a - b)
        .map(([ts, { oneRepMax, log }]) => ({
            ts,
            oneRepMax: round1(oneRepMax),
            sets: log.sets,
            reps: log.reps,
            weightKg: log.kg,
        }))
}

/**
 * One slot per period from the range start (or the first log) to now, null
 * where nothing counts. Rep count is sets × reps and total volume sets × reps
 * × kg, both summed; weight is the mean kg of the period's logs, 0 kg ones
 * excluded. Empty when no slot has a value.
 */
export function volumeSeries(
    logs: StatLog[],
    { start, now, bucket, metric }: { start: Date | null; now: Date; bucket: Bucket; metric: VolumeMetric },
): VolumePoint[] {
    const included = completeLogs(logs, start).filter((l) => l.at <= now)
    const totals = new Map<number, { sum: number; count: number }>()

    for (const log of included) {
        if (metric === 'weight' && log.kg <= 0) continue
        const key = START_OF[bucket](log.at).getTime()
        const entry = totals.get(key) ?? { sum: 0, count: 0 }
        if (metric === 'reps') entry.sum += log.sets * log.reps
        else if (metric === 'volume') entry.sum += log.sets * log.reps * log.kg
        else entry.sum += log.kg
        entry.count++
        totals.set(key, entry)
    }

    if (totals.size === 0) return []

    const first = start ?? new Date(Math.min(...totals.keys()))
    const points: VolumePoint[] = []
    for (let slot = START_OF[bucket](first); slot <= now; slot = NEXT[bucket](slot, 1)) {
        const entry = totals.get(slot.getTime())
        let value: number | null = null
        if (entry) value = metric === 'weight' ? round1(entry.sum / entry.count) : Math.round(entry.sum)
        points.push({ ts: slot.getTime(), value })
    }
    return points
}

/** How a period is named in the chart's tooltip. Weeks carry their ISO year. */
export function bucketLabel(ts: number, bucket: Bucket): string {
    switch (bucket) {
        case 'day':
            return format(ts, 'MMM d, yyyy')
        case 'week':
            return format(ts, "'Week' I, R")
        case 'month':
            return format(ts, 'MMM yyyy')
        case 'year':
            return format(ts, 'yyyy')
    }
}

/** The exercises that have at least one log, in the order given. */
export function loggedExercises<T extends { id: string }>(exercises: T[], logs: { exercise_id: string }[]): T[] {
    const logged = new Set(logs.map((l) => l.exercise_id))
    return exercises.filter((e) => logged.has(e.id))
}

/** The exercise of the most recent log, or null when there is none. */
export function mostRecentlyLogged(logs: { exercise_id: string; completed_at: string }[]): string | null {
    let latest: { exercise_id: string; at: number } | null = null
    for (const l of logs) {
        const at = parseISO(l.completed_at).getTime()
        if (!latest || at > latest.at) latest = { exercise_id: l.exercise_id, at }
    }
    return latest?.exercise_id ?? null
}
