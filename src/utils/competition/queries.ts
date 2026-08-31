import { addDays, format } from 'date-fns'
import { createClient } from '@/utils/supabase/server'
import {
    buildWeekScore,
    buildYearGrid,
    toContext,
    type MemberRow,
    type WeekSessionRow,
    type YearCountRow,
} from './compose'
import type { CompetitionContext, PlayerSlot, WeekScore, WorkoutCategory, YearGrid } from './types'
import { getCompetitionWeek, getPreviousIsoWeek, getWeekStartFor } from './week'

/** What `createClient()` resolves to — one client, reused for both RPC calls a loader makes. */
type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>

/**
 * One row of the legacy `get_competition_week` RPC: one row per (slot, day,
 * category) carrying a count, not one row per session. `daysFromSessions`
 * (arena-wave-8) needs the latter, so `sessionsFromCounts` below expands a
 * count into that many session rows for `buildWeekScore` to consume.
 *
 * Temporary. Arena-wave-8's SQL task introduces `get_competition_week_detail`,
 * which returns real per-session rows; once this loader calls that RPC
 * instead, this type and `sessionsFromCounts` are dead code to delete.
 */
export type WeekCountRow = {
    slot: PlayerSlot
    day_index: number
    category: WorkoutCategory
    workout_count: number
}

/**
 * Expands aggregate counts into placeholder session rows: same slot, day and
 * category per unit of count, so the categories `daysFromSessions` derives —
 * and therefore points, run/gym counts and the safety net — are unchanged
 * from the pre-arena-wave-8 behaviour. The RPC this reads from has no
 * per-session detail to give, so every detail field is null or empty; no
 * screen in production renders session detail from this path yet.
 */
export function sessionsFromCounts(rows: WeekCountRow[]): WeekSessionRow[] {
    const sessions: WeekSessionRow[] = []

    for (const row of rows) {
        for (let n = 0; n < row.workout_count; n += 1) {
            sessions.push({
                slot: row.slot,
                day_index: row.day_index,
                category: row.category,
                activity_name: '',
                session_date: '',
                session_time: '00:00:00',
                duration_minutes: null,
                distance_km: null,
                aerobic_te: null,
                anaerobic_te: null,
                load: null,
            })
        }
    }

    return sessions
}

/**
 * Server-only competition data access.
 *
 * `loadArenaScreen`, at the bottom of this file, is what the `/arena` route
 * actually uses: one context RPC plus three aggregate RPCs, in parallel, on
 * one Supabase client. It is the only loader `page.tsx` calls.
 *
 * `loadMyCompetition`, `loadWeekScore`, `loadCurrentWeekScore` and
 * `loadYearGrid` below are single-dataset loaders — each resolves its own
 * context and fetches exactly one thing. They remain a supported public
 * interface: a future screen that genuinely needs only one dataset (a past
 * year's grid for a year selector, say) should call the one it needs rather
 * than pulling in `loadArenaScreen`'s three-RPC batch for a single value. But
 * as of this writing they have **no production caller** — do not read their
 * presence here as evidence that some screen composes its data by calling
 * several of them; grep for callers before assuming one is load-bearing.
 * Calling more than one of these on the same request re-resolves the
 * competition context once per call, which is the seven-round-trip cost
 * `loadArenaScreen` exists to avoid for `/arena` specifically.
 *
 * Each loader returns null on any failure rather than throwing: a screen that
 * cannot read the competition renders an empty state, it does not crash.
 * Every RPC result is checked for `error` before its `data` is used.
 * `loadArenaScreen` is the one exception — see its own doc comment below for
 * why it reports a failed context RPC distinctly from "no competition".
 *
 * Two round trips per single-dataset screen is deliberate. The context RPC is
 * what supplies the competition id, and passing that id explicitly is what
 * makes the membership check in each aggregate function the authorization
 * boundary. Both round trips share the one Supabase client `createClient()`
 * builds for the loader — a second client would be redundant, not safer.
 *
 * Each exported loader reads the clock exactly once, into a `now` that is
 * then threaded down as a parameter rather than re-read. `compose.ts` takes
 * `now` as a parameter for the same reason: a loader that read the clock
 * twice (once to resolve "the current week", once inside `isWeekComplete`)
 * could straddle a clock boundary — most concretely Sunday midnight — and
 * have its two reads disagree about which week is current, scoring the
 * just-requested week as finished when it was still in progress when asked.
 * The single-dataset loaders below read `now` internally; `loadArenaScreen`
 * takes it as an explicit parameter instead, for the same reason applied one
 * level up — a future change to how "the current week" is derived should not
 * have two homes that can disagree.
 */
async function loadMembers(supabase: SupabaseServerClient): Promise<MemberRow[] | null> {
    const { data, error } = await supabase.rpc('get_my_competition')

    if (error) {
        console.error('Failed to load competition:', error.message)
        return null
    }

    return (data ?? []) as MemberRow[]
}

/**
 * `loadMembers` returns `null` only when the RPC itself errored — an
 * outage, not a state of the caller's account. `toContext` returning `null`
 * is the opposite: the RPC succeeded and the caller genuinely has no
 * competition. Collapsing those into one `null` is exactly what let a
 * transient outage render as "you are not part of a competition" (F2), so
 * this stays a three-way result rather than a nullable one.
 */
type ContextResult =
    | { status: 'ok'; members: MemberRow[]; context: CompetitionContext }
    | { status: 'no-competition' }
    | { status: 'error' }

