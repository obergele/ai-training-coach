import { AFTER_RACE_WINDOW_WEEKS } from './constants'
import type { GenerateInput, GenerateResult } from './generate'
import { PROGRESSING } from './invariants'
import { addWeeks } from './season'

/**
 * The after-race window (spec §6.9; Wave 5 V2). For a few weeks after a race, longest_30d_km still holds
 * the race plan's long runs (only the race itself is left out). So a maintenance generation that starts
 * after the after-race week, and no later than AFTER_RACE_WINDOW_WEEKS after it, takes its long-run
 * references from a lead-in instead: the same generation run from the after-race week, as if every
 * planned long run had been run, with completed and missed long runs as they are. `refLong` is the last
 * progressing, non-cutback long run before `fromWeek`; `prevLong` is the long run of the week before it.
 * Null outside the window. The caller takes the lesser of each and longest_30d_km.
 *
 * The lead-in uses today's volume inputs, so a longest_30d_km that has fallen since the after-race week
 * restarts its progression lower; the caller's `min` bounds the result by it anyway.
 *
 * Null, too, for a plan that starts after its after-race week (Wave 5, final review). generatePlan clamps
 * `fromWeek` up to the plan's start_week, so the lead-in would start inside the window again and recurse
 * until the stack overflowed. No code path stores such a plan today; if one ever did, it would generate
 * without a lead-in.
 *
 * The lead-in is drafted with `draft`, which never checks the invariants (Wave 6 U7): its drafts are
 * never written, and the generation that asked for it checks its own result against the references
 * returned here. So a lead-in cannot throw PlanInvariantError, and ops.ts never blames the review's
 * operations for a violation only the lead-in would have had.
 */
export function afterRaceReferences(
    input: GenerateInput,
    fromWeek: string,
    draft: (input: GenerateInput) => Pick<GenerateResult, 'drafts' | 'weeks'>,
): { refLong: number; prevLong: number } | null {
    const afterRace = input.plan.kind === 'maintenance' ? input.plan.adjustments?.after_race : undefined
    if (!afterRace || afterRace.week < input.plan.start_week) return null
    if (fromWeek <= afterRace.week || fromWeek > addWeeks(afterRace.week, AFTER_RACE_WINDOW_WEEKS)) return null
    // This call starts at the after-race week itself, which is outside the window: it takes no lead-in of its own.
    const lead = draft({ ...input, fromWeek: afterRace.week })
    const kept = new Map(input.existing.filter(r => r.slot === 2 && r.status !== 'planned').map(r => [r.week_start, r.distance_km]))
    const drafted = new Map(lead.drafts.filter(d => d.slot === 2).map(d => [d.week_start, d.distance_km]))
    let refLong = input.volume.longest_30d_km
    let prevLong = input.volume.longest_30d_km
    for (const week of lead.weeks) {
        if (week.week_start >= fromWeek) break
        const km = kept.get(week.week_start) ?? drafted.get(week.week_start)
        if (km === undefined) continue
        prevLong = km
        if (PROGRESSING.includes(week.phase) && !week.cutback) refLong = km
    }
    return { refLong, prevLong }
}
