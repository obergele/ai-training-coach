/**
 * Garmin activityType.typeKeys that count as running (running plan spec §4.1),
 * pinned against the owner's history by the spike
 * (docs/superpowers/spikes/2026-11-19-running-plan-garmin.md §2).
 */
export const RUNNING_SPORTS = [
    'running',
    'treadmill_running',
    'indoor_running',
    'trail_running',
    'track_running',
    'virtual_run',
] as const

/** Indoor running: pace from the watch is unreliable, HR carries the judgement (spec §7.3). */
export const TREADMILL_SPORTS = ['treadmill_running', 'indoor_running'] as const

export function isRunningSport(sport: string | null): boolean {
    return sport !== null && (RUNNING_SPORTS as readonly string[]).includes(sport)
}

export function isTreadmillSport(sport: string | null): boolean {
    return sport !== null && (TREADMILL_SPORTS as readonly string[]).includes(sport)
}
