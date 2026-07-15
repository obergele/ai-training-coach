export interface PickRandomOptions {
    /**
     * Exercise id to leave out of the draw (the one just completed). The
     * exclusion is ignored when the remaining pool could no longer fill
     * `count` cards, so a tiny pool keeps showing a full set.
     */
    excludeId?: string
    /** Replacement for Math.random (returns [0, 1)); lets tests seed the draw. */
    rng?: () => number
}

/**
 * Draw `count` distinct items uniformly at random from `pool` without
 * mutating it. Returns the whole pool (shuffled) when it has `count` or
 * fewer items.
 */
export function pickRandomExercises<T extends { id: string }>(
    pool: T[],
    count: number,
    options: PickRandomOptions = {},
): T[] {
    const { excludeId, rng = Math.random } = options

    if (count <= 0 || pool.length === 0) return []

    const candidates =
        excludeId !== undefined && pool.length - 1 >= count
            ? pool.filter((item) => item.id !== excludeId)
            : [...pool]

    // Fisher–Yates shuffle, then take the first `count`.
    for (let i = candidates.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1))
        ;[candidates[i], candidates[j]] = [candidates[j], candidates[i]]
    }

    return candidates.slice(0, count)
}
