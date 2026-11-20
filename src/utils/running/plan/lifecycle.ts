import { format, parseISO } from 'date-fns'
import { chooseAnchor, fitnessFromAnchor, type PredictorRow, type ResultCandidate } from './anchor'
import { ANCHOR_MAX_AGE_DAYS } from './constants'
import { addWeeks, daysBetween, planStartWeek, weekStartOf } from './season'
import type { Fitness, ManualResult, PlanKind, RaceDistance, WorkoutStatus } from './types'

/**
 * What a save on the Running tab decides before it writes (running plan spec
 * §6.1, §6.2, §9.2; Wave 2b B6–B8). Pure.
 */

export type LockRow = { week_start: string; status: WorkoutStatus }

/** The Monday after the latest week holding a completed or missed workout; null when none is. */
function weekAfterLocked(workouts: readonly LockRow[]): string | null {
    const latest = workouts.filter(w => w.status !== 'planned').map(w => w.week_start).sort().at(-1)
    return latest ? addWeeks(latest, 1) : null
}

/**
 * The first week a save may regenerate from (B7): never before the plan's
 * start, never in the past, and never a week holding a completed or missed
 * workout, because the generator does not size a week around kept slots.
 */
export function firstOpenWeek(workouts: readonly LockRow[], today: string, startWeek: string): string {
    return [startWeek, weekStartOf(today), weekAfterLocked(workouts) ?? startWeek].sort().at(-1)!
}

/**
 * The start week a save gives the plan (B6). A new plan, or a change of kind,
 * starts by §6.1's rule, pushed past any week that already holds a completed
 * or missed workout. A race plan whose goal changes keeps its start, so its
 * phases and cutback rhythm stay where they were.
 */
export function startWeekFor(
    current: { kind: PlanKind; start_week: string } | null,
    kind: PlanKind,
    workouts: readonly LockRow[],
    today: string,
): string {
    if (current && current.kind === kind) return current.start_week
    const rule = planStartWeek(today)
    const after = weekAfterLocked(workouts)
    return after !== null && after > rule ? after : rule
}

/** Null when the race can go in the plan; otherwise the first week it can (B7). */
export function raceDateProblem(raceDate: string, firstOpen: string): string | null {
    if (weekStartOf(raceDate) >= firstOpen) return null
    return `Pick a race day on or after ${format(parseISO(firstOpen), 'EEE d MMM')}: the plan can only change from that week.`
}

/**
 * Null when a save may replace the current plan's race; otherwise why not
 * (final review FIX 1). Only a race plan whose race row is still planned
 * matters. From race day on, until the morning review records the race,
 * neither a new goal nor No race may replace it: either loses its result.
 * Before race day, once race week holds a completed or missed run, the race
 * row lies before the first open week, so a new goal would leave it beside
 * the new race (invariant 4); No race stays open, because a maintenance
 * generation counts no race.
 */
export function unresolvedRaceProblem(input: {
    current: { kind: PlanKind; race_date: string | null } | null
    raceRow: LockRow | undefined
    today: string
    from: string
    /** True for Save goal, false for No race. */
    changingRace: boolean
}): string | null {
    const { current, raceRow } = input
    if (current?.kind !== 'race' || !current.race_date || raceRow?.status !== 'planned') return null
    if (current.race_date <= input.today) {
        return `Your race on ${format(parseISO(current.race_date), 'EEE d MMM')} hasn't been recorded yet. Set your next goal once the morning review has recorded it.`
    }
    if (input.changingRace && raceRow.week_start < input.from) {
        return "Your race week has started, so the race can't change now. Tap No race first, then save your new goal."
    }
    return null
}

const sameResult = (a: ManualResult | null, b: ManualResult | null) =>
    a === b || (a !== null && b !== null && a.distance_m === b.distance_m && a.seconds === b.seconds && a.date === b.date)

/**
 * The fitness a save stores (§6.2, B8). An unchanged result keeps the stored
 * fitness, so an HR-only edit never undoes a re-anchor or a detraining. A new
 * or removed result re-chooses: the more recent of that result and a measured
 * anchor the plan already holds (a time trial or race within 56 days; a
 * manual result wins a same-date tie, D6), else Garmin's race predictor.
 * Null when there is no anchor at all: the form then asks for a result.
 */
export function resolveFitness(input: {
    today: string
    distance: RaceDistance | null
    prior: Fitness | null
    priorManual: ManualResult | null
    manual: ManualResult | null
    predictor: PredictorRow | null
}): Fitness | null {
    const { prior } = input
    if (prior && sameResult(input.manual, input.priorManual)) return prior
    const results: ResultCandidate[] = input.manual ? [{ source: 'manual', ...input.manual, environment: 'outdoor' }] : []
    const anchor = chooseAnchor({ today: input.today, distance: input.distance, results, predictor: input.predictor })
    const measured = prior && (prior.source === 'time_trial' || prior.source === 'race')
        && daysBetween(prior.date, input.today) <= ANCHOR_MAX_AGE_DAYS ? prior : null
    if (measured && (!anchor || anchor.source === 'race_predictor' || measured.date > anchor.date)) return measured
    return anchor ? fitnessFromAnchor(anchor, prior) : null
}
