import { format, parseISO } from 'date-fns'

/**
 * Presentation formatters for session detail. Pure, no React, no I/O — the
 * Arena's components never format inline, so a change to how a duration reads
 * lands in one place.
 *
 * Every numeric formatter takes `number | null` and renders an em dash for
 * null. That nullability is not theoretical: production has `duration_minutes`,
 * `load`, `distance_km` and `time` nullable while `20260303000000_init.sql`
 * declares three of them NOT NULL, because production's early migrations were
 * applied by hand. A local stack cannot reproduce it, so the types carry it.
 */

/** Em dash, not a hyphen. One place, so the tests and the UI cannot disagree. */
const MISSING = '—'

export function formatDuration(minutes: number | null): string {
    if (minutes === null) return MISSING

    const hours = Math.floor(minutes / 60)
    const rest = minutes % 60

    if (hours === 0) return `${rest}m`
    if (rest === 0) return `${hours}h`

    return `${hours}h ${rest}m`
}

/** 1 decimal on a box face, 2 in the detail sheet. Callers pass which. */
export function formatDistance(km: number | null, decimals: 1 | 2): string {
    if (km === null) return MISSING

    return `${km.toFixed(decimals)} km`
}

export function formatTe(value: number | null): string {
    return value === null ? MISSING : value.toFixed(1)
}

export function formatLoad(value: number | null): string {
    return value === null ? MISSING : String(value)
}

/** Already trimmed to 'HH:mm' by `daysFromSessions`. Nullable for the same
 * production reason as the others — see the file note above. */
export function formatTime(value: string | null): string {
    return value === null ? MISSING : value
}

/**
 * A bare 'yyyy-MM-dd' read at face value — the same rule the RPCs apply to
 * sessions.date. parseISO on a date-only string builds a local midnight, so no
 * timezone conversion happens and the day cannot shift.
 */
export function formatSessionDate(iso: string): string {
    return format(parseISO(iso), 'EEE d MMM yyyy')
}
