/**
 * True when the ISO timestamp falls on the same UTC calendar date as `now`.
 * Day boundaries follow UTC dates, matching the gym rotation convention.
 */
export function isCompletedToday(
    lastCompletedAt: string | null,
    now: Date = new Date(),
): boolean {
    if (!lastCompletedAt) return false
    return lastCompletedAt.slice(0, 10) === now.toISOString().slice(0, 10)
}