async function loadContext(supabase: SupabaseServerClient): Promise<ContextResult> {
    const members = await loadMembers(supabase)
    if (!members) return { status: 'error' }

    const context = toContext(members)
    if (!context) return { status: 'no-competition' }

    return { status: 'ok', members, context }
}

export async function loadMyCompetition(): Promise<CompetitionContext | null> {
    const supabase = await createClient()
    const loaded = await loadContext(supabase)

    return loaded.status === 'ok' ? loaded.context : null
}

async function weekScoreFor(
    supabase: SupabaseServerClient,
    members: MemberRow[],
    context: CompetitionContext,
    isoYear: number,
    isoWeek: number,
    now: Date,
): Promise<WeekScore | null> {
    const { data, error } = await supabase.rpc('get_competition_week', {
        p_competition_id: context.competitionId,
        p_iso_year: isoYear,
        p_iso_week: isoWeek,
    })

    if (error) {
        console.error('Failed to load competition week:', error.message)
        return null
    }

    return buildWeekScore(
        members,
        sessionsFromCounts((data ?? []) as WeekCountRow[]),
        isoYear,
        isoWeek,
        now,
    )
}

export async function loadWeekScore(isoYear: number, isoWeek: number): Promise<WeekScore | null> {
    const supabase = await createClient()
    const now = new Date()

    const loaded = await loadContext(supabase)
    if (loaded.status !== 'ok') return null

    return weekScoreFor(supabase, loaded.members, loaded.context, isoYear, isoWeek, now)
}

export async function loadCurrentWeekScore(): Promise<WeekScore | null> {
    const supabase = await createClient()
    const now = new Date()

    const loaded = await loadContext(supabase)
    if (loaded.status !== 'ok') return null

    const { isoYear, isoWeek } = getCompetitionWeek(now, loaded.context.timezone)

    return weekScoreFor(supabase, loaded.members, loaded.context, isoYear, isoWeek, now)
}

async function yearGridFor(
    supabase: SupabaseServerClient,
    members: MemberRow[],
    context: CompetitionContext,
    isoYear: number,
    now: Date,
): Promise<YearGrid | null> {
    const { data, error } = await supabase.rpc('get_competition_year', {
        p_competition_id: context.competitionId,
        p_iso_year: isoYear,
    })

    if (error) {
        console.error('Failed to load competition year:', error.message)
        return null
    }

    return buildYearGrid(members, (data ?? []) as YearCountRow[], isoYear, now)
}

export async function loadYearGrid(isoYear: number): Promise<YearGrid | null> {
    const supabase = await createClient()
    const now = new Date()

    const loaded = await loadContext(supabase)
    if (loaded.status !== 'ok') return null

    return yearGridFor(supabase, loaded.members, loaded.context, isoYear, now)
}

/**
 * Everything the /arena route needs, on one client, resolving the competition
 * context once.
 *
 * The four loaders above each resolve their own context, which is right when a
 * caller wants one dataset and wrong when it wants three: calling them
 * separately costs seven round trips and four clients for one page render.
 *
 * A `null` *field* means that one aggregate RPC failed, which must not take
 * the other two down with it — the screen still opens.
 */
export type ArenaScreenData = {
    competition: CompetitionContext
    thisWeek: WeekScore | null
    lastWeek: WeekScore | null
    yearGrid: YearGrid | null
}

/**
 * Three outcomes, not two: `'no-competition'` is a normal state — the caller
 * genuinely has no rivalry, and `page.tsx` renders the designed empty card
 * with no tab control. `'error'` is a failure — the context RPC itself broke,
 * which used to collapse into the same `null` as `'no-competition'` and told
 * a real competitor they were not in a competition during an outage (F2).
 * `page.tsx` renders `ArenaErrorState` for `'error'`, never for the empty case.
 */
export type ArenaScreenResult =
    | { status: 'ok'; data: ArenaScreenData }
    | { status: 'no-competition' }
    | { status: 'error' }

export async function loadArenaScreen(now: Date): Promise<ArenaScreenResult> {
    const supabase = await createClient()

    const loaded = await loadContext(supabase)
    if (loaded.status !== 'ok') return loaded

    const { members, context } = loaded
    const current = getCompetitionWeek(now, context.timezone)
    const previous = getPreviousIsoWeek(current.isoYear, current.isoWeek, context.timezone)

    // A week that ended before the competition started has no rows and never
    // will — asking the RPC for it would just compose a phantom 0-0 result.
    // Both values are 'yyyy-MM-dd', so a plain string comparison is correct.
    const previousWeekStart = getWeekStartFor(previous.isoYear, previous.isoWeek, context.timezone)
    const [py, pm, pd] = previousWeekStart.split('-').map(Number)
    // Local noon, not local midnight — same reasoning as getPreviousIsoWeek.
    const previousWeekEnd = format(addDays(new Date(py, pm - 1, pd, 12), 6), 'yyyy-MM-dd')
    const previousWeekExisted = previousWeekEnd >= context.startedOn

    const [thisWeek, lastWeek, yearGrid] = await Promise.all([
        weekScoreFor(supabase, members, context, current.isoYear, current.isoWeek, now),
        previousWeekExisted
            ? weekScoreFor(supabase, members, context, previous.isoYear, previous.isoWeek, now)
            : Promise.resolve(null),
        yearGridFor(supabase, members, context, current.isoYear, now),
    ])

    return { status: 'ok', data: { competition: context, thisWeek, lastWeek, yearGrid } }
}
