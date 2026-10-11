/**
 * Gym progression: Wathen one-rep-max estimates, the rep range an exercise
 * trains in, the smallest whole-number set that beats the last session, and
 * how a typed set compares with it. Pure functions, no React, no Supabase.
 *
 * Spec: docs/superpowers/specs/2026-10-11-gym-progression-design.md §3.
 */

/** Two estimates closer than this are the same lift; it is also the "strictly greater" margin. */
const EPSILON = 1e-6

/** U+2212. A hyphen-minus reads as a dash next to a number. */
const MINUS = '−'

export interface RepRange {
    min: number
    max: number
}

/** The last session's set, as `GymExercise.last_reps` / `last_weight_kg` carry it. */
export interface LastSet {
    reps: number | null
    weight_kg: number | null
}

export type Suggestion =
    | { kind: 'weighted'; low: { reps: number; kg: number }; high: { reps: number; kg: number } }
    | { kind: 'more-reps'; reps: number }
    | { kind: 'add-weight'; reps: number; kg: 1 }

export interface Comparison {
    status: 'up' | 'same' | 'down'
    /** percent: change of the estimated 1RM. reps: rep difference at 0 kg. kg: weight added to a 0 kg baseline. */
    unit: 'percent' | 'reps' | 'kg'
    /** Signed. */
    delta: number
}

/** Wathen's rep factor: the estimated 1RM per kg lifted for `reps` reps. */
function repFactor(reps: number): number {
    return 100 / (48.8 + 53.8 * Math.exp(-0.075 * reps))
}

/** Wathen 1RM estimate for one set of `reps` reps at `weightKg`. */
export function wathen1RM(weightKg: number, reps: number): number {
    return weightKg * repFactor(reps)
}

function rangeForReps(reps: number): RepRange {
    if (reps <= 8) return { min: 4, max: 8 }
    if (reps <= 12) return { min: 8, max: 12 }
    return { min: 12, max: 20 }
}

/** §3.3: the range comes from default_reps, else from the last logged reps. */
export function repRangeFor(defaultReps: number | null, lastReps: number | null): RepRange | null {
    if (defaultReps != null) return rangeForReps(defaultReps)
    if (lastReps != null) return rangeForReps(lastReps)
    return null
}

/** §3.2: a last set is a baseline only with a whole rep count of at least one. */
function baselineOf(last: LastSet): { reps: number; kg: number } | null {
    if (last.reps == null || !Number.isInteger(last.reps) || last.reps < 1) return null
    return { reps: last.reps, kg: last.weight_kg ?? 0 }
}

/**
 * The smallest whole kg at `reps` whose 1RM is strictly above `target` (§3.4).
 * When `reps` equals the baseline's reps, target / f(reps) is mathematically
 * the baseline weight exactly, and in floating point lands a hair either side
 * of it, so the answer is found by checking, never by floor + 1.
 */
function smallestWinningKg(target: number, reps: number): number {
    let kg = Math.max(0, Math.floor(target / repFactor(reps)))
    while (wathen1RM(kg, reps) <= target + EPSILON) kg += 1
    return kg
}

export function suggestProgression(last: LastSet, range: RepRange | null): Suggestion | null {
    const base = baselineOf(last)
    if (!base || !range) return null
    if (base.kg > 0) {
        const target = wathen1RM(base.kg, base.reps)
        return {
            kind: 'weighted',
            low: { reps: range.min, kg: smallestWinningKg(target, range.min) },
            high: { reps: range.max, kg: smallestWinningKg(target, range.max) },
        }
    }
    // §3.5: at 0 kg the formula gives 0 for any rep count, so climb the
    // range a rep at a time, then start loading at its bottom.
    if (base.reps < range.max) return { kind: 'more-reps', reps: base.reps + 1 }
    return { kind: 'add-weight', reps: range.min, kg: 1 }
}

function parseReps(field: string): number | null {
    const text = field.trim()
    if (text === '') return null
    const reps = Number(text)
    return Number.isInteger(reps) && reps >= 1 ? reps : null
}

function parseKg(field: string): number | null {
    const text = field.trim()
    if (text === '') return null
    const kg = Number(text)
    return Number.isFinite(kg) && kg >= 0 ? kg : null
}

function statusOf(difference: number): Comparison['status'] {
    if (difference > EPSILON) return 'up'
    if (difference < -EPSILON) return 'down'
    return 'same'
}

/** §3.6: how the typed reps and kg compare with the last session, or null for no tag. */
export function compareToLast(last: LastSet, repsField: string, kgField: string): Comparison | null {
    const base = baselineOf(last)
    const reps = parseReps(repsField)
    const kg = parseKg(kgField)
    if (!base || reps == null || kg == null) return null
    if (base.kg > 0) {
        const before = wathen1RM(base.kg, base.reps)
        const difference = wathen1RM(kg, reps) - before
        return { status: statusOf(difference), unit: 'percent', delta: (difference / before) * 100 }
    }
    if (kg > 0) return { status: 'up', unit: 'kg', delta: kg }
    const difference = reps - base.reps
    return { status: statusOf(difference), unit: 'reps', delta: difference }
}

export function formatSuggestion(suggestion: Suggestion): string {
    if (suggestion.kind === 'weighted') {
        const { low, high } = suggestion
        return `${low.reps} × ${low.kg} kg … ${high.reps} × ${high.kg} kg`
    }
    if (suggestion.kind === 'more-reps') return `Next: ${suggestion.reps} reps`
    return `Next: ${suggestion.reps} × ${suggestion.kg} kg`
}

export function formatComparison(comparison: Comparison): string {
    if (comparison.status === 'same') return '= last'
    const sign = comparison.status === 'up' ? '▲ +' : `▼ ${MINUS}`
    const size = Math.abs(comparison.delta)
    if (comparison.unit === 'percent') {
        // One decimal, but a real change never reads as 0.0%.
        return `${sign}${Math.max(0.1, Math.round(size * 10) / 10).toFixed(1)}%`
    }
    if (comparison.unit === 'kg') {
        // The literal weight added, to the column's precision (NUMERIC(6,2)),
        // trailing zeros dropped: 2, 2.5, 0.03. Floored at 0.01 so an "up"
        // never reads +0 kg.
        return `${sign}${Math.max(0.01, Math.round(size * 100) / 100)} kg`
    }
    return `${sign}${size} ${size === 1 ? 'rep' : 'reps'}`
}

/** §3.8: last time plus 5%, at least one second more; with no log, the default. */
export function nextDurationSeconds(lastSeconds: number | null, defaultSeconds: number | null): number | null {
    if (lastSeconds != null && lastSeconds >= 1) {
        return Math.max(lastSeconds + 1, Math.round(lastSeconds * 1.05))
    }
    return defaultSeconds
}
