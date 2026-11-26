const num = (value: unknown): number | null => (value === null || value === undefined ? null : Number(value))

/** A run's distance: the belt's when the owner corrected it, else Garmin's (spec §7.2). NUMERIC may arrive as a string. */
export function runDistanceKm(row: { distance_km?: unknown; belt_distance_km?: unknown }): number | null {
    return num(row.belt_distance_km) ?? num(row.distance_km)
}

/** Spec §5: a run is corrected when its belt distance is set. */
export function isCorrected(row: { belt_distance_km?: unknown }): boolean {
    return num(row.belt_distance_km) !== null
}
